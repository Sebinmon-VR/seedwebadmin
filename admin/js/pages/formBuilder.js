import { h, icon, badge, fmt, toast, drawer, confirmDialog, spinner, emptyState, pager, setLoading, debounce } from '../ui.js';
import { api, qs } from '../api.js';
import { resourcePage, pageHead } from '../resource.js';

/**
 * Forms: build a form (a list of questions) and put it on a page of the website.
 *  #/forms        every form; the editor has a question builder
 *  #/submissions  what visitors sent, for all forms or one (?form_id=)
 * Forms are saved through /api/admin/forms, answers are read from /api/admin/submissions.
 */

const TYPES = [
  { value: 'text', label: 'Short answer' },
  { value: 'textarea', label: 'Long answer' },
  { value: 'phone', label: 'Phone number' },
  { value: 'email', label: 'Email address' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'select', label: 'Choose one (drop-down list)' },
  { value: 'radio', label: 'Choose one (buttons)' },
  { value: 'checkboxes', label: 'Choose several (tick boxes)' },
  { value: 'checkbox', label: 'One tick box (e.g. “I agree”)' },
];
const CHOICE = new Set(['select', 'radio', 'checkboxes']);
const STARTER = [
  { type: 'text', label: 'Your name', required: true },
  { type: 'phone', label: 'Phone number', required: true },
  { type: 'textarea', label: 'Message', required: false },
];

/** The question builder: a control for buildForm ({ el, get, append }). */
function questionsControl(f, value) {
  const list = (Array.isArray(value) && value.length ? value : STARTER).map((q) => ({ ...q, options: Array.isArray(q.options) ? q.options.join('\n') : q.options || '' }));
  const host = h('div', { class: 'qb' });

  const row = (q, i) => {
    const label = h('input', { class: 'input', placeholder: 'Question, e.g. Your name', value: q.label || '', 'aria-label': `Question ${i + 1}` });
    label.addEventListener('input', () => (q.label = label.value));
    const type = h('select', { class: 'select', 'aria-label': 'Kind of answer' }, TYPES.map((t) => h('option', { value: t.value }, t.label)));
    type.value = q.type || 'text';
    type.addEventListener('change', () => {
      q.type = type.value;
      render();
    });
    const req = h('input', { type: 'checkbox', checked: !!q.required });
    req.addEventListener('change', () => (q.required = req.checked));
    const options = h('textarea', { class: 'textarea', rows: 3, placeholder: 'One choice per line', value: q.options || '', 'aria-label': 'Choices' });
    options.addEventListener('input', () => (q.options = options.value));
    const help = h('input', { class: 'input', placeholder: 'Small note under the question (optional)', value: q.help || '', 'aria-label': 'Note under the question' });
    help.addEventListener('input', () => (q.help = help.value));
    const move = (by) => () => {
      const j = i + by;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      render();
    };
    return h(
      'div',
      { class: 'qb-row' },
      h('div', { class: 'qb-num' }, i + 1),
      h(
        'div',
        { class: 'qb-main' },
        h('div', { class: 'qb-line' }, label, type),
        CHOICE.has(q.type) && options,
        help,
        h('label', { class: 'toggle qb-req' }, req, h('span', { class: 'track' }), h('span', 'Visitors must answer this')),
      ),
      h(
        'div',
        { class: 'qb-acts' },
        h('button', { type: 'button', class: 'btn-icon', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, onclick: move(-1) }, icon('chevronUp')),
        h('button', { type: 'button', class: 'btn-icon', title: 'Move down', 'aria-label': 'Move down', disabled: i === list.length - 1, onclick: move(1) }, icon('chevronDown')),
        h('button', {
          type: 'button',
          class: 'btn-icon danger',
          title: 'Remove this question',
          'aria-label': 'Remove this question',
          disabled: list.length === 1,
          onclick: () => {
            list.splice(i, 1);
            render();
          },
        }, icon('trash')),
      ),
    );
  };

  function render() {
    host.replaceChildren(
      ...list.map(row),
      h('button', {
        type: 'button',
        class: 'btn qb-add',
        onclick: () => {
          list.push({ type: 'text', label: '', required: false, options: '' });
          render();
          host.querySelectorAll('.qb-row input.input')[(list.length - 1) * 2]?.focus();
        },
      }, icon('plus'), 'Add a question'),
    );
  }
  render();

  const get = () =>
    JSON.stringify(
      list.map((q) => ({ id: q.id, type: q.type || 'text', label: (q.label || '').trim(), required: !!q.required, help: (q.help || '').trim(), options: CHOICE.has(q.type) ? q.options || '' : undefined })),
    );
  return { el: host, get, append: (fd) => fd.set(f.name, get()) };
}

