/**
 * The people the website shows before the panel lists any: the Principal and the Heads of
 * School. They are added to Faculty & PTA once, the first time the panel starts after this was
 * introduced, so staff can edit them (photo, role, message) or remove them like anyone else.
 * It happens once only (site_data "people_seeded"): deleting them later does not bring them back.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { db, readData, writeData } from './db.js';
import { insertRow } from './crud.js';
import { nowIso } from './util.js';

const SEED_DIR = path.join(config.root, 'server', 'seed', 'people');
const GROUP = 'Leadership';
const LEADERSHIP = [
  {
    name: 'J P Karthika',
    role: 'Principal',
    qualification: 'M.A., B.Ed., M.Phil.',
    bio: '“We believe every challenge is an opportunity for growth, and we invite every parent to be our partner in that journey.”',
    photo: 'principal.webp',
    sort_order: 10,
  },
  { name: 'Jishida Khalid', role: 'Head of School, Pre-Primary', photo: 'staff-3.webp', sort_order: 20 },
  { name: 'Ramsheena K', role: 'Head of School, Primary', photo: 'staff-2.webp', sort_order: 30 },
  { name: 'Saifunnisa P K', role: 'Head of School, Middle School', photo: 'staff-1.webp', sort_order: 40 },
];

/** Copy a bundled photo into the uploads folder, as an upload would be stored; null if it cannot be. */
function storePhoto(file) {
  try {
    const month = new Date().toISOString().slice(0, 7);
    const dir = path.join(config.uploadDir, 'images', month);
    fs.mkdirSync(dir, { recursive: true });
    const name = `${crypto.randomBytes(12).toString('hex')}${path.extname(file).toLowerCase()}`;
    fs.copyFileSync(path.join(SEED_DIR, file), path.join(dir, name));
    return `images/${month}/${name}`;
  } catch (err) {
    console.error(`Could not store the photo ${file}:`, err.message);
    return null;
  }
}

export function seedLeadership() {
  try {
    if (readData('people_seeded')) return;
    const added = [];
    for (const p of LEADERSHIP) {
      if (db.prepare('SELECT 1 FROM people WHERE name = ? COLLATE NOCASE').get(p.name)) continue;
      const now = nowIso();
      insertRow('people', {
        name: p.name,
        role: p.role,
        group_name: GROUP,
        qualification: p.qualification ?? null,
        bio: p.bio ?? null,
        photo: storePhoto(p.photo),
        sort_order: p.sort_order,
        status: 'published',
        created_at: now,
        updated_at: now,
      });
      added.push(p.name);
    }
    writeData('people_seeded', { at: nowIso(), added });
    if (added.length) console.log(`Faculty & PTA: added ${added.join(', ')}.`);
  } catch (err) {
    // never stop the panel from starting over this
    console.error('Could not add the Principal and Heads of School to Faculty & PTA:', err);
  }
}
