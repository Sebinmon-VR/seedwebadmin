import { h, icon, toast, modal, confirmDialog } from '../ui.js';
import { api, upload } from '../api.js';
import { ACCEPT, limits } from '../forms.js';
import { openEditor } from '../resource.js';

/**
 * Edit a page of the website on the page itself.
 *
 * The real page is opened in a frame (<website>/<page>?seed-edit=1). The website's own script
 * (src/cms/editmode.js there) makes its words editable where they stand and tells this screen
 * about every change; this screen keeps the unsaved changes, shows Save / Discard, replaces
 * pictures and saves through the panel's API. Messages are only exchanged with the website's
 * own address.
 *
 *   liveEditor(root, ctx, {
 *     site,            the website's address
 *     url,             the page, relative to it ("about.html", "page.html?slug=fees")
 *     items,           the page's texts (from /api/admin/site-text), changed in place when saved
 *     media,           the website's pictures (from /api/admin/site-images)
 *     sectionsPage,    the page's name for sections added to it ("about", "custom-12"): the admin can
 *                      add, move, change and delete sections on the page (/api/admin/sections)
 *     record,          for a page made in the panel: its record; title, introduction and content are edited too
 *     onNavigate(href) the admin asked to open the page a link leads to
 *     onRecordSaved(r) a page made in the panel was saved
 *     fallback         what to offer when the website cannot be edited this way yet (a node)
 *   })
 */
