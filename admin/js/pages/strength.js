import { h, icon, toast, confirmDialog, spinner, emptyState, setLoading, fmt } from '../ui.js';
import { api } from '../api.js';
import { pageHead } from '../resource.js';

/**
 * Student strength: how many children study in each section. The website shows the numbers with
 * each section's teachers (the published people under Faculty & PTA in the group of the same name).
 */

const SUGGESTED = ['Montessori', 'Pre-Primary', 'Primary', 'Upper Primary'];
const MAX_SECTIONS = 20;

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** The number typed, or null when it isn't a whole number from 0 to 100000. */
const count = (v) => {
  const s = String(v ?? '').trim();
  return /^\d{1,6}$/.test(s) && Number(s) <= 100000 ? Number(s) : null;
};

export function strength(root, ctx) {
  let data = null; // GET /api/admin/strength
  let st = null; // { year, sections: [{ _id, name, children, note }] }
  let savedSnapshot = '';
  let errors = {}; // 'year', 'sections' or `${_id}.${field}` -> message
  let groups = new Map(); // lower-case Faculty & PTA group -> { name, teachers }
  let uid = 0;

  const saveBtn = h('button', { class: 'btn btn-primary', onclick: () => save() }, icon('check'), 'Save');
  const clearBtn = h('button', { class: 'btn', hidden: true, onclick: () => clearAll() }, icon('trash'), 'Clear');
  const host = h('div', spinner());
  const barText = h('strong');
  const barSave = h('button', { class: 'btn btn-primary', onclick: () => save() }, icon('check'), 'Save');
  const saveBar = h(
    'div',
    { class: 'savebar', hidden: true, role: 'region', 'aria-label': 'Unsaved changes' },
    icon('edit'),
    barText,
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn btn-ghost', onclick: () => discard() }, 'Discard'),
    barSave,
  );
  const groupList = h('datalist', { id: 'str-groups' });

  root.append(
    pageHead('Student strength', 'How many children study in each section. The website shows the numbers with the teachers of each section.', clearBtn, saveBtn),
    host,
    saveBar,
    groupList,
  );

  /* ---------------------------------------------------------- unsaved work */
  const plain = () => ({
    year: st.year.trim(),
    sections: st.sections.map(({ name, children, note }) => ({ name: name.trim(), children: String(children).trim(), note: note.trim() })),
  });
  const snapshot = () => JSON.stringify(plain());
  const isDirty = () => !!st && snapshot() !== savedSnapshot;
  const updateBar = () => {
    saveBar.hidden = !isDirty();
    barText.textContent = data?.strength ? 'Unsaved changes to student strength' : 'Not saved yet: the website doesn’t show these numbers';
  };
  const onUnload = (e) => {
    if (!isDirty()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', onUnload);
  ctx.onLeave?.(() => window.removeEventListener('beforeunload', onUnload));
  ctx.setLeaveGuard?.(() => !isDirty() || confirm('Student strength has unsaved changes. Leave without saving?'));

  /* ---------------------------------------------------------- data */
  const row = (name = '', children = '', note = '') => ({ _id: ++uid, name, children: String(children ?? ''), note: note || '' });
  const fromSaved = (s) =>
    s
      ? { year: s.year || '', sections: s.sections.map((x) => row(x.name, x.children, x.note)) }
      : { year: '', sections: SUGGESTED.map((name) => row(name)) }; // a starting point, numbers left blank

  async function load() {
    host.replaceChildren(spinner());
    try {
      data = await api('/api/admin/strength');
    } catch (e) {
      host.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load student strength', text: e.message }));
      return;
    }
    groups = new Map();
    for (const g of data.groups || []) {
      const key = g.name.toLowerCase();
      groups.set(key, { name: groups.get(key)?.name || g.name, teachers: (groups.get(key)?.teachers || 0) + g.teachers });
    }
    const names = [...new Set([...SUGGESTED, ...(data.groups || []).map((g) => g.name).filter((n) => !/^pta\b/i.test(n))])];
    groupList.replaceChildren(...names.map((n) => h('option', { value: n })));
    st = fromSaved(data.strength);
    savedSnapshot = snapshot();
    errors = {};
    render();
  }

  /* ---------------------------------------------------------- page */
  const totalEl = h('strong', { class: 'str-total-n' });
  const totalNote = h('span', { class: 'muted' });
  const paintTotal = () => {
    const nums = st.sections.map((s) => count(s.children));
    const total = nums.reduce((a, n) => a + (n ?? 0), 0);
    const missing = nums.filter((n) => n === null).length;
    totalEl.textContent = plural(total, 'child', 'children');
    totalNote.textContent = missing ? ` · ${plural(missing, 'section')} without a number yet` : ` in ${plural(st.sections.length, 'section')}`;
  };

  function render() {
    // keep the cursor where it was when the list is re-drawn
    const focusKey = document.activeElement?.dataset?.fk;
    clearBtn.hidden = !data.strength;

    const year = h('input', { class: `input${errors.year ? ' is-invalid' : ''}`, value: st.year, maxlength: 20, placeholder: 'e.g. 2026–27', 'aria-label': 'School year', dataset: { fk: 'year' } });
    year.addEventListener('input', () => {
      st.year = year.value;
      updateBar();
    });

    const note = data.strength
      ? h('p', { class: 'muted cal-note' }, `Saved ${fmt.relative(data.updated_at)}. The website shows these numbers.`)
      : h('div', { class: 'cal-info' }, icon('alert'), h('span', 'Not on the website yet. Fill in the number of children in each section and save.'));

    const full = st.sections.length >= MAX_SECTIONS;
    const addBtn = h('button', { class: 'btn', type: 'button', disabled: full, title: full ? `${MAX_SECTIONS} sections at most` : null, onclick: () => addSection() }, icon('plus'), 'Add section');

    host.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'cal-top str-top' },
          h('div', { class: 'field' }, h('label', 'School year'), year, errors.year && h('div', { class: 'error' }, errors.year)),
          h('div', { class: 'cal-top-note' }, note, h('div', { class: 'str-total' }, 'Total ', totalEl, totalNote)),
        ),
        errors.sections && h('div', { class: 'alert str-alert', role: 'alert' }, errors.sections),
        h(
          'div',
          { class: 'str-rows' },
          h('div', { class: 'str-row str-row--head', 'aria-hidden': 'true' }, h('span'), h('span', 'Section'), h('span', 'Children'), h('span', 'Note'), h('span', 'Teachers'), h('span')),
          st.sections.map(sectionRow),
          !st.sections.length && h('p', { class: 'muted str-empty' }, 'No sections. Add one below.'),
        ),
        h('div', { class: 'str-foot' }, addBtn, h('span', { class: 'muted' }, 'Teachers are the published people under ', h('a', { href: '#/people' }, 'Faculty & PTA'), ' whose group has the same name as the section.')),
      ),
    );
    paintTotal();
    if (focusKey) host.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus();
    updateBar();
  }

  function sectionRow(s, i) {
    const err = (f) => errors[`${s._id}.${f}`];
    const cls = (base, f) => `${base}${err(f) ? ' is-invalid' : ''}`;
    const fk = (f) => ({ fk: `${s._id}.${f}` });
    const last = st.sections.length - 1;

    const up = h('button', { class: 'btn-icon', type: 'button', title: 'Move up', 'aria-label': `Move ${s.name || 'section'} up`, disabled: i === 0, dataset: fk('up'), onclick: () => move(i, -1) }, icon('chevronUp'));
    const down = h('button', { class: 'btn-icon', type: 'button', title: 'Move down', 'aria-label': `Move ${s.name || 'section'} down`, disabled: i === last, dataset: fk('down'), onclick: () => move(i, 1) }, icon('chevronDown'));

    const name = h('input', { class: cls('input', 'name'), value: s.name, maxlength: 60, list: 'str-groups', placeholder: 'e.g. Primary', 'aria-label': 'Section', dataset: fk('name') });
    const teachersEl = h('div', { class: 'str-teachers' });
    const paintTeachers = () => {
      const g = groups.get(s.name.trim().toLowerCase());
      teachersEl.replaceChildren(
        g
          ? h('a', { href: `#/people?group_name=${encodeURIComponent(g.name)}`, title: `People in “${g.name}” under Faculty & PTA` }, icon('idCard'), ` ${plural(g.teachers, 'teacher')}`)
          : h('span', { class: 'faint', title: s.name.trim() ? `No published people in a Faculty & PTA group called “${s.name.trim()}”` : '' }, s.name.trim() ? 'No teachers listed' : ''),
      );
    };
    name.addEventListener('input', () => {
      s.name = name.value;
      updateBar();
      paintTeachers();
    });
    paintTeachers();

    const children = h('input', { class: cls('input', 'children'), type: 'number', min: 0, max: 100000, step: 1, inputmode: 'numeric', value: s.children, placeholder: 'Children', 'aria-label': `Number of children${s.name ? ` in ${s.name}` : ''}`, dataset: fk('children') });
    children.addEventListener('input', () => {
      s.children = children.value;
      updateBar();
      paintTotal();
    });
    const noteEl = h('input', { class: cls('input', 'note'), value: s.note, maxlength: 80, placeholder: 'Optional, e.g. Age 3–6', 'aria-label': 'Note', dataset: fk('note') });
    noteEl.addEventListener('input', () => {
      s.note = noteEl.value;
      updateBar();
    });

    const del = h('button', {
      class: 'btn-icon danger',
      type: 'button',
      title: 'Remove this section',
      'aria-label': 'Remove this section',
      onclick: () => {
        st.sections.splice(st.sections.indexOf(s), 1);
        render();
      },
    }, icon('trash'));

    const messages = ['name', 'children', 'note'].map(err).filter(Boolean);
    return h(
      'div',
      { class: `str-row${messages.length ? ' has-error' : ''}` },
      h('div', { class: 'str-c-move' }, up, down),
      h('div', { class: 'str-c-name' }, name),
      h('div', { class: 'str-c-children' }, children),
      h('div', { class: 'str-c-note' }, noteEl),
      h('div', { class: 'str-c-teachers' }, teachersEl),
      h('div', { class: 'str-c-del' }, del),
      messages.length ? h('div', { class: 'cal-row-error', role: 'alert' }, messages.join(' ')) : null,
    );
  }

  function move(i, by) {
    const j = i + by;
    if (j < 0 || j >= st.sections.length) return;
    const s = st.sections[i];
    [st.sections[i], st.sections[j]] = [st.sections[j], st.sections[i]];
    render(); // the arrow keeps focus (it belongs to the row that moved) unless it is now disabled
    const arrow = (dir) => host.querySelector(`[data-fk="${s._id}.${dir}"]`);
    const same = arrow(by < 0 ? 'up' : 'down');
    if (same?.disabled) arrow(by < 0 ? 'down' : 'up')?.focus();
  }

  function addSection() {
    if (st.sections.length >= MAX_SECTIONS) return;
    const s = row();
    st.sections.push(s);
    if (document.activeElement && host.contains(document.activeElement)) document.activeElement.blur();
    render();
    const input = host.querySelector(`[data-fk="${s._id}.name"]`);
    input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    input?.focus({ preventScroll: true });
  }

  /* ---------------------------------------------------------- saving */
  async function save() {
    if (saveBtn.disabled) return false;
    const sent = st.sections.slice();
    const body = plain();
    setLoading(saveBtn, true);
    setLoading(barSave, true);
    try {
      const r = await api('/api/admin/strength', { method: 'PUT', body });
      data.strength = r.strength;
      data.updated_at = r.updated_at;
      st = fromSaved(r.strength);
      savedSnapshot = snapshot();
      errors = {};
      toast('Student strength saved. The website shows it within a minute.');
      return true;
    } catch (e) {
      errors = {};
      for (const [k, msg] of Object.entries(e.fields || {})) {
        const m = k.match(/^sections\.(\d+)\.(\w+)$/);
        if (m && sent[m[1]]) errors[`${sent[m[1]]._id}.${m[2]}`] = msg;
        else errors[k] = msg;
      }
      toast(e.message, 'error');
      return false;
    } finally {
      setLoading(saveBtn, false);
      setLoading(barSave, false);
      render();
      host.querySelector('.is-invalid, .str-alert')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  async function discard() {
    if (!(await confirmDialog({ title: 'Discard your changes?', message: 'Student strength goes back to how it was when you opened it or last saved.', confirmText: 'Discard' }))) return;
    st = JSON.parse(savedSnapshot);
    st.sections = st.sections.map((s) => row(s.name, s.children, s.note));
    errors = {};
    render();
  }

  async function clearAll() {
    if (!(await confirmDialog({ title: 'Clear student strength?', message: 'The saved numbers are deleted and the website stops showing them. Faculty & PTA is not changed.', confirmText: 'Clear' }))) return;
    try {
      await api('/api/admin/strength', { method: 'DELETE' });
      toast('Student strength cleared. The website no longer shows it.');
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  load();
}
