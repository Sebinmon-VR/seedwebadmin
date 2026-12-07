/**
 * Photo gallery albums and their school years. The website shows albums under year tabs; the
 * school year runs June to May and is written "2025–26" (with an en dash). An album's year is,
 * in this order:
 *   1. the school year set by hand under Album details (album_meta.academic_year)
 *   2. the event date set there (album_meta.event_date)
 *   3. the date of a published event that uses the album (events.album)
 *   4. the date of the academic-calendar day that uses the album
 *   5. a school year written in its name: "Annual Day 2025-26", "2025–26", "2025/26", "2025-2026"
 *   6. a year in its name ("Sports Day 2026"): 2025–26 if its first photo was added before
 *      June 2026, otherwise 2026–27
 *   7. the day its first photo was added
 * Dates and times are read in India time. Details are keyed by album name, so they stay with
 * the name (details of an album whose photos are all gone are simply not shown).
 */
import express from 'express';
import { db, plain, plainAll } from '../db.js';
import { HttpError, nowIso } from '../util.js';
import { readCalendar, calendarDate } from './calendar.js';

const INDIA_OFFSET_MS = 330 * 60000; // India has no daylight saving

/** YYYY-MM-DD in India for an ISO date-time; a plain YYYY-MM-DD is taken as it is. Null if unreadable. */
export function indiaDay(value) {
  const s = String(value ?? '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t + INDIA_OFFSET_MS).toISOString().slice(0, 10);
}

/** 2025 -> "2025–26" */
export const yearLabel = (start) => `${start}–${String((start + 1) % 100).padStart(2, '0')}`;

/** The school year (June to May) of a date: "2026-06-01" -> "2026–27", "2026-05-31" -> "2025–26". */
export function schoolYearOf(value) {
  const day = indiaDay(value);
  if (!day) return null;
  const y = Number(day.slice(0, 4));
  return yearLabel(Number(day.slice(5, 7)) >= 6 ? y : y - 1);
}

/**
 * A school year as typed ("2025-26", "2025–26", "2025 - 26") -> "2025–26".
 * Returns '' for empty input and null when it isn't a school year.
 */
export function parseSchoolYear(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  const m = s.match(/^((?:19|20)\d{2})\s*[-–]\s*(\d{2})$/);
  if (!m || (Number(m[1]) + 1) % 100 !== Number(m[2])) return null;
  return yearLabel(Number(m[1]));
}

/** The year written in an album name: { year: "2025–26" }, { single: 2026 } or null. */
function yearInName(name) {
  const s = String(name || '');
  for (const m of s.matchAll(/(?<!\d)((?:19|20)\d{2})\s*[-–—/]\s*(\d{4}|\d{2})(?!\d)/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (m[2].length === 2 ? (a + 1) % 100 === b : a + 1 === b) return { year: yearLabel(a) };
  }
  const single = s.match(/(?<!\d)((?:19|20)\d{2})(?!\d)/);
  return single ? { single: Number(single[1]) } : null;
}

/**
 * Everything (besides the photos) that decides albums' years, read once per request:
 * details set by hand, and the event or calendar day that uses each album.
 */
export function albumContext() {
  const meta = new Map(
    db.prepare('SELECT album, academic_year, event_date FROM album_meta').all().map((r) => [r.album, { academic_year: r.academic_year, event_date: r.event_date }]),
  );
  const linked = new Map(); // album -> { event_title, event_date, source: 'event' | 'calendar' }
  for (const e of db.prepare(`SELECT album, title, start_at FROM events WHERE status = 'published' AND album IS NOT NULL AND album <> '' ORDER BY start_at DESC`).all()) {
    if (!linked.has(e.album)) linked.set(e.album, { event_title: e.title, event_date: e.start_at, source: 'event' });
  }
  const cal = readCalendar()?.calendar;
  for (const e of cal?.events || []) {
    if (e.album && !linked.has(e.album)) linked.set(e.album, { event_title: e.title, event_date: calendarDate(cal.year, e.month, e.day), source: 'calendar' });
  }
  return { meta, linked };
}

/** The year "Automatic" gives (steps 2–7), and where it came from. */
function autoYear(album, firstAt, ownDate, link) {
  if (ownDate) return { year: schoolYearOf(ownDate), source: 'event_date' };
  const linkedYear = link?.event_date ? schoolYearOf(link.event_date) : null;
  if (linkedYear) return { year: linkedYear, source: link.source };
  const named = yearInName(album);
  if (named?.year) return { year: named.year, source: 'name' };
  const first = indiaDay(firstAt) || indiaDay(nowIso());
  if (named?.single) return { year: yearLabel(first < `${named.single}-06-01` ? named.single - 1 : named.single), source: 'name' };
  return { year: schoolYearOf(first), source: 'photos' };
}

/**
 * An album's year and dates. firstAt = when its first photo was added.
 *   year         the school year the website shows it under
 *   set_year     the year set by hand (null = automatic)       set_date  the event date set by hand
 *   auto_year    the year "Automatic" gives, auto_source = event_date | event | calendar | name | photos
 *   base_year    the year "Automatic" would give without set_date
 *   event_title, event_date   the event or calendar day using the album (event_date: set_date first)
 */
export function albumYear(album, firstAt, ctx) {
  const meta = ctx.meta.get(album) || {};
  const link = ctx.linked.get(album);
  const auto = autoYear(album, firstAt, meta.event_date, link);
  const base = meta.event_date ? autoYear(album, firstAt, null, link) : auto;
  return {
    year: meta.academic_year || auto.year,
    set_year: meta.academic_year || null,
    set_date: meta.event_date || null,
    auto_year: auto.year,
    auto_source: auto.source,
    base_year: base.year,
    base_source: base.source,
    event_title: link?.event_title ?? null,
    event_date: meta.event_date || link?.event_date || null,
    linked: !!link,
  };
}

/* ---------------------------------------------------------------- admin routes */

/** Albums for the admin's Photo gallery, newest first ('' = photos without an album). */
function adminAlbums(only) {
  const where = only === undefined ? '' : 'WHERE album = ?';
  const rows = plainAll(
    db
      .prepare(
        `SELECT COALESCE(album, '') AS album, COUNT(*) AS count, MAX(created_at) AS updated_at,
           MIN(CASE WHEN status = 'published' THEN created_at END) AS first_published, MIN(created_at) AS first_any
         FROM gallery ${where} GROUP BY COALESCE(album, '') ORDER BY updated_at DESC`,
      )
      .all(...(only === undefined ? [] : [only])),
  );
  const ctx = albumContext();
  return rows.map(({ first_published, first_any, ...r }) => {
    if (!r.album) return r;
    // the website goes by the published photos; an album that only has hidden ones goes by those
    const y = albumYear(r.album, first_published || first_any, ctx);
    return {
      ...r,
      year: y.year,
      academic_year: y.set_year,
      event_date: y.set_date,
      auto_year: y.auto_year,
      auto_source: y.auto_source,
      base_year: y.base_year,
      base_source: y.base_source,
      event_title: y.event_title,
      linked_date: ctx.linked.get(r.album)?.event_date || null,
    };
  });
}

export const albumsRouter = express.Router();

albumsRouter.get('/', (_req, res) => {
  res.json({ items: adminAlbums() });
});

/**
 * Set or clear an album's school year and event date: { album, academic_year, event_date }.
 * A field left out keeps its value; null or '' clears it. With both cleared the details are removed.
 */
albumsRouter.put('/meta', (req, res) => {
  const body = req.body || {};
  const album = typeof body.album === 'string' ? body.album.trim() : '';
  if (!album) throw new HttpError(422, 'Choose an album.', { album: 'Choose an album.' });
  if (!db.prepare('SELECT 1 FROM gallery WHERE album = ? LIMIT 1').get(album)) throw new HttpError(404, 'This album has no photos.');

  const current = plain(db.prepare('SELECT academic_year, event_date FROM album_meta WHERE album = ?').get(album)) || {};
  const errors = {};
  let year = current.academic_year ?? null;
  if ('academic_year' in body) {
    const parsed = parseSchoolYear(body.academic_year);
    if (parsed === null) errors.academic_year = 'Write the school year like 2025–26 (the second year follows the first).';
    else year = parsed || null;
  }
  let date = current.event_date ?? null;
  if ('event_date' in body) {
    const v = String(body.event_date ?? '').trim();
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
    if (v && !valid) errors.event_date = 'Enter a date (YYYY-MM-DD).';
    else date = v || null;
  }
  if (Object.keys(errors).length) throw new HttpError(422, Object.values(errors)[0], errors);

  if (!year && !date) db.prepare('DELETE FROM album_meta WHERE album = ?').run(album);
  else {
    db.prepare(
      `INSERT INTO album_meta (album, academic_year, event_date, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(album) DO UPDATE SET academic_year = excluded.academic_year, event_date = excluded.event_date, updated_at = excluded.updated_at`,
    ).run(album, year, date, nowIso());
  }
  res.json(adminAlbums(album)[0]);
});
