import { h, icon, badge, toast, confirmDialog, modal, spinner, emptyState, debounce, setLoading, lightbox, fmt } from '../ui.js';
import { api } from '../api.js';
import { pageHead } from '../resource.js';

/**
 * Website text: every heading, paragraph, button and link on the website (read from the
 * website's site-content.json). Change any of them here; Reset brings back the original.
 */

/* ------------------------------------------------------------------ inline HTML (same rules as the server) */

const INLINE_TAGS = new Set(['EM', 'I', 'STRONG', 'B', 'U', 'S', 'SMALL', 'SUP', 'SUB', 'MARK', 'BR', 'A']);
const RENAME = { I: 'em', B: 'strong' }; // the website styles <em> as its accent colour
const BLOCK_TAGS = /^(DIV|P|LI|H[1-6]|BLOCKQUOTE|TR)$/;
const LINK_SCHEMES = ['http', 'https', 'mailto', 'tel'];

function safeHref(v) {
  const s = String(v ?? '').trim();
  if (!s || /[\u0000-\u001f\\<>"`]/.test(s) || s.startsWith('//')) return null;
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):/i)?.[1].toLowerCase();
  return !scheme || LINK_SCHEMES.includes(scheme) ? s : null;
}

/** Spaces as the website stores them: runs collapsed, nothing at either end. */
const tidy = (html) =>
  html
    .replace(/[ \t\n\r\f]+/g, ' ')
    .replace(/(?:&nbsp;| )*(?: )(?:&nbsp;| )*/g, ' ') // a run of spaces with a typed space in it -> one space
    .replace(/^(?:\s|&nbsp;|<br>)+|(?:\s|&nbsp;|<br>)+$/g, '');

/** Keep only the formatting the website allows (italic, bold, links, line breaks…); unwrap the rest. */
export function cleanInline(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html ?? '');
  const walk = (parent) => {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE) continue;
      if (node.nodeType !== Node.ELEMENT_NODE) {
        node.remove();
        continue;
      }
      walk(node);
      const tag = node.tagName;
      if (!INLINE_TAGS.has(tag)) {
        if (BLOCK_TAGS.test(tag) && node.previousSibling) node.before(document.createElement('br'));
        node.replaceWith(...node.childNodes);
        continue;
      }
      if (tag !== 'BR' && !node.textContent && !node.querySelector('br')) {
        node.remove(); // empty <em></em> left behind by editing
        continue;
      }
      let el = node;
      if (RENAME[tag]) {
        el = document.createElement(RENAME[tag]);
        el.append(...node.childNodes);
        node.replaceWith(el);
      }
      const keep = tag === 'A' ? [['href', safeHref(node.getAttribute('href'))], ['target', node.getAttribute('target') === '_blank' ? '_blank' : null], ['rel', node.getAttribute('rel')]] : [];
      for (const a of [...el.attributes]) el.removeAttribute(a.name);
      for (const [k, v] of keep) if (v) el.setAttribute(k, v);
    }
  };
  walk(tpl.content);
  return tidy(tpl.innerHTML);
}

const plainCache = new Map();
/** The words of a value without tags, for searching and phone/email matching. */
function plainOf(html) {
  const s = String(html ?? '');
  if (!/[<&]/.test(s)) return s;
  if (!plainCache.has(s)) {
    if (plainCache.size > 5000) plainCache.clear();
    const tpl = document.createElement('template');
    tpl.innerHTML = s.replace(/<br\s*\/?>/gi, ' ');
    plainCache.set(s, tpl.content.textContent);
  }
  return plainCache.get(s);
}

