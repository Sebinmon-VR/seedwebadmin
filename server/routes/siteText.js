/**
 * "Website text": every heading, paragraph, button and link built into the website, which
 * admins can change.
 *
 * The website publishes its words at <website>/site-content.json:
 *   { version, generated, pages: [{ id, label, url }],
 *     items: [{ key, page, section, anchor, type, label, default, parent? }], calendar }
 * This panel stores only the changed words (site_text); the website asks for them (public API)
 * and swaps them in. Until a text is changed, the website keeps its own words.
 *
 * The kind of value is worked out from the key, so saving never depends on reading the list:
 *   "page/section/h2-3fa9c1"           text   inline HTML (italic, bold, links, line breaks)
 *   "page/head/title-1a2b3c"           title  plain words
 *   "…@href"                           link   a web address, mailto:, tel: or a page on the website
 *   "…@data-video" / "…@data-id"       video  a YouTube video (stored as its 11-character id)
 *   "…@content", "…@data-name" …       plain  plain words
 */
import express from 'express';
import sanitize from 'sanitize-html';
import { db, tx, plainAll } from '../db.js';
import { HttpError, nowIso, isHttpUrl, collapseSpace, plainText } from '../util.js';
import { readWebsiteJson } from '../website.js';

export const SITE_TEXT_KEY = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_.-]*){1,3}(@[a-z][a-z-]*)?$/;
export const validTextKey = (k) => typeof k === 'string' && k.length <= 160 && SITE_TEXT_KEY.test(k);

/** text | title | link | video | plain, from the key alone. */
export function textType(key) {
  const at = key.indexOf('@');
  if (at === -1) return key.split('/').pop().startsWith('title-') ? 'title' : 'text';
  const attr = key.slice(at + 1);
  if (attr === 'href') return 'link';
  if (attr === 'data-video' || attr === 'data-id') return 'video';
  return 'plain';
}

/* ---------------------------------------------------------------- cleaning saved values */

class Invalid extends Error {}

