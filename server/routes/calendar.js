/**
 * "Academic calendar": the school year at a glance on the website.
 *
 * The website has its own calendar built in (published in site-content.json). Once admins save
 * one here, it is stored in site_data under 'calendar' and the website shows it instead:
 *   { year: "2026–27", events: [{ month: "Jun", day: "02", title, note, tag, album }] }
 * album (optional) names the Photo gallery album holding that day's photos.
 */
import express from 'express';
import { db, plain } from '../db.js';
import { HttpError, nowIso, plainText } from '../util.js';
import { readSiteContent } from './siteText.js';
import { albumPhotoCounts } from './content.js';

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The school year runs June to May. */
export const SCHOOL_MONTHS = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May'];
const MONTH_DAYS = { Jan: 31, Feb: 29, Mar: 31, Apr: 30, May: 31, Jun: 30, Jul: 31, Aug: 31, Sep: 30, Oct: 31, Nov: 30, Dec: 31 };
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const CALENDAR_TAGS = [
  { value: 'celebration', label: 'Celebration' },
  { value: 'learning', label: 'Learning' },
  { value: 'sports', label: 'Sports' },
  { value: 'arts', label: 'Arts' },
  { value: 'community', label: 'Community' },
  { value: 'milestone', label: 'Milestone' },
];
const TAG_VALUES = new Set(CALENDAR_TAGS.map((t) => t.value));
const MAX_EVENTS = 400;

/** "Jun", "jun", "June" or "Sept" -> "Jun"; null otherwise. */
function monthOf(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s.length < 3) return null;
  const i = MONTHS.findIndex((m, n) => s === m.toLowerCase() || s === MONTH_NAMES[n].toLowerCase() || (n === 8 && s === 'sept'));
  return i === -1 ? null : MONTHS[i];
}

/**
 * Check and tidy a calendar. Throws 422 with fields like { "events.3.title": "…" } (index into the
 * events as sent). lenient: skip bad events instead (used for the website's built-in calendar).
 */
export function cleanCalendar(body, { lenient = false } = {}) {
  const errors = {};
  const year = plainText(body?.year);
  if (!lenient && !year) errors.year = 'Enter the school year, e.g. 2026–27.';
  else if (!lenient && year.length > 20) errors.year = 'The school year is too long (20 characters at most).';

  let list = body?.events;
  if (!Array.isArray(list)) {
    if (!lenient) errors.events = 'The list of events is missing.';
    list = [];
  } else if (list.length > MAX_EVENTS) {
    if (!lenient) errors.events = `Too many events (${MAX_EVENTS} at most).`;
    list = list.slice(0, MAX_EVENTS);
  }

  const events = [];
  list.forEach((e, i) => {
    const err = {};
    const month = monthOf(e?.month);
    if (!month) err.month = 'Choose a month.';
    const n = Number(String(e?.day ?? '').trim());
    if (!Number.isInteger(n) || n < 1 || n > 31) err.day = 'Enter a day from 1 to 31.';
    else if (month && n > MONTH_DAYS[month]) err.day = `${MONTH_NAMES[MONTHS.indexOf(month)]} has only ${MONTH_DAYS[month]} days.`;
    const title = plainText(e?.title);
    if (!title) err.title = 'Add a title.';
    else if (title.length > 120) err.title = 'The title is too long (120 characters at most).';
    const note = plainText(e?.note);
    if (note.length > 240) err.note = 'The note is too long (240 characters at most).';
    const tag = String(e?.tag ?? '').trim().toLowerCase();
    if (!TAG_VALUES.has(tag)) err.tag = 'Choose a type.';
    const album = plainText(e?.album);
    if (album.length > 120) err.album = 'The album name is too long (120 characters at most).';

    if (Object.keys(err).length) {
      for (const [k, msg] of Object.entries(err)) errors[`events.${i}.${k}`] = msg;
      return;
    }
    events.push({ month, day: String(n).padStart(2, '0'), title, note, tag, album: album || null });
  });

  if (!lenient) {
    const bad = Object.entries(errors);
    if (bad.length) throw new HttpError(422, bad.length === 1 ? bad[0][1] : 'Some events need attention. Nothing was saved.', errors);
  }
  const order = (e) => SCHOOL_MONTHS.indexOf(e.month) * 100 + Number(e.day);
  events.sort((a, b) => order(a) - order(b)); // stable: same-day events keep their order
  return { year: year.slice(0, 20), events };
}

/** The saved calendar: { calendar, updated_at } or null. */
export function readCalendar() {
  const row = plain(db.prepare(`SELECT value, updated_at FROM site_data WHERE key = 'calendar'`).get());
  if (!row) return null;
  try {
    const calendar = JSON.parse(row.value);
    return calendar && Array.isArray(calendar.events) ? { calendar, updated_at: row.updated_at } : null;
  } catch {
    return null;
  }
}

/** The calendar for the website (null when the website should keep its own); events with an album get `photos`. */
export function publicCalendar(counts = albumPhotoCounts()) {
  const saved = readCalendar();
  if (!saved) return null;
  const { year, events } = saved.calendar;
  return { year, events: events.map((e) => (e.album ? { ...e, photos: counts.get(e.album) || 0 } : e)) };
}

/** "2025–26" + "Jan" + "15" -> "2026-01-15" (June–December fall in the first year). */
export function calendarDate(year, month, day) {
  const y = Number(String(year || '').match(/\d{4}/)?.[0]);
  const m = MONTHS.indexOf(month);
  if (!y || m === -1) return null;
  return `${m >= 5 ? y : y + 1}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Tag choices: the website's labels where it has them. */
function tagsFrom(websiteCalendar) {
  const labels = new Map();
  for (const t of Array.isArray(websiteCalendar?.tags) ? websiteCalendar.tags : []) {
    const value = String(t?.value ?? '').toLowerCase();
    const label = plainText(t?.label).slice(0, 40);
    if (TAG_VALUES.has(value) && label) labels.set(value, label);
  }
  return CALENDAR_TAGS.map((t) => ({ value: t.value, label: labels.get(t.value) || t.label }));
}

/* ---------------------------------------------------------------- admin routes */

export const calendarRouter = express.Router();

calendarRouter.get('/', async (req, res) => {
  const manifest = await readSiteContent(req.query.refresh === '1');
  const saved = readCalendar();
  res.json({
    calendar: saved?.calendar || null,
    updated_at: saved?.updated_at || null,
    website_default: manifest.calendar ? cleanCalendar(manifest.calendar, { lenient: true }) : null,
    tags: tagsFrom(manifest.calendar),
    website_url: manifest.base,
    error: manifest.error,
  });
});

calendarRouter.put('/', (req, res) => {
  const calendar = cleanCalendar(req.body);
  const now = nowIso();
  db.prepare(
    `INSERT INTO site_data (key, value, updated_by, updated_at) VALUES ('calendar', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(calendar), req.user?.id ?? null, now);
  res.json({ calendar, updated_at: now });
});

/** Go back to the calendar built into the website. */
calendarRouter.delete('/', (_req, res) => {
  db.prepare(`DELETE FROM site_data WHERE key = 'calendar'`).run();
  res.json({ ok: true });
});
