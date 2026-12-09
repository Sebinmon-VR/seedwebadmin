import { h, icon, spinner, emptyState, badge, toast, confirmDialog, fmt } from '../ui.js';
import { api } from '../api.js';
import { pageHead, openEditor } from '../resource.js';
import { siteText } from './siteText.js';
import { siteImages } from './siteImages.js';
import { siteDocuments } from './siteDocuments.js';
import { liveEditor } from './liveEditor.js';

/**
 * Pages: every page of the website in one place.
 *  #/website              all pages: the ones you made (add, edit, delete) and the ones built
 *                         into the website (edit their words and pictures, hide or show them)
 *  #/website?page=about   one built-in page, edited on the page itself (liveEditor.js): the real
 *                         page opens here and its words and pictures are changed where they stand
 *  #/website?edit=12      a page made here, edited the same way
 *  #/website?new=1        straight to "Add new page"
 * Pages made here are saved through /api/admin/pages; the website shows one at
 * page.html?slug=<its address>. Built-in pages are files of the website, so they can be hidden
 * (and brought back) but not deleted.
 */

/** Pictures and documents name their pages ("About", "Menu"); newer websites also send page ids. */
const LABEL_ALIASES = { index: ['home'], all: ['menu', 'footer'], gallery: ['gallery', 'photo gallery'], news: ['news', 'news & notices'], post: ['articles'], cca: ['cca', 'activities (cca)'] };
const onPage = (pageId, pageLabel) => (item) => {
  if (item.page_ids?.length) return item.page_ids.includes(pageId);
  const names = [...(LABEL_ALIASES[pageId] || []), String(pageLabel), pageId, pageId.replace(/-/g, ' ')].map((s) => s.toLowerCase());
  return (item.pages || []).some((p) => names.includes(String(p).toLowerCase()));
};
const DESCRIBE = { all: 'The top bar, menu and footer, shown on every page' };
/** Pages the website cannot do without (home, and the pages that show a news post or a page made here). */
const NEVER_HIDE = new Set(['all', 'index', 'post', 'page']);

const MENU_PLACES = [
  { value: 'menu', label: 'In the full menu (the Menu button)' },
  { value: 'about', label: 'Under “About” in the top bar, and in the full menu' },
  { value: 'academics', label: 'Under “Academics” in the top bar, and in the full menu' },
  { value: 'student-life', label: 'Under “Student life” in the top bar, and in the full menu' },
  { value: 'gallery', label: 'Under “Gallery” in the top bar, and in the full menu' },
  { value: 'none', label: 'No link in the menu (only people with the address see it)' },
];
const placeName = (v) => ({ menu: 'Full menu', about: 'Under About', academics: 'Under Academics', 'student-life': 'Under Student life', gallery: 'Under Gallery', none: 'Not in the menu' })[v] || 'Full menu';

export async function website(root, ctx) {
  const view = h('div', spinner());
  root.append(view);
  let words;
  let media;
  let made;
  let hidden;
  try {
    [words, media, made, hidden] = await Promise.all([
      api('/api/admin/site-text'),
      api('/api/admin/site-images').catch(() => ({ items: [] })),
      api('/api/admin/pages?limit=100'),
      api('/api/admin/pages/visibility').then((r) => r.hidden, () => []),
    ]);
  } catch (e) {
    view.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load your website’s pages', text: e.message }));
    return;
  }
  const pages = words.pages.filter((p) => words.items.some((i) => i.page === p.id));
  const page = pages.find((p) => p.id === ctx.query.page);
  view.replaceChildren();
  if (page) return editPage(view, ctx, page, words, media, hidden, { pages, made: made.items });
  if (ctx.query.edit) return editMade(view, ctx, ctx.query.edit, words, media, pages);
  allPages(view, ctx, { pages, words, media, made: made.items, hidden });
}

/* ---------------------------------------------------------------- pages made here: settings, delete */

async function removePage(p) {
  const ok = await confirmDialog({
    title: 'Delete this page?',
    message: `“${p.title}” will be taken off the website for good, with its picture. Links to it will stop working.`,
    confirmText: 'Delete page',
  });
  if (!ok) return false;
  try {
    await api(`/api/admin/pages/${p.id}`, { method: 'DELETE' });
    toast('Page deleted');
    return true;
  } catch (e) {
    toast(e.message, 'error');
    return false;
  }
}

