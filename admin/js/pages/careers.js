import { h, icon, badge, fmt, toast, drawer, confirmDialog, spinner, emptyState, pager, setLoading, debounce } from '../ui.js';
import { api, qs } from '../api.js';
import { resourcePage, pageHead } from '../resource.js';

/* ------------------------------------------------------------------ job openings */

export const JOB_TYPES = [
  { value: 'full-time', label: 'Full-time' },
  { value: 'part-time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'visiting', label: 'Visiting' },
  { value: 'internship', label: 'Internship' },
];
const typeLabel = (v) => JOB_TYPES.find((t) => t.value === v)?.label || v || '—';

/** state comes from the server: open | expired (published, closing date passed) | draft | closed */
const JOB_STATES = { open: ['Open', 'green'], expired: ['Expired', 'amber'], draft: ['Draft', ''], closed: ['Closed', 'red'] };
export const jobStateBadge = (s) => badge(...(JOB_STATES[s] || [s, '']));

const SCHOOL_LOCATION = 'SEED Global School, Maranchery, Ponnani';
/** A YYYY-MM-DD date shown in the admin's locale (read as a local day, not UTC midnight). */
const day = (d) => fmt.date(`${d}T00:00:00`);

export const jobs = resourcePage({
  title: 'Job openings',
  description: 'Vacancies shown on the website’s Careers page. Candidates apply there with their CV.',
  endpoint: '/api/admin/jobs',
  singular: 'job opening',
  plural: 'job openings',
  emptyIcon: 'briefcase',
  emptyText: 'Add a vacancy and it appears on the website’s Careers page with an application form.',
  searchPlaceholder: 'Search openings…',
  wide: true,
  defaults: { status: 'published', employment_type: 'full-time', location: SCHOOL_LOCATION },
  filters: [
    {
      name: 'state',
      placeholder: 'All statuses',
      options: [
        { value: 'open', label: 'Open' },
        { value: 'expired', label: 'Expired' },
        { value: 'draft', label: 'Draft' },
        { value: 'closed', label: 'Closed' },
      ],
    },
    { name: 'employment_type', placeholder: 'All types', options: JOB_TYPES },
  ],
  columns: [
    {
      label: 'Opening',
      render: (r) =>
        h('div', { style: 'min-width:200px' }, h('div', { class: 'cell-title' }, r.title), h('div', { class: 'cell-sub' }, [r.department, r.subject].filter(Boolean).join(' · ') || r.location || '—')),
    },
    { label: 'Type', class: 'hide-sm nowrap', render: (r) => typeLabel(r.employment_type) },
    { label: 'Status', render: (r) => jobStateBadge(r.state) },
    {
      label: 'Applications',
      class: 'hide-sm nowrap',
      render: (r) =>
        h(
          'a',
          { href: `#/applications?job=${r.id}`, title: `Applications for ${r.title}`, onclick: (e) => e.stopPropagation() },
          String(r.applications_count),
          r.applications_new ? h('span', { class: 'muted', style: 'font-weight:400' }, ` · ${r.applications_new} new`) : null,
        ),
    },
    {
      label: 'Closes',
      class: 'hide-sm nowrap',
      render: (r) => (r.closing_date ? h('span', { class: r.state === 'expired' ? 'muted' : '' }, day(r.closing_date)) : h('span', { class: 'faint' }, 'No closing date')),
    },
  ],
  rowActions: (r) => h('a', { class: 'btn btn-sm', href: `#/applications?job=${r.id}`, title: `Applications for ${r.title}` }, icon('fileUser'), 'View applications'),
  deleteMessage: (r) =>
    `"${r.title}" will be removed from the website. ${r.applications_count ? `Its ${r.applications_count} application${r.applications_count === 1 ? ' is' : 's are'} kept under Applications.` : ''}`.trim(),
  fields: [
    { name: 'title', label: 'Job title', required: true, span: 2, placeholder: 'e.g. Primary Teacher – English' },
    { name: 'department', label: 'Department', datalist: 'jobs/department', placeholder: 'e.g. Primary, Pre-Primary, Administration' },
    { name: 'subject', label: 'Subject', datalist: 'jobs/subject', placeholder: 'e.g. English (optional)' },
    { name: 'employment_type', label: 'Employment type', type: 'select', options: JOB_TYPES },
    { name: 'location', label: 'Location', placeholder: SCHOOL_LOCATION },
    { name: 'summary', label: 'Summary', type: 'textarea', rows: 2, span: 2, placeholder: 'One or two lines about the role', help: 'Shown on the job card. Up to 300 characters.' },
    { name: 'description', label: 'Description', type: 'richtext', placeholder: 'About the role: responsibilities, classes, timings…' },
    { name: 'requirements', label: 'Requirements', type: 'richtext', placeholder: 'Qualifications, experience and skills you are looking for…' },
    { name: 'salary', label: 'Salary', placeholder: 'e.g. As per norms', help: 'Optional. Shown as you write it.' },
    { name: 'vacancies', label: 'Vacancies', type: 'number', placeholder: 'e.g. 2', help: 'Optional. Number of posts.' },
    { name: 'closing_date', label: 'Closing date', type: 'date', help: 'Last day to apply. The opening leaves the website after this day. Leave empty to keep it open.' },
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      options: [
        { value: 'published', label: 'Open: shown on the website' },
        { value: 'draft', label: 'Draft: not shown yet' },
        { value: 'closed', label: 'Closed: hidden, no more applications' },
      ],
    },
  ],
});

