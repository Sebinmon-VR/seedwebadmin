/**
 * The website's own favourite videos ("Our favourite moments" on its Videos page). They are
 * added to Videos once, marked as featured, the first time the panel starts after this was
 * introduced, so staff can change, add or remove them like any other video. The website shows
 * the panel's featured videos in that list as soon as there is one.
 * It happens once only (site_data "videos_seeded"): deleting them later does not bring them back.
 */
import { db, readData, writeData } from './db.js';
import { insertRow } from './crud.js';
import { nowIso } from './util.js';

/** In the order the website shows them (the first is the one on the big screen). */
const FAVOURITES = [
  { id: '3yDhLbob-_c', title: 'Onam Celebration 2020', category: 'Celebrations' },
  { id: 'XapMkENukXU', title: 'Azadi Ka Amrit Mahotsav', category: 'Independence Day' },
  { id: 'ZUacxV983g8', title: 'Maths Exhibition 2019', category: 'Exhibitions' },
  { id: 'el4vC522at8', title: 'Kerala Piravi 2019', category: 'Celebrations' },
  { id: 'VkRiHFg5K5g', title: 'Say No to Drugs: a mime by young Seedlers', category: 'Campaigns' },
];

export function seedFavouriteVideos() {
  try {
    if (readData('videos_seeded')) return;
    const added = [];
    // the newest comes first on the website, so the first favourite gets the latest time
    const start = Date.now();
    FAVOURITES.forEach((v, i) => {
      if (db.prepare('SELECT 1 FROM videos WHERE url LIKE ?').get(`%${v.id}%`)) return;
      const at = new Date(start - i * 1000).toISOString();
      insertRow('videos', {
        title: v.title,
        category: v.category,
        source: 'link',
        url: `https://www.youtube.com/watch?v=${v.id}`,
        is_featured: 1,
        status: 'published',
        created_at: at,
        updated_at: at,
      });
      added.push(v.title);
    });
    writeData('videos_seeded', { at: nowIso(), added });
    if (added.length) console.log(`Videos: added the website's favourites (${added.join(', ')}).`);
  } catch (err) {
    // never stop the panel from starting over this
    console.error('Could not add the website\'s favourite videos:', err.message);
  }
}