/** The drawer with a page's settings (title, menu, picture, form…). Resolves to the saved page, { deleted: true } or null. */
async function pageSettings(p) {
  let record = p;
  let forms = [];
  try {
    [record, forms] = await Promise.all([p?.id ? api(`/api/admin/pages/${p.id}`) : null, api('/api/admin/forms/choices').then((r) => r.items, () => [])]);
  } catch (e) {
    toast(e.message, 'error');
    return null;
  }
  return openEditor({
    endpoint: '/api/admin/pages',
    singular: 'page',
    wide: true,
    record,
    defaults: { status: 'published', menu_group: 'menu', sort_order: 100 },
    onDelete: removePage,
    deleteLabel: 'Delete page',
    fields: [
      { name: 'title', label: 'Title of the page', required: true, span: 2, placeholder: 'e.g. Transport & bus routes' },
      { name: 'status', label: 'On the website?', type: 'select', options: [{ value: 'published', label: 'Yes: show it on the website' }, { value: 'draft', label: 'Not yet: keep it as a draft' }] },
      { name: 'menu_group', label: 'Where is its link?', type: 'select', options: MENU_PLACES },
      { name: 'summary', label: 'Short introduction', type: 'textarea', rows: 2, span: 2, placeholder: 'One or two lines shown under the title' },
      { name: 'cover_image', label: 'Picture at the top (optional)', type: 'image', help: 'A wide photo works best.' },
      !p?.id && { name: 'content', label: 'Content', type: 'richtext', placeholder: 'Write the page now, or leave it empty and write it on the page itself after creating it.' },
      {
        name: 'form_id',
        label: 'Form on this page',
        type: 'select',
        span: 2,
        options: [{ value: '', label: 'No form' }, ...forms.map((f) => ({ value: String(f.id), label: f.status === 'published' ? f.name : `${f.name} (hidden form)` }))],
        default: '',
        help: forms.length ? 'Shown under the content. Visitors’ answers arrive under Forms → Submissions.' : 'You have no forms yet. Make one under Forms, then choose it here.',
      },
      { name: 'menu_label', label: 'Name in the menu', advanced: true, placeholder: 'the title', help: 'A shorter name for the menu. Leave empty to use the title.' },
      { name: 'sort_order', label: 'Order in the menu', type: 'number', advanced: true, help: 'Lower numbers come first.' },
      { name: 'slug', label: 'Web address of the page', advanced: true, placeholder: 'made from the title', help: 'The end of the page’s link. Leave it empty.' },
    ].filter(Boolean),
  });
}

/* ---------------------------------------------------------------- all pages */

