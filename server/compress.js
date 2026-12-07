/**
 * Makes uploaded images smaller without changing their format, pixel dimensions or visible quality.
 *
 *   PNG, lossless WebP   Recompressed losslessly. PNGs with 256 colours or fewer are also tried as
 *                        a palette PNG. Every result is decoded and compared with the original pixel
 *                        for pixel, and discarded if a single value differs.
 *   JPEG, lossy WebP     Re-encoded at high quality (MozJPEG / libwebp) with the original colour
 *                        profile and colour detail (chroma subsampling) kept. The result is used only
 *                        if it saves at least 10%, so photos that are already well compressed are
 *                        never re-encoded for a small gain. Skipped in "lossless" mode.
 *   GIF, AVIF, animated  Left as uploaded.
 *
 * Compressed files lose their camera metadata (EXIF, GPS location, embedded thumbnails). The EXIF
 * rotation is applied to the pixels first, so photos stay the right way up. If anything fails, or
 * compression doesn't help, the original file is kept untouched.
 */
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { config } from './config.js';

const LOSSY_MIN_SAVING = 0.1;
// Lossless results are verified by decoding both images to raw pixels, which costs
// width x height x channels bytes of memory twice, so very large images are skipped.
const MAX_VERIFY_PIXELS = 25_000_000;
const INPUT = { limitInputPixels: 100_000_000 };

let sharp = null;
let loadError = null;
if (config.imageCompression !== 'off') {
  try {
    sharp = (await import('sharp')).default;
    sharp.cache(false); // every upload is a different file, so libvips' cache only holds memory
  } catch (err) {
    loadError = err;
  }
}

/** One-line description for the startup log. */
export function compressionStatus() {
  if (config.imageCompression === 'off') return 'off';
  if (!sharp) return `unavailable, images are stored as uploaded (sharp failed to load: ${loadError?.message})`;
  return config.imageCompression === 'lossless'
    ? 'lossless (PNG and lossless WebP only)'
    : `on (JPEG/WebP quality ${config.imageQuality}, PNG lossless)`;
}

/**
 * Compress freshly uploaded multer files in place, one at a time, and update their `size`.
 * Never throws: an image that can't be compressed is simply kept as uploaded.
 * Returns { files, before, after } in bytes, or null when there was nothing to do.
 */
export async function compressUploads(files) {
  if (!sharp || !files.length) return null;
  const stats = { files: files.length, before: 0, after: 0 };
  for (const f of files) {
    const { before, after } = await compressImageFile(f.path);
    f.size = after;
    stats.before += before;
    stats.after += after;
  }
  if (stats.after < stats.before) {
    const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;
    console.log(`Compressed ${stats.files} image(s): ${mb(stats.before)} -> ${mb(stats.after)}`);
  }
  return stats;
}

/**
 * Compress one stored image in place (or only measure it, with write: false).
 * Returns { before, after } in bytes; after === before when the file was left alone.
 */
export async function compressImageFile(filePath, { write = true } = {}) {
  let input;
  try {
    input = await fs.readFile(filePath);
  } catch (err) {
    console.warn(`Image compression skipped for ${filePath}: ${err.message}`);
    return { before: 0, after: 0 };
  }
  const before = input.length;
  if (!sharp) return { before, after: before };
  try {
    const out = await smallerVersion(input);
    if (!out) return { before, after: before };
    if (write) {
      // Write next to the original, then swap, so a crash never leaves a half-written image.
      const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.writeFile(tmp, out);
      await fs.rename(tmp, filePath).catch(async (err) => {
        await fs.rm(tmp, { force: true });
        throw err;
      });
    }
    return { before, after: out.length };
  } catch (err) {
    console.warn(`Image compression skipped for ${filePath}: ${err.message}`);
    return { before, after: before };
  }
}

