import { h, icon, fmt, toast, confirmDialog, spinner, emptyState, setLoading, copyText } from '../ui.js';
import { api, upload } from '../api.js';
import { buildForm } from '../forms.js';
import { pageHead, openEditor } from '../resource.js';

/* ------------------------------------------------------------------ website settings */

const SETTINGS_FIELDS = [
  { type: 'section', label: 'Identity' },
  { name: 'site_name', label: 'Website / institution name', placeholder: 'e.g. SEED International School' },
  { name: 'tagline', label: 'Tagline', placeholder: 'e.g. Nurturing young minds' },
  { name: 'site_logo', label: 'Logo', type: 'image' },
  { name: 'website_url', label: 'Website address', type: 'url', placeholder: 'https://www.yourschool.com', help: 'Where your website lives. Website text, images, documents and the academic calendar read their lists from here.' },
  { type: 'section', label: 'Contact details' },
  { name: 'contact_phone', label: 'Phone' },
  { name: 'contact_email', label: 'Email', type: 'email' },
  { name: 'whatsapp', label: 'WhatsApp number', placeholder: '+91 98765 43210' },
  { name: 'office_hours', label: 'Office hours', placeholder: 'Mon–Sat, 9:00 AM – 4:00 PM' },
  { name: 'address', label: 'Address', type: 'textarea', rows: 3, span: 2 },
  { name: 'map_url', label: 'Google Maps link', type: 'url', span: 2 },
  { type: 'section', label: 'Social media' },
  { name: 'facebook_url', label: 'Facebook', type: 'url', placeholder: 'https://facebook.com/…' },
  { name: 'instagram_url', label: 'Instagram', type: 'url', placeholder: 'https://instagram.com/…' },
  { name: 'youtube_url', label: 'YouTube', type: 'url', placeholder: 'https://youtube.com/@…' },
  { name: 'x_url', label: 'X / Twitter', type: 'url' },
  { name: 'linkedin_url', label: 'LinkedIn', type: 'url' },
  { type: 'section', label: 'Admissions' },
  { name: 'admissions_open', type: 'toggle', toggleLabel: 'Admissions are open', span: 2, help: 'Your website can use this to show or hide the admission form. Enquiries are always accepted and saved.' },
  { name: 'admission_message', label: 'Admission message', type: 'textarea', rows: 3, span: 2, placeholder: 'e.g. Admissions open for 2027–28. Classes Nursery to Grade 10.' },
];

export async function settings(root, ctx) {
  const save = h('button', { class: 'btn btn-primary' }, icon('check'), 'Save settings');
  root.append(pageHead('Website settings', 'Contact details, social links and admission status used across your website.', save));
  const card = h('div', { class: 'card' }, h('div', { class: 'card-body' }, spinner()));
  root.append(card);

  let current;
  try {
    current = await api('/api/admin/settings');
  } catch (e) {
    card.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load settings', text: e.message }));
    return;
  }
  let form = buildForm(SETTINGS_FIELDS, current);
  card.firstChild.replaceChildren(form.el);

  save.addEventListener('click', async () => {
    setLoading(save, true);
    try {
      current = await upload('/api/admin/settings', form.toFormData(), { method: 'PUT' });
      toast('Settings saved');
      form = buildForm(SETTINGS_FIELDS, current);
      card.firstChild.replaceChildren(form.el);
      ctx.refreshBrand?.();
    } catch (e) {
      form.setErrors(e.fields, e.message);
      toast(e.message, 'error');
    }
    setLoading(save, false);
  });
}

/* ------------------------------------------------------------------ my account */

