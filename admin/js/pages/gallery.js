import { h, icon, badge, toast, drawer, confirmDialog, spinner, emptyState, pager, setLoading, debounce, lightbox, fmt } from '../ui.js';
import { api, upload, qs } from '../api.js';
import { buildForm, ACCEPT, limits, invalidateOptions } from '../forms.js';
import { pageHead, openEditor } from '../resource.js';

/* School years run June to May and are written "2025–26" (as the server does, in India time). */
const yearLabel = (start) => `${start}–${String((start + 1) % 100).padStart(2, '0')}`;
/** "2026-03-10" -> "2025–26" */
const schoolYearOf = (day) => {
  const [y, m] = day.split('-').map(Number);
  return yearLabel(m >= 6 ? y : y - 1);
};
/** First calendar year of the current school year, by today's date in India. */
const schoolYearStart = () => {
  const d = new Date(Date.now() + 330 * 60000);
  return d.getUTCMonth() >= 5 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
};
/** A YYYY-MM-DD day (read as a local day, not UTC midnight) or an ISO date-time, for display. */
const showDay = (v) => fmt.date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : v);

const EDIT_FIELDS = [
  { name: 'file', label: 'Image', type: 'image', required: true },
  { name: 'title', label: 'Title', span: 2 },
  { name: 'caption', label: 'Caption', type: 'textarea', rows: 2, span: 2 },
  { name: 'album', label: 'Album', datalist: 'gallery/album', placeholder: 'e.g. Sports Day 2026' },
  { name: 'status', label: 'Status', type: 'select', options: [{ value: 'published', label: 'Published' }, { value: 'draft', label: 'Hidden' }] },
  { name: 'is_featured', type: 'toggle', toggleLabel: 'Feature on the homepage' },
];

