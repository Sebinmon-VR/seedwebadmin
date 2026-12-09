/**
 * "Sections": blocks an admin adds to a page of the website from the on-page editor (Pages).
 *
 * A section belongs to a page ("about", "sports"… for the website's own pages, "custom-12" for
 * page 12 made under Pages) and sits after one of that page's own sections (`after`: the id of
 * that section; '' is the first free spot, and an unknown id puts it at the end). Sections that
 * share a spot are ordered by sort_order.
 *
 * Kinds: text · text-image · banner (a call to action) · cards · image · form.
 * The website asks for a page's published sections and draws them with its own styles.
 */
import express from 'express';
import { db, plainAll } from '../db.js';
import { crudRouter } from '../crud.js';
import { HttpError, fileUrl, absolutizeHtml, plainText, isHttpUrl } from '../util.js';
import { findPublishedForm, publicForm } from './forms.js';

export const SECTION_TYPES = ['text', 'text-image', 'banner', 'cards', 'image', 'form'];
export const SECTION_STYLES = ['light', 'tint', 'dark'];
const PAGE_KEY = /^[a-z0-9][a-z0-9-]{0,59}$/;
const ANCHOR = /^(#\d{1,3}|[A-Za-z][\w-]{0,79})?$/;
const MAX_CARDS = 6;

/** [{ title, text }] from whatever was sent; at most six cards. */
function cleanItems(input) {
  let list = input;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      throw new HttpError(422, 'The cards could not be read.', { items: 'invalid' });
    }
  }
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_CARDS).map((c) => ({ title: plainText(c?.title).slice(0, 120), text: plainText(c?.text).slice(0, 600) }));
}

/** A web, email or phone link, or a page of the website ("admissions.html#enquire"). */
function cleanLink(v) {
  const out = String(v).trim();
  if (/[\u0000-\u001f\u007f<>"`\\]/.test(out) || out.startsWith('//')) throw new HttpError(422, 'This link is not valid.', { button_link: 'invalid' });
  const scheme = out.match(/^([a-z][a-z0-9+.-]*):/i)?.[1].toLowerCase();
  if (scheme && !['http', 'https', 'mailto', 'tel'].includes(scheme)) {
    throw new HttpError(422, 'Links must start with https://, mailto: or tel:, or point to a page of the website (e.g. admissions.html).', { button_link: 'invalid' });
  }
  if ((scheme === 'http' || scheme === 'https') && !isHttpUrl(out)) throw new HttpError(422, 'This link is not valid.', { button_link: 'invalid' });
  return out;
}

const parseItems = (raw) => {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

const sectionsCrud = crudRouter({
  table: 'sections',
  fields: [
    { name: 'page', type: 'text', required: true, max: 60, label: 'Page' },
    { name: 'after', type: 'text', max: 80, label: 'Place' },
    { name: 'sort_order', type: 'int', label: 'Order' },
    { name: 'type', type: 'enum', values: SECTION_TYPES, required: true, label: 'Kind of section' },
    { name: 'style', type: 'enum', values: SECTION_STYLES, label: 'Background' },
    { name: 'title', type: 'text', max: 200, label: 'Heading' },
    { name: 'body', type: 'html', label: 'Text' },
    { name: 'image_side', type: 'enum', values: ['left', 'right'], label: 'Side of the picture' },
    { name: 'button_label', type: 'text', max: 60, label: 'Words on the button' },
    { name: 'button_link', type: 'text', max: 500, label: 'Link of the button' },
    { name: 'items', type: 'longtext', label: 'Cards' },
    { name: 'form_id', type: 'int', min: 1, label: 'Form' },
    { name: 'status', type: 'enum', values: ['published', 'draft'], label: 'Status' },
  ],
  files: { image: 'image' },
  filters: ['page', 'status'],
  sort: 'sort_order ASC, id ASC',
  prepare(data, { existing }) {
    if ('page' in data && !PAGE_KEY.test(data.page || '')) throw new HttpError(422, 'Unknown page.', { page: 'invalid' });
    if ('after' in data) {
      data.after = data.after ?? '';
      if (!ANCHOR.test(data.after)) throw new HttpError(422, 'Unknown place on the page.', { after: 'invalid' });
    }
    if ('items' in data) data.items = JSON.stringify(cleanItems(data.items));
    if (data.button_link) data.button_link = cleanLink(data.button_link);
    if (data.form_id && !db.prepare('SELECT id FROM forms WHERE id = ?').get(data.form_id)) {
      throw new HttpError(422, 'That form no longer exists. Choose another one.', { form_id: 'invalid' });
    }
    for (const [name, fallback] of [['sort_order', 0], ['style', 'light'], ['image_side', 'right'], ['status', 'published']]) {
      if (name in data && data[name] === null) data[name] = existing?.[name] ?? fallback;
    }
  },
  serialize(s) {
    s.items = parseItems(s.items);
    // the editor shows the page as visitors will see it, so it gets what the website gets
    s.image_url = fileUrl(s.image, true);
    s.body = absolutizeHtml(s.body);
    const form = s.form_id ? findPublishedForm('id', s.form_id) : null;
    s.form = form ? publicForm(form) : null;
    return s;
  },
});

export const sectionsRouter = express.Router();
// the cards arrive as a list in JSON requests; fields are read as text
sectionsRouter.use((req, _res, next) => {
  if (req.body && Array.isArray(req.body.items)) req.body.items = JSON.stringify(req.body.items);
  next();
});
sectionsRouter.use(sectionsCrud);

/* ---------------------------------------------------------------- for the website */

/** The published sections of one page, in order. */
export function publicSections(page) {
  if (!PAGE_KEY.test(String(page))) return [];
  return plainAll(db.prepare(`SELECT * FROM sections WHERE status = 'published' AND page = ? ORDER BY sort_order, id LIMIT 60`).all(String(page))).map((s) => {
    const form = s.form_id ? findPublishedForm('id', s.form_id) : null;
    return {
      id: s.id,
      after: s.after || '',
      type: SECTION_TYPES.includes(s.type) ? s.type : 'text',
      style: SECTION_STYLES.includes(s.style) ? s.style : 'light',
      title: s.title || '',
      body: absolutizeHtml(s.body) || '',
      image_url: fileUrl(s.image, true),
      image_side: s.image_side === 'left' ? 'left' : 'right',
      button_label: s.button_label || '',
      button_link: s.button_link || '',
      items: parseItems(s.items),
      form: form ? publicForm(form) : null,
    };
  });
}

/** The pages that have sections, so the website only asks when there is something to show. */
export const sectionPages = () => db.prepare(`SELECT DISTINCT page FROM sections WHERE status = 'published'`).all().map((r) => r.page);

/** A page made under Pages was deleted: its sections go with it. */
export function deleteSectionsOf(page) {
  db.prepare('DELETE FROM sections WHERE page = ?').run(String(page));
}