/* ------------------------------------------------------------------ applications */

export const APPLICATION_STATUSES = [
  { value: 'new', label: 'New', tone: 'green' },
  { value: 'shortlisted', label: 'Shortlisted', tone: 'blue' },
  { value: 'interview', label: 'Interview', tone: 'purple' },
  { value: 'hired', label: 'Hired', tone: 'amber' },
  { value: 'rejected', label: 'Rejected', tone: '' },
];
export const applicationBadge = (s) => {
  const st = APPLICATION_STATUSES.find((x) => x.value === s);
  return badge(st ? st.label : s, st?.tone);
};

/** Strip everything but digits for tel:/WhatsApp links. */
const digits = (p) => String(p || '').replace(/[^\d+]/g, '');
const GENERAL = 'General application';

export function applications(root, ctx) {
  const state = { page: 1, q: '', status: ctx.query.status || '', job: ctx.query.job || '' };
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const listHost = h('div');
  const pagerHost = h('div');

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search name, phone, email, opening…' });
  search.addEventListener('input', debounce(() => ((state.q = search.value.trim()), (state.page = 1), load()), 300));
  const jobSelect = h('select', { class: 'select', 'aria-label': 'Opening' }, h('option', { value: '' }, 'All openings'));
  jobSelect.addEventListener('change', () => {
    state.job = jobSelect.value;
    state.page = 1;
    remember();
    loadTabs();
    load();
  });

  const exportBtn = h('a', { class: 'btn', href: '#', download: '' }, icon('download'), 'Export CSV');
  const updateExport = () => (exportBtn.href = `/api/admin/applications/export.csv${qs({ status: state.status, job: state.job, q: state.q })}`);

  root.append(
    pageHead('Job applications', 'Applications sent from the website’s Careers page, each with the candidate’s CV.', exportBtn),
    h('div', { class: 'card' }, tabs, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search'), search), jobSelect), listHost, pagerHost),
  );

  /** Keep the opening and status in the address, so a reload or a shared link shows the same list. */
  const remember = () => ctx.replaceQuery?.({ job: state.job, status: state.status });

  async function loadJobs() {
    try {
      const { items, general } = await api('/api/admin/applications/jobs');
      const opt = (value, label) => h('option', { value }, label);
      const known = new Set(['', 'none', ...items.map((j) => String(j.id))]);
      const options = [
        opt('', 'All openings'),
        ...items.map((j) => opt(String(j.id), `${j.title}${j.state === 'open' ? '' : ` (${JOB_STATES[j.state]?.[0].toLowerCase() || j.state})`} · ${j.count}`)),
        opt('none', `General applications · ${general.count}`),
        // an opening that has since been deleted (its applications now count as general ones)
        !known.has(state.job) && opt(state.job, 'Removed opening'),
      ];
      jobSelect.replaceChildren(...options.filter(Boolean));
      jobSelect.value = state.job;
    } catch {
      /* the filter is optional */
    }
  }

  async function loadTabs() {
    try {
      const s = await api(`/api/admin/applications/stats${qs({ job: state.job })}`);
      const tab = (value, label, n) =>
        h(
          'button',
          {
            role: 'tab',
            class: state.status === value ? 'active' : '',
            'aria-selected': String(state.status === value),
            onclick: () => ((state.status = value), (state.page = 1), remember(), loadTabs(), load()),
          },
          label,
          h('span', { class: 'n' }, n),
        );
      tabs.replaceChildren(tab('', 'All', s.total), ...APPLICATION_STATUSES.map((st) => tab(st.value, st.label, s[st.value])));
    } catch {
      /* tabs are optional */
    }
  }

  function render(items) {
    if (!items.length) {
      const filtered = state.q || state.status || state.job;
      listHost.replaceChildren(
        emptyState({
          iconName: 'fileUser',
          title: filtered ? 'No applications match' : 'No applications yet',
          text: filtered ? 'Try clearing the filters.' : 'When candidates apply on the website’s Careers page, their applications and CVs appear here.',
        }),
      );
      return;
    }
    listHost.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'table' },
          h('thead', h('tr', h('th', 'Applicant'), h('th', { class: 'hide-sm' }, 'Qualification'), h('th', 'Contact'), h('th', { class: 'hide-sm' }, 'Received'), h('th', 'Status'))),
          h(
            'tbody',
            items.map((r) =>
              h(
                'tr',
                { class: 'clickable', onclick: () => openDetail(r.id) },
                h(
                  'td',
                  h('div', { class: 'cell-title' }, r.status === 'new' ? h('span', { class: 'new-dot', title: 'New' }) : null, r.name),
                  h('div', { class: 'cell-sub' }, r.job_title),
                ),
                h('td', { class: 'hide-sm' }, r.qualification || h('span', { class: 'faint' }, '—'), r.experience && h('div', { class: 'cell-sub' }, r.experience)),
                h('td', h('div', { class: 'nowrap' }, r.phone), r.email && h('div', { class: 'cell-sub' }, r.email)),
                h('td', { class: 'hide-sm nowrap', title: fmt.dateTime(r.created_at) }, fmt.relative(r.created_at)),
                h('td', applicationBadge(r.status)),
              ),
            ),
          ),
        ),
      ),
    );
  }

  let seq = 0;
  async function load() {
    const my = ++seq;
    updateExport();
    listHost.childElementCount || listHost.replaceChildren(spinner());
    try {
      const data = await api(`/api/admin/applications${qs({ ...state, limit: 25 })}`);
      if (my !== seq) return;
      if (!data.items.length && state.page > 1) {
        state.page--;
        return load();
      }
      render(data.items);
      pagerHost.replaceChildren(pager({ ...data, onPage: (p) => ((state.page = p), load()) }));
    } catch (e) {
      listHost.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load applications', text: e.message }));
    }
  }

  const changed = () => {
    loadTabs();
    load();
    loadJobs();
    window.dispatchEvent(new Event('applications:changed'));
  };

  async function openDetail(id) {
    let r;
    try {
      r = await api(`/api/admin/applications/${id}`);
    } catch (e) {
      return toast(e.message, 'error');
    }
    const notes = h('textarea', { class: 'textarea', rows: 5, placeholder: 'Interview date, call outcomes, who reviewed the CV…', value: r.notes || '' });
    let savedNotes = r.notes || '';
    const unsaved = () => notes.value.trim() !== savedNotes.trim();
    const okToDrop = () => !unsaved() || confirm('Your notes for this applicant are not saved. Close without saving?');

    const d = drawer({
      title: r.name,
      onClose: () => {
        ctx.setLeaveGuard?.(null);
        load();
      },
    });
    d.layer.canClose = okToDrop;
    // Leaving the page (menu, back button) asks too, and then closes the drawer with it.
    ctx.setLeaveGuard?.(okToDrop);
    ctx.onLeave?.(() => d.close());

    const phone = digits(r.phone);
    const wa = phone.replace(/^\+/, '');
    const subject = r.job_title && r.job_title !== GENERAL ? `Your application for ${r.job_title}` : 'Your job application';
    const badgeHolder = h('span', applicationBadge(r.status));

    const statusSel = h('select', { class: 'select', style: 'max-width:240px', 'aria-label': 'Status' }, APPLICATION_STATUSES.map((st) => h('option', { value: st.value }, st.label)));
    statusSel.value = r.status;
    statusSel.addEventListener('change', async () => {
      try {
        const u = await api(`/api/admin/applications/${r.id}`, { method: 'PATCH', body: { status: statusSel.value } });
        r.status = u.status;
        badgeHolder.replaceChildren(applicationBadge(u.status));
        toast(`Marked as ${APPLICATION_STATUSES.find((x) => x.value === u.status).label.toLowerCase()}`);
        loadTabs();
        window.dispatchEvent(new Event('applications:changed'));
      } catch (e) {
        statusSel.value = r.status;
        toast(e.message, 'error');
      }
    });

    const ext = (r.cv_name || '').split('.').pop().toUpperCase();
    const cvBox = r.has_cv
      ? h(
          'div',
          { class: 'cv-file' },
          h('span', { class: 'cv-icon' }, icon('file')),
          h('div', { class: 'cv-meta' }, h('div', { class: 'cell-title truncate' }, r.cv_name || 'CV'), h('div', { class: 'cell-sub' }, [['PDF', 'DOC', 'DOCX'].includes(ext) && ext, fmt.bytes(r.cv_size)].filter(Boolean).join(' · '))),
          // Same-origin link: the session cookie goes with it, and the server sends it as a download.
          h('a', { class: 'btn btn-primary btn-sm', href: r.cv_url, download: r.cv_name || '' }, icon('download'), 'Download CV'),
        )
      : h('div', { class: 'callout muted', style: 'margin-bottom:18px' }, 'No CV attached.');

    const opening =
      r.job_id && r.job_state && r.job_state !== 'open'
        ? [r.job_title, ' ', jobStateBadge(r.job_state)]
        : !r.job_id && r.job_title !== GENERAL
          ? [r.job_title, h('span', { class: 'muted', style: 'font-weight:400' }, ' (opening removed)')]
          : r.job_title;
    const row = (label, value) => (value ? [h('dt', label), h('dd', value)] : null);

    d.body.append(
      h('div', { style: 'display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap' }, badgeHolder, h('span', { class: 'muted' }, `Received ${fmt.dateTime(r.created_at)}`)),
      h(
        'div',
        { class: 'contact-actions' },
        h('a', { class: 'btn btn-sm', href: `tel:${phone}` }, icon('phone'), 'Call'),
        wa.length >= 10 && h('a', { class: 'btn btn-sm', href: `https://wa.me/${wa}`, target: '_blank', rel: 'noopener' }, icon('chat'), 'WhatsApp'),
        r.email && h('a', { class: 'btn btn-sm', href: `mailto:${r.email}?subject=${encodeURIComponent(subject)}` }, icon('mail'), 'Email'),
      ),
      cvBox,
      h(
        'dl',
        { class: 'dl' },
        row('Applied for', opening),
        row('Name', r.name),
        row('Phone', r.phone),
        row('Email', r.email),
        row('Qualification', r.qualification),
        row('Experience', r.experience),
      ),
      r.message && h('div', { style: 'margin-top:18px' }, h('div', { class: 'field-label', style: 'margin-bottom:6px' }, 'Message'), h('div', { class: 'callout' }, r.message)),
      h('div', { class: 'form-section', style: 'margin:22px 0 14px' }, 'Follow-up'),
      h('div', { class: 'field', style: 'margin-bottom:14px' }, h('label', 'Status'), statusSel),
      h('div', { class: 'field' }, h('label', 'Internal notes'), notes, h('div', { class: 'help' }, 'Only visible to admins.')),
    );

    const save = h('button', { class: 'btn btn-primary' }, icon('check'), 'Save notes');
    save.addEventListener('click', async () => {
      setLoading(save, true);
      try {
        const u = await api(`/api/admin/applications/${r.id}`, { method: 'PATCH', body: { notes: notes.value } });
        savedNotes = u.notes || '';
        toast('Notes saved');
      } catch (e) {
        toast(e.message, 'error');
      }
      setLoading(save, false);
    });
    const delBtn = h('button', { class: 'btn btn-ghost', style: 'color:var(--danger)' }, icon('trash'), 'Delete');
    delBtn.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Delete this application?', message: `The application from ${r.name}${r.has_cv ? ' and their CV' : ''} will be permanently deleted.` }))) return;
      try {
        await api(`/api/admin/applications/${r.id}`, { method: 'DELETE' });
        toast('Application deleted');
        savedNotes = notes.value; // nothing left to save
        d.close();
        changed();
      } catch (e) {
        toast(e.message, 'error');
      }
    });
    d.foot.append(h('div', { class: 'left' }, delBtn), h('button', { class: 'btn', onclick: () => d.layer.canClose() && d.close() }, 'Close'), save);
  }

  loadJobs();
  loadTabs();
  load();
  if (ctx.query.id) openDetail(ctx.query.id);
}
