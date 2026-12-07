// Compress images that were uploaded before compression was switched on, in place.
//   npm run images:compress               compress every stored image
//   npm run images:compress -- --dry-run  only report what would be saved
// Uses the same rules and settings as uploads (IMAGE_COMPRESSION, IMAGE_QUALITY). Safe to run
// again: images that are already compressed are left alone.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../server/config.js';
import { compressImageFile, compressionStatus } from '../server/compress.js';

const dryRun = process.argv.includes('--dry-run');
const status = compressionStatus();
console.log(`Image compression: ${status}`);
if (!/^(on|lossless)\b/.test(status)) process.exit(1);

const dir = path.join(config.uploadDir, 'images');
const entries = await fs.readdir(dir, { recursive: true }).catch(() => []);
const files = entries.filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).map((f) => path.join(dir, f));
console.log(`${files.length} image(s) in ${dir}${dryRun ? ' (dry run, nothing will be changed)' : ''}\n`);

const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;
let before = 0;
let after = 0;
let changed = 0;
for (const file of files) {
  const r = await compressImageFile(file, { write: !dryRun });
  before += r.before;
  after += r.after;
  if (r.after < r.before) {
    changed++;
    const pct = Math.round((1 - r.after / r.before) * 100);
    console.log(`${path.relative(dir, file)}  ${mb(r.before)} -> ${mb(r.after)}  (-${pct}%)`);
  }
}
console.log(
  `\n${dryRun ? 'Would compress' : 'Compressed'} ${changed} of ${files.length} image(s): ${mb(before)} -> ${mb(after)}` +
    (before ? ` (${Math.round((1 - after / before) * 100)}% smaller)` : ''),
);
