import { h, icon, fmt, toast, setLoading } from './ui.js';
import { api } from './api.js';
import { limits } from './forms.js';
import { home } from './pages/home.js';
import { website } from './pages/website.js';
import { posts, videos, events, notices } from './pages/content.js';
import { gallery } from './pages/gallery.js';
import { enquiries } from './pages/enquiries.js';
import { jobs, applications } from './pages/careers.js';
import { settings, account, admins, integration, modules } from './pages/settings.js';
import { forms, submissions } from './pages/formBuilder.js';
import { siteImages } from './pages/siteImages.js';
import { siteDocuments } from './pages/siteDocuments.js';
import { siteText } from './pages/siteText.js';
import { calendar } from './pages/calendar.js';
import { people } from './pages/people.js';
import { strength } from './pages/strength.js';

/*
 * The panel is organised in modules, like the menu of WordPress: Dashboard, Pages, News,
 * Media, Forms… Each module opens on its first screen and lists its screens under its name in
 * the side menu; every screen is its own address (#/posts, #/gallery…), so old links and deep
 * links keep working. Modules marked `optional` can be switched off under Settings → Modules.
 */
const AREAS = [
  { id: 'home', label: 'Dashboard', short: 'Home', icon: 'home', tabs: [{ path: 'home', label: 'Dashboard', page: home }] },
  {
    id: 'website',
    label: 'Pages',
    icon: 'layout',
    tabs: [
      { path: 'website', label: 'All pages', page: website },
      { path: 'site-text', label: 'All words', page: siteText },
      { path: 'site-images', label: 'All pictures', page: siteImages },
      { path: 'site-documents', label: 'Documents', page: siteDocuments },
    ],
  },
  {
    id: 'news',
    label: 'News & notices',
    short: 'News',
    icon: 'megaphone',
    optional: true,
    tabs: [
      { path: 'posts', label: 'News', page: posts },
      { path: 'notices', label: 'Notices', page: notices },
      { path: 'events', label: 'Events & live', page: events },
    ],
  },
  {
    id: 'media',
    label: 'Media',
    short: 'Media',
    icon: 'image',
    optional: true,
    tabs: [
      { path: 'gallery', label: 'Photo albums', page: gallery },
      { path: 'videos', label: 'Videos', page: videos },
    ],
  },
  {
    id: 'forms',
    label: 'Forms',
    icon: 'form',
    optional: true,
    tabs: [
      { path: 'forms', label: 'All forms', page: forms },
      { path: 'submissions', label: 'Submissions', page: submissions, countKey: 'submissions' },
    ],
  },
  {
    id: 'school',
    label: 'School',
    icon: 'school',
    optional: true,
    tabs: [
      { path: 'people', label: 'Faculty & PTA', page: people },
      { path: 'strength', label: 'Student strength', page: strength },
      { path: 'calendar', label: 'Academic calendar', page: calendar },
    ],
  },
  {
    id: 'admissions',
    label: 'Admissions & jobs',
    short: 'Admissions',
    icon: 'inbox',
    optional: true,
    tabs: [
      { path: 'enquiries', label: 'Enquiries', page: enquiries, countKey: 'enquiries' },
      { path: 'jobs', label: 'Job openings', page: jobs },
      { path: 'applications', label: 'Applications', page: applications, countKey: 'applications' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: 'sliders',
    tabs: [
      { path: 'settings', label: 'Website settings', page: settings },
      { path: 'modules', label: 'Modules', page: modules },
      { path: 'admins', label: 'Admins', page: admins },
      { path: 'account', label: 'My account', page: account },
      { path: 'integration', label: 'Advanced', page: integration },
    ],
  },
];
/** On phones: these areas sit in the bottom bar; the rest are under "More". */
const BOTTOM = ['home', 'website', 'news', 'media'];
/** The modules that are switched on (Settings → Modules), in menu order. */
const areas = () => AREAS.filter((a) => !a.optional || !(app.meta?.modulesOff || []).includes(a.id));
/** For Settings → Modules: every module that can be switched off, with what it holds. */
const OPTIONAL_MODULES = AREAS.filter((a) => a.optional).map((a) => ({ id: a.id, label: a.label, icon: a.icon, screens: a.tabs.map((t) => t.label) }));
const ROUTES = Object.fromEntries(AREAS.flatMap((a) => a.tabs.map((t) => [t.path, { ...t, area: a }])));
ROUTES.dashboard = ROUTES.home; // the old address of the home page

const root = document.getElementById('root');
const app = { user: null, meta: null, brand: { site_name: '', site_logo_url: null } };
let shell = null;
let countTimer = null;

/* ------------------------------------------------------------------ boot */

async function boot() {
  try {
    const { user } = await api('/api/auth/me');
    app.user = user;
  } catch {
    return renderLogin();
  }
  try {
    app.meta = await api('/api/admin/meta');
    Object.assign(limits, app.meta.limits);
  } catch {
    app.meta = { publicBaseUrl: location.origin, allowedOrigins: [], limits, modulesOff: [] };
  }
  await loadBrand();
  renderShell();
  route();
}

async function loadBrand() {
  try {
    const s = await api('/api/admin/settings');
    app.brand = { site_name: s.site_name, site_logo_url: s.site_logo_url, website_url: s.website_url };
  } catch {
    /* keep defaults */
  }
}

window.addEventListener('auth:expired', () => {
  if (!app.user) return;
  app.user = null;
  renderLogin('Your session has expired. Please sign in again.');
});

/* ------------------------------------------------------------------ login */

function brandBlock(dark = true) {
  const mark = h('div', { class: 'brand-mark' }, app.brand.site_logo_url ? h('img', { src: app.brand.site_logo_url, alt: '' }) : icon('leaf'));
  return h('div', { class: 'brand' }, mark, h('div', { style: 'min-width:0' }, h('div', { class: 'brand-name truncate' }, app.brand.site_name || 'Control Panel'), h('div', { class: 'brand-sub' }, dark ? 'Website control panel' : 'Sign in to manage your website')));
}

function renderLogin(message) {
  shell = null;
  clearInterval(countTimer);
  document.title = 'Sign in · Control Panel';
  const err = h('div', { class: 'alert', hidden: !message, role: 'alert' }, message || '');
  const email = h('input', { class: 'input', type: 'email', id: 'email', autocomplete: 'username', required: true });
  const password = h('input', { class: 'input', type: 'password', id: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn btn-primary', type: 'submit', style: 'height:40px' }, 'Sign in');
  const form = h(
    'form',
    h('div', { class: 'field' }, h('label', { for: 'email' }, 'Email'), email),
    h('div', { class: 'field' }, h('label', { for: 'password' }, 'Password'), password),
    err,
    btn,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    setLoading(btn, true);
    try {
      await api('/api/auth/login', { method: 'POST', body: { email: email.value.trim(), password: password.value } });
      await boot();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      setLoading(btn, false);
      password.select();
    }
  });
  root.replaceChildren(
    h('div', { class: 'login-page' }, h('div', { class: 'card login-card' }, brandBlock(false), h('h1', 'Welcome back'), h('p', { class: 'muted', style: 'margin:0' }, 'Sign in with your admin account.'), form)),
  );
  setTimeout(() => email.focus(), 30);
}

/* ------------------------------------------------------------------ shell */

function renderShell() {
  const areaLink = (a, cls = '') =>
    h(
      'a',
      { href: `#/${a.tabs[0].path}`, class: cls, dataset: { area: a.id } },
      icon(a.icon),
      h('span', cls === 'tab-link' ? a.short || a.label : a.label),
      h('span', { class: 'count', dataset: { areaCount: a.id }, hidden: true }),
    );
  // each module, with its screens listed under it while it is open (as in WordPress)
  const navEl = h(
    'nav',
    { class: 'nav', 'aria-label': 'Main' },
    areas().map((a) => [
      areaLink(a),
      a.tabs.length > 1 &&
        h(
          'div',
          { class: 'nav-sub', dataset: { sub: a.id } },
          a.tabs.map((t) => h('a', { href: `#/${t.path}`, dataset: { path: t.path } }, h('span', t.label), t.countKey && h('span', { class: 'count', dataset: { count: t.countKey }, hidden: true }))),
        ),
    ]),
  );
  const site = app.brand.website_url;
  const viewSite = site && h('a', { class: 'nav-site', href: site, target: '_blank', rel: 'noopener' }, icon('external'), h('span', 'View my website'));

  const logout = h('button', { class: 'btn-icon', title: 'Sign out', 'aria-label': 'Sign out' }, icon('logout'));
  logout.addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    app.user = null;
    location.hash = '';
    renderLogin();
  });

  const meBlock = h('div', { class: 'me' },
    h('a', { href: '#/account', class: 'avatar', title: 'My account', style: 'text-decoration:none' }, fmt.initials(app.user.name)),
    h('a', { href: '#/account', style: 'min-width:0;text-decoration:none' }, h('div', { class: 'me-name truncate' }, app.user.name), h('div', { class: 'me-email truncate' }, app.user.email)),
    logout,
  );

  const sidebar = h('aside', { class: 'sidebar' }, brandBlock(), navEl, h('div', { class: 'sidebar-foot' }, viewSite, meBlock));
  const content = h('main', { class: 'content', id: 'content', tabindex: '-1' });
  // phones: a bottom bar with the main areas, and "More" for the rest
  const moreBtn = h('button', { type: 'button', class: 'tab-link', 'aria-label': 'More' }, icon('menu'), h('span', 'More'), h('span', { class: 'count', dataset: { areaCount: 'more' }, hidden: true }));
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Main' }, areas().filter((a) => BOTTOM.includes(a.id)).map((a) => areaLink(a, 'tab-link')), moreBtn);
  const topTitle = h('strong', { class: 'truncate' }, app.brand.site_name || 'Control Panel');
  const topbar = h('div', { class: 'topbar' }, h('div', { class: 'brand-mark' }, app.brand.site_logo_url ? h('img', { src: app.brand.site_logo_url, alt: '' }) : icon('leaf')), topTitle, site && h('a', { class: 'btn btn-sm', href: site, target: '_blank', rel: 'noopener' }, icon('external'), 'Website'));
  const appEl = h('div', { class: 'app' }, sidebar, h('div', { class: 'main' }, topbar, content), tabbar);
  moreBtn.addEventListener('click', () => appEl.classList.toggle('nav-open'));
  appEl.addEventListener('click', (e) => {
    if (appEl.classList.contains('nav-open') && (e.target.closest('.nav a') || e.target === appEl)) appEl.classList.remove('nav-open');
  });

  root.replaceChildren(appEl);
  shell = { appEl, navEl, tabbar, content, sidebar, meBlock };
  refreshCounts();
  clearInterval(countTimer);
  countTimer = setInterval(refreshCounts, 60000);
}

/** Menu badges: how many items are new. countKey -> [stats endpoint, tooltip]. */
const COUNTS = {
  enquiries: ['/api/admin/enquiries/stats', (n) => `${n} new enquir${n === 1 ? 'y' : 'ies'}`],
  applications: ['/api/admin/applications/stats', (n) => `${n} new application${n === 1 ? '' : 's'}`],
  submissions: ['/api/admin/submissions/stats', (n) => `${n} new form submission${n === 1 ? '' : 's'}`],
};

const counts = {};
async function refreshCounts() {
  if (!shell) return;
  await Promise.all(
    Object.entries(COUNTS).map(async ([key, [endpoint]]) => {
      try {
        counts[key] = (await api(endpoint)).new || 0;
      } catch {
        /* keep the last number */
      }
    }),
  );
  paintCounts();
}
/** Badges on tabs (one inbox) and on areas (all their inboxes together). */
function paintCounts() {
  if (!shell) return;
  const show = (el, n, title) => {
    el.textContent = n > 99 ? '99+' : n;
    el.hidden = !n;
    el.title = title || '';
  };
  for (const [key, [, title]] of Object.entries(COUNTS)) {
    document.querySelectorAll(`[data-count="${key}"]`).forEach((el) => show(el, counts[key] || 0, title(counts[key] || 0)));
  }
  let more = 0;
  for (const a of areas()) {
    const n = a.tabs.reduce((sum, t) => sum + (t.countKey ? counts[t.countKey] || 0 : 0), 0);
    document.querySelectorAll(`[data-area-count="${a.id}"]`).forEach((el) => show(el, n, n ? `${n} new` : ''));
    if (!BOTTOM.includes(a.id)) more += n;
  }
  document.querySelectorAll('[data-area-count="more"]').forEach((el) => show(el, more));
}
window.addEventListener('enquiries:changed', refreshCounts);
window.addEventListener('applications:changed', refreshCounts);
window.addEventListener('submissions:changed', refreshCounts);

/* ------------------------------------------------------------------ router */

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  return { path: path || 'home', query: Object.fromEntries(new URLSearchParams(query)) };
}

