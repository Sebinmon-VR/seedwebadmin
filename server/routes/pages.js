/**
 * "Pages": pages made in the panel, and which of the website's own pages are hidden.
 *
 * A page made here has a title, a cover picture, rich-text content and, optionally, one of the
 * forms from "Forms". The website shows it at page.html?slug=<slug> and adds its link to the
 * menu (menu_group says where). Deleting it takes it off the website for good.
 *
 * The website's own pages (About, Sports…) are files of the website, so they cannot be deleted
 * from here; they can be hidden instead: the website then removes every link to them and sends
 * visitors who open one to the home page. Hidden pages are kept in site_data ('hidden_pages').
 *
 * Which modules of the panel are switched off ('modules_off') is kept the same way.
 */
import express from 'express';
import { db, plain, plainAll, readData, writeData } from '../db.js';
import { crudRouter, uniqueValue, truthy } from '../crud.js';
import { HttpError, nowIso, slugify, fileUrl, absolutizeHtml } from '../util.js';
import { findPublishedForm, publicForm } from './forms.js';
import { publicSections, deleteSectionsOf } from './sections.js';

/** Where a page's link appears: not at all, in the full menu, or also in one of the top bar's lists. */
export const MENU_GROUPS = ['menu', 'about', 'academics', 'student-life', 'gallery', 'none'];
export const DEFAULT_SORT_ORDER = 100;

const pageFields = [
  { name: 'title', type: 'text', required: true, max: 200, label: 'Title' },
  { name: 'slug', type: 'text', max: 80, label: 'Web address' },
  { name: 'menu_label', type: 'text', max: 60, label: 'Name in the menu' },
  { name: 'menu_group', type: 'enum', values: MENU_GROUPS, label: 'Place in the menu' },
  { name: 'summary', type: 'longtext', max: 400, label: 'Short introduction' },
  { name: 'content', type: 'html', label: 'Content' },
  { name: 'form_id', type: 'int', min: 1, label: 'Form' },
  { name: 'sort_order', type: 'int', label: 'Order' },
  { name: 'status', type: 'enum', values: ['published', 'draft'], label: 'Status' },
];

const pagesCrud = crudRouter({
  table: 'pages',
  fields: pageFields,
  files: { cover_image: 'image' },
  search: ['title', 'menu_label', 'summary'],
  filters: ['status'],
  sort: 'sort_order, title COLLATE NOCASE',
  prepare(data, { existing }) {
    if ('slug' in data || !existing) {
      data.slug = uniqueValue('pages', 'slug', slugify(data.slug || data.title || existing?.title), existing?.id);
    }
    if (data.form_id && !db.prepare('SELECT id FROM forms WHERE id = ?').get(data.form_id)) {
      throw new HttpError(422, 'That form no longer exists. Choose another one.', { form_id: 'invalid' });
    }
    // emptied choices go back to their defaults rather than breaking a NOT NULL column
    if ('sort_order' in data && data.sort_order === null) data.sort_order = DEFAULT_SORT_ORDER;
    if ('menu_group' in data && data.menu_group === null) data.menu_group = existing?.menu_group ?? 'menu';
    if ('status' in data && data.status === null) data.status = existing?.status ?? 'published';
  },
  serialize(p) {
    p.form_name = p.form_id ? db.prepare('SELECT name FROM forms WHERE id = ?').get(p.form_id)?.name || null : null;
    return p;
  },
});

/* ---------------------------------------------------------------- the website's own pages */

const PAGE_ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
/** Pages the website cannot do without: home, the page that shows a news post, and the one that shows pages made here. */
const NEVER_HIDE = new Set(['index', 'all', 'post', 'page']);

export function hiddenPages() {
  const list = readData('hidden_pages', []);
  return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && PAGE_ID.test(id) && !NEVER_HIDE.has(id)) : [];
}

export const pagesRouter = express.Router();

pagesRouter.get('/visibility', (_req, res) => res.json({ hidden: hiddenPages() }));

/** { page: "cca", hidden: true } hides one of the website's own pages; hidden: false brings it back. */
pagesRouter.put('/visibility', (req, res) => {
  const page = String(req.body?.page || '');
  if (!PAGE_ID.test(page)) throw new HttpError(422, 'Unknown page.');
  if (NEVER_HIDE.has(page)) throw new HttpError(422, 'This page is needed by the rest of the website, so it cannot be hidden.');
  const hidden = new Set(hiddenPages());
  if (truthy(req.body?.hidden)) hidden.add(page);
  else hidden.delete(page);
  writeData('hidden_pages', [...hidden].sort(), req.user?.id ?? null);
  res.json({ hidden: hiddenPages() });
});

// a deleted page takes the sections added to it along
pagesRouter.delete('/:id', (req, _res, next) => {
  if (/^\d+$/.test(req.params.id)) deleteSectionsOf(`custom-${req.params.id}`);
  next();
});
pagesRouter.use(pagesCrud);

/* ---------------------------------------------------------------- for the website */

const pageScope = `status = 'published'`;

/** Links for the website's menus: every published page, in order. */
export function publicPageLinks() {
  return plainAll(db.prepare(`SELECT * FROM pages WHERE ${pageScope} ORDER BY sort_order, title COLLATE NOCASE, id LIMIT 200`).all()).map((p) => ({
    id: p.id,
    slug: p.slug,
    title: p.title,
    menu_label: p.menu_label || p.title,
    menu_group: MENU_GROUPS.includes(p.menu_group) ? p.menu_group : 'menu',
    summary: p.summary,
    cover_image_url: fileUrl(p.cover_image, true),
  }));
}

/** One published page with its content and its form (when that form is published), or null. */
export function publicPage(slug) {
  const p = plain(db.prepare(`SELECT * FROM pages WHERE ${pageScope} AND slug = ?`).get(String(slug)));
  if (!p) return null;
  const form = p.form_id ? findPublishedForm('id', p.form_id) : null;
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    menu_label: p.menu_label || p.title,
    summary: p.summary,
    cover_image_url: fileUrl(p.cover_image, true),
    content: absolutizeHtml(p.content),
    form: form ? publicForm(form) : null,
    sections: publicSections(`custom-${p.id}`),
    updated_at: p.updated_at,
  };
}

/* ---------------------------------------------------------------- modules of the panel */

/** Parts of the panel that can be switched off when a school does not use them. */
export const MODULES = ['news', 'media', 'forms', 'school', 'admissions'];

export function modulesOff() {
  const list = readData('modules_off', []);
  return Array.isArray(list) ? list.filter((m) => MODULES.includes(m)) : [];
}

export const modulesRouter = express.Router();
modulesRouter.get('/', (_req, res) => res.json({ modules: MODULES, off: modulesOff() }));
modulesRouter.put('/', (req, res) => {
  const off = Array.isArray(req.body?.off) ? [...new Set(req.body.off.filter((m) => MODULES.includes(m)))] : [];
  writeData('modules_off', off, req.user?.id ?? null);
  res.json({ modules: MODULES, off, updated_at: nowIso() });
});