const INLINE_HTML = {
  allowedTags: ['em', 'i', 'strong', 'b', 'u', 's', 'small', 'sup', 'sub', 'mark', 'br', 'a'],
  allowedAttributes: { a: ['href', 'target', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowProtocolRelative: false,
  transformTags: {
    a: (tagName, attribs) => {
      if (attribs.target !== '_blank') return { tagName, attribs };
      const rel = new Set(String(attribs.rel || '').split(/\s+/).filter(Boolean));
      rel.add('noopener');
      return { tagName, attribs: { ...attribs, rel: [...rel].join(' ') } };
    },
  },
};

/** The 11-character id of a YouTube video, from a link or a bare id; null when it isn't one. */
export function youtubeId(input) {
  const v = String(input ?? '').trim();
  if (/^[\w-]{11}$/.test(v)) return v;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') || u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]+)/)?.[1] || null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

const LINK_SCHEMES = ['http', 'https', 'mailto', 'tel'];

function cleanLink(v) {
  const out = v.trim();
  if (!out) throw new Invalid('Add a link.');
  if (out.length > 2000) throw new Invalid('This link is too long (2000 characters at most).');
  // control characters, quotes and backslashes have no place in a link (and "\\host" acts like "//host")
  if (/[\u0000-\u001f\u007f<>"`\\]/.test(out) || out.startsWith('//')) throw new Invalid('This link is not valid.');
  const scheme = out.match(/^([a-z][a-z0-9+.-]*):/i)?.[1].toLowerCase();
  if (scheme && !LINK_SCHEMES.includes(scheme)) {
    throw new Invalid('Links must start with https://, mailto: or tel:, or point to a page of the website (e.g. admissions.html#enquire).');
  }
  if ((scheme === 'http' || scheme === 'https') && !isHttpUrl(out)) throw new Invalid('This link is not valid.');
  return out;
}

/** Clean a value for its type. Throws Invalid (with a message for the admin) when it can't be used. */
export function cleanTextValue(type, raw) {
  const v = String(raw ?? '');
  switch (type) {
    case 'text': {
      const out = collapseSpace(sanitize(v, INLINE_HTML));
      if (out.length > 5000) throw new Invalid('This text is too long (5000 characters at most).');
      return out;
    }
    case 'title':
    case 'plain': {
      const out = plainText(v);
      if (!out && type === 'title') throw new Invalid('The page title cannot be empty.');
      if (out.length > 1000) throw new Invalid('This text is too long (1000 characters at most).');
      return out;
    }
    case 'link':
      return cleanLink(v);
    case 'video': {
      const id = youtubeId(v);
      if (!id) throw new Invalid('Paste a YouTube link');
      return id;
    }
    default:
      throw new Invalid('Unknown kind of text.');
  }
}

/** Is a cleaned value the same as the website's own words? */
function sameAsDefault(type, value, def) {
  if (typeof def !== 'string') return false;
  try {
    return cleanTextValue(type, def) === value;
  } catch {
    return def === value;
  }
}

/* ---------------------------------------------------------------- the website's list */

const PAGE_ID = /^[a-z0-9][a-z0-9_-]*$/i;
/** A page address relative to the website ("about.html", "news/index.html"); null when it isn't one. */
const pageUrl = (u) => (typeof u === 'string' && u.length <= 200 && /^(?![a-z][a-z0-9+.-]*:|\/\/)[\w./%-]*(#[\w-]*)?$/i.test(u) ? u.replace(/^\/+/, '') : null);
const str = (v, max) => (v === null || v === undefined ? '' : String(v)).slice(0, max);

function parseContent(json) {
  const pages = [];
  const pageIds = new Set();
  for (const p of Array.isArray(json.pages) ? json.pages.slice(0, 300) : []) {
    const id = String(p?.id ?? '');
    if (!PAGE_ID.test(id) || pageIds.has(id)) continue;
    pageIds.add(id);
    pages.push({ id, label: str(p.label || id, 120), url: pageUrl(p.url) });
  }

  const seen = new Set();
  const items = [];
  for (const i of Array.isArray(json.items) ? json.items : []) {
    if (!i || !validTextKey(i.key) || seen.has(i.key)) continue;
    seen.add(i.key);
    const page = PAGE_ID.test(String(i.page ?? '')) ? String(i.page) : i.key.split('/')[0];
    if (!pageIds.has(page)) {
      // every item belongs to a listed page, even if the website forgot to list it
      pageIds.add(page);
      pages.push({ id: page, label: page, url: null });
    }
    items.push({
      key: i.key,
      page,
      section: str(i.section || 'Other', 120),
      anchor: typeof i.anchor === 'string' && /^[\w-]{1,120}$/.test(i.anchor) ? i.anchor : null,
      type: textType(i.key),
      label: str(i.label || 'Text', 120),
      default: str(i.default, 20000),
      ...(validTextKey(i.parent) && i.parent !== i.key ? { parent: i.parent } : {}),
    });
    if (items.length >= 20000) break;
  }

  const calendar = json.calendar && typeof json.calendar === 'object' && !Array.isArray(json.calendar) ? json.calendar : null;
  return { pages, items, calendar };
}

/** The website's site-content.json: { base, error, pages, items, calendar } (calendar as published, unchecked). */
export const readSiteContent = (force = false) =>
  readWebsiteJson('site-content.json', { parse: parseContent, empty: () => ({ pages: [], items: [], calendar: null }), force });

/** { key: value } for every changed text (public API). */
export function siteTextMap() {
  return Object.fromEntries(db.prepare('SELECT key, value FROM site_text').all().map((r) => [r.key, r.value]));
}

/* ---------------------------------------------------------------- admin routes */

export const siteTextRouter = express.Router();

siteTextRouter.get('/', async (req, res) => {
  const manifest = await readSiteContent(req.query.refresh === '1');
  const rows = new Map(plainAll(db.prepare('SELECT key, value, original, updated_at FROM site_text').all()).map((r) => [r.key, r]));
  const items = manifest.items.map((m) => {
    const row = rows.get(m.key);
    return { ...m, value: row ? row.value : null, updated_at: row?.updated_at || null, on_website: true };
  });
  const listed = new Set(items.map((i) => i.key));
  // changes to words the website no longer has (kept so they can be looked at and deleted)
  for (const [key, row] of rows) {
    if (listed.has(key)) continue;
    items.push({
      key,
      page: '__gone',
      section: 'No longer on the website',
      anchor: null,
      type: textType(key),
      label: 'Removed text',
      default: row.original,
      value: row.value,
      updated_at: row.updated_at,
      on_website: false,
    });
  }
  res.json({ website_url: manifest.base, error: manifest.error, pages: manifest.pages, items });
});

/**
 * Save changes: { changes: [{ key, value }] }. value null (or the website's own words) removes
 * the change. Everything is checked first; if anything is wrong, nothing is saved (422 with
 * fields: { key: message }).
 */
siteTextRouter.put('/', async (req, res) => {
  const changes = req.body?.changes;
  if (!Array.isArray(changes) || !changes.length) throw new HttpError(422, 'There is nothing to save.');
  if (changes.length > 500) throw new HttpError(422, 'Too many changes at once (500 at most). Save them in smaller steps.');

  const manifest = await readSiteContent();
  const defaults = new Map(manifest.items.map((i) => [i.key, i.default]));
  const errors = {};
  const ops = new Map();
  for (const c of changes) {
    const key = c?.key;
    if (!validTextKey(key)) {
      errors[typeof key === 'string' && key ? key.slice(0, 160) : '?'] = 'Unknown text.';
      continue;
    }
    if (c.value === null || c.value === undefined) {
      ops.set(key, { key, value: null });
      continue;
    }
    if (typeof c.value !== 'string' && typeof c.value !== 'number') {
      errors[key] = 'This is not text.';
      continue;
    }
    const type = textType(key);
    let value;
    try {
      value = cleanTextValue(type, c.value);
    } catch (err) {
      if (!(err instanceof Invalid)) throw err;
      errors[key] = err.message;
      continue;
    }
    const def = defaults.get(key);
    ops.set(key, sameAsDefault(type, value, def) ? { key, value: null } : { key, value, original: def ?? null });
  }
  const bad = Object.entries(errors);
  if (bad.length) {
    throw new HttpError(422, bad.length === 1 ? bad[0][1] : `${bad.length} texts need attention. Nothing was saved.`, errors);
  }

  const now = nowIso();
  const del = db.prepare('DELETE FROM site_text WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO site_text (key, value, original, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, original = COALESCE(excluded.original, site_text.original),
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  );
  tx(() => {
    for (const op of ops.values()) {
      if (op.value === null) del.run(op.key);
      else upsert.run(op.key, op.value, op.original, req.user?.id ?? null, now);
    }
  });
  res.json({ items: [...ops.values()].map((o) => ({ key: o.key, value: o.value, updated_at: o.value === null ? null : now })) });
});
