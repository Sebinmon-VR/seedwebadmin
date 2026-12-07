/**
 * "Faculty & PTA": the people on the website's Faculty page (teachers and staff, grouped by
 * section: Leadership, Montessori, Primary…) and PTA page (the PTA Executive Committee). It is
 * one list; the website picks the groups it wants with ?group= or ?prefix= on /api/public/people.
 */
import express from 'express';
import { db, plainAll } from '../db.js';
import { crudRouter } from '../crud.js';
import { collapseSpace } from '../util.js';

/** Suggested groups, in the order a Faculty page usually lists them. */
export const PEOPLE_GROUPS = [
  'Leadership',
  'Montessori',
  'Pre-Primary',
  'Primary',
  'Upper Primary',
  'Middle School',
  'Subject teachers',
  'Administration & support',
  'PTA Executive Committee',
];
export const DEFAULT_SORT_ORDER = 100;

const peopleFields = [
  { name: 'name', type: 'text', required: true, max: 120, label: 'Name' },
  { name: 'role', type: 'text', max: 120, label: 'Role' },
  { name: 'group_name', type: 'text', required: true, max: 80, label: 'Group' },
  { name: 'qualification', type: 'text', max: 160, label: 'Qualification' },
  { name: 'subject', type: 'text', max: 80, label: 'Subject' },
  { name: 'bio', type: 'longtext', max: 600, label: 'About' },
  { name: 'sort_order', type: 'int', label: 'Order' },
  { name: 'status', type: 'enum', values: ['published', 'draft'], label: 'Status' },
];

/**
 * The spelling a group already has (or a suggested group's), so that "primary " joins "Primary"
 * instead of starting a second group that differs only in capitals.
 */
function groupSpelling(name, exceptId) {
  const used = db
    .prepare('SELECT group_name AS g FROM people WHERE group_name = ? COLLATE NOCASE AND id <> ? ORDER BY id LIMIT 1')
    .get(name, exceptId ?? -1);
  if (used) return used.g;
  return PEOPLE_GROUPS.find((g) => g.toLowerCase() === name.toLowerCase()) || name;
}

const peopleCrud = crudRouter({
  table: 'people',
  fields: peopleFields,
  files: { photo: 'image' },
  search: ['name', 'role', 'group_name', 'qualification', 'subject'],
  filters: ['status', 'group_name'],
  sort: 'group_name COLLATE NOCASE, sort_order, name COLLATE NOCASE',
  prepare(data, { existing }) {
    if (data.group_name) data.group_name = groupSpelling(collapseSpace(data.group_name), existing?.id);
    // An emptied order or status goes back to the default rather than breaking a NOT NULL column.
    if ('sort_order' in data && data.sort_order === null) data.sort_order = DEFAULT_SORT_ORDER;
    if ('status' in data && data.status === null) data.status = existing?.status ?? 'published';
  },
});

/** Groups in use, for the list's filter: [{ name, count, published }]. */
export function peopleGroups() {
  return plainAll(
    db
      .prepare(
        `SELECT group_name AS name, COUNT(*) AS count, COALESCE(SUM(status = 'published'), 0) AS published
         FROM people GROUP BY group_name ORDER BY group_name COLLATE NOCASE`,
      )
      .all(),
  );
}

/** Published people per group, keyed by the group name in lower case. */
export function teacherCounts() {
  const counts = new Map();
  for (const r of db.prepare(`SELECT group_name AS g, COUNT(*) AS n FROM people WHERE status = 'published' GROUP BY group_name`).all()) {
    const key = r.g.toLowerCase();
    counts.set(key, (counts.get(key) || 0) + r.n);
  }
  return counts;
}

export const peopleRouter = express.Router();
peopleRouter.get('/groups', (_req, res) => res.json({ items: peopleGroups() }));
peopleRouter.use(peopleCrud);
