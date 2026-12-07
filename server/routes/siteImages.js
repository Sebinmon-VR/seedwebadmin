/**
 * "Website images" and "Website documents": every picture and document (PDF…) built into the
 * website, which admins can replace.
 *
 * The website publishes the list at <website>/site-images.json
 * ({ images: [{ key, src, label, pages, group, kind? }] }, kind "document" for documents, whose
 * keys start with "docs/"). This panel stores only the replacements; the website asks for them
 * (public API) and swaps them in. Until something is replaced, the website keeps its own file.
 */
import express from 'express';
import { db, plain, plainAll } from '../db.js';
import { uploader, cleanupRequestFiles, removeFile } from '../upload.js';
import { HttpError, nowIso, fileUrl } from '../util.js';
import { websiteUrl, readWebsiteJson } from '../website.js';

export { websiteUrl };

/** e.g. "team/principal", "gallery/yoga-day", "logo-footer", "docs/Academic-Calendar-2025-26" */
export const SITE_IMAGE_KEY = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*){0,4}$/i;
const isDocKey = (key) => key.startsWith('docs/');

/** { key: url } for every replaced picture or document (absolute URLs for the public API). */
export function siteImageMap(absolute = true) {
  const rows = plainAll(db.prepare('SELECT key, file FROM site_images').all());
  return Object.fromEntries(rows.map((r) => [r.key, fileUrl(r.file, absolute)]));
}

/* ---------------------------------------------------------------- the website's list */

function parseManifest(json, base) {
  const list = [
    ...(Array.isArray(json.images) ? json.images : []),
    ...(Array.isArray(json.documents) ? json.documents.map((d) => ({ kind: 'document', ...d })) : []),
  ];
  const seen = new Set();
  const images = list
    .filter((i) => i && SITE_IMAGE_KEY.test(String(i.key)) && typeof i.src === 'string' && !seen.has(i.key) && seen.add(i.key))
    .slice(0, 1500)
    .map((i) => {
      let src = null;
      try {
        const u = new URL(i.src, `${base}/`);
        if (u.protocol === 'https:' || u.protocol === 'http:') src = u.toString();
      } catch {
        /* skip */
      }
      const key = String(i.key);
      return {
        key,
        kind: i.kind === 'document' || isDocKey(key) ? 'document' : 'image',
        default_url: src,
        label: String(i.label || i.key).slice(0, 200),
        pages: (Array.isArray(i.pages) ? i.pages : []).map((p) => String(p).slice(0, 60)).slice(0, 20),
        // the website's page ids ("about", "all" for header/menu/footer), for editing page by page
        page_ids: (Array.isArray(i.page_ids) ? i.page_ids : []).map((p) => String(p).slice(0, 60)).filter((p) => /^[a-z0-9][a-z0-9_-]*$/i.test(p)).slice(0, 30),
        group: String(i.group || 'Other').slice(0, 60),
      };
    });
  return { images };
}

const readManifest = (force = false) => readWebsiteJson('site-images.json', { parse: parseManifest, empty: () => ({ images: [] }), force });

function itemFor(key, manifestItem, row) {
  return {
    key,
    kind: manifestItem?.kind || (isDocKey(key) ? 'document' : 'image'),
    label: manifestItem?.label || key,
    pages: manifestItem?.pages || [],
    page_ids: manifestItem?.page_ids || [],
    group: manifestItem ? manifestItem.group : 'No longer on the website',
    default_url: manifestItem?.default_url || null,
    url: row ? fileUrl(row.file) : null,
    original_name: row?.original_name || null,
    updated_at: row?.updated_at || null,
    on_website: !!manifestItem,
  };
}

/* ---------------------------------------------------------------- admin routes */

export const siteImagesRouter = express.Router();

siteImagesRouter.get('/', async (req, res) => {
  const manifest = await readManifest(req.query.refresh === '1');
  const rows = new Map(plainAll(db.prepare('SELECT * FROM site_images').all()).map((r) => [r.key, r]));
  const items = manifest.images.map((m) => itemFor(m.key, m, rows.get(m.key)));
  const listed = new Set(items.map((i) => i.key));
  // replacements for files the website no longer uses (kept so they can be cleaned up)
  for (const [key, row] of rows) if (!listed.has(key)) items.push(itemFor(key, null, row));
  res.json({ website_url: manifest.base, error: manifest.error, items });
});

function saveReplacement(req, res, key) {
  const file = req.saved.file[0];
  const old = plain(db.prepare('SELECT file FROM site_images WHERE key = ?').get(key));
  db.prepare(
    `INSERT INTO site_images (key, file, original_name, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET file = excluded.file, original_name = excluded.original_name,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(key, file, String(req.files.file[0].originalname || '').slice(0, 200), req.user?.id ?? null, nowIso());
  if (old?.file && old.file !== file) removeFile(old.file);
  const row = plain(db.prepare('SELECT * FROM site_images WHERE key = ?').get(key));
  res.json(itemFor(key, null, row));
}

/** Replace a picture: multipart with `key` and `file` (an image). */
siteImagesRouter.post('/replace', uploader({ file: 'image' }), (req, res) => {
  const key = String(req.body?.key || '').trim();
  if (!SITE_IMAGE_KEY.test(key) || isDocKey(key)) {
    cleanupRequestFiles(req);
    throw new HttpError(422, isDocKey(key) ? 'This is a document. Replace it under Website documents.' : 'Unknown picture.', { key: 'invalid' });
  }
  if (!req.saved?.file?.[0]) throw new HttpError(422, 'Choose an image to upload.', { file: 'required' });
  saveReplacement(req, res, key);
});

/** Replace a document: multipart with `key` (starting with "docs/") and `file` (PDF, Word, Excel…). */
siteImagesRouter.post('/replace-document', uploader({ file: 'file' }), (req, res) => {
  const key = String(req.body?.key || '').trim();
  if (!SITE_IMAGE_KEY.test(key) || !isDocKey(key)) {
    cleanupRequestFiles(req);
    throw new HttpError(422, 'Unknown document.', { key: 'invalid' });
  }
  if (!req.saved?.file?.[0]) throw new HttpError(422, 'Choose a file to upload.', { file: 'required' });
  saveReplacement(req, res, key);
});

/** Go back to the website's built-in picture or document: JSON { key }. */
siteImagesRouter.post('/reset', (req, res) => {
  const key = String(req.body?.key || '').trim();
  const row = plain(db.prepare('SELECT file FROM site_images WHERE key = ?').get(key));
  if (!row) throw new HttpError(404, 'This has not been replaced.');
  db.prepare('DELETE FROM site_images WHERE key = ?').run(key);
  removeFile(row.file);
  res.json({ ok: true });
});