export function account(root, ctx) {
  root.append(pageHead('My account', 'Update your name, email and password.'));

  const profile = buildForm(
    [
      { name: 'name', label: 'Name', required: true },
      { name: 'email', label: 'Email', type: 'email', required: true },
    ],
    ctx.user,
  );
  const saveProfile = h('button', { class: 'btn btn-primary' }, 'Save profile');
  saveProfile.addEventListener('click', async () => {
    if (!profile.validate()) return;
    setLoading(saveProfile, true);
    try {
      const { user } = await api('/api/admin/users/me', { method: 'PATCH', body: profile.values() });
      ctx.setUser(user);
      toast('Profile updated');
    } catch (e) {
      profile.setErrors(e.fields, e.message);
      toast(e.message, 'error');
    }
    setLoading(saveProfile, false);
  });

  const pw = buildForm([
    { name: 'current_password', label: 'Current password', required: true },
    { name: 'new_password', label: 'New password', required: true, help: 'At least 8 characters.' },
    { name: 'confirm', label: 'Confirm new password', required: true },
  ]);
  for (const n of ['current_password', 'new_password', 'confirm']) {
    const input = pw.control(n).el;
    input.type = 'password';
    input.autocomplete = n === 'current_password' ? 'current-password' : 'new-password';
  }
  const savePw = h('button', { class: 'btn btn-primary' }, icon('lock'), 'Change password');
  savePw.addEventListener('click', async () => {
    if (!pw.validate()) return;
    const v = pw.values();
    if (v.new_password !== v.confirm) return pw.setErrors({ confirm: 'Passwords do not match.' });
    setLoading(savePw, true);
    try {
      await api('/api/admin/users/me/password', { method: 'POST', body: { current_password: v.current_password, new_password: v.new_password } });
      toast('Password changed. Other devices were signed out.');
      for (const n of ['current_password', 'new_password', 'confirm']) pw.control(n).el.value = '';
    } catch (e) {
      pw.setErrors(e.fields, e.message);
      toast(e.message, 'error');
    }
    setLoading(savePw, false);
  });

  root.append(
    h('div', { style: 'display:grid;gap:14px;max-width:720px' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', 'Profile')), h('div', { class: 'card-body' }, profile.el, h('div', { style: 'margin-top:16px' }, saveProfile))),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', 'Password')), h('div', { class: 'card-body' }, pw.el, h('div', { style: 'margin-top:16px' }, savePw))),
    ),
  );
}

/* ------------------------------------------------------------------ admins */

export function admins(root, ctx) {
  const addBtn = h('button', { class: 'btn btn-primary' }, icon('plus'), 'Add admin');
  const host = h('div', spinner());
  root.append(pageHead('Admins', 'People who can sign in to this control panel.', addBtn), h('div', { class: 'card' }, host));

  addBtn.addEventListener('click', async () => {
    const res = await openEditor({
      endpoint: '/api/admin/users',
      singular: 'admin',
      fields: [
        { name: 'name', label: 'Name', required: true, span: 2 },
        { name: 'email', label: 'Email', type: 'email', required: true, span: 2 },
        { name: 'password', label: 'Temporary password', required: true, span: 2, help: 'At least 8 characters. Ask them to change it after signing in.' },
      ],
    });
    if (res) load();
  });

  async function load() {
    try {
      const { items } = await api('/api/admin/users');
      host.replaceChildren(
        h('div', { class: 'table-wrap' },
          h('table', { class: 'table' },
            h('thead', h('tr', h('th', 'Name'), h('th', 'Email'), h('th', { class: 'hide-sm' }, 'Last sign-in'), h('th', { class: 'hide-sm' }, 'Added'), h('th', { class: 'col-actions' }))),
            h('tbody', items.map((u) =>
              h('tr',
                h('td', h('div', { class: 'cell-main', style: 'min-width:0' }, h('div', { class: 'avatar', style: 'background:var(--accent-soft);color:var(--accent-hover)' }, fmt.initials(u.name)), h('div', { class: 'cell-title' }, u.name, u.id === ctx.user.id ? h('span', { class: 'muted', style: 'font-weight:400' }, ' (you)') : null))),
                h('td', u.email),
                h('td', { class: 'hide-sm muted' }, u.last_login_at ? fmt.relative(u.last_login_at) : 'Never'),
                h('td', { class: 'hide-sm muted' }, fmt.date(u.created_at)),
                h('td', { class: 'col-actions' }, u.id !== ctx.user.id && h('button', {
                  class: 'btn-icon danger', title: 'Remove admin', 'aria-label': 'Remove admin',
                  onclick: async () => {
                    if (!(await confirmDialog({ title: `Remove ${u.name}?`, message: `${u.email} will no longer be able to sign in.`, confirmText: 'Remove' }))) return;
                    try {
                      await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                      toast('Admin removed');
                      load();
                    } catch (e) {
                      toast(e.message, 'error');
                    }
                  },
                }, icon('trash'))),
              ),
            )),
          ),
        ),
      );
    } catch (e) {
      host.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load admins', text: e.message }));
    }
  }
  load();
}