const STATUS_OPTIONS = [
  { value: 'published', label: 'Ready: the website can show it' },
  { value: 'draft', label: 'Hidden: not shown anywhere' },
];

export const forms = resourcePage({
  title: 'Forms',
  description: 'Build a form with your own questions, then put it on a page. Answers arrive under Submissions.',
  endpoint: '/api/admin/forms',
  singular: 'form',
  plural: 'forms',
  emptyIcon: 'form',
  emptyText: 'Make a form for campus visits, feedback, event registration or anything else. Then choose it on a page under Pages.',
  searchPlaceholder: 'Search forms…',
  wide: true,
  defaults: { status: 'published', submit_label: 'Send' },
  titleOf: (r) => r.name,
  deleteMessage: (r) =>
    `“${r.name}” will be removed from the website${r.pages?.length ? ` (it is on ${r.pages.length === 1 ? `the page “${r.pages[0].title}”` : `${r.pages.length} pages`})` : ''}. ${r.submissions ? `The ${r.submissions} submission${r.submissions === 1 ? '' : 's'} already received stay under Submissions.` : ''}`,
  filters: [{ name: 'status', placeholder: 'All statuses', options: [{ value: 'published', label: 'Ready' }, { value: 'draft', label: 'Hidden' }] }],
  columns: [
    {
      label: 'Form',
      render: (r) =>
        h(
          'div',
          { style: 'min-width:200px' },
          h('div', { class: 'cell-title' }, r.name),
          h('div', { class: 'cell-sub' }, `${r.fields.length} question${r.fields.length === 1 ? '' : 's'}`, r.pages.length ? ` · on ${r.pages.map((p) => p.title).join(', ')}` : ' · not on a page yet'),
        ),
    },
    {
      label: 'Submissions',
      render: (r) =>
        h(
          'a',
          { href: `#/submissions?form_id=${r.id}`, onclick: (e) => e.stopPropagation(), class: 'nowrap' },
          `${r.submissions} received`,
          r.submissions_new ? h('span', { style: 'margin-left:8px' }, badge(`${r.submissions_new} new`, 'green')) : null,
        ),
    },
    { label: 'Status', class: 'hide-sm', render: (r) => (r.status === 'published' ? badge('Ready', 'green') : badge('Hidden')) },
    { label: 'Updated', class: 'hide-sm nowrap muted', render: (r) => fmt.relative(r.updated_at) },
  ],
  fields: [
    { name: 'name', label: 'Name of the form', required: true, placeholder: 'e.g. Book a campus visit', help: 'Shown as the heading above the form.' },
    { name: 'status', label: 'Status', type: 'select', options: STATUS_OPTIONS },
    { name: 'description', label: 'Introduction (optional)', type: 'textarea', rows: 2, span: 2, placeholder: 'A line or two shown above the questions' },
    { type: 'section', label: 'Questions' },
    { name: 'fields', type: 'custom', span: 2, make: questionsControl },
    { type: 'section', label: 'After the questions' },
    { name: 'submit_label', label: 'Words on the button', placeholder: 'Send' },
    { name: 'success_message', label: 'Thank-you message', type: 'textarea', rows: 2, placeholder: 'Thank you! Your message has reached the school office.', help: 'Shown after a visitor sends the form.' },
    { name: 'slug', label: 'Short name', advanced: true, placeholder: 'made from the name', help: 'Used in the form’s address. Leave it empty.' },
  ],
});

/* ------------------------------------------------------------------ submissions */