/** A smaller encoding of the same image in the same format, or null to keep the original. */
async function smallerVersion(input) {
  const format = sniff(input);
  if (!format) return null;
  const meta = await sharp(input, INPUT).metadata();
  // Animations would be flattened to one frame; 16-bit and CMYK images aren't worth the risk.
  if ((meta.pages || 1) > 1 || meta.depth !== 'uchar' || meta.space === 'cmyk') return null;
  const lossyAllowed = config.imageCompression === 'on';
  const quality = config.imageQuality;

  if (format === 'png') {
    if (isApng(input)) return null;
    return losslessVersion(input, meta, [
      (img) => img.png({ compressionLevel: 9, adaptiveFiltering: true, palette: false }),
      { fewColours: true, encode: (img) => img.png({ palette: true, colours: 256, quality: 100, dither: 0, effort: 10, compressionLevel: 9 }) },
    ]);
  }
  if (format === 'webp') {
    const kind = webpKind(input);
    if (kind === 'lossless') return losslessVersion(input, meta, [(img) => img.webp({ lossless: true, effort: 6, exact: true })]);
    if (kind === 'lossy' && lossyAllowed) return lossyVersion(input, (img) => img.webp({ quality, effort: 6 }));
    return null;
  }
  if (!lossyAllowed) return null;
  // Keep full colour detail if the original had it (e.g. graphics with coloured text).
  const chromaSubsampling = meta.chromaSubsampling === '4:2:0' ? '4:2:0' : '4:4:4';
  return lossyVersion(input, (img) => img.jpeg({ quality, mozjpeg: true, chromaSubsampling }));
}

/** Same pixels, upright, original colour profile kept; everything else in the metadata dropped. */
const load = (buf) => sharp(buf, INPUT).autoOrient().keepIccProfile();

async function lossyVersion(input, encode) {
  const out = await encode(load(input)).toBuffer();
  return out.length <= input.length * (1 - LOSSY_MIN_SAVING) ? out : null;
}

/** Try each encoder; keep the smallest output whose decoded pixels are identical to the original's. */
async function losslessVersion(input, meta, encoders) {
  if (meta.width * meta.height > MAX_VERIFY_PIXELS) return null;
  const original = await rawPixels(input);
  let best = null;
  for (const enc of encoders) {
    const { encode, fewColours } = typeof enc === 'function' ? { encode: enc } : enc;
    if (fewColours && !hasAtMostColours(original, 256)) continue;
    const out = await encode(load(input)).toBuffer();
    if (out.length < (best ?? input).length && samePixels(original, await rawPixels(out))) best = out;
  }
  return best;
}

const rawPixels = (buf) => load(buf).raw().toBuffer({ resolveWithObject: true });

const samePixels = (a, b) =>
  a.info.width === b.info.width &&
  a.info.height === b.info.height &&
  a.info.channels === b.info.channels &&
  a.data.equals(b.data);

function hasAtMostColours({ data, info }, max) {
  const ch = info.channels;
  const seen = new Set();
  for (let i = 0; i < data.length; i += ch) {
    let key = 0;
    for (let c = 0; c < ch; c++) key = key * 256 + data[i + c];
    if (!seen.has(key) && seen.add(key).size > max) return false;
  }
  return true;
}

/* ------------------------------------------------- format detection from the file's bytes */

/** Only real JPEG, PNG and WebP data is handed to the image library, whatever the file is named. */
function sniff(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Animated PNGs have an acTL chunk before the image data; sharp would keep only the first frame. */
function isApng(b) {
  for (let i = 8; i + 8 <= b.length; i += 12 + b.readUInt32BE(i)) {
    const type = b.toString('latin1', i + 4, i + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT') return false;
  }
  return false;
}

/** 'lossless' (VP8L), 'lossy' (VP8) or null (animated or unrecognised) from the WebP chunks. */
function webpKind(b) {
  for (let i = 12; i + 8 <= b.length; ) {
    const type = b.toString('latin1', i, i + 4);
    if (type === 'VP8L') return 'lossless';
    if (type === 'VP8 ') return 'lossy';
    const size = b.readUInt32LE(i + 4);
    i += 8 + size + (size & 1);
  }
  return null;
}