export function gallery(root, ctx) {
  const state = { page: 1, q: '', album: ctx.query.album ?? '', status: '' };
  const selected = new Set();
  let items = [];

  const uploadBtn = h('button', { class: 'btn btn-primary', onclick: () => openUploader() }, icon('upload'), 'Upload photos');
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search photos…' });
  search.addEventListener('input', debounce(() => ((state.q = search.value.trim()), (state.page = 1), load()), 300));
  const statusSel = h('select', { class: 'select', 'aria-label': 'Status' }, h('option', { value: '' }, 'All photos'), h('option', { value: 'published' }, 'Published'), h('option', { value: 'draft' }, 'Hidden'), h('option', { value: '1', dataset: { featured: '1' } }, 'Featured only'));
  statusSel.addEventListener('change', () => ((state.page = 1), load()));

  const chips = h('div', { class: 'album-chips' });
  const albumBar = h('div', { class: 'album-bar', hidden: true });
  const bulk = h('div', { class: 'bulkbar', hidden: true });
  const gridHost = h('div');
  const pagerHost = h('div');

  root.append(
    pageHead('Photo gallery', 'Upload photos and organise them into albums.', uploadBtn),
    h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search'), search), statusSel), chips, albumBar, bulk, gridHost, pagerHost),
  );

  async function loadAlbums() {
    try {
      const { items: albums } = await api('/api/admin/gallery/albums');
      const total = albums.reduce((a, b) => a + b.count, 0);
      const chip = (value, label, count, title) =>
        h('button', { class: `chip ${state.album === value ? 'active' : ''}`, title, onclick: () => ((state.album = value), (state.page = 1), loadAlbums(), load()) }, `${label} · ${count}`);
      chips.replaceChildren(
        ...[
          chip('', 'All', total),
          ...albums.filter((a) => a.album).map((a) => chip(a.album, a.album, a.count, a.year ? `School year ${a.year}` : null)),
          albums.some((a) => !a.album) && albums.some((a) => a.album) ? chip('__none', 'No album', albums.find((a) => !a.album).count) : null,
        ].filter(Boolean),
      );
      chips.hidden = albums.length < 2 && !albums.some((a) => a.album);
      renderAlbumBar(albums.find((a) => a.album && a.album === state.album));
    } catch {
      chips.replaceChildren();
      albumBar.hidden = true;
    }
  }

  /* ---------------------------------------------------------- album details (school year, event date) */
  function renderAlbumBar(a) {
    albumBar.hidden = !a;
    if (!a) return albumBar.replaceChildren();
    albumBar.replaceChildren(
      icon('calendarDays'),
      h(
        'span',
        { class: 'album-bar-text' },
        h('strong', `School year ${a.year}`),
        h('span', { class: 'muted' }, a.academic_year ? ' · set by hand' : ' · automatic'),
        a.event_date && h('span', { class: 'muted' }, ` · event date ${showDay(a.event_date)}`),
      ),
      h('button', { class: 'btn btn-sm', onclick: () => openAlbumDetails(a) }, icon('edit'), 'Album details'),
    );
  }

  function openAlbumDetails(a) {
    let busy = false;
    const d = drawer({ title: 'Album details' });
    d.layer.canClose = () => !busy;

    // the next school year, this one and the 11 before it (plus the saved one if it is older)
    const current = schoolYearStart();
    const years = [];
    for (let y = current + 1; y >= current - 11; y--) years.push(yearLabel(y));
    if (a.academic_year && !years.includes(a.academic_year)) years.push(a.academic_year);

    const form = buildForm(
      [
        {
          name: 'academic_year',
          label: 'School year',
          type: 'select',
          options: [{ value: '', label: 'Automatic' }, ...years.map((y) => ({ value: y, label: y }))],
          help: ' ',
        },
        {
          name: 'event_date',
          label: 'Event date',
          type: 'date',
          help: 'Optional. The day of the event the photos are from. The website can show it, and the automatic school year follows it.',
        },
      ],
      { academic_year: a.academic_year || '', event_date: a.event_date || '' },
    );
    const yearSel = form.control('academic_year');
    const autoOption = yearSel.el.options[0];
    const yearHelp = yearSel.wrap.querySelector('.help');
    const why = (source) =>
      ({
        event_date: 'from the event date',
        event: `from the event “${a.event_title}”${a.linked_date ? ` on ${showDay(a.linked_date)}` : ''}`,
        calendar: `from “${a.event_title}”${a.linked_date ? ` (${showDay(a.linked_date)})` : ''} on the academic calendar`,
        name: 'from the year in the album’s name',
        photos: 'from when its first photo was added',
      })[source] || '';
    const paintAuto = () => {
      const date = form.values().event_date;
      const auto = date ? schoolYearOf(date) : a.base_year;
      autoOption.textContent = `Automatic (${auto})`;
      yearHelp.textContent = `Automatic is ${auto}, ${why(date ? 'event_date' : a.base_source)}. School years run from June to May.`;
    };
    form.el.addEventListener('input', paintAuto);
    form.el.addEventListener('change', paintAuto);
    paintAuto();

    d.body.append(
      h('p', { class: 'album-details-intro' }, h('strong', a.album), h('span', { class: 'muted' }, ` · ${a.count} photo${a.count === 1 ? '' : 's'}`)),
      h('p', { class: 'muted album-details-intro' }, 'The website shows albums under the school year they belong to.'),
      form.el,
    );

    const send = async (body, done) => {
      if (busy) return;
      busy = true;
      setLoading(save, true);
      try {
        await api('/api/admin/gallery/albums/meta', { method: 'PUT', body: { album: a.album, ...body } });
        toast(done);
        busy = false;
        d.close();
        loadAlbums();
      } catch (e) {
        busy = false;
        setLoading(save, false);
        form.setErrors(e.fields, e.message);
        toast(e.message, 'error');
      }
    };
    const save = h('button', {
      class: 'btn btn-primary',
      onclick: () => {
        const v = form.values();
        send({ academic_year: v.academic_year || null, event_date: v.event_date || null }, 'Album details saved');
      },
    }, icon('check'), 'Save');
    const reset = h('button', {
      class: 'btn btn-ghost',
      title: 'Go back to the automatic school year and remove the event date',
      hidden: !a.academic_year && !a.event_date,
      onclick: () => send({ academic_year: null, event_date: null }, 'Album details reset'),
    }, icon('undo'), 'Reset');
    d.foot.append(h('div', { class: 'left' }, reset), h('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'), save);
  }

  const renderBulk = () => {
    bulk.hidden = !selected.size;
    bulk.replaceChildren(
      h('span', `${selected.size} selected`),
      h('button', { class: 'btn btn-sm', onclick: moveSelected }, 'Move to album…'),
      h('button', { class: 'btn btn-sm btn-danger', onclick: deleteSelected }, icon('trash'), 'Delete'),
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => (selected.clear(), renderGrid(), renderBulk()) }, 'Clear'),
    );
  };

  async function deleteSelected() {
    if (!(await confirmDialog({ title: `Delete ${selected.size} photo${selected.size > 1 ? 's' : ''}?`, message: 'They will be removed from the website permanently.' }))) return;
    try {
      const r = await api('/api/admin/gallery/bulk-delete', { method: 'POST', body: { ids: [...selected] } });
      toast(`${r.deleted} deleted`);
      selected.clear();
      reloadAll();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function moveSelected() {
    const album = prompt('Move selected photos to album (leave empty to remove from album):', state.album && state.album !== '__none' ? state.album : '');
    if (album === null) return;
    try {
      for (const id of selected) await api(`/api/admin/gallery/${id}`, { method: 'PATCH', body: { album } });
      toast('Photos moved');
      selected.clear();
      invalidateOptions();
      reloadAll();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  const edit = async (item) => {
    const res = await openEditor({
      endpoint: '/api/admin/gallery',
      singular: 'photo',
      fields: EDIT_FIELDS,
      record: item,
      onDelete: async (r) => {
        if (!(await confirmDialog({ title: 'Delete this photo?', message: 'It will be removed from the website permanently.' }))) return false;
        await api(`/api/admin/gallery/${r.id}`, { method: 'DELETE' });
        toast('Photo deleted');
        return true;
      },
    });
    if (res) reloadAll();
  };

  function renderGrid() {
    if (!items.length) {
      const filtered = state.q || state.album || statusSel.value;
      gridHost.replaceChildren(
        emptyState({
          iconName: 'image',
          title: filtered ? 'No photos match' : 'No photos yet',
          text: filtered ? 'Try another album or search.' : 'Upload photos from events, campus and activities.',
          action: !filtered && h('button', { class: 'btn btn-primary', onclick: () => openUploader() }, icon('upload'), 'Upload photos'),
        }),
      );
      return;
    }
    gridHost.replaceChildren(
      h(
        'div',
        { class: 'media-grid' },
        items.map((it) => {
          const box = h('input', { type: 'checkbox', checked: selected.has(it.id), 'aria-label': 'Select photo' });
          box.addEventListener('change', () => {
            box.checked ? selected.add(it.id) : selected.delete(it.id);
            card.classList.toggle('selected', box.checked);
            renderBulk();
          });
          const card = h(
            'div',
            { class: `media ${selected.has(it.id) ? 'selected' : ''}` },
            h('div', { class: 'img', style: `background-image:url("${encodeURI(it.file_url)}")`, title: 'Click to view', onclick: () => lightbox({ image: it.file_url }) }),
            h('label', { class: 'check' }, box),
            h('div', { class: 'flags' }, it.is_featured ? badge('★ Featured', 'amber') : null, it.status === 'draft' ? badge('Hidden') : null),
            h(
              'div',
              { class: 'info' },
              h('div', { class: 't truncate', title: it.title || '' }, it.title || h('span', { class: 'faint' }, 'Untitled'), h('div', { class: 'cell-sub truncate' }, it.album || fmt.date(it.created_at))),
              h('button', { class: 'btn-icon', title: 'Edit', 'aria-label': 'Edit photo', onclick: () => edit(it) }, icon('edit')),
            ),
          );
          return card;
        }),
      ),
    );
  }

  let seq = 0;
  async function load() {
    const my = ++seq;
    if (!items.length) gridHost.replaceChildren(spinner());
    const sv = statusSel.value;
    const params = {
      page: state.page,
      limit: 40,
      q: state.q,
      album: state.album,
      status: sv === '1' ? undefined : sv,
      is_featured: sv === '1' ? 1 : undefined,
    };
    try {
      const data = await api(`/api/admin/gallery${qs(params)}`);
      if (my !== seq) return;
      items = data.items;
      renderGrid();
      pagerHost.replaceChildren(pager({ ...data, onPage: (p) => ((state.page = p), load()) }));
      renderBulk();
    } catch (e) {
      gridHost.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load photos', text: e.message }));
    }
  }

  const reloadAll = () => (loadAlbums(), load());

  /* ---------------------------------------------------------- multi-upload drawer */
  function openUploader() {
    let files = [];
    let busy = false;
    const startAlbum = state.album && state.album !== '__none' ? state.album : '';
    // the title says where the photos go (e.g. opened from an event's or calendar day's "Photos")
    const titleFor = (album) => (album.trim() ? `Upload photos: ${album.trim()}` : 'Upload photos');
    const d = drawer({ title: titleFor(startAlbum), onClose: () => {} });
    d.layer.canClose = () => !busy;

    const input = h('input', { type: 'file', accept: ACCEPT.image, multiple: true, hidden: true });
    const thumbs = h('div', { class: 'thumbs' });
    const zone = h(
      'div',
      { class: 'dropzone', tabindex: '0', role: 'button', onclick: () => input.click(), onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && input.click() },
      h('span', { class: 'big' }, icon('upload')),
      h('strong', 'Drop photos here or click to choose'),
      h('span', { class: 'muted' }, `JPG, PNG, WEBP, GIF · up to ${limits.imageMb} MB each · 50 at a time`),
    );
    const count = h('div', { class: 'muted', style: 'margin-top:10px' });

    const renderThumbs = () => {
      for (const t of thumbs.querySelectorAll('[data-url]')) URL.revokeObjectURL(t.dataset.url);
      thumbs.replaceChildren(
        ...files.map((f, i) => {
          const url = URL.createObjectURL(f);
          return h('div', { dataset: { url }, style: `background-image:url("${url}")`, title: f.name }, h('button', { type: 'button', 'aria-label': 'Remove', onclick: () => (files.splice(i, 1), renderThumbs()) }, '✕'));
        }),
      );
      count.textContent = files.length ? `${files.length} photo${files.length > 1 ? 's' : ''} · ${fmt.bytes(files.reduce((a, f) => a + f.size, 0))}` : '';
      save.disabled = !files.length;
    };
    const add = (list) => {
      const ok = [...list].filter((f) => /^image\/(jpeg|png|webp|gif|avif)$/.test(f.type));
      const tooBig = ok.filter((f) => f.size > limits.imageMb * 1024 * 1024);
      if (ok.length < list.length) toast('Some files were skipped (not a supported image type).', 'error');
      if (tooBig.length) toast(`${tooBig.length} file(s) larger than ${limits.imageMb} MB were skipped.`, 'error');
      files = [...files, ...ok.filter((f) => !tooBig.includes(f))].slice(0, 50);
      renderThumbs();
    };
    input.addEventListener('change', () => (add(input.files), (input.value = '')));
    for (const ev of ['dragenter', 'dragover']) zone.addEventListener(ev, (e) => (e.preventDefault(), zone.classList.add('drag')));
    for (const ev of ['dragleave', 'drop']) zone.addEventListener(ev, () => zone.classList.remove('drag'));
    zone.addEventListener('drop', (e) => (e.preventDefault(), add(e.dataTransfer.files)));

    const form = buildForm(
      [
        { name: 'album', label: 'Album', datalist: 'gallery/album', placeholder: 'e.g. Sports Day 2026', span: 2, help: 'Photos with the same album name are grouped together.' },
        { name: 'caption', label: 'Caption (applies to all)', type: 'textarea', rows: 2, span: 2 },
        { name: 'status', label: 'Visibility', type: 'select', options: [{ value: 'published', label: 'Published' }, { value: 'draft', label: 'Hidden' }] },
        { name: 'is_featured', type: 'toggle', toggleLabel: 'Feature on the homepage' },
      ],
      { album: startAlbum },
    );
    form.el.addEventListener('input', () => d.setTitle(titleFor(form.values().album || '')));

    d.body.append(zone, input, thumbs, count, h('div', { style: 'height:20px' }), form.el);
    const bar = h('div', { class: 'progress', style: 'flex:1;max-width:240px', hidden: true }, h('div'));
    const pct = h('span', { class: 'muted', style: 'font-size:12.5px' });
    const save = h('button', { class: 'btn btn-primary', disabled: true }, icon('upload'), 'Upload');
    d.foot.append(h('div', { class: 'left' }, bar, pct), h('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'), save);

    save.addEventListener('click', async () => {
      if (!files.length || busy) return;
      busy = true;
      setLoading(save, true);
      bar.hidden = false;
      // One photo per request keeps every request short, however many and however large the
      // photos are. Photos that finished stay uploaded if a later one fails.
      const totalFiles = files.length;
      const totalBytes = files.reduce((a, f) => a + f.size, 0);
      let doneBytes = 0;
      let uploaded = 0;
      const sizes = { before: 0, after: 0 };
      const plural = (n) => `${n} photo${n === 1 ? '' : 's'}`;
      try {
        while (files.length) {
          const file = files[0];
          const fd = form.toFormData();
          fd.append('files', file);
          const r = await upload('/api/admin/gallery', fd, {
            onProgress: (p) => {
              bar.firstChild.style.width = `${Math.round(((doneBytes + p * file.size) / totalBytes) * 100)}%`;
              pct.textContent = `${p < 1 ? 'Uploading' : 'Compressing'} ${uploaded + 1} of ${totalFiles}`;
            },
          });
          uploaded += r.items.length;
          doneBytes += file.size;
          files.shift();
          if (r.compression) {
            sizes.before += r.compression.before;
            sizes.after += r.compression.after;
          }
        }
        const saved = sizes.after < sizes.before ? ` · compressed ${fmt.bytes(sizes.before)} → ${fmt.bytes(sizes.after)}` : '';
        toast(`${plural(uploaded)} uploaded${saved}`);
        invalidateOptions();
        busy = false;
        d.close();
        reloadAll();
      } catch (e) {
        busy = false;
        setLoading(save, false);
        bar.hidden = true;
        pct.textContent = '';
        renderThumbs(); // only the photos that still need uploading
        if (uploaded) {
          invalidateOptions();
          reloadAll();
        }
        toast(uploaded ? `${plural(uploaded)} uploaded; ${plural(files.length)} left to retry. ${e.message}` : e.message, 'error');
      }
    });
  }

  reloadAll();
  if (ctx.query.new) openUploader();
}
