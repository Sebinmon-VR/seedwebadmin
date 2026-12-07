import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const bool = (v, d) => (v === undefined || v === '' ? d : String(v).toLowerCase() === 'true');

/**
 * Azure App Service (Linux) sets WEBSITE_SITE_NAME. There, everything under /home is
 * persistent storage that survives restarts and redeploys, while /home/site/wwwroot is
 * replaced on every deploy, so data must live outside the app folder.
 */
const onAzure = !!env.WEBSITE_SITE_NAME;
const azureData = '/home/data/seedwebadmin';

const port = num(env.PORT, 4000);
const dataDir = env.DATA_DIR || (onAzure ? azureData : path.join(root, 'data'));

export const config = {
  root,
  port,
  onAzure,
  publicBaseUrl: (
    env.PUBLIC_BASE_URL ||
    (env.WEBSITE_HOSTNAME ? `https://${env.WEBSITE_HOSTNAME}` : `http://localhost:${port}`)
  ).replace(/\/+$/, ''),
  dataDir,
  uploadDir: env.UPLOAD_DIR || (onAzure ? path.join(dataDir, 'uploads') : path.join(root, 'uploads')),
  adminDir: path.join(root, 'admin'),
  // CVs sent with job applications hold personal data, so they live outside the public uploads
  // folder (which is served at /uploads) and are only handed out to signed-in admins.
  cvDir: path.join(dataDir, 'private', 'cvs'),
  // WAL needs shared memory, which network file shares (like Azure's /home) don't support reliably.
  sqliteJournalMode: (env.SQLITE_JOURNAL_MODE || (onAzure ? 'DELETE' : 'WAL')).toUpperCase(),
  // The website's address (where its site-images.json lives). Can also be set in Website settings.
  websiteUrl: (env.WEBSITE_URL || '').trim().replace(/\/+$/, ''),
  allowedOrigins: (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  // Number of reverse proxies in front of the app (nginx, Azure front end...). Needed for correct client IPs.
  trustProxy: env.TRUST_PROXY !== undefined && env.TRUST_PROXY !== '' ? Number(env.TRUST_PROXY) || 0 : onAzure ? 1 : 0,
  cookieSecure: bool(env.COOKIE_SECURE, onAzure),
  sessionDays: 7,
  adminEmail: env.ADMIN_EMAIL || 'admin@example.com',
  adminPassword: env.ADMIN_PASSWORD || '',
  // Largest file allowed per upload, in MB. The admin panel uploads in 8 MB pieces, so these
  // aren't bound by proxy or Azure request limits; disk space is the practical ceiling.
  limits: {
    imageMb: num(env.MAX_IMAGE_MB, 50),
    videoMb: num(env.MAX_VIDEO_MB, 2048),
    fileMb: num(env.MAX_FILE_MB, 100),
    // CVs come straight from the website's Careers form in one request, not in pieces.
    cvMb: num(env.MAX_CV_MB, 5),
  },
  // Uploaded images are made smaller without changing their format or dimensions (see server/compress.js).
  //   on        PNG/lossless WebP recompressed losslessly; JPEG/lossy WebP re-encoded at imageQuality
  //   lossless  only the pixel-exact part, so JPEGs and lossy WebPs are left as uploaded
  //   off       store images exactly as uploaded
  imageCompression: imageCompressionMode(env.IMAGE_COMPRESSION),
  imageQuality: Math.min(100, Math.round(num(env.IMAGE_QUALITY, 85))),
};

// The private CV folder must never end up inside the public uploads folder (e.g. UPLOAD_DIR = DATA_DIR).
const cvInUploads = path.relative(path.resolve(config.uploadDir), path.resolve(config.cvDir));
if (!cvInUploads || (!cvInUploads.startsWith('..') && !path.isAbsolute(cvInUploads))) {
  throw new Error(
    `UPLOAD_DIR (${config.uploadDir}) contains the private CV folder (${config.cvDir}), so CVs would be public. ` +
      'Point UPLOAD_DIR at its own folder, e.g. DATA_DIR/uploads.',
  );
}

function imageCompressionMode(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (['off', 'false', '0', 'no'].includes(s)) return 'off';
  return s === 'lossless' ? 'lossless' : 'on';
}
