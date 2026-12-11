/**
 * The website's own gallery photos ("Life at SEED" on its Photo gallery page). They are added
 * to the Photo gallery once, the first time the panel starts after this was introduced, in
 * albums named after the website's three filters, so staff can change, add to or remove them
 * like any other photo. The website shows the panel's photos instead of its own as soon as
 * there is one.
 * It happens once only (site_data "gallery_seeded"): deleting them later does not bring them back.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { readData, writeData } from './db.js';
import { insertRow } from './crud.js';
import { nowIso } from './util.js';

const SEED_DIR = path.join(config.root, 'server', 'seed', 'gallery');
/** In the order the website shows them (the newest comes first there). */
const PHOTOS = [
  { file: 'yoga-day.webp', title: 'International Yoga Day', caption: 'Students practising yoga on International Yoga Day', album: 'Wellness & nature' },
  { file: 'mont-opening-day-1.webp', title: 'Montessori Opening Day', caption: 'Montessori Opening Day', album: 'Celebrations' },
  { file: 'world-enviroment-day-5.webp', title: 'World Environment Day', caption: 'World Environment Day', album: 'Wellness & nature' },
  { file: 'parent-orientation-1.webp', title: 'Parent Orientation', caption: 'Parent Orientation', album: 'Learning' },
  { file: 'childrens-day-3.webp', title: "Children's Day", caption: "Children's Day", album: 'Celebrations' },
  { file: 'reading-day.webp', title: 'Reading Day', caption: 'Reading Day', album: 'Learning' },
  { file: 'say-no-to-drugs-1.webp', title: 'Say No to Drugs', caption: 'Say No to Drugs campaign', album: 'Wellness & nature' },
  { file: 'mont-opening-day-2.webp', title: 'First-day Smiles', caption: 'First-day smiles on Montessori Opening Day', album: 'Celebrations' },
  { file: 'honouring-ceremony.webp', title: 'Honouring Ceremony', caption: 'Honouring Ceremony', album: 'Celebrations' },
  { file: 'world-environment-day-4.webp', title: 'Planting Together', caption: 'Planting on World Environment Day', album: 'Wellness & nature' },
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

export function seedGalleryPhotos() {
  try {
    if (readData('gallery_seeded')) return;
    const added = [];
    const start = Date.now();
    PHOTOS.forEach((p, i) => {
      const file = storePhoto(p.file);
      if (!file) return;
      const at = new Date(start - i * 1000).toISOString();
      insertRow('gallery', { title: p.title, caption: p.caption, album: p.album, file, status: 'published', created_at: at, updated_at: at });
      added.push(p.title);
    });
    writeData('gallery_seeded', { at: nowIso(), added });
    if (added.length) console.log(`Photo gallery: added the website's ${added.length} photos.`);
  } catch (err) {
    // never stop the panel from starting over this
    console.error("Could not add the website's photos to the Photo gallery:", err.message);
  }
}