/** The 11-character id of a YouTube video, from a link or a bare id. */
export function youtubeId(input) {
  const v = String(input ?? '').trim();
  if (/^[\w-]{11}$/.test(v)) return v;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = u.searchParams.get('v') || u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]+)/)?.[1];
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Turn what people type into a link: "www.x.com" -> https://…, an email -> mailto:, a phone number -> tel:. */
function fixUrl(raw) {
  const u = String(raw ?? '').trim();
  if (!u || /^([a-z][a-z0-9+.-]*:|#|\/|\.)/i.test(u)) return u;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(u)) return `mailto:${u}`;
  if (/^\+?[\d\s().-]{6,}$/.test(u)) return `tel:${u.replace(/[^\d+]/g, '')}`;
  if (/^[\w-]+\.html?([#?].*)?$/i.test(u) || /^[\w-]+\/[^\s]*$/.test(u)) return u; // a page or file of the website
  if (/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(u)) return `https://${u}`;
  return u;
}

/** Same value, ignoring differences the website won't show (spacing, <i> vs <em>…). */
function normalize(type, v) {
  const s = String(v ?? '');
  if (type === 'text') return cleanInline(s);
  if (type === 'video') return youtubeId(s) || s.trim();
  if (type === 'link') return s.trim();
  return s.replace(/\s+/g, ' ').trim();
}

const digits = (s) => String(s ?? '').replace(/\D/g, '');
const PHONE = /\+?\d[\d\s().-]{4,}\d/;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/**
 * When a phone number or email in the words changes, follow it in the attached link
 * (tel:, mailto:, wa.me) — but only if the old words and the link matched.
 */
function followLink(link, before, after) {
  if (!link || before === after) return null;
  const tel = link.match(/^(tel:)(\+?)([\d\s().-]+)$/i);
  const wa = link.match(/^(https?:\/\/(?:api\.)?wa\.me\/)(\d+)(.*)$/i);
  if (tel || wa) {
    const old = digits(before.match(PHONE)?.[0]);
    const linked = digits(tel ? tel[3] : wa[2]);
    if (old.length < 6 || !linked.endsWith(old)) return null;
    const m = after.match(PHONE);
    if (!m) return null;
    const plus = m[0].startsWith('+');
    const prefix = plus ? '' : linked.slice(0, linked.length - old.length); // keep a country code the words leave out
    if (tel) return `tel:${plus || tel[2] ? '+' : ''}${prefix}${digits(m[0])}`;
    return `${wa[1]}${prefix}${digits(m[0])}${wa[3]}`;
  }
  const mail = link.match(/^mailto:([^?]*)(\?.*)?$/i);
  if (mail) {
    const old = before.match(EMAIL)?.[0];
    let addr = mail[1];
    try {
      addr = decodeURIComponent(addr);
    } catch {
      /* keep */
    }
    if (!old || old.toLowerCase() !== addr.toLowerCase()) return null;
    const next = after.match(EMAIL)?.[0];
    return next ? `mailto:${next}${mail[2] || ''}` : null;
  }
  return null;
}

const count = (s, find) => (find ? String(s).split(find).length - 1 : 0);

/** Replace words inside the text of some HTML only (never inside tags or link addresses). */
function replaceInHtml(html, find, repl) {
  const tpl = document.createElement('template');
  tpl.innerHTML = cleanInline(html);
  let n = 0;
  const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const c = count(node.data, find);
    if (c) {
      n += c;
      node.data = node.data.split(find).join(repl);
    }
  }
  return { html: n ? cleanInline(tpl.innerHTML) : html, count: n };
}

/* ------------------------------------------------------------------ page */

const GONE = '__gone';
const TYPE_ICON = { link: 'link', video: 'video', plain: 'type', title: 'type', text: 'type' };

export function siteText(root, ctx) {
  // ctx.lockPage: shown inside Website pages for one page (no page header or page switch; search stays on that page)
  const locked = !!ctx.lockPage;
  const state = { data: null, page: ctx.query.page || '', q: '', show: 'all' };
  const edits = new Map(); // key -> typed value, not saved yet
  const errors = new Map(); // key -> message from the server
  let byKey = new Map();
  let kids = new Map(); // parent key -> attached link/video/plain items
  let rowEls = new Map(); // top item key -> row element on screen

  /* ---------------------------------------------------------- frame */
  const findBtn = h('button', { class: 'btn', onclick: () => openFindReplace() }, icon('replace'), 'Find & replace');
  const refreshBtn = h('button', { class: 'btn', onclick: () => load(true) }, icon('refresh'), 'Refresh list');
  const pageSel = h('select', { class: 'select st-page', 'aria-label': 'Page' });
  pageSel.addEventListener('change', () => {
    state.page = pageSel.value;
    ctx.replaceQuery?.({ page: state.page });
    render();
    window.scrollTo(0, 0);
  });
  const search = h('input', { class: 'input', type: 'search', placeholder: locked ? 'Search this page…' : 'Search all pages…', 'aria-label': 'Search texts' });
  search.addEventListener('input', debounce(() => ((state.q = search.value.trim().toLowerCase()), render()), 200));
  const showSel = h(
    'select',
    { class: 'select', 'aria-label': 'Show' },
    h('option', { value: 'all' }, 'All texts'),
    h('option', { value: 'changed' }, 'Changed'),
    h('option', { value: 'original' }, 'Original'),
  );
  showSel.addEventListener('change', () => ((state.show = showSel.value), render()));
  const summary = h('span', { class: 'muted st-summary' });
  const toolbar = h('div', { class: 'toolbar' }, !locked && pageSel, h('div', { class: 'search' }, icon('search'), search), showSel, h('span', { class: 'spacer' }), locked && findBtn, summary);
  const notice = h('div');
  const host = h('div', spinner());

  const barText = h('strong');
  const saveBtn = h('button', { class: 'btn btn-primary', onclick: () => save() }, icon('check'), 'Save changes');
  const discardBtn = h('button', { class: 'btn btn-ghost', onclick: () => discard() }, 'Discard');
  const saveBar = h('div', { class: 'savebar', hidden: true, role: 'region', 'aria-label': 'Unsaved changes' }, icon('edit'), barText, h('span', { class: 'spacer' }), discardBtn, saveBtn);

  root.append(
    locked ? '' : pageHead(
      'Website text',
      'Every heading, paragraph, button and link on your website. Change any of them here and the website shows the new words within a minute. Reset brings back the original.',
      findBtn,
      refreshBtn,
    ),
    h('div', { class: 'card st-card' }, toolbar, notice, host),
    saveBar,
  );

  /* ---------------------------------------------------------- unsaved work */
  const updateBar = () => {
    saveBar.hidden = !edits.size;
    barText.textContent = `${edits.size} unsaved change${edits.size === 1 ? '' : 's'}`;
  };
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
    window.removeEventListener('beforeunload', onUnload);
    document.removeEventListener('keydown', onKey);
  });
  ctx.setLeaveGuard?.(() => !edits.size || confirm(`You have ${edits.size} unsaved change${edits.size === 1 ? '' : 's'} in Website text. Leave without saving?`));

  /* ---------------------------------------------------------- data */
  const items = () => state.data?.items || [];
  const saved = (i) => i.value ?? i.default ?? '';
  const current = (i) => (edits.has(i.key) ? edits.get(i.key) : saved(i));
  const isChanged = (i) => i.value !== null || edits.has(i.key);
  const pageOf = (id) => state.data?.pages.find((p) => p.id === id);
  const pageLabel = (id) => (id === GONE ? goneLabel() : pageOf(id)?.label || id);
  const goneLabel = () => (state.data?.error ? 'Your saved changes' : 'No longer on the website');

  function index() {
    byKey = new Map(items().map((i) => [i.key, i]));
    kids = new Map();
    for (const i of items()) {
      const parent = i.parent && i.parent !== i.key && byKey.get(i.parent);
      if (parent && parent.page === i.page && !parent.parent) kids.set(parent.key, [...(kids.get(parent.key) || []), i]);
    }
    // edits for texts that disappeared from the list can't be saved any more
    for (const key of edits.keys()) if (!byKey.get(key)?.on_website) edits.delete(key);
  }
  const isAttached = (i) => !!(i.parent && kids.get(i.parent)?.includes(i));
  const topOf = (i) => (isAttached(i) ? byKey.get(i.parent) : i);

  async function load(refresh = false) {
    if (refresh) host.replaceChildren(spinner());
    try {
      state.data = await api(`/api/admin/site-text${refresh ? '?refresh=1' : ''}`);
    } catch (e) {
      host.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load the texts', text: e.message }));
      return;
    }
    index();
    render();
    updateBar();
  }

  /* ---------------------------------------------------------- list */
  function renderControls() {
    const { pages } = state.data;
    let onSite = items().filter((i) => i.on_website);
    const gone = items().filter((i) => !i.on_website);
    const changedOn = (id) => onSite.filter((i) => i.page === id && i.value !== null).length;
    pageSel.replaceChildren(
      ...pages.map((p) => {
        const n = changedOn(p.id);
        return h('option', { value: p.id }, `${p.label}${n ? ` · ${n} changed` : ''}`);
      }),
      ...(gone.length ? [h('option', { value: GONE }, `${goneLabel()} (${gone.length})`)] : []),
    );
    const valid = [...pages.map((p) => p.id), ...(gone.length ? [GONE] : [])];
    if (!valid.includes(state.page)) state.page = state.data.error && gone.length ? GONE : valid.find((id) => id === 'index') || valid[0] || '';
    pageSel.value = state.page;
    pageSel.disabled = !!state.q;
    // on one page (Website pages), count only that page's texts
    if (locked) onSite = onSite.filter((i) => i.page === state.page);
    summary.textContent = `${onSite.length} text${onSite.length === 1 ? '' : 's'} · ${onSite.filter((i) => i.value !== null).length} changed`;
  }

  function matches(i) {
    if (state.show === 'changed' && !isChanged(i)) return false;
    if (state.show === 'original' && isChanged(i)) return false;
    if (!state.q) return true;
    return [i.label, i.section, plainOf(i.default), plainOf(current(i)), pageLabel(i.page)].some((s) => String(s ?? '').toLowerCase().includes(state.q));
  }

  function render() {
    const { error, website_url: site } = state.data;
    notice.replaceChildren();
    if (error === 'missing') {
      toolbar.hidden = true;
      findBtn.hidden = true;
      host.replaceChildren(
        emptyState({
          iconName: 'type',
          title: 'Add your website’s address first',
          text: 'The panel reads the list of texts from your website. Enter its address (for example https://www.yourschool.com) in Website settings.',
          action: h('a', { class: 'btn btn-primary', href: '#/settings' }, 'Open Website settings'),
        }),
      );
      return;
    }
    toolbar.hidden = false;
    findBtn.hidden = !!error;
    renderControls();
    if (error) notice.append(h('div', { class: 'alert', style: 'margin:12px 14px 0' }, error, ' Texts you already changed are still listed.'));
    else if (site) notice.append(h('p', { class: 'muted si-source' }, 'Texts on ', h('a', { href: site, target: '_blank', rel: 'noopener' }, site.replace(/^https?:\/\//, '')), '. Click into any text to change it.'));

    const scope = state.q && !locked ? items() : items().filter((i) => i.page === state.page);
    const tops = scope.filter((i) => !isAttached(i) && (matches(i) || (kids.get(i.key) || []).some(matches)));
    if (!tops.length) {
      host.replaceChildren(
        emptyState({
          iconName: 'type',
          title: items().length ? 'No texts match' : 'No texts found',
          text: items().length ? 'Try another search or page.' : 'The website did not list any texts. It may need to be rebuilt and published once.',
        }),
      );
      return;
    }
    const LIMIT = 300;
    const shown = tops.slice(0, LIMIT);
    const groups = new Map();
    for (const i of shown) {
      const g = `${i.page}\u0000${i.section}`;
      if (!groups.has(g)) groups.set(g, { page: i.page, section: i.section, anchor: null, list: [] });
      const grp = groups.get(g);
      grp.list.push(i);
      grp.anchor ||= i.anchor;
    }
    rowEls = new Map();
    host.replaceChildren(
      ...[...groups.values()].map((g) => {
        const page = pageOf(g.page);
        const href = site && page && page.url !== null && g.anchor ? `${site}/${page.url}#${g.anchor}` : null;
        return h(
          'section',
          { class: 'st-group' },
          h(
            'div',
            { class: 'st-group-head' },
            h('h2', state.q && h('span', { class: 'muted' }, `${pageLabel(g.page)} · `), g.page === GONE && !state.q ? goneLabel() : g.section),
            href && h('a', { class: 'st-view', href, target: '_blank', rel: 'noopener' }, 'View on website ', icon('external')),
          ),
          g.list.map((i) => {
            const el = rowFor(i);
            rowEls.set(i.key, el);
            return el;
          }),
        );
      }),
      ...(tops.length > LIMIT ? [h('p', { class: 'muted st-more' }, `Showing the first ${LIMIT} of ${tops.length} matches. Search for something more specific to see the rest.`)] : []),
    );
  }

  function refreshRow(item) {
    const top = topOf(item);
    const el = rowEls.get(top.key);
    if (!el) return render();
    const next = rowFor(top);
    rowEls.set(top.key, next);
    el.replaceWith(next);
  }

  /* ---------------------------------------------------------- one row: a text and its link/video */
  function rowFor(item) {
    if (!item.on_website) return goneRow(item);
    const attached = kids.get(item.key) || [];
    const main = fieldBlock(item, false);
    const subs = attached.map((k) => fieldBlock(k, true));
    const row = h('div', { class: 'st-row' }, main.el, subs.length ? h('div', { class: 'st-attached' }, subs.map((s) => s.el)) : null);

    // Editing a phone number or email in the words also updates its tel:/mailto:/WhatsApp link.
    if (item.type === 'text') {
      const links = subs.filter((s) => s.item.type === 'link');
      if (links.length) {
        let before = plainOf(main.field.get());
        main.onEdit = () => {
          const after = plainOf(main.field.get());
          for (const s of links) {
            const next = followLink(s.field.get().trim(), before, after);
            if (next && next !== s.field.get().trim()) {
              s.field.set(next);
              s.sync();
              s.flash();
            }
          }
          before = after;
        };
      }
    }
    return row;
  }

  function fieldBlock(item, attached) {
    const block = { item, onEdit: null };
    const errorEl = h('div', { class: 'st-error', role: 'alert', hidden: true });
    const changedBadge = badge('Changed', 'green');
    const unsavedBadge = badge('Unsaved', 'amber');
    const undoBtn = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: 'Undo what you typed', onclick: () => undo() }, 'Undo');
    const resetBtn = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: 'Go back to the website’s own words', onclick: () => reset(item) }, icon('undo'), 'Reset');
    const original = h('div', { class: 'st-original', hidden: true }, h('span', { class: 'st-original-label' }, 'Original'), display(item, item.default));
    const origBtn = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', 'aria-expanded': 'false' }, 'Show original');
    origBtn.addEventListener('click', () => {
      original.hidden = !original.hidden;
      origBtn.setAttribute('aria-expanded', String(!original.hidden));
      origBtn.textContent = original.hidden ? 'Show original' : 'Hide original';
    });

    const sync = () => {
      const v = field.get();
      if (normalize(item.type, v) === normalize(item.type, saved(item))) edits.delete(item.key);
      else edits.set(item.key, v);
      errors.delete(item.key);
      paint();
      updateBar();
    };
    const field = makeField(item, current(item), () => {
      sync();
      block.onEdit?.();
    });
    const undo = () => {
      edits.delete(item.key);
      errors.delete(item.key);
      field.set(saved(item));
      paint();
      updateBar();
      block.onEdit?.();
    };

    const actions = h('div', { class: 'st-actions' }, changedBadge, unsavedBadge, origBtn, undoBtn, resetBtn);
    const el = attached
      ? h('div', { class: 'st-item st-item--attached' }, h('div', { class: 'st-attach' }, h('span', { class: 'st-attach-label' }, icon(TYPE_ICON[item.type]), item.label), field.el, actions), original, errorEl)
      : h('div', { class: 'st-item' }, h('div', { class: 'st-head' }, h('span', { class: 'st-label' }, item.label), field.bar, actions), field.el, original, errorEl);

    function paint() {
      const dirty = edits.has(item.key);
      changedBadge.hidden = dirty || item.value === null;
      unsavedBadge.hidden = !dirty;
      undoBtn.hidden = !dirty;
      resetBtn.hidden = item.value === null;
      origBtn.hidden = !(dirty || item.value !== null) || item.default === null;
      if (origBtn.hidden && !original.hidden) origBtn.click();
      el.classList.toggle('is-changed', item.value !== null && !dirty);
      el.classList.toggle('is-dirty', dirty);
      const err = errors.get(item.key);
      el.classList.toggle('has-error', !!err);
      errorEl.hidden = !err;
      errorEl.textContent = err || '';
    }
    paint();
    Object.assign(block, { el, field, sync, flash: () => (el.classList.remove('st-flash'), void el.offsetWidth, el.classList.add('st-flash')) });
    return block;
  }

  /** A saved change whose text is no longer on the website (or the list could not be read). */
  function goneRow(item) {
    const del = h('button', { class: 'btn btn-sm', type: 'button', onclick: () => reset(item) }, icon(state.data.error ? 'undo' : 'trash'), state.data.error ? 'Reset' : 'Delete');
    return h(
      'div',
      { class: 'st-row st-row--gone' },
      h(
        'div',
        { class: 'st-item' },
        h('div', { class: 'st-head' }, h('span', { class: 'st-label' }, item.label, ' · ', h('span', { class: 'mono' }, item.key)), h('div', { class: 'st-actions' }, item.updated_at && h('span', { class: 'muted st-when' }, `changed ${fmt.relative(item.updated_at)}`), del)),
        h('div', { class: 'st-display' }, display(item, item.value)),
        item.default !== null && h('div', { class: 'st-original' }, h('span', { class: 'st-original-label' }, 'Original'), display(item, item.default)),
      ),
    );
  }

  /** Read-only view of a value. */
  function display(item, v) {
    if (v === null || v === undefined) return h('span', { class: 'faint' }, '—');
    if (v === '') return h('span', { class: 'faint' }, '(empty: nothing shows on the website)');
    if (item.type === 'text') return h('span', { class: 'st-html', html: cleanInline(v), onclick: (e) => e.target.closest('a') && e.preventDefault() });
    if (item.type === 'video') return h('span', { class: 'mono' }, `YouTube video ${youtubeId(v) || v}`);
    if (item.type === 'link') return h('span', { class: 'mono st-break' }, v);
    return h('span', v);
  }

  /* ---------------------------------------------------------- editable fields */
  function makeField(item, value, onInput) {
    if (item.type === 'text') return richField(item, value, onInput);
    if (item.type === 'video') return videoField(item, value, onInput);
    if (item.type === 'link') {
      const input = h('input', { class: 'input st-input st-link', type: 'text', inputmode: 'url', spellcheck: 'false', autocomplete: 'off', value, placeholder: 'https://…, mailto:…, tel:… or page.html#section', 'aria-label': `${item.label} address` });
      input.addEventListener('input', onInput);
      input.addEventListener('change', () => {
        const fixed = fixUrl(input.value);
        if (fixed !== input.value) {
          input.value = fixed;
          onInput();
        }
      });
      return { el: input, get: () => input.value, set: (v) => (input.value = v) };
    }
    // title / plain
    const long = (item.default || '').length > 90 || /description|summary|caption/i.test(item.label) || item.key.endsWith('@content');
    const input = long
      ? h('textarea', { class: 'textarea st-input st-area', rows: 2, value, 'aria-label': item.label })
      : h('input', { class: 'input st-input', type: 'text', value, 'aria-label': item.label, placeholder: item.type === 'title' ? 'Page title' : '' });
    const grow = () => {
      if (!long) return;
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight + 2}px`;
    };
    input.addEventListener('input', () => (grow(), onInput()));
    requestAnimationFrame(grow);
    return { el: input, get: () => input.value, set: (v) => ((input.value = v), grow()) };
  }

  function videoField(item, value, onInput) {
    const input = h('input', { class: 'input st-input', type: 'text', inputmode: 'url', spellcheck: 'false', autocomplete: 'off', value, placeholder: 'Paste a YouTube link', 'aria-label': `${item.label}: YouTube link` });
    const img = h('img', { alt: '', loading: 'lazy' });
    const thumb = h('button', { class: 'st-thumb', type: 'button', title: 'Play' }, img, h('span', icon('play')));
    const hint = h('div', { class: 'st-hint' });
    const paint = () => {
      const id = youtubeId(input.value);
      thumb.hidden = !id;
      if (id) img.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
      hint.textContent = id ? '' : input.value.trim() ? 'This is not a YouTube link yet.' : 'Paste a YouTube link.';
    };
    thumb.addEventListener('click', () => {
      const id = youtubeId(input.value);
      if (id) lightbox({ embed: `https://www.youtube.com/embed/${id}` });
    });
    input.addEventListener('input', () => (paint(), onInput()));
    paint();
    return { el: h('div', { class: 'st-video' }, thumb, h('div', { class: 'st-video-in' }, input, hint)), get: () => input.value, set: (v) => ((input.value = v), paint()) };
  }

  function richField(item, value, onInput) {
    const ed = h('div', {
      class: `st-rich${/heading|title/i.test(item.label) ? ' is-heading' : ''}`,
      contenteditable: 'true',
      role: 'textbox',
      'aria-multiline': 'false',
      'aria-label': item.label,
      spellcheck: 'true',
      'data-placeholder': 'Empty: nothing shows on the website',
    });
    ed.innerHTML = cleanInline(value);

    const selectionInside = () => {
      const sel = window.getSelection();
      return sel.rangeCount && ed.contains(sel.anchorNode) && ed.contains(sel.focusNode) ? sel : null;
    };
    const exec = (cmd, arg) => {
      ed.focus();
      document.execCommand(cmd, false, arg);
      onInput();
    };
    const addLink = () => {
      const sel = selectionInside();
      if (!sel || sel.isCollapsed) return toast('Select the words to turn into a link first.', 'error');
      const range = sel.getRangeAt(0).cloneRange();
      const url = fixUrl(prompt('Link address, e.g. https://…, admissions.html#enquire, an email or a phone number') || '');
      if (!url) return;
      if (!safeHref(url)) return toast('That link is not allowed. Use https://, mailto:, tel: or a page of the website.', 'error');
      ed.focus();
      sel.removeAllRanges();
      sel.addRange(range);
      exec('createLink', url);
    };
    const clearFormatting = () => {
      const sel = selectionInside();
      if (!sel || sel.isCollapsed) {
        // nothing selected: clear the whole text, keeping line breaks
        ed.innerHTML = cleanInline(ed.innerHTML).replace(/<(?!br>)[^>]*>/g, '');
        ed.focus();
        return onInput();
      }
      exec('removeFormat');
      exec('unlink');
    };
    const B = (content, title, fn) => h('button', { type: 'button', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: fn }, content);
    const bar = h(
      'div',
      { class: 'st-rich-bar', role: 'toolbar', 'aria-label': 'Formatting' },
      B(h('i', 'I'), 'Accent / italic — the highlighted words in headings', () => exec('italic')),
      B(h('b', 'B'), 'Bold', () => exec('bold')),
      B(icon('link'), 'Link', addLink),
      B('Tx', 'Clear formatting', clearFormatting),
    );

    ed.addEventListener('input', onInput);
    ed.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault(); // one line of text: no paragraphs
      if (e.shiftKey && !document.execCommand('insertLineBreak')) document.execCommand('insertHTML', false, '<br>');
    });
    ed.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = (e.clipboardData?.getData('text/plain') || '').replace(/\s+/g, ' ');
      document.execCommand('insertText', false, text);
    });
    ed.addEventListener('drop', (e) => e.preventDefault());

    return {
      el: ed,
      bar, // shown in the row's header while the text has the cursor
      get: () => cleanInline(ed.innerHTML),
      set: (v) => (ed.innerHTML = cleanInline(v)),
    };
  }

  /* ---------------------------------------------------------- saving */
  async function put(changes) {
    const out = [];
    for (let i = 0; i < changes.length; i += 500) {
      const r = await api('/api/admin/site-text', { method: 'PUT', body: { changes: changes.slice(i, i + 500) } });
      for (const it of r.items) {
        const item = byKey.get(it.key);
        if (item) Object.assign(item, { value: it.value, updated_at: it.updated_at });
        edits.delete(it.key);
        errors.delete(it.key);
      }
      out.push(...r.items);
    }
    return out;
  }

  async function save() {
    if (!edits.size || saveBtn.disabled) return;
    setLoading(saveBtn, true);
    try {
      await put([...edits].map(([key, value]) => ({ key, value })));
      toast('Saved. The website shows the change within a minute.');
    } catch (e) {
      for (const [k, m] of Object.entries(e.fields || {})) errors.set(k, m);
      // if every problem is on one other page, go there
      const pages = new Set([...errors.keys()].map((k) => byKey.get(k)?.page).filter(Boolean));
      if (pages.size === 1 && !state.q && !locked && !pages.has(state.page)) {
        state.page = [...pages][0];
        ctx.replaceQuery?.({ page: state.page });
      }
      toast(e.message, 'error');
    }
    setLoading(saveBtn, false);
    render();
    updateBar();
    host.querySelector('.st-item.has-error')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  async function discard() {
    if (!(await confirmDialog({ title: `Discard ${edits.size} unsaved change${edits.size === 1 ? '' : 's'}?`, message: 'The texts go back to how they were when you last saved.', confirmText: 'Discard' }))) return;
    edits.clear();
    errors.clear();
    render();
    updateBar();
  }

  async function reset(item) {
    const words = plainOf(item.on_website ? item.default : item.value) || item.label;
    const ok = await confirmDialog(
      item.on_website || state.data.error
        ? { title: 'Bring back the original?', message: `This text goes back to the website’s own: “${words.length > 120 ? `${words.slice(0, 120)}…` : words}”`, confirmText: 'Reset', danger: false }
        : { title: 'Delete this saved text?', message: 'The website no longer has this text, so the change is not used anywhere.', confirmText: 'Delete' },
    );
    if (!ok) return;
    try {
      await put([{ key: item.key, value: null }]);
      toast(item.on_website ? 'Original words restored' : 'Deleted');
      if (!item.on_website) {
        state.data.items.splice(state.data.items.indexOf(item), 1);
        index();
        render();
      } else {
        refreshRow(item);
        renderControls();
      }
      updateBar();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  /* ---------------------------------------------------------- find & replace */
  function planReplace(find, repl, withLinks) {
    const plan = { places: 0, pages: new Set(), changes: [] };
    if (!find || find === repl) return plan;
    const f = find.trim();
    const phone = /^\+?[\d\s().-]+$/.test(f) && digits(f).length >= 6 ? { from: digits(f), to: digits(repl) } : null;
    for (const i of items()) {
      if (!i.on_website) continue;
      const cur = current(i);
      let next = cur;
      let n = 0;
      if (i.type === 'text') ({ html: next, count: n } = replaceInHtml(cur, find, repl));
      else if (i.type === 'title' || i.type === 'plain') {
        n = count(cur, find);
        next = cur.split(find).join(repl);
      } else if (i.type === 'link' && withLinks) {
        n = count(cur, find);
        next = cur.split(find).join(repl);
        if (phone?.to && (/^tel:/i.test(next) || /wa\.me\//i.test(next))) {
          const c = count(next, phone.from);
          n += c;
          next = next.split(phone.from).join(phone.to);
        }
      }
      if (n) {
        plan.places += n;
        plan.pages.add(i.page);
        plan.changes.push({ item: i, value: next });
      }
    }
    return plan;
  }

  function openFindReplace() {
    if (!state.data || state.data.error) return;
    const find = h('input', { class: 'input', type: 'text', placeholder: 'e.g. +91 98765 43210', 'aria-label': 'Find' });
    const repl = h('input', { class: 'input', type: 'text', 'aria-label': 'Replace with' });
    const links = h('input', { type: 'checkbox', checked: true });
    const result = h('p', { class: 'st-found', 'aria-live': 'polite' });
    const go = h('button', { class: 'btn btn-primary', type: 'button', disabled: true }, 'Replace and save');
    const cancel = h('button', { class: 'btn', type: 'button' }, 'Cancel');
    const m = modal({
      content: [
        h(
          'div',
          { class: 'modal-body st-fr' },
          h('h3', 'Find & replace'),
          h('p', 'Change the same words everywhere on the website at once, for example a phone number, an email address or a name. Capital letters must match.'),
          h('div', { class: 'field' }, h('label', 'Find'), find),
          h('div', { class: 'field' }, h('label', 'Replace with'), repl),
          h('label', { class: 'st-check' }, links, h('span', 'Also change links (web addresses, email, phone and WhatsApp links)')),
          result,
        ),
        h('div', { class: 'modal-foot' }, cancel, go),
      ],
    });
    let plan = null;
    const update = () => {
      plan = planReplace(find.value, repl.value, links.checked);
      const pages = plan.pages.size;
      result.textContent = !find.value
        ? ''
        : plan.places
          ? `Found in ${plan.places} place${plan.places === 1 ? '' : 's'} on ${pages} page${pages === 1 ? '' : 's'}.`
          : find.value === repl.value
            ? 'The two are the same.'
            : 'Not found on the website.';
      go.disabled = !plan.changes.length;
    };
    find.addEventListener('input', update);
    repl.addEventListener('input', update);
    links.addEventListener('change', update);
    cancel.addEventListener('click', () => m.close());
    go.addEventListener('click', async () => {
      if (!plan?.changes.length) return;
      for (const { item, value } of plan.changes) {
        if (normalize(item.type, value) === normalize(item.type, saved(item))) edits.delete(item.key);
        else edits.set(item.key, value);
      }
      m.close();
      if (edits.size) await save();
      else render();
    });
    setTimeout(() => find.focus(), 60);
  }

  // #/site-text?find=1 opens Find & replace (e.g. from Website pages)
  load().then(() => ctx.query.find && state.data && openFindReplace());
}