/* ------------------------------------------------------------------ website integration */

export function integration(root, ctx) {
  const base = `${ctx.meta.publicBaseUrl}/api/public`;
  root.append(pageHead('Website integration', 'How your website reads content from this control panel and sends admission enquiries and job applications.'));

  const ep = (method, path, desc) =>
    h('div', { class: 'endpoint' },
      h('span', { class: `method ${method === 'POST' ? 'post' : ''}` }, method),
      h('code', path),
      h('span', { style: 'flex:1' }),
      h('button', { class: 'btn-icon', title: 'Copy URL', 'aria-label': 'Copy URL', onclick: () => copyText(`${base}${path.split('?')[0]}`) }, icon('copy')),
      method === 'GET' && !path.includes(':') && h('a', { class: 'btn-icon', title: 'Open', 'aria-label': 'Open', href: `${base}${path.split('?')[0]}`, target: '_blank', rel: 'noopener' }, icon('external')),
      h('div', { class: 'd' }, desc),
    );

  const origins = ctx.meta.allowedOrigins;
  const formSnippet = `<form id="admission-form">
  <input name="student_name" placeholder="Student name" required>
  <input name="parent_name" placeholder="Parent / guardian name">
  <input name="phone" placeholder="Phone" required>
  <input name="email" type="email" placeholder="Email">
  <input name="class_applying" placeholder="Class applying for">
  <textarea name="message" placeholder="Message"></textarea>
  <!-- spam trap: keep hidden -->
  <input name="website" tabindex="-1" autocomplete="off" style="display:none">
  <button type="submit">Send enquiry</button>
  <p id="admission-result"></p>
</form>
<script>
document.getElementById('admission-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = document.getElementById('admission-result');
  const res = await fetch('${base}/enquiries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
  });
  const data = await res.json();
  out.textContent = res.ok ? data.message : data.error;
  if (res.ok) e.target.reset();
});
</script>`;

  const fetchSnippet = `// Latest notices, ticker, live/upcoming events, posts and featured media in one call
const home = await fetch('${base}/home').then((r) => r.json());

// Paginated lists
const notices = await fetch('${base}/notices?page=1&limit=10').then((r) => r.json());
const events  = await fetch('${base}/events?when=upcoming').then((r) => r.json());
const photos  = await fetch('${base}/gallery?album=Sports%20Day').then((r) => r.json());

// Faculty page (every group) and PTA page (groups starting with "PTA", plus notices in the PTA category)
const faculty    = await fetch('${base}/people').then((r) => r.json());
const pta        = await fetch('${base}/people?prefix=PTA').then((r) => r.json());
const ptaNotices = await fetch('${base}/notices?category=PTA').then((r) => r.json());`;

  const cvMb = ctx.meta.limits?.cvMb || 5;
  const careersSnippet = `<form id="job-form">
  <input type="hidden" name="job_id" value="">  <!-- the opening's id; leave empty for a general application -->
  <input name="name" placeholder="Full name" required>
  <input name="phone" placeholder="Phone" required>
  <input name="email" type="email" placeholder="Email">
  <input name="qualification" placeholder="Qualification, e.g. B.Ed, M.A. English">
  <input name="experience" placeholder="Experience, e.g. 3 years in CBSE schools">
  <textarea name="message" placeholder="Anything else"></textarea>
  <input name="cv" type="file" accept=".pdf,.doc,.docx" required>  <!-- PDF or Word, up to ${cvMb} MB -->
  <!-- spam trap: keep hidden -->
  <input name="website" tabindex="-1" autocomplete="off" style="display:none">
  <button type="submit">Apply</button>
  <p id="job-result"></p>
</form>
<script>
document.getElementById('job-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = document.getElementById('job-result');
  // Send the FormData as it is (multipart/form-data); don't set a Content-Type header.
  const res = await fetch('${base}/applications', { method: 'POST', body: new FormData(e.target) });
  const data = await res.json();
  out.textContent = res.ok ? data.message : data.error; // data.fields: { name, phone, email, cv, job_id }
  if (res.ok) e.target.reset();
});
</script>`;

  const code = (text) => h('div', { style: 'position:relative' }, h('pre', { class: 'code' }, text), h('button', { class: 'btn btn-sm', style: 'position:absolute;top:8px;right:8px', onclick: () => copyText(text) }, icon('copy'), 'Copy'));

  root.append(
    h('div', { style: 'display:grid;gap:14px' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', 'Connection')),
        h('div', { class: 'card-body' },
          h('dl', { class: 'dl' },
            h('dt', 'API base URL'), h('dd', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap' }, h('code', { class: 'mono' }, base), ' ', h('button', { class: 'btn-icon', 'aria-label': 'Copy', onclick: () => copyText(base) }, icon('copy'))),
            h('dt', 'Allowed websites'), h('dd', origins.length ? origins.join(', ') : h('span', { style: 'color:var(--danger)' }, 'None yet — set ALLOWED_ORIGINS in the .env file so your website can call the API from the browser.')),
          ),
        ),
      ),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', 'Content endpoints (read-only)')),
        h('div', { class: 'card-body', style: 'padding-top:4px' },
          ep('GET', '/home', 'Everything a homepage needs: settings, ticker, notices, live & upcoming events, latest posts, featured photos & videos, plus site_images, site_text, calendar, open_jobs (how many job openings are open) and strength (as in /strength).'),
          ep('GET', '/settings', 'Website name, logo, contact details, social links, admissions open/closed.'),
          ep('GET', '/notices?category=&ticker=1', 'Currently visible notices (pinned & urgent first). ticker=1 for the scrolling ticker. category=PTA gives the notices for the PTA page.'),
          ep('GET', '/events?when=upcoming|live|past', 'Events with state (upcoming / live / past / cancelled), live stream embed links, and album + photo_count (published photos in the event’s Photo gallery album).'),
          ep('GET', '/posts?category=&q=', 'Published posts, newest first.'),
          ep('GET', '/posts/:slug', 'A single post with full HTML content.'),
          ep('GET', '/gallery?album=&featured=1', 'Published photos.'),
          ep('GET', '/gallery/albums', 'Albums with photo counts, cover image, first_at (when the first photo was added) and academic_year (the school year, June to May, e.g. "2025–26": set under Album details, or worked out from the event date, a linked event or calendar day, a year in the album’s name, or the first photo’s date). Plus event_title / event_date when an event or calendar day uses the album (event_date is the date set under Album details when there is one).'),
          ep('GET', '/videos?category=&featured=1', 'Videos with playable file URL or embed URL, and platform: youtube, instagram, facebook, vimeo, file (uploaded) or link.'),
          ep('GET', '/site-text', 'Words changed under Website text, as { items: { key: value } }. Also in /home as site_text. Keys come from the website’s site-content.json.'),
          ep('GET', '/calendar', 'The academic calendar saved under Academic calendar: { calendar: { year, events: [{ month, day, title, note, tag, album, photos }] } }, or null when the website keeps its own. Also in /home as calendar.'),
          ep('GET', '/site-images', 'Pictures and documents replaced under Website images and Website documents, as { key: url }. Also in /home as site_images.'),
          ep('GET', '/people?group=&prefix=', 'Faculty & PTA: { items: [{ id, name, role, group, qualification, subject, photo_url, bio, sort_order }] }, published only, ordered by group (A to Z), then order and name. group= one group (capitals don’t matter); prefix= groups starting with it, e.g. prefix=PTA for the PTA page. bio is plain text. Not paginated (500 at most).'),
          ep('GET', '/strength', 'Student strength: { strength: { year, updated_at, total, sections: [{ name, children, note, teachers }] } }, or null when none is saved. teachers = published Faculty & PTA people whose group has the section’s name; total = all the children. Also in /home as strength.'),
          ep('GET', '/jobs', 'Open job openings for the Careers page, newest first: { items: [{ id, slug, title, department, subject, employment_type, location, summary, description, requirements, salary, vacancies, closing_date, published_at }] }. description and requirements are HTML. An opening shows while it is open and until the end of its closing date (India time).'),
          ep('GET', '/jobs/:slug', 'One open job opening (404 once it is closed, a draft or past its closing date).'),
          ep('POST', '/enquiries', 'Submit an admission enquiry (student_name and phone are required). Limited to 5 per 10 minutes per visitor.'),
          ep('POST', '/applications', `Apply for a job (multipart/form-data): name and phone required; email, qualification, experience, message optional; job_id optional (empty = general application); the CV file in cv is required (PDF or Word, up to ${cvMb} MB). Errors: 422 { error, fields }. Limited to 5 per 10 minutes per visitor.`),
        ),
      ),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', 'Reading content')), h('div', { class: 'card-body' }, code(fetchSnippet))),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', 'Admission enquiry form')),
        h('div', { class: 'card-body' },
          h('p', { class: 'muted', style: 'margin:0 0 12px' }, 'Paste this into your website’s admissions page. Accepted fields: student_name, parent_name, phone, email, class_applying, date_of_birth (YYYY-MM-DD), previous_school, message, source.'),
          code(formSnippet),
        ),
      ),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', 'Job application form')),
        h('div', { class: 'card-body' },
          h('p', { class: 'muted', style: 'margin:0 0 12px' }, `For the Careers page. Put each opening’s id from /jobs in job_id. CVs are stored privately: only signed-in admins can download them, under Applications.`),
          code(careersSnippet),
        ),
      ),
    ),
  );
}