export function liveEditor(root, ctx, { site, url, items = [], media = { items: [] }, sectionsPage = null, record = null, onNavigate, onRecordSaved, fallback = null }) {
  let origin;
  try {
    origin = new URL(site).origin;
  } catch {
    root.append(h('p', { class: 'hint' }, 'Add your website’s address in Website settings to edit its pages here.'));
    return;
  }
  const byKey = new Map(items.map((i) => [i.key, i]));
  const edits = new Map(); // key → new value, or null to go back to the website's own words
  const src = () => `${site}/${url}${url.includes('?') ? '&' : '?'}seed-edit=1&t=${Date.now()}`;
  let ready = false;
  let saving = false;
  let sections = []; // the sections added to this page, as the panel holds them
  const loadSections = async () => {
    if (!sectionsPage) return [];
    try {
      sections = (await api(`/api/admin/sections?page=${encodeURIComponent(sectionsPage)}&limit=100&sort=sort_order:asc`)).items;
    } catch (e) {
      toast(e.message, 'error');
    }
    return sections;
  };

  /* ---- the frame */
  const frame = h('iframe', { class: 'live-frame', title: 'Your website', src: src() });
  const cover = h('div', { class: 'live-cover' }, h('div', { class: 'spinner' }), h('p', 'Opening your page…'));
  const stage = h('div', { class: 'live-stage' }, frame, cover);
  const device = (name, label, ic) =>
    h('button', { type: 'button', class: name === 'computer' ? 'active' : '', title: label, 'aria-label': label, onclick: (e) => {
      stage.classList.toggle('is-phone', name === 'phone');
      e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === e.currentTarget));
    } }, icon(ic), label);
  const tip = h('span', { class: 'live-tip' }, icon('edit'), 'Click any words on the page and type. Point at a picture to replace it.');
  const bar = h('div', { class: 'live-bar' }, tip, h('span', { class: 'spacer' }), h('div', { class: 'live-devices' }, device('computer', 'Computer', 'layout'), device('phone', 'Phone', 'phone')));

  const barText = h('strong');
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => save() }, icon('check'), 'Save changes');
  const discardBtn = h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => discard() }, 'Discard');
  const saveBar = h('div', { class: 'savebar', hidden: true, role: 'region', 'aria-label': 'Unsaved changes' }, icon('edit'), barText, h('span', { class: 'spacer' }), discardBtn, saveBtn);
  root.append(h('div', { class: 'live' }, bar, stage, saveBar));

  const post = (msg) => frame.contentWindow?.postMessage({ seed: 'edit', ...msg }, origin);
  const paint = () => {
    saveBar.hidden = !edits.size;
    barText.textContent = `${edits.size} unsaved change${edits.size === 1 ? '' : 's'}`;
  };

  /* ---- if the website does not answer, it has not been updated for this yet */
  let timer;
  const wait = () => {
    clearTimeout(timer);
    ready = false;
    cover.hidden = false;
    cover.replaceChildren(h('div', { class: 'spinner' }), h('p', 'Opening your page…'));
    timer = setTimeout(() => {
      if (ready) return;
      cover.replaceChildren(
        icon('alert'),
        h('strong', 'This page could not be opened for editing'),
        h('p', 'The website did not answer. Check that its address in Website settings is right and that the website is up to date, then try again.'),
        h('div', { class: 'live-cover__actions' }, h('button', { class: 'btn', type: 'button', onclick: () => reload() }, 'Try again'), fallback),
      );
    }, 15000);
  };
  const reload = () => {
    wait();
    frame.src = src();
  };
  wait();

  /* ---- messages from the page */
  const savedValue = (item) => (item.value ?? item.default ?? '');
  const onMessage = async (e) => {
    if (e.origin !== origin || e.source !== frame.contentWindow || e.data?.seed !== 'edit') return;
    const m = e.data;
    if (m.type === 'ready') {
      ready = true;
      clearTimeout(timer);
      await loadSections();
      // unsaved changes survive a reload of the frame only if we put them back; a fresh frame starts clean
      edits.clear();
      paint();
      post({
        type: 'init',
        items: items.map((i) => ({ key: i.key, type: i.type, changed: i.value !== null })),
        sections: sectionsPage ? sections : undefined,
        record: record && { title: record.title, summary: record.summary || '', content: record.content || '', cover_image_url: record.cover_image_url || '', menu_label: record.menu_label || '', form_slug: record.form_slug || '' },
      });
    } else if (m.type === 'loaded') {
      cover.hidden = true;
    } else if (m.type === 'change' && typeof m.key === 'string') {
      if (m.value === null || m.value === undefined) edits.delete(m.key);
      else edits.set(m.key, String(m.value));
      paint();
    } else if (m.type === 'save') {
      save();
    } else if (m.type === 'navigate' && typeof m.href === 'string') {
      onNavigate?.(m.href);
    } else if (m.type === 'image' && typeof m.key === 'string') {
      picture(m.key);
    } else if (m.type === 'ask') {
      ask(m);
    } else if (sectionsPage && typeof m.type === 'string' && m.type.startsWith('section-')) {
      sectionAction(m);
    }
  };
  window.addEventListener('message', onMessage);

  function ask(m) {
    if (m.what === 'link') {
      const v = window.prompt('Where should the link lead? Paste a web address, or the name of a page like about.html', m.current || 'https://');
      if (v && v.trim() && v.trim() !== 'https://') post({ type: 'link', url: v.trim() });
      return;
    }
    const item = byKey.get(m.key);
    if (!item) return;
    if (m.what === 'reset') {
      if (item.value !== null) edits.set(item.key, null);
      else edits.delete(item.key);
      post({ type: 'set', key: item.key, value: item.default || '' });
    } else if (m.what === 'attr') {
      const video = item.type === 'video';
      const v = window.prompt(video ? 'Paste the link of the YouTube video' : 'Where should this lead? Paste a web address, or the name of a page like about.html', m.current || '');
      if (v === null || !v.trim()) return;
      const value = v.trim();
      if (value === savedValue(item)) edits.delete(item.key);
      else edits.set(item.key, value);
      post({ type: 'set', key: item.key, value });
    }
    paint();
  }

  /* ---- pictures */
  function picture(key) {
    if (key.startsWith('sec:')) return sectionPicture(Number(key.slice(4)));
    const item = media.items.find((i) => i.key === key && i.kind !== 'document');
    if (!item) return toast('This picture comes from another part of the panel (News, Media or the page’s settings).', 'error');
    const abs = (u) => (u ? new URL(u, location.origin).href : '');
    const img = h('img', { src: item.url || item.default_url || '', alt: '' });
    const input = h('input', { type: 'file', accept: ACCEPT.image, hidden: true });
    const progress = h('p', { class: 'muted', hidden: true });
    const choose = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => input.click() }, icon('upload'), 'Choose a new picture');
    const original = h('button', { class: 'btn', type: 'button', hidden: !item.url }, icon('undo'), 'Use the original');
    const close = h('button', { class: 'btn', type: 'button' }, 'Close');
    const m = modal({
      content: [
        h('div', { class: 'modal-body live-pic' }, h('h3', item.label || 'Picture'), h('div', { class: 'live-pic__img' }, img), h('p', { class: 'muted' }, 'A picture of the same shape as this one fits best. It is saved straight away.'), progress, input),
        h('div', { class: 'modal-foot' }, close, original, choose),
      ],
    });
    close.addEventListener('click', () => m.close());
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      if (!ACCEPT.image.split(',').includes(file.type)) return toast('Choose a JPG, PNG, WEBP, GIF or AVIF image.', 'error');
      if (file.size > limits.imageMb * 1024 * 1024) return toast(`That image is too large (max ${limits.imageMb} MB).`, 'error');
      const fd = new FormData();
      fd.append('key', item.key);
      fd.append('file', file);
      choose.disabled = true;
      progress.hidden = false;
      try {
        const saved = await upload('/api/admin/site-images/replace', fd, { onProgress: (p) => (progress.textContent = `Uploading… ${Math.round(p * 100)}%`) });
        Object.assign(item, { url: saved.url, original_name: saved.original_name, updated_at: saved.updated_at });
        post({ type: 'image-set', key, url: abs(saved.url) });
        toast('Picture replaced. The website shows it within a minute.');
        m.close();
      } catch (e) {
        toast(e.message, 'error');
        choose.disabled = false;
        progress.hidden = true;
      }
    });
    original.addEventListener('click', async () => {
      try {
        await api('/api/admin/site-images/reset', { method: 'POST', body: { key: item.key } });
        Object.assign(item, { url: null, updated_at: null });
        post({ type: 'image-set', key, url: abs(item.default_url) });
        toast('Original picture restored');
        m.close();
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  }

  /* ---- sections added to the page */
  const KINDS = [
    { type: 'text', icon: 'type', name: 'Text', text: 'A heading with paragraphs under it' },
    { type: 'text-image', icon: 'image', name: 'Text and picture', text: 'Words on one side, a photo on the other, and a button if you like' },
    { type: 'banner', icon: 'megaphone', name: 'Banner', text: 'A coloured band with a line of text and a button' },
    { type: 'cards', icon: 'layout', name: 'Cards', text: 'Three boxes side by side, each with a title and a few words' },
    { type: 'image', icon: 'image', name: 'Picture', text: 'One wide photo with a line under it' },
    { type: 'photos', icon: 'image', name: 'Photos', text: 'Several photos together: a grid, or a carousel visitors swipe through' },
    { type: 'form', icon: 'form', name: 'Form', text: 'One of your forms, for visitors to fill in' },
  ];
  const STARTERS = { banner: { style: 'dark', button_link: 'contact.html' }, cards: { items: [{}, {}, {}] }, 'text-image': { image_side: 'right' }, photos: { layout: 'grid', size: 'medium' } };
  /* Picture sizes, smallest first, and the size each kind has until one is chosen. */
  const SIZES = ['small', 'medium', 'large', 'full'];
  const SIZE_NAMES = { small: 'Small', medium: 'Medium', large: 'Large', full: 'Full width' };
  const USUAL_SIZE = { image: 'full', 'text-image': 'large', photos: 'medium' };
  const sizeOf = (sec) => (SIZES.includes(sec.size) ? sec.size : USUAL_SIZE[sec.type] || 'large');
  const pushSections = async () => post({ type: 'sections', list: await loadSections() });
  /** Changes typed on the page are saved first, so that redrawing the sections loses nothing. */
  const flush = async () => {
    if (edits.size) await save(true);
    return !edits.size;
  };
  const reorder = (after, order) =>
    Promise.all(
      order.map((id, i) => {
        const cur = sections.find((x) => x.id === id);
        return cur && cur.after === after && cur.sort_order === i ? null : api(`/api/admin/sections/${id}`, { method: 'PATCH', body: { after, sort_order: i } });
      }),
    );

  function chooseKind() {
    return new Promise((resolve) => {
      let picked = null;
      const m = modal({
        content: [
          h(
            'div',
            { class: 'modal-body' },
            h('h3', 'Add a section'),
            h('p', { class: 'muted' }, 'Choose what to add. You then write it on the page itself.'),
            h(
              'div',
              { class: 'kind-list' },
              KINDS.map((k) =>
                h('button', { class: 'kind', type: 'button', onclick: () => {
                  picked = k.type;
                  m.close();
                } }, h('span', { class: 'kind__icon' }, icon(k.icon)), h('span', { class: 'kind__text' }, h('strong', k.name), h('span', k.text))),
              ),
            ),
          ),
          h('div', { class: 'modal-foot' }, h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel')),
        ],
      });
      // resolves when the dialog goes away, however it was closed
      const gone = new MutationObserver(() => {
        if (m.el.isConnected) return;
        gone.disconnect();
        resolve(picked);
      });
      gone.observe(document.body, { childList: true, subtree: true });
    });
  }

  async function sectionAction(m) {
    const sec = sections.find((x) => x.id === m.id);
    try {
      if (m.type === 'section-add') {
        const type = await chooseKind();
        if (!type || !(await flush())) return;
        const made = await api('/api/admin/sections', { method: 'POST', body: { page: sectionsPage, after: m.after || '', type, sort_order: 999, ...(STARTERS[type] || {}) } });
        await reorder(m.after || '', (Array.isArray(m.order) ? m.order : ['new']).map((id) => (id === 'new' ? made.id : id)));
        await pushSections();
        toast('Section added. Click it and write.');
        if (type === 'form') sectionSettings(made);
        if (type === 'photos') sectionPhotos(made.id);
      } else if (!sec) {
        return;
      } else if (m.type === 'section-move') {
        if (!(await flush())) return;
        await reorder(m.after || '', Array.isArray(m.order) ? m.order : [sec.id]);
        await pushSections();
      } else if (m.type === 'section-cards') {
        if (!(await flush())) return;
        const fresh = sections.find((x) => x.id === m.id);
        const list = [...(fresh.items || [])];
        if (m.change > 0 && list.length < 6) list.push({});
        else if (m.change < 0 && list.length > 1) list.pop();
        await api(`/api/admin/sections/${sec.id}`, { method: 'PATCH', body: { items: list } });
        await pushSections();
      } else if (m.type === 'section-photos') {
        if (await flush()) sectionPhotos(sec.id);
      } else if (m.type === 'section-size') {
        // "Smaller" / "Bigger" on the page: one step along Small · Medium · Large · Full width
        const to = SIZES[SIZES.indexOf(sizeOf(sec)) + (m.change > 0 ? 1 : -1)];
        if (!to) return toast(m.change > 0 ? 'The pictures are already as large as they go.' : 'The pictures are already as small as they go.');
        if (!(await flush())) return;
        await api(`/api/admin/sections/${sec.id}`, { method: 'PATCH', body: { size: to } });
        await pushSections();
        toast(`Picture size: ${SIZE_NAMES[to]}`);
      } else if (m.type === 'section-settings') {
        if (await flush()) sectionSettings(sections.find((x) => x.id === m.id));
      } else if (m.type === 'section-delete') {
        const ok = await confirmDialog({ title: 'Delete this section?', message: 'Its words and pictures are removed from the page for good.', confirmText: 'Delete section' });
        if (!ok) return;
        for (const k of [...edits.keys()]) if (k.startsWith(`sec:${sec.id}:`)) edits.delete(k);
        paint();
        if (!(await flush())) return;
        await api(`/api/admin/sections/${sec.id}`, { method: 'DELETE' });
        await pushSections();
        toast('Section deleted');
      }
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function sectionSettings(sec) {
    const forms = sec.type === 'form' ? await api('/api/admin/forms/choices').then((r) => r.items, () => []) : [];
    const withButton = sec.type === 'banner' || sec.type === 'text-image';
    const res = await openEditor({
      endpoint: '/api/admin/sections',
      singular: 'section',
      record: { ...sec, form_id: sec.form_id ? String(sec.form_id) : '', size: sizeOf(sec) },
      fields: [
        sec.type === 'form' && {
          name: 'form_id',
          label: 'Which form?',
          type: 'select',
          span: 2,
          options: [{ value: '', label: 'Choose a form…' }, ...forms.map((f) => ({ value: String(f.id), label: f.status === 'published' ? f.name : `${f.name} (hidden form)` }))],
          help: forms.length ? 'Visitors’ answers arrive under Forms → Submissions.' : 'You have no forms yet. Make one under Forms, then choose it here.',
        },
        (sec.type === 'text-image' || sec.type === 'image') && { name: 'image', label: 'Picture', type: 'image', help: 'A wide photo works best.' },
        sec.type === 'photos' && {
          name: 'layout',
          label: 'How are the photos shown?',
          type: 'select',
          options: [{ value: 'grid', label: 'Grid: all the photos side by side' }, { value: 'carousel', label: 'Carousel: one large photo at a time, with arrows' }],
          help: 'Add, remove and reorder the photos with “Photos” on the section.',
        },
        ['image', 'text-image', 'photos'].includes(sec.type) && {
          name: 'size',
          label: sec.type === 'photos' ? 'Size of the photos' : 'Size of the picture',
          type: 'select',
          options: SIZES.map((v) => ({ value: v, label: SIZE_NAMES[v] })),
          help: sec.type === 'photos' ? 'In a grid, smaller photos fit more in a row. In a carousel, it sets how wide the carousel is.' : sec.type === 'text-image' ? 'How much of the row the picture takes, beside the words.' : 'How wide the picture is on the page.',
        },
        sec.type === 'text-image' && { name: 'image_side', label: 'Where is the picture?', type: 'select', options: [{ value: 'right', label: 'On the right' }, { value: 'left', label: 'On the left' }] },
        withButton && { name: 'button_label', label: 'Words on the button', placeholder: 'e.g. Apply now', help: 'Leave empty for no button.' },
        withButton && { name: 'button_link', label: 'Where does the button lead?', placeholder: 'e.g. admissions.html or https://…' },
        { name: 'style', label: 'Background', type: 'select', options: [{ value: 'light', label: 'Light' }, { value: 'tint', label: 'Soft tint' }, { value: 'dark', label: 'Dark green' }] },
        { name: 'status', label: 'On the website?', type: 'select', options: [{ value: 'published', label: 'Yes: show it on the website' }, { value: 'draft', label: 'Not yet: only I can see it here' }] },
      ].filter(Boolean),
    });
    if (res) await pushSections();
  }

  /** The photos of a "photos" section: add several at once, write captions, reorder, remove. Saved straight away. */
  function sectionPhotos(id) {
    const find = () => sections.find((x) => x.id === id);
    if (!find()) return;
    const MAX_AT_ONCE = 12;
    const input = h('input', { type: 'file', accept: ACCEPT.image, multiple: true, hidden: true });
    const progress = h('p', { class: 'muted', hidden: true });
    const list = h('div', { class: 'sec-photos' });
    const add = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => input.click() }, icon('upload'), 'Add photos');
    const done = h('button', { class: 'btn', type: 'button' }, 'Done');
    let busy = false;
    const change = async (body) => {
      if (busy) return;
      busy = true;
      try {
        await api(`/api/admin/sections/${id}/photos`, { method: 'PATCH', body });
        await pushSections();
        draw();
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        busy = false;
      }
    };
    function draw() {
      const photos = find()?.photos || [];
      const ids = photos.map((p) => p.id);
      const move = (i, dir) => {
        const order = [...ids];
        order.splice(i + dir, 0, order.splice(i, 1)[0]);
        change({ order });
      };
      list.replaceChildren(
        ...(photos.length
          ? photos.map((p, i) => {
              const caption = h('input', { type: 'text', value: p.caption || '', maxlength: 200, placeholder: 'Caption (optional)', 'aria-label': `Caption of photo ${i + 1}` });
              caption.addEventListener('change', () => change({ captions: { [p.id]: caption.value } }));
              return h(
                'div',
                { class: 'sec-photo' },
                h('div', { class: 'sec-photo__img' }, h('img', { src: p.url, alt: '', loading: 'lazy' })),
                caption,
                h(
                  'div',
                  { class: 'sec-photo__tools' },
                  h('button', { class: 'btn-icon', type: 'button', title: 'Move earlier', 'aria-label': 'Move earlier', disabled: i === 0, onclick: () => move(i, -1) }, '←'),
                  h('button', { class: 'btn-icon', type: 'button', title: 'Move later', 'aria-label': 'Move later', disabled: i === photos.length - 1, onclick: () => move(i, 1) }, '→'),
                  h('button', { class: 'btn-icon', type: 'button', title: 'Remove this photo', 'aria-label': 'Remove this photo', onclick: () => change({ remove: [p.id] }) }, icon('trash')),
                ),
              );
            })
          : [h('p', { class: 'muted' }, 'No photos yet. Choose “Add photos”: you can pick several at once.')]),
      );
    }
    const m = modal({
      content: [
        h('div', { class: 'modal-body' }, h('h3', 'Photos of this section'), h('p', { class: 'muted' }, 'Add several photos at once. They are saved straight away. Choose a grid or a carousel, and the size, under “Settings” on the section.'), list, progress, input),
        h('div', { class: 'modal-foot' }, done, add),
      ],
    });
    done.addEventListener('click', () => m.close());
    input.addEventListener('change', async () => {
      const files = [...input.files];
      input.value = '';
      if (!files.length) return;
      if (files.some((f) => !ACCEPT.image.split(',').includes(f.type))) return toast('Choose JPG, PNG, WEBP, GIF or AVIF images.', 'error');
      const big = files.find((f) => f.size > limits.imageMb * 1024 * 1024);
      if (big) return toast(`“${big.name}” is too large (max ${limits.imageMb} MB).`, 'error');
      if (!(await flush())) return;
      add.disabled = true;
      progress.hidden = false;
      try {
        // in batches, so any number of photos can be chosen at once
        for (let at = 0; at < files.length; at += MAX_AT_ONCE) {
          const batch = files.slice(at, at + MAX_AT_ONCE);
          const fd = new FormData();
          batch.forEach((f) => fd.append('photos', f));
          await upload(`/api/admin/sections/${id}/photos`, fd, { onProgress: (p) => (progress.textContent = `Uploading… ${Math.round(((at + p * batch.length) / files.length) * 100)}%`) });
        }
        toast(files.length === 1 ? 'Photo added' : `${files.length} photos added`);
      } catch (e) {
        toast(e.message, 'error');
      }
      await pushSections();
      draw();
      add.disabled = false;
      progress.hidden = true;
    });
    draw();
  }

  function sectionPicture(id) {
    const sec = sections.find((x) => x.id === id);
    if (!sec) return;
    const input = h('input', { type: 'file', accept: ACCEPT.image, hidden: true });
    const progress = h('p', { class: 'muted', hidden: true });
    const choose = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => input.click() }, icon('upload'), sec.image_url ? 'Choose another picture' : 'Choose a picture');
    const close = h('button', { class: 'btn', type: 'button' }, 'Close');
    const m = modal({
      content: [
        h('div', { class: 'modal-body live-pic' }, h('h3', 'Picture of this section'), sec.image_url && h('div', { class: 'live-pic__img' }, h('img', { src: sec.image_url, alt: '' })), h('p', { class: 'muted' }, 'A wide photo works best. It is saved straight away.'), progress, input),
        h('div', { class: 'modal-foot' }, close, choose),
      ],
    });
    close.addEventListener('click', () => m.close());
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      if (!ACCEPT.image.split(',').includes(file.type)) return toast('Choose a JPG, PNG, WEBP, GIF or AVIF image.', 'error');
      if (file.size > limits.imageMb * 1024 * 1024) return toast(`That image is too large (max ${limits.imageMb} MB).`, 'error');
      if (!(await flush())) return;
      const fd = new FormData();
      fd.append('image', file);
      choose.disabled = true;
      progress.hidden = false;
      try {
        await upload(`/api/admin/sections/${id}`, fd, { method: 'PATCH', onProgress: (p) => (progress.textContent = `Uploading… ${Math.round(p * 100)}%`) });
        await pushSections();
        m.close();
      } catch (e) {
        toast(e.message, 'error');
        choose.disabled = false;
        progress.hidden = true;
      }
    });
  }

  /* ---- save, discard */
  async function save(quiet = false) {
    if (saving || !edits.size) return;
    saving = true;
    saveBtn.disabled = true;
    const own = [...edits].filter(([k]) => k.startsWith('page:'));
    const secs = [...edits].filter(([k]) => k.startsWith('sec:'));
    const texts = [...edits].filter(([k]) => !k.startsWith('page:') && !k.startsWith('sec:'));
    const errors = {};
    let message = '';
    const changed = [];
    try {
      if (texts.length) {
        const r = await api('/api/admin/site-text', { method: 'PUT', body: { changes: texts.map(([key, value]) => ({ key, value })) } });
        for (const s of r.items) {
          const item = byKey.get(s.key);
          if (item) Object.assign(item, { value: s.value, updated_at: s.updated_at });
          changed.push({ key: s.key, changed: s.value !== null });
          edits.delete(s.key);
        }
      }
    } catch (e) {
      message = e.message;
      Object.assign(errors, e.fields);
    }
    try {
      if (own.length && record) {
        const saved = await api(`/api/admin/pages/${record.id}`, { method: 'PATCH', body: Object.fromEntries(own.map(([k, v]) => [k.slice(5), v])) });
        Object.assign(record, saved);
        own.forEach(([k]) => edits.delete(k));
        onRecordSaved?.(record);
      }
    } catch (e) {
      message ||= e.message;
      for (const [f, msg] of Object.entries(e.fields || {})) errors[`page:${f}`] = msg;
    }
    // sections: "sec:<id>:<field>" and, for cards, "sec:<id>:items.<n>.<title|text>"
    const bySection = new Map();
    for (const [k, v] of secs) {
      const [, id, field] = k.split(':');
      if (!bySection.has(id)) bySection.set(id, []);
      bySection.get(id).push([field, v, k]);
    }
    for (const [id, list] of bySection) {
      const sec = sections.find((x) => String(x.id) === id);
      if (!sec) {
        list.forEach(([, , k]) => edits.delete(k));
        continue;
      }
      const body = {};
      for (const [field, v] of list) {
        const card = field.match(/^items\.(\d+)\.(title|text)$/);
        if (card) {
          body.items ||= (sec.items || []).map((c) => ({ ...c }));
          (body.items[Number(card[1])] ||= {})[card[2]] = v;
        } else {
          body[field] = v;
        }
      }
      try {
        Object.assign(sec, await api(`/api/admin/sections/${id}`, { method: 'PATCH', body }));
        list.forEach(([, , k]) => edits.delete(k));
      } catch (e) {
        message ||= e.message;
        list.forEach(([, , k]) => (errors[k] = e.message));
      }
    }
    saving = false;
    saveBtn.disabled = false;
    paint();
    if (message) {
      post({ type: 'errors', keys: errors });
      toast(message, 'error');
    }
    if (!edits.size) {
      post({ type: 'saved', changed });
      if (!quiet) toast('Saved. The website shows your changes within a minute.');
    }
  }

  function discard() {
    if (!edits.size || !confirm(`Throw away ${edits.size} unsaved change${edits.size === 1 ? '' : 's'}?`)) return;
    edits.clear();
    paint();
    reload();
  }

  /* ---- leaving */
  const onUnload = (e) => {
    if (!edits.size) return;
    e.preventDefault();
    e.returnValue = '';
  };
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && edits.size) {
      e.preventDefault();
      save();
    }
  };
  window.addEventListener('beforeunload', onUnload);
  document.addEventListener('keydown', onKey);
  ctx.onLeave?.(() => {
    clearTimeout(timer);
    window.removeEventListener('message', onMessage);
    window.removeEventListener('beforeunload', onUnload);
    document.removeEventListener('keydown', onKey);
  });
  ctx.setLeaveGuard?.(() => !edits.size || confirm(`You have ${edits.size} unsaved change${edits.size === 1 ? '' : 's'} on this page. Leave without saving?`));

  return { reload, hasEdits: () => edits.size > 0 };
}