function allPages(view, ctx, data) {
  const { pages, words, media } = data;
  const site = words.website_url;
  const pageUrl = (p) => (site ? `${site}/page.html?slug=${encodeURIComponent(p.slug)}` : null);

  /* ---- pages made in the panel */
  const reload = async () => {
    try {
      data.made = (await api('/api/admin/pages?limit=100')).items;
    } catch (e) {
      toast(e.message, 'error');
    }
    draw();
  };

  const remove = removePage;
  const openLive = (p) => (location.hash = `#/website?edit=${p.id}`);
  const edit = async (p) => {
    const res = await pageSettings(p);
    if (res?.id && !p?.id) return openLive(res); // a new page: go and write it
    if (res) reload();
  };

  const madeCard = () => {
    const list = data.made;
    if (!list.length) {
      return h(
        'div',
        { class: 'card made-empty' },
        h('span', { class: 'made-empty__icon' }, icon('file')),
        h('div', h('strong', 'You have not made any pages yet'), h('p', 'Add a page with your own title, words, pictures and a form. It gets its own link in the website’s menu.')),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => edit(null) }, icon('plus'), 'Add new page'),
      );
    }
    return h(
      'div',
      { class: 'card' },
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'table' },
          h('thead', h('tr', h('th', 'Page'), h('th', { class: 'hide-sm' }, 'Link in the menu'), h('th', { class: 'hide-sm' }, 'Form'), h('th', 'Status'), h('th', { class: 'hide-sm' }, 'Updated'), h('th', { class: 'col-actions' }))),
          h(
            'tbody',
            list.map((p) =>
              h(
                'tr',
                { class: 'clickable', onclick: () => openLive(p) },
                h(
                  'td',
                  h(
                    'div',
                    { class: 'cell-main' },
                    h('div', { class: 'cell-thumb', style: p.cover_image_url ? `background-image:url("${encodeURI(p.cover_image_url)}")` : '' }, !p.cover_image_url && icon('file')),
                    h('div', { style: 'min-width:0' }, h('div', { class: 'cell-title' }, p.title), h('div', { class: 'cell-sub truncate', style: 'max-width:380px' }, p.summary || `page.html?slug=${p.slug}`)),
                  ),
                ),
                h('td', { class: 'hide-sm' }, placeName(p.menu_group)),
                h('td', { class: 'hide-sm' }, p.form_name || h('span', { class: 'faint' }, '—')),
                h('td', p.status === 'published' ? badge('On website', 'green') : badge('Draft')),
                h('td', { class: 'hide-sm nowrap muted' }, fmt.relative(p.updated_at)),
                h(
                  'td',
                  { class: 'col-actions', onclick: (e) => e.stopPropagation() },
                  p.status === 'published' && pageUrl(p) && h('a', { class: 'btn-icon', href: pageUrl(p), target: '_blank', rel: 'noopener', title: 'View on the website', 'aria-label': 'View on the website' }, icon('external')),
                  h('button', { class: 'btn-icon', title: 'Edit the page', 'aria-label': 'Edit the page', onclick: () => openLive(p) }, icon('edit')),
                  h('button', { class: 'btn-icon', title: 'Page settings', 'aria-label': 'Page settings', onclick: () => edit(p) }, icon('sliders')),
                  h('button', { class: 'btn-icon danger', title: 'Delete', 'aria-label': 'Delete', onclick: async () => (await remove(p)) && reload() }, icon('trash')),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  };

  /* ---- pages built into the website */
  const builtIn = () => {
    if (words.error === 'missing') {
      return emptyState({
        iconName: 'layout',
        title: 'Add your website’s address first',
        text: 'The panel reads the built-in pages from the website. Enter its address in Website settings.',
        action: h('a', { class: 'btn btn-primary', href: '#/settings' }, 'Open Website settings'),
      });
    }
    if (!pages.length) return emptyState({ iconName: 'alert', title: 'Could not read the website’s pages', text: words.error || 'The website did not send its list of pages.' });
    return h(
      'div',
      { class: 'page-cards' },
      pages.map((p) => {
        const its = words.items.filter((i) => i.page === p.id);
        const pics = media.items.filter((i) => i.kind !== 'document' && onPage(p.id, p.label)(i));
        const changed = its.filter((i) => i.value !== null).length + pics.filter((i) => i.url).length;
        const isHidden = data.hidden.includes(p.id);
        // prefer a photo from the page's own folder (home/…, sports/…), so the cards look different
        const own = p.id === 'index' ? 'home/' : `${p.id}/`;
        const photo = (i) => !/\.png(\?|$)/i.test(i.url || i.default_url || '');
        const cover = pics.find((i) => i.key.startsWith(own) && photo(i)) || pics.find((i) => !i.key.startsWith('gallery/') && photo(i)) || pics.find(photo) || pics[0];
        const src = cover && (cover.url || cover.default_url);
        return h(
          'a',
          { class: `page-card${p.id === 'all' ? ' page-card--all' : ''}${isHidden ? ' is-hidden' : ''}`, href: `#/website?page=${encodeURIComponent(p.id)}` },
          h('span', { class: 'page-card__img' }, src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async' }) : icon(p.id === 'all' ? 'layout' : 'file')),
          h(
            'span',
            { class: 'page-card__text' },
            h('strong', p.id === 'all' ? 'Header, menu & footer' : p.label),
            h('span', DESCRIBE[p.id] || `${its.length} texts${pics.length ? ` · ${pics.length} pictures` : ''}`),
          ),
          isHidden ? badge('Hidden', 'red') : changed ? badge(`${changed} changed`, 'green') : null,
        );
      }),
    );
  };

  function draw() {
    view.replaceChildren(
      pageHead(
        'Pages',
        'Add your own pages, or change the words and pictures of the pages built into your website. The website shows your changes within a minute.',
        h('a', { class: 'btn', href: '#/site-text?find=1' }, icon('replace'), 'Find & replace'),
        site && h('a', { class: 'btn', href: site, target: '_blank', rel: 'noopener' }, icon('external'), 'View my website'),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => edit(null) }, icon('plus'), 'Add new page'),
      ),
      h('h2', { class: 'block-title' }, 'Pages you made', data.made.length ? h('span', { class: 'block-count' }, data.made.length) : null),
      madeCard(),
      h('h2', { class: 'block-title' }, 'Pages built into your website', pages.length ? h('span', { class: 'block-count' }, pages.length) : null),
      h('p', { class: 'block-note' }, 'Open one to change its words and pictures, or to hide it from the website.'),
      builtIn(),
    );
  }
  draw();
  if (ctx.query.new) edit(null);
}

/* ---------------------------------------------------------------- one built-in page */

function editPage(root, ctx, page, words, media, hidden, all) {
  const site = words.website_url;
  const filter = onPage(page.id, page.label);
  const nWords = words.items.filter((i) => i.page === page.id).length;
  const nPics = media.items.filter((i) => i.kind !== 'document' && filter(i)).length;
  const nDocs = media.items.filter((i) => i.kind === 'document' && filter(i)).length;
  const tabs = [
    { id: 'page', label: 'Edit on the page', icon: 'layout' },
    { id: 'words', label: 'List of words', count: nWords, icon: 'type' },
    { id: 'pictures', label: 'Pictures', count: nPics, icon: 'image' },
    { id: 'documents', label: 'Documents', count: nDocs, icon: 'fileDown' },
  ].filter((t) => t.count || t.id === 'words' || t.id === 'page');
  let current = tabs.find((t) => t.id === ctx.query.tab)?.id || 'page';
  const body = h('div', { class: 'page-edit-body' });
  const tabBar = h('div', { class: 'seg-tabs', role: 'tablist' });

  const show = (id) => {
    current = id;
    ctx.replaceQuery?.({ page: page.id, tab: id === 'page' ? '' : id });
    tabBar.replaceChildren(
      ...tabs.map((t) =>
        h('button', { type: 'button', role: 'tab', class: t.id === id ? 'active' : '', 'aria-selected': String(t.id === id), onclick: () => t.id !== current && guarded(() => show(t.id)) }, icon(t.icon), t.label, t.count !== undefined && h('span', { class: 'seg-count' }, t.count)),
      ),
    );
    body.replaceChildren();
    const sub = { ...ctx, embedded: true, lockPage: true, onPage: filter, query: { page: page.id } };
    if (id === 'page') {
      liveEditor(body, sub, {
        site,
        url: page.url || 'index.html',
        // the top bar, menu and footer are on every page, so their words can be changed from any of them
        // (the header and footer are shown on the home page, so the home page's own words can be changed there too)
        items: words.items.filter((i) => i.page === page.id || i.page === 'all' || (page.id === 'all' && i.page === 'index')),
        media,
        sectionsPage: page.id === 'all' ? 'index' : page.id,
        onNavigate: navigator(all.pages, all.made),
        fallback: h('button', { class: 'btn btn-primary', type: 'button', onclick: () => show('words') }, 'Open the list of words'),
      });
    }
    else if (id === 'words') siteText(body, sub);
    else if (id === 'pictures') siteImages(body, sub);
    else siteDocuments(body, sub);
  };
  // switching tabs with unsaved words asks first (the words screen sets the guard)
  let guard = null;
  const guarded = (fn) => {
    if (guard && !guard()) return;
    guard = null;
    fn();
  };
  const origSet = ctx.setLeaveGuard;
  ctx.setLeaveGuard = (fn) => {
    guard = fn;
    origSet?.(fn);
  };

  /* ---- hide this page from the website, or bring it back */
  let isHidden = hidden.includes(page.id);
  const hiddenNote = h('p', { class: 'hint hint--hidden' });
  const hideBtn = h('button', { class: 'btn', type: 'button' });
  const paintHidden = () => {
    hideBtn.replaceChildren(icon(isHidden ? 'eye' : 'eyeOff'), isHidden ? 'Show on the website again' : 'Hide this page');
    hiddenNote.hidden = !isHidden;
    hiddenNote.replaceChildren(icon('eyeOff'), h('span', h('strong', 'This page is hidden. '), 'Visitors cannot open it and its links are gone from the menu. Nothing is lost: bring it back at any time.'));
  };
  hideBtn.addEventListener('click', async () => {
    if (!isHidden) {
      const ok = await confirmDialog({
        title: `Hide “${page.label}” from the website?`,
        message: 'Its links disappear from the menu and footer, and visitors who open it are sent to the home page. You can bring it back at any time.',
        confirmText: 'Hide page',
      });
      if (!ok) return;
    }
    try {
      const r = await api('/api/admin/pages/visibility', { method: 'PUT', body: { page: page.id, hidden: !isHidden } });
      isHidden = r.hidden.includes(page.id);
      toast(isHidden ? 'Page hidden. The website follows within a minute.' : 'Page is back on the website.');
      paintHidden();
    } catch (e) {
      toast(e.message, 'error');
    }
  });
  paintHidden();

  const url = site && page.url ? `${site}/${page.url}` : site;
  root.append(
    h('a', { class: 'back-link', href: '#/website' }, icon('chevronLeft'), 'All pages'),
    pageHead(
      page.id === 'all' ? 'Header, menu & footer' : page.label,
      page.id === 'all' ? 'The top bar, menu and footer appear on every page. They are shown here on your home page: click any words to change them.' : 'This is your real page. Click any words to change them, point at a picture to replace it, or add a section between two parts of the page.',
      !NEVER_HIDE.has(page.id) && hideBtn,
      url && h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener' }, icon('external'), 'View this page'),
    ),
    hiddenNote,
    tabBar,
    body,
  );
  show(current);
}

/** "Open this page" on a link inside the editor: go and edit the page it leads to. */
const navigator = (pages, made) => (href) => {
  const file = href.split('#')[0];
  const slug = file.startsWith('page.html?') ? new URLSearchParams(file.split('?')[1]).get('slug') : null;
  const own = slug && made.find((p) => p.slug === slug);
  const builtIn = !slug && pages.find((p) => p.url && p.url.split('#')[0] === file.split('?')[0]);
  if (own) location.hash = `#/website?edit=${own.id}`;
  else if (builtIn) location.hash = `#/website?page=${encodeURIComponent(builtIn.id)}`;
  else toast('That page cannot be edited from here.', 'error');
};

/* ---------------------------------------------------------------- one page made here */

async function editMade(root, ctx, id, words, media, pages) {
  const site = words.website_url;
  root.append(spinner());
  let record;
  let made = [];
  try {
    record = await api(`/api/admin/pages/${encodeURIComponent(id)}`);
    made = (await api('/api/admin/pages?limit=100')).items;
    if (record.form_id) record.form_slug = await api(`/api/admin/forms/${record.form_id}`).then((f) => (f.status === 'published' ? f.slug : ''), () => '');
  } catch (e) {
    root.replaceChildren(h('a', { class: 'back-link', href: '#/website' }, icon('chevronLeft'), 'All pages'), emptyState({ iconName: 'alert', title: 'Could not open that page', text: e.message }));
    return;
  }
  const url = () => (site ? `${site}/page.html?slug=${encodeURIComponent(record.slug)}` : null);
  const status = h('span');
  const view = h('a', { class: 'btn', target: '_blank', rel: 'noopener' }, icon('external'), 'View this page');
  const paint = () => {
    status.replaceChildren(record.status === 'published' ? badge('On website', 'green') : badge('Draft'));
    view.hidden = record.status !== 'published' || !url();
    if (url()) view.href = url();
  };
  const body = h('div', { class: 'page-edit-body' });
  const settings = h('button', { class: 'btn', type: 'button' }, icon('sliders'), 'Page settings');
  settings.addEventListener('click', async () => {
    if (editor?.hasEdits() && !confirm('Save or discard your changes on the page first. Open the settings anyway and lose them?')) return;
    const res = await pageSettings(record);
    if (res?.deleted) {
      ctx.setLeaveGuard?.(null);
      location.hash = '#/website';
    } else if (res) {
      ctx.setLeaveGuard?.(null);
      root.replaceChildren();
      editMade(root, ctx, id, words, media, pages);
    }
  });
  const head = pageHead(record.title, 'This is your page as visitors see it. Click the title, the introduction or the content and type. The picture, menu and form are under Page settings.', status, settings, view);
  root.replaceChildren(h('a', { class: 'back-link', href: '#/website' }, icon('chevronLeft'), 'All pages'), head, body);
  paint();
  let editor = null;
  if (!site) {
    body.append(emptyState({ iconName: 'layout', title: 'Add your website’s address first', text: 'The page is shown from your website. Enter its address in Website settings.', action: h('a', { class: 'btn btn-primary', href: '#/settings' }, 'Open Website settings') }));
    return;
  }
  editor = liveEditor(body, ctx, {
    site,
    url: `page.html?slug=${encodeURIComponent(record.slug)}`,
    items: words.items.filter((i) => i.page === 'all'),
    media,
    sectionsPage: `custom-${record.id}`,
    record,
    onNavigate: navigator(pages, made),
    onRecordSaved: (r) => {
      head.querySelector('h1, h2')?.replaceChildren(r.title);
      paint();
    },
    fallback: settings.cloneNode(true),
  });
}