/*
 * Pages with unsaved work can ask before the admin leaves (ctx.setLeaveGuard(() => okToLeave)),
 * and tidy up when they are left (ctx.onLeave(fn)).
 */
let leaveGuard = null;
let leaveFns = [];
let currentHash = location.hash;
let skipNextRoute = false;

function route() {
  if (!shell) return;
  if (skipNextRoute) {
    skipNextRoute = false;
    return;
  }
  if (leaveGuard && location.hash !== currentHash && !leaveGuard()) {
    skipNextRoute = true; // put the address back without re-drawing the page (and losing the work)
    location.hash = currentHash;
    return;
  }
  leaveGuard = null;
  for (const fn of leaveFns.splice(0)) {
    try {
      fn();
    } catch (e) {
      console.error(e);
    }
  }

  let { path, query } = parseHash();
  if (!ROUTES[path]) path = 'home';
  const r = ROUTES[path];

  // One-shot params (open "new" form / a specific record) shouldn't re-trigger on reload.
  if (query.new || query.id) {
    const keep = Object.fromEntries(Object.entries(query).filter(([k]) => k !== 'new' && k !== 'id'));
    const q = new URLSearchParams(keep).toString();
    history.replaceState(null, '', `#/${path}${q ? `?${q}` : ''}`);
  }
  currentHash = location.hash;

  for (const a of shell.appEl.querySelectorAll('[data-area]')) a.classList.toggle('active', a.dataset.area === r.area.id);
  for (const s of shell.navEl.querySelectorAll('[data-sub]')) s.classList.toggle('open', s.dataset.sub === r.area.id);
  for (const a of shell.navEl.querySelectorAll('.nav-sub a')) a.classList.toggle('active', a.dataset.path === path);
  document.title = `${r.area.id === 'home' ? 'Home' : r.label} · ${app.brand.site_name || 'Control Panel'}`;
  const content = h('main', { class: 'content', id: 'content', tabindex: '-1' });
  shell.content.replaceWith(content);
  shell.content = content;
  window.scrollTo(0, 0);
  // the area's tabs (News · Notices · Events & live…)
  if (r.area.tabs.length > 1) {
    content.append(
      h(
        'div',
        { class: 'area-head' },
        h('div', { class: 'area-title' }, icon(r.area.icon), r.area.label),
        h(
          'nav',
          { class: 'area-tabs', 'aria-label': r.area.label },
          r.area.tabs.map((t) =>
            h('a', { href: `#/${t.path}`, class: t.path === path ? 'active' : '', 'aria-current': t.path === path ? 'page' : null }, t.label, t.countKey && h('span', { class: 'count', dataset: { count: t.countKey }, hidden: true })),
          ),
        ),
      ),
    );
  }

  const ctx = {
    user: app.user,
    meta: app.meta,
    get brand() {
      return app.brand;
    },
    query,
    setUser(u) {
      app.user = { ...app.user, ...u };
      renderShell();
      route();
    },
    optionalModules: OPTIONAL_MODULES,
    /** Modules were switched on or off: draw the menu again. */
    setModulesOff(off) {
      app.meta.modulesOff = off;
      renderShell();
      route();
    },
    async refreshBrand() {
      await loadBrand();
      renderShell();
      route();
    },
    /** fn() returns true when it is fine to leave this page (e.g. nothing unsaved, or the admin agreed). */
    setLeaveGuard(fn) {
      leaveGuard = fn;
    },
    onLeave(fn) {
      leaveFns.push(fn);
    },
    /** Change the page's address (e.g. a remembered filter) without re-drawing it. */
    replaceQuery(params) {
      const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined)).toString();
      history.replaceState(null, '', `#/${path}${q ? `?${q}` : ''}`);
      currentHash = location.hash;
    },
  };
  try {
    r.page(content, ctx);
    paintCounts();
  } catch (e) {
    console.error(e);
    toast('Something went wrong loading this page.', 'error');
  }
  refreshCounts();
}

window.addEventListener('hashchange', route);
boot();