export const SUBMISSION_STATUSES = [
  { value: 'new', label: 'New', tone: 'green' },
  { value: 'seen', label: 'Seen', tone: 'blue' },
  { value: 'done', label: 'Done', tone: '' },
];
const statusBadge = (s) => {
  const st = SUBMISSION_STATUSES.find((x) => x.value === s);
  return badge(st ? st.label : s, st?.tone);
};
const digits = (p) => String(p || '').replace(/[^\d+]/g, '');
const changed = () => window.dispatchEvent(new Event('submissions:changed'));

export function submissions(root, ctx) {
  const state = { page: 1, q: '', status: ctx.query.status || '', form_id: ctx.query.form_id || '', from: '', to: '' };
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const listHost = h('div');
  const pagerHost = h('div');

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search the answers…' });
  search.addEventListener('input', debounce(() => ((state.q = search.value.trim()), (state.page = 1), load()), 300));
  const formSelect = h('select', { class: 'select', 'aria-label': 'Form' }, h('option', { value: '' }, 'All forms'));
  formSelect.addEventListener('change', () => {
    state.form_id = formSelect.value;
    state.page = 1;
    ctx.replaceQuery?.({ form_id: state.form_id });
    loadTabs();
    load();
  });
  api('/api/admin/forms/choices').then(
    ({ items }) => {
      formSelect.append(...items.map((f) => h('option', { value: f.id }, f.name)));
      formSelect.value = state.form_id;
    },
    () => {},
  );
  const from = h('input', { class: 'input', type: 'date', style: 'width:auto', 'aria-label': 'From date' });
  const to = h('input', { class: 'input', type: 'date', style: 'width:auto', 'aria-label': 'To date' });
  for (const [el, key] of [[from, 'from'], [to, 'to']]) el.addEventListener('change', () => ((state[key] = el.value), (state.page = 1), load()));

  const exportBtn = h('a', { class: 'btn', href: '#', download: '' }, icon('download'), 'Export to Excel (CSV)');
  const updateExport = () => (exportBtn.href = `/api/admin/submissions/export.csv${qs({ status: state.status, q: state.q, form_id: state.form_id, from: state.from, to: state.to })}`);

  root.append(
    pageHead('Submissions', 'Everything visitors sent through your forms. Open one to read it, call back and add notes.', exportBtn, h('a', { class: 'btn btn-primary', href: '#/forms' }, icon('form'), 'Manage forms')),
    h('div', { class: 'card' }, tabs, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search'), search), formSelect, h('span', { class: 'muted' }, 'From'), from, h('span', { class: 'muted' }, 'to'), to), listHost, pagerHost),
  );

  async function loadTabs() {
    try {
      const s = await api(`/api/admin/submissions/stats${qs({ form_id: state.form_id })}`);
      const tab = (value, label, n) =>
        h('button', { role: 'tab', class: state.status === value ? 'active' : '', 'aria-selected': String(state.status === value), onclick: () => ((state.status = value), (state.page = 1), loadTabs(), load()) }, label, h('span', { class: 'n' }, n));
      tabs.replaceChildren(tab('', 'All', s.total), ...SUBMISSION_STATUSES.map((st) => tab(st.value, st.label, s[st.value])));
    } catch {
      /* tabs are optional */
    }
  }

  function render(items) {
    if (!items.length) {
      const filtered = state.q || state.status || state.form_id || state.from || state.to;
      listHost.replaceChildren(
        emptyState({
          iconName: 'inbox',
          title: filtered ? 'Nothing matches' : 'No submissions yet',
          text: filtered ? 'Try clearing the filters.' : 'When a visitor fills in one of your forms on the website, it appears here.',
          action: !filtered && h('a', { class: 'btn btn-primary', href: '#/forms' }, icon('form'), 'Go to Forms'),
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
          h('thead', h('tr', h('th', 'From'), h('th', { class: 'hide-sm' }, 'Form'), h('th', { class: 'hide-sm' }, 'Received'), h('th', 'Status'))),
          h(
            'tbody',
            items.map((r) => {
              const [first, ...rest] = r.data.filter((d) => d.value).map((d) => d.value.replace(/\s+/g, ' '));
              return h(
                'tr',
                { class: 'clickable', onclick: () => openDetail(r.id) },
                h(
                  'td',
                  h('div', { class: 'cell-title' }, r.status === 'new' ? h('span', { class: 'dot-new' }) : null, first || '(empty)'),
                  h('div', { class: 'cell-sub truncate', style: 'max-width:440px' }, rest.slice(0, 3).join(' · ')),
                ),
                h('td', { class: 'hide-sm' }, r.form_name),
                h('td', { class: 'hide-sm nowrap', title: fmt.dateTime(r.created_at) }, fmt.relative(r.created_at)),
                h('td', statusBadge(r.status)),
              );
            }),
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
      const data = await api(`/api/admin/submissions${qs({ ...state, limit: 25 })}`);
      if (my !== seq) return;
      render(data.items);
      pagerHost.replaceChildren(pager({ ...data, onPage: (p) => ((state.page = p), load()) }));
    } catch (e) {
      listHost.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load the submissions', text: e.message }));
    }
  }
  const refresh = () => {
    loadTabs();
    load();
    changed();
  };

  async function openDetail(id) {
    let r;
    try {
      r = await api(`/api/admin/submissions/${id}`);
      // reading a new one marks it as seen
      if (r.status === 'new') r = await api(`/api/admin/submissions/${id}`, { method: 'PATCH', body: { status: 'seen' } });
    } catch (e) {
      return toast(e.message, 'error');
    }
    const d = drawer({ title: r.form_name, onClose: refresh });
    const phone = digits(r.data.find((x) => x.type === 'phone' && x.value)?.value);
    const wa = phone.replace(/^\+/, '');
    const email = r.data.find((x) => x.type === 'email' && x.value)?.value;
    const notes = h('textarea', { class: 'textarea', rows: 4, placeholder: 'What you did about it, when you called back…', value: r.notes || '' });
    const status = h('select', { class: 'select' }, SUBMISSION_STATUSES.map((s) => h('option', { value: s.value }, s.label)));
    status.value = r.status;

    d.body.append(
      h('div', { style: 'display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap' }, h('span', { class: 'muted' }, `Received ${fmt.dateTime(r.created_at)}`), r.page && badge(`from ${r.page}`)),
      (phone || email) &&
        h(
          'div',
          { class: 'contact-actions' },
          phone && h('a', { class: 'btn btn-sm', href: `tel:${phone}` }, icon('phone'), 'Call'),
          wa.length >= 10 && h('a', { class: 'btn btn-sm', href: `https://wa.me/${wa}`, target: '_blank', rel: 'noopener' }, icon('chat'), 'WhatsApp'),
          email && h('a', { class: 'btn btn-sm', href: `mailto:${email}` }, icon('mail'), 'Email'),
        ),
      h(
        'dl',
        { class: 'dl answers' },
        r.data.map((x) => [h('dt', x.label), h('dd', x.value ? (x.type === 'date' ? fmt.date(`${x.value}T00:00:00`) : x.value) : h('span', { class: 'faint' }, '—'))]),
      ),
      h('div', { class: 'form-section', style: 'margin:22px 0 14px' }, 'Follow-up'),
      h('div', { class: 'field', style: 'margin-bottom:14px' }, h('label', 'Status'), status),
      h('div', { class: 'field' }, h('label', 'Internal notes'), notes, h('div', { class: 'help' }, 'Only visible to admins.')),
    );

    const save = h('button', { class: 'btn btn-primary' }, icon('check'), 'Save');
    save.addEventListener('click', async () => {
      setLoading(save, true);
      try {
        await api(`/api/admin/submissions/${r.id}`, { method: 'PATCH', body: { notes: notes.value, status: status.value } });
        toast('Saved');
        d.close();
      } catch (e) {
        toast(e.message, 'error');
        setLoading(save, false);
      }
    });
    const delBtn = h('button', { class: 'btn btn-ghost', style: 'color:var(--danger)' }, icon('trash'), 'Delete');
    delBtn.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Delete this submission?', message: 'It will be permanently deleted.' }))) return;
      try {
        await api(`/api/admin/submissions/${r.id}`, { method: 'DELETE' });
        toast('Submission deleted');
        d.close();
      } catch (e) {
        toast(e.message, 'error');
      }
    });
    d.foot.append(h('div', { class: 'left' }, delBtn), h('button', { class: 'btn', onclick: () => d.close() }, 'Close'), save);
  }

  loadTabs();
  load();
  if (ctx.query.id) openDetail(ctx.query.id);
}
