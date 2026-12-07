import { h, icon, spinner, emptyState, badge } from '../ui.js';
import { api } from '../api.js';
import { pageHead } from '../resource.js';
import { siteText } from './siteText.js';
import { siteImages } from './siteImages.js';
import { siteDocuments } from './siteDocuments.js';

/**
 * Website pages: edit the website the way it looks to visitors, one page at a time.
 *  #/website              every page as a card (a photo from it, how much can be changed)
 *  #/website?page=about   that page: its Words, Pictures and Documents in one place
 * The words, pictures and documents screens are the same ones as under "All words" etc.,
 * shown for this page only.
 */

/** Pictures and documents name their pages ("About", "Menu"); newer websites also send page ids. */
const LABEL_ALIASES = { index: ['home'], all: ['menu', 'footer'], gallery: ['gallery', 'photo gallery'], news: ['news', 'news & notices'], post: ['articles'], cca: ['cca', 'activities (cca)'] };
const onPage = (pageId, pageLabel) => (item) => {
  if (item.page_ids?.length) return item.page_ids.includes(pageId);
  const names = [...(LABEL_ALIASES[pageId] || []), String(pageLabel), pageId, pageId.replace(/-/g, ' ')].map((s) => s.toLowerCase());
  return (item.pages || []).some((p) => names.includes(String(p).toLowerCase()));
};
const DESCRIBE = { all: 'The top bar, menu and footer, shown on every page' };

export async function website(root, ctx) {
  const host = h('div', spinner());
  root.append(host);
  let words;
  let media;
  try {
    [words, media] = await Promise.all([api('/api/admin/site-text'), api('/api/admin/site-images').catch(() => ({ items: [] }))]);
  } catch (e) {
    host.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load your website’s pages', text: e.message }));
    return;
  }
  if (words.error === 'missing') {
    host.replaceChildren(
      emptyState({
        iconName: 'layout',
        title: 'Add your website’s address first',
        text: 'The panel reads your pages from the website. Enter its address in Website settings.',
        action: h('a', { class: 'btn btn-primary', href: '#/settings' }, 'Open Website settings'),
      }),
    );
    return;
  }
  const pages = words.pages.filter((p) => words.items.some((i) => i.page === p.id));
  const page = pages.find((p) => p.id === ctx.query.page);
  host.remove();
  if (page) return editPage(root, ctx, page, words, media);
  pickPage(root, pages, words, media);
}

/* ---------------------------------------------------------------- every page */

function pickPage(root, pages, words, media) {
  const site = words.website_url;
  const cards = pages.map((p) => {
    const its = words.items.filter((i) => i.page === p.id);
    const pics = media.items.filter((i) => i.kind !== 'document' && onPage(p.id, p.label)(i));
    const changed = its.filter((i) => i.value !== null).length + pics.filter((i) => i.url).length;
    // prefer a photo from the page's own folder (home/…, sports/…), so the cards look different
    const own = p.id === 'index' ? 'home/' : `${p.id}/`;
    const photo = (i) => !/\.png(\?|$)/i.test(i.url || i.default_url || '');
    const cover = pics.find((i) => i.key.startsWith(own) && photo(i)) || pics.find((i) => !i.key.startsWith('gallery/') && photo(i)) || pics.find(photo) || pics[0];
    const src = cover && (cover.url || cover.default_url);
    return h(
      'a',
      { class: `page-card${p.id === 'all' ? ' page-card--all' : ''}`, href: `#/website?page=${encodeURIComponent(p.id)}` },
      h('span', { class: 'page-card__img' }, src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async' }) : icon(p.id === 'all' ? 'layout' : 'file')),
      h(
        'span',
        { class: 'page-card__text' },
        h('strong', p.id === 'all' ? 'Header, menu & footer' : p.label),
        h('span', DESCRIBE[p.id] || `${its.length} texts${pics.length ? ` · ${pics.length} pictures` : ''}`),
      ),
      changed ? badge(`${changed} changed`, 'green') : null,
    );
  });
  root.append(
    pageHead(
      'Edit your website',
      'Choose a page to change its words, pictures and documents. The website shows your changes within a minute.',
      h('a', { class: 'btn', href: '#/site-text?find=1' }, icon('replace'), 'Find & replace'),
      site && h('a', { class: 'btn', href: site, target: '_blank', rel: 'noopener' }, icon('external'), 'View my website'),
    ),
    h('p', { class: 'hint' }, icon('alert'), h('span', 'Tip: to change a phone number or email everywhere at once, use ', h('a', { href: '#/site-text?find=1' }, 'Find & replace'), '.')),
    h('div', { class: 'page-cards' }, cards),
  );
}

/* ---------------------------------------------------------------- one page */

function editPage(root, ctx, page, words, media) {
  const site = words.website_url;
  const filter = onPage(page.id, page.label);
  const nWords = words.items.filter((i) => i.page === page.id).length;
  const nPics = media.items.filter((i) => i.kind !== 'document' && filter(i)).length;
  const nDocs = media.items.filter((i) => i.kind === 'document' && filter(i)).length;
  const tabs = [
    { id: 'words', label: 'Words', count: nWords, icon: 'type' },
    { id: 'pictures', label: 'Pictures', count: nPics, icon: 'image' },
    { id: 'documents', label: 'Documents', count: nDocs, icon: 'fileDown' },
  ].filter((t) => t.count || t.id === 'words');
  let current = tabs.find((t) => t.id === ctx.query.tab)?.id || 'words';
  const body = h('div', { class: 'page-edit-body' });
  const tabBar = h('div', { class: 'seg-tabs', role: 'tablist' });

  const show = (id) => {
    current = id;
    ctx.replaceQuery?.({ page: page.id, tab: id === 'words' ? '' : id });
    tabBar.replaceChildren(
      ...tabs.map((t) =>
        h('button', { type: 'button', role: 'tab', class: t.id === id ? 'active' : '', 'aria-selected': String(t.id === id), onclick: () => t.id !== current && guarded(() => show(t.id)) }, icon(t.icon), t.label, h('span', { class: 'seg-count' }, t.count)),
      ),
    );
    body.replaceChildren();
    const sub = { ...ctx, embedded: true, lockPage: true, onPage: filter, query: { page: page.id } };
    if (id === 'words') siteText(body, sub);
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

  const url = site && page.url ? `${site}/${page.url}` : site;
  root.append(
    h('a', { class: 'back-link', href: '#/website' }, icon('chevronLeft'), 'All pages'),
    pageHead(
      page.id === 'all' ? 'Header, menu & footer' : page.label,
      page.id === 'all' ? 'These appear on every page of your website. Change them once here.' : 'Change the words, pictures and documents on this page. Click into any text to edit it.',
      url && h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener' }, icon('external'), 'View this page'),
    ),
    tabBar,
    body,
  );
  show(current);
}
