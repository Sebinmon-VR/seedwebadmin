/**
 * "Student strength": how many children study in each section, for the website. Stored in
 * site_data under 'strength':
 *   { year: "2026–27" | null, sections: [{ name, children, note }] }
 * The website also gets each section's number of teachers: the published people under
 * Faculty & PTA whose group has the same name (capitals don't matter).
 */
import express from 'express';
import { db, plain, plainAll } from '../db.js';
import { HttpError, nowIso, plainText } from '../util.js';
import { teacherCounts } from './people.js';

const MAX_SECTIONS = 20;
const MAX_CHILDREN = 100000;

/** "2026-27" or "2026 – 27" -> "2026–27"; anything else is kept as written. */
const tidyYear = (s) => s.replace(/^(\d{4})\s*[-–—]\s*(\d{2})$/, '$1–$2');

/**
 * Check and tidy the numbers. Throws 422 with fields like { "sections.2.children": "…" } (index
 * into the sections as sent), or { year } / { sections } for the whole list.
 */
export function cleanStrength(body) {
  const errors = {};
  const year = tidyYear(plainText(body?.year));
  if (year.length > 20) errors.year = 'The school year is too long (20 characters at most).';

  let list = body?.sections;
  if (!Array.isArray(list)) {
    errors.sections = 'The list of sections is missing.';
    list = [];
  } else if (!list.length) {
    errors.sections = 'Add at least one section, or use Clear to take the numbers off the website.';
  } else if (list.length > MAX_SECTIONS) {
    errors.sections = `Too many sections (${MAX_SECTIONS} at most).`;
    list = list.slice(0, MAX_SECTIONS);
  }

  const seen = new Set();
  const sections = list.map((s, i) => {
    const err = {};
    const name = plainText(s?.name);
    if (!name) err.name = 'Add the name of the section.';
    else if (name.length > 60) err.name = 'The name is too long (60 characters at most).';
    else if (seen.has(name.toLowerCase())) err.name = `“${name}” is listed twice.`;
    seen.add(name.toLowerCase());

    const raw = String(s?.children ?? '').trim();
    const children = Number(raw);
    if (raw === '') err.children = 'Enter the number of children.';
    else if (!/^\d{1,6}$/.test(raw) || children > MAX_CHILDREN) err.children = `Enter a whole number from 0 to ${MAX_CHILDREN}.`;

    const note = plainText(s?.note);
    if (note.length > 80) err.note = 'The note is too long (80 characters at most).';

    for (const [k, msg] of Object.entries(err)) errors[`sections.${i}.${k}`] = msg;
    return { name, children, note: note || null };
  });

  const bad = Object.entries(errors);
  if (bad.length) throw new HttpError(422, bad.length === 1 ? bad[0][1] : 'Some sections need attention. Nothing was saved.', errors);
  return { year: year || null, sections };
}

/** The saved numbers: { strength, updated_at } or null. */
export function readStrength() {
  const row = plain(db.prepare(`SELECT value, updated_at FROM site_data WHERE key = 'strength'`).get());
  if (!row) return null;
  try {
    const strength = JSON.parse(row.value);
    return strength && Array.isArray(strength.sections) ? { strength, updated_at: row.updated_at } : null;
  } catch {
    return null;
  }
}

/** For the website: { year, updated_at, total, sections: [{ name, children, note, teachers }] }, or null. */
export function publicStrength() {
  const saved = readStrength();
  if (!saved) return null;
  const teachers = teacherCounts();
  const sections = saved.strength.sections.map((s) => ({
    name: s.name,
    children: s.children,
    note: s.note || null,
    teachers: teachers.get(String(s.name).toLowerCase()) || 0,
  }));
  return {
    year: saved.strength.year || null,
    updated_at: saved.updated_at,
    total: sections.reduce((sum, s) => sum + s.children, 0),
    sections,
  };
}

/* ---------------------------------------------------------------- admin routes */

export const strengthRouter = express.Router();

strengthRouter.get('/', (_req, res) => {
  const saved = readStrength();
  res.json({
    strength: saved?.strength || null,
    updated_at: saved?.updated_at || null,
    // Faculty & PTA groups with their published people, to show teachers next to each section
    groups: plainAll(
      db
        .prepare(`SELECT group_name AS name, COUNT(*) AS teachers FROM people WHERE status = 'published' GROUP BY group_name ORDER BY group_name COLLATE NOCASE`)
        .all(),
    ),
  });
});

strengthRouter.put('/', (req, res) => {
  const strength = cleanStrength(req.body);
  const now = nowIso();
  db.prepare(
    `INSERT INTO site_data (key, value, updated_by, updated_at) VALUES ('strength', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(strength), req.user?.id ?? null, now);
  res.json({ strength, updated_at: now });
});

/** Take the numbers off the website. */
strengthRouter.delete('/', (_req, res) => {
  db.prepare(`DELETE FROM site_data WHERE key = 'strength'`).run();
  res.json({ ok: true });
});