/* ------------------------------------------------------------------ modules */

/**
 * Modules: the parts of the panel (News, Media, Forms…), each of which can be switched off when
 * the school does not use it. Switching one off only tidies it out of this panel's menu: what
 * it holds is kept and stays on the website, and it comes back when switched on again.
 */
export async function modules(root, ctx) {
  const list = h('div', { class: 'module-list' }, spinner());
  root.append(
    pageHead('Modules', 'Your panel is built from modules. Switch off the ones you do not use to keep the menu short. Nothing is deleted, and the website keeps showing what a module holds.'),
    list,
  );
  let off;
  try {
    off = new Set((await api('/api/admin/modules')).off);
  } catch (e) {
    list.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load the modules', text: e.message }));
    return;
  }
  const fixed = [
    { label: 'Dashboard', icon: 'home', screens: ['What needs your attention today'] },
    { label: 'Pages', icon: 'layout', screens: ['All pages', 'All words', 'All pictures', 'Documents'] },
    { label: 'Settings', icon: 'sliders', screens: ['Website settings', 'Modules', 'Admins', 'My account'] },
  ];
  const card = (m, input) =>
    h(
      'div',
      { class: `card module-card${input && !input.checked ? ' is-off' : ''}` },
      h('span', { class: 'module-icon' }, icon(m.icon)),
      h('div', { class: 'module-text' }, h('strong', m.label), h('span', m.screens.join(' · '))),
      input ? h('label', { class: 'toggle' }, input, h('span', { class: 'track' }), h('span', { class: 'module-state' }, input.checked ? 'On' : 'Off')) : h('span', { class: 'badge' }, 'Always on'),
    );
  const draw = () =>
    list.replaceChildren(
      ...fixed.map((m) => card(m)),
      ...ctx.optionalModules.map((m) => {
        const input = h('input', { type: 'checkbox', checked: !off.has(m.id), 'aria-label': m.label });
        input.addEventListener('change', async () => {
          const next = new Set(off);
          if (input.checked) next.delete(m.id);
          else next.add(m.id);
          try {
            const r = await api('/api/admin/modules', { method: 'PUT', body: { off: [...next] } });
            toast(input.checked ? `${m.label} is switched on` : `${m.label} is switched off`);
            ctx.setModulesOff(r.off); // draws the menu and this page again
          } catch (e) {
            input.checked = !input.checked;
            toast(e.message, 'error');
          }
        });
        return card(m, input);
      }),
    );
  draw();
}
