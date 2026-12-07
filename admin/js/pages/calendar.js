import { h, icon, toast, confirmDialog, spinner, emptyState, setLoading, fmt } from '../ui.js';
import { api } from '../api.js';
import { loadOptions } from '../forms.js';
import { pageHead } from '../resource.js';

/**
 * Academic calendar: the school year at a glance on the website. Until it is saved here the
 * website shows its own built-in calendar, which is offered as the starting point.
 */

const SCHOOL_MONTHS = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May'];
const MONTH_NAMES = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', May: 'May', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
const MONTH_DAYS = { Jan: 31, Feb: 29, Mar: 31, Apr: 30, May: 31, Jun: 30, Jul: 31, Aug: 31, Sep: 30, Oct: 31, Nov: 30, Dec: 31 };

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const dayNum = (d) => (/^\d{1,2}$/.test(String(d ?? '').trim()) ? Number(d) : NaN);

export function calendar(root, ctx) {
  let data = null; // GET /api/admin/calendar
  let cal = null; // { year, events: [{ _id, month, day, title, note, tag, album }] }
  let savedSnapshot = '';
  let errors = {}; // 'year' or `${_id}.${field}` -> message
  let albums = new Map(); // album name -> number of photos (hidden ones included)
  let uid = 0;

  const saveBtn = h('button', { class: 'btn btn-primary', onclick: () => save() }, icon('check'), 'Save calendar');
  const resetBtn = h('button', { class: 'btn', hidden: true, onclick: () => backToWebsite() }, icon('undo'), 'Go back to the website’s calendar');
  const host = h('div', spinner());
  const barText = h('strong');
  const barSave = h('button', { class: 'btn btn-primary', onclick: () => save() }, icon('check'), 'Save calendar');
  const saveBar = h(
    'div',
    { class: 'savebar', hidden: true, role: 'region', 'aria-label': 'Unsaved changes' },
    icon('edit'),
    barText,
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn btn-ghost', onclick: () => discard() }, 'Discard'),
    barSave,
  );
  const albumList = h('datalist', { id: 'cal-albums' });

  root.append(
    pageHead('Academic calendar', 'The school year at a glance on your website. Add, change or remove days, and add photos to any of them.', resetBtn, saveBtn),
    host,
    saveBar,
    albumList,
  );

  /* ---------------------------------------------------------- unsaved work */
  const plain = () => ({
    year: cal.year.trim(),
    events: cal.events.map(({ month, day, title, note, tag, album }) => ({ month, day: String(dayNum(day) || String(day).trim()), title: title.trim(), note: note.trim(), tag, album: album.trim() })),
  });
  const snapshot = () => JSON.stringify(plain());
  const isDirty = () => !!cal && snapshot() !== savedSnapshot;
  const updateBar = () => {
    const dirty = isDirty();
    saveBar.hidden = !dirty;
    barText.textContent = data?.calendar ? 'Unsaved changes to the calendar' : 'Not saved yet: the website still shows its own calendar';
  };
  const onUnload = (e) => {
    if (!isDirty()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', onUnload);
  ctx.onLeave?.(() => window.removeEventListener('beforeunload', onUnload));
  ctx.setLeaveGuard?.(() => !isDirty() || confirm('The calendar has unsaved changes. Leave without saving?'));

  /* ---------------------------------------------------------- data */
  const fromSaved = (c) => ({
    year: c?.year || '',
    events: (c?.events || []).map((e) => ({ _id: ++uid, month: e.month, day: e.day, title: e.title || '', note: e.note || '', tag: e.tag, album: e.album || '' })),
  });

  async function load() {
    host.replaceChildren(spinner());
    try {
      data = await api('/api/admin/calendar');
    } catch (e) {
      host.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load the calendar', text: e.message }));
      return;
    }
    cal = fromSaved(data.calendar || data.website_default);
    savedSnapshot = snapshot();
    errors = {};
    render();
    loadAlbums();
  }

  async function loadAlbums() {
    try {
      const { items } = await api('/api/admin/gallery/albums');
      albums = new Map(items.filter((a) => a.album).map((a) => [a.album, a.count]));
      for (const el of host.querySelectorAll('[data-photos]')) el.dispatchEvent(new Event('albums'));
    } catch {
      /* counts are a nicety */
    }
    loadOptions('gallery/album').then((list) => albumList.replaceChildren(...list.map((a) => h('option', { value: a }))));
  }

  const order = (e) => SCHOOL_MONTHS.indexOf(e.month) * 100 + (dayNum(e.day) || 99);
  const sortEvents = () => cal.events.sort((a, b) => order(a) - order(b));

  /* ---------------------------------------------------------- page */
  function render() {
    // keep the cursor where it was when the list is re-drawn
    const focusKey = document.activeElement?.dataset?.fk;
    sortEvents();
    resetBtn.hidden = !data.calendar;

    const year = h('input', { class: `input cal-year${errors.year ? ' is-invalid' : ''}`, value: cal.year, maxlength: 20, placeholder: 'e.g. 2026–27', 'aria-label': 'School year', dataset: { fk: 'year' } });
    year.addEventListener('input', () => {
      cal.year = year.value;
      updateBar();
    });

    let note;
    if (data.calendar) note = h('p', { class: 'muted cal-note' }, `Saved ${fmt.relative(data.updated_at)}. The website shows this calendar.`);
    else if (data.website_default) note = h('div', { class: 'cal-info' }, icon('alert'), h('span', 'This is the calendar built into the website. Change anything and save to manage it here.'));
    else {
      note = h(
        'div',
        { class: 'cal-info' },
        icon('alert'),
        h(
          'span',
          data.error === 'missing'
            ? ['Add your website’s address in ', h('a', { href: '#/settings' }, 'Website settings'), ' to start from the calendar built into the website, or add days below.']
            : data.error
              ? `${data.error} You can still add days below.`
              : 'Add the days of the school year below and save. The website shows them instead of its own calendar.',
        ),
      );
    }

    const addMonth = h('select', { class: 'select', 'aria-label': 'Month' }, SCHOOL_MONTHS.map((m) => h('option', { value: m }, MONTH_NAMES[m])));
    const now = new Date().toLocaleString('en', { month: 'short' });
    if (SCHOOL_MONTHS.includes(now)) addMonth.value = now;
    const addBtn = h('button', { class: 'btn', type: 'button', onclick: () => addEvent(addMonth.value) }, icon('plus'), 'Add event');

    host.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'cal-top' },
          h('div', { class: 'field cal-year-field' }, h('label', 'School year'), year, errors.year && h('div', { class: 'error' }, errors.year)),
          h('div', { class: 'cal-top-note' }, note, h('div', { class: 'muted cal-count' }, plural(cal.events.length, 'day'), ' on the calendar')),
          h('div', { class: 'cal-add' }, addMonth, addBtn),
        ),
        SCHOOL_MONTHS.map((m) => monthSection(m)),
      ),
    );
    if (focusKey) host.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus();
    updateBar();
  }

  function monthSection(m) {
    const list = cal.events.filter((e) => e.month === m);
    return h(
      'section',
      { class: 'cal-month' },
      h(
        'div',
        { class: 'cal-month-head' },
        h('h2', MONTH_NAMES[m], h('span', { class: 'muted' }, list.length ? ` · ${plural(list.length, 'event')}` : ' · nothing yet')),
        h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => addEvent(m) }, icon('plus'), 'Add event'),
      ),
      list.length
        ? h(
            'div',
            { class: 'cal-rows' },
            h('div', { class: 'cal-row cal-row--head', 'aria-hidden': 'true' }, h('span', 'Day'), h('span', 'Title'), h('span', 'Note'), h('span', 'Type'), h('span', 'Photos'), h('span')),
            list.map(eventRow),
          )
        : null,
    );
  }

  function eventRow(ev) {
    const err = (f) => errors[`${ev._id}.${f}`];
    const cls = (base, f) => `${base}${err(f) ? ' is-invalid' : ''}`;
    const fk = (f) => ({ fk: `${ev._id}.${f}` });

    const day = h('input', { class: cls('input cal-day', 'day'), type: 'number', min: 1, max: MONTH_DAYS[ev.month], step: 1, inputmode: 'numeric', value: dayNum(ev.day) || '', placeholder: 'Day', 'aria-label': `Day of ${MONTH_NAMES[ev.month]}`, dataset: fk('day') });
    day.addEventListener('input', () => {
      ev.day = day.value;
      updateBar();
    });
    // re-sort by day once the cursor has moved on (render keeps it in the field it moved to)
    day.addEventListener('change', () =>
      setTimeout(() => {
        const before = cal.events.map((e) => e._id).join();
        sortEvents();
        if (cal.events.map((e) => e._id).join() !== before) render();
      }),
    );
    const title = h('input', { class: cls('input', 'title'), value: ev.title, maxlength: 120, placeholder: 'e.g. Sports Day', 'aria-label': 'Title', dataset: fk('title') });
    title.addEventListener('input', () => {
      ev.title = title.value;
      updateBar();
      paintPhotos();
    });
    const note = h('input', { class: cls('input', 'note'), value: ev.note, maxlength: 240, placeholder: 'Optional', 'aria-label': 'Note', dataset: fk('note') });
    note.addEventListener('input', () => {
      ev.note = note.value;
      updateBar();
    });
    const tag = h('select', { class: cls('select', 'tag'), 'aria-label': 'Type', dataset: fk('tag') }, (data.tags || []).map((t) => h('option', { value: t.value }, t.label)));
    tag.value = ev.tag;
    if (tag.value !== ev.tag) tag.selectedIndex = -1;
    tag.addEventListener('change', () => {
      ev.tag = tag.value;
      updateBar();
    });

    const album = h('input', { class: cls('input cal-album', 'album'), value: ev.album, maxlength: 120, list: 'cal-albums', placeholder: 'Photo album (optional)', 'aria-label': 'Photo album', dataset: fk('album') });
    const info = h('div', { class: 'cal-photos-info', dataset: { photos: '' } });
    const addPhotos = h('button', { class: 'btn btn-sm', type: 'button', title: 'Upload photos of this day to the Photo gallery' }, icon('upload'), 'Add photos');
    const paintPhotos = () => {
      const name = album.value.trim();
      const n = name ? albums.get(name) || 0 : 0;
      info.replaceChildren(
        n ? h('a', { href: `#/gallery?album=${encodeURIComponent(name)}` }, icon('image'), ` ${plural(n, 'photo')}`) : h('span', { class: 'faint' }, name ? 'No photos yet' : ''),
        addPhotos,
      );
      addPhotos.disabled = !ev.title.trim() && !name;
    };
    album.addEventListener('input', () => {
      ev.album = album.value;
      updateBar();
      paintPhotos();
    });
    info.addEventListener('albums', paintPhotos);
    addPhotos.addEventListener('click', async () => {
      const wasDirty = isDirty();
      if (!ev.album.trim()) {
        if (!ev.title.trim()) return toast('Add a title first.', 'error');
        ev.album = `${ev.title.trim()} ${cal.year.trim()}`.trim().slice(0, 120);
        album.value = ev.album;
        updateBar();
      }
      const name = ev.album.trim();
      if (isDirty()) {
        if (wasDirty && !(await confirmDialog({ title: 'Save the calendar first?', message: 'Your changes to the calendar are saved, then the photo uploader opens.', confirmText: 'Save and continue', danger: false }))) return;
        if (!(await save())) return;
      }
      location.hash = `#/gallery?album=${encodeURIComponent(name)}&new=1`;
    });
    paintPhotos();

    const del = h('button', {
      class: 'btn-icon danger',
      type: 'button',
      title: 'Remove this day',
      'aria-label': 'Remove this day',
      onclick: () => {
        cal.events.splice(cal.events.indexOf(ev), 1);
        render();
      },
    }, icon('trash'));

    const messages = ['day', 'title', 'note', 'tag', 'album', 'month'].map(err).filter(Boolean);
    return h(
      'div',
      { class: `cal-row${messages.length ? ' has-error' : ''}` },
      h('div', { class: 'cal-c-day' }, day),
      h('div', { class: 'cal-c-title' }, title),
      h('div', { class: 'cal-c-note' }, note),
      h('div', { class: 'cal-c-tag' }, tag),
      h('div', { class: 'cal-c-photos' }, album, info),
      h('div', { class: 'cal-c-del' }, del),
      messages.length ? h('div', { class: 'cal-row-error', role: 'alert' }, messages.join(' ')) : null,
    );
  }

  function addEvent(month) {
    const ev = { _id: ++uid, month, day: '', title: '', note: '', tag: data.tags?.[0]?.value || 'celebration', album: '' };
    cal.events.push(ev);
    if (document.activeElement && host.contains(document.activeElement)) document.activeElement.blur();
    render();
    const input = host.querySelector(`[data-fk="${ev._id}.day"]`);
    input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    input?.focus({ preventScroll: true });
  }

  /* ---------------------------------------------------------- saving */
  async function save() {
    if (saveBtn.disabled) return false;
    sortEvents();
    const sent = cal.events.slice();
    const body = plain();
    setLoading(saveBtn, true);
    setLoading(barSave, true);
    try {
      const r = await api('/api/admin/calendar', { method: 'PUT', body });
      data.calendar = r.calendar;
      data.updated_at = r.updated_at;
      cal = fromSaved(r.calendar);
      savedSnapshot = snapshot();
      errors = {};
      toast('Calendar saved. The website shows it within a minute.');
      return true;
    } catch (e) {
      errors = {};
      for (const [k, msg] of Object.entries(e.fields || {})) {
        const m = k.match(/^events\.(\d+)\.(\w+)$/);
        if (m && sent[m[1]]) errors[`${sent[m[1]]._id}.${m[2]}`] = msg;
        else errors[k] = msg;
      }
      toast(e.message, 'error');
      return false;
    } finally {
      setLoading(saveBtn, false);
      setLoading(barSave, false);
      render();
      host.querySelector('.is-invalid')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  async function discard() {
    if (!(await confirmDialog({ title: 'Discard your changes?', message: 'The calendar goes back to how it was when you opened it or last saved.', confirmText: 'Discard' }))) return;
    cal = JSON.parse(savedSnapshot);
    cal.events = cal.events.map((e) => ({ ...e, _id: ++uid }));
    errors = {};
    render();
  }

  async function backToWebsite() {
    if (!(await confirmDialog({ title: 'Go back to the website’s calendar?', message: 'The calendar saved here is deleted and the website shows the calendar built into it again. Photos stay in the Photo gallery.', confirmText: 'Go back' }))) return;
    try {
      await api('/api/admin/calendar', { method: 'DELETE' });
      toast('The website shows its own calendar again.');
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  load();
}
