import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import express from 'express';
import multer from 'multer';
import { config } from './config.js';
import { HttpError } from './util.js';
import { compressUploads } from './compress.js';

const MB = 1024 * 1024;

const KINDS = {
  image: {
    dir: 'images',
    ext: ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'],
    mime: /^image\/(jpeg|png|webp|gif|avif)$/,
    mb: () => config.limits.imageMb,
    label: 'an image (JPG, PNG, WEBP, GIF or AVIF)',
  },
  video: {
    dir: 'videos',
    ext: ['.mp4', '.webm', '.mov', '.m4v', '.ogv'],
    mime: /^video\/(mp4|webm|quicktime|x-m4v|ogg)$/,
    mb: () => config.limits.videoMb,
    label: 'a video (MP4, WEBM, MOV, M4V or OGV)',
  },
  file: {
    dir: 'files',
    ext: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.jpg', '.jpeg', '.png', '.webp'],
    mime: /^(application\/(pdf|msword|vnd\.openxmlformats-officedocument\..+|vnd\.ms-excel|vnd\.ms-powerpoint|octet-stream)|text\/plain|image\/(jpeg|png|webp))$/,
    mb: () => config.limits.fileMb,
    label: 'a document (PDF, Word, Excel, PowerPoint, TXT) or image',
  },
  // CVs from the website's Careers form. Private: stored under config.cvDir (never served at
  // /uploads), only sent in the form itself (no chunked uploads), and downloaded by admins only.
  cv: {
    private: true,
    root: () => config.cvDir,
    dir: '',
    ext: ['.pdf', '.doc', '.docx'],
    // octet-stream is what some phones and browsers send for Word files; the extension must still match.
    mime: /^application\/(pdf|x-pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|octet-stream)$/,
    mb: () => config.limits.cvMb,
    label: 'a PDF or Word file (.pdf, .doc or .docx)',
  },
};

const kindRoot = (kind) => (kind.root ? kind.root() : config.uploadDir);

/** <root>/<kind>/<yyyy-mm> (uploads/images/2026-12, or the private CV folder's 2026-12), created on demand. */
function monthDir(kind) {
  const dir = path.join(kindRoot(kind), kind.dir, new Date().toISOString().slice(0, 7));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const randomName = (originalName) => `${crypto.randomBytes(12).toString('hex')}${path.extname(originalName).toLowerCase()}`;

/**
 * Multer middleware for the given fields.
 * spec: { fieldName: 'image' | 'video' | 'file' | 'cv' | { kind, max } }
 *
 * Files arrive either in the multipart body or, from the admin panel, as chunked uploads (see
 * below) named in a `_staged` field. Either way they land in uploads/<kind>/<yyyy-mm>/<random>.<ext>
 * (CVs: <cvDir>/<yyyy-mm>/<random>.<ext>) and req.saved[field] holds the paths relative to that
 * root. Image fields are compressed in place first; req.compression holds the byte totals
 * ({ files, before, after }, or null). Upload problems become 400 errors whose `details` name
 * the field ({ cv: 'message' }) when there is one.
 */
export function uploader(spec) {
  const fields = Object.entries(spec).map(([name, v]) => {
    const s = typeof v === 'string' ? { kind: v, max: 1 } : { max: 1, ...v };
    return { name, ...s };
  });
  const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
  if (fields.length === 0) {
    // No files expected: still parse multipart text fields.
    const none = multer({ limits: { fields: 60, files: 0 } }).none();
    return (req, res, next) => {
      req.saved = {};
      if (!req.is('multipart/form-data')) return next();
      none(req, res, (err) => next(err && err instanceof multer.MulterError ? new HttpError(400, err.message) : err));
    };
  }
  const maxMb = Math.max(...fields.map((f) => KINDS[f.kind].mb()));

  const storage = multer.diskStorage({
    destination(_req, file, cb) {
      cb(null, monthDir(KINDS[byName[file.fieldname].kind]));
    },
    filename(_req, file, cb) {
      cb(null, randomName(file.originalname));
    },
  });

  const mw = multer({
    storage,
    // Browsers send file names as UTF-8 (multer would otherwise read them as Latin-1).
    defParamCharset: 'utf8',
    limits: { fileSize: maxMb * MB, files: fields.reduce((a, f) => a + f.max, 0), fields: 60 },
    fileFilter(_req, file, cb) {
      const f = byName[file.fieldname];
      if (!f) return cb(new HttpError(400, `Unexpected file field "${file.fieldname}".`));
      const kind = KINDS[f.kind];
      const ext = path.extname(file.originalname).toLowerCase();
      if (!kind.ext.includes(ext) || !kind.mime.test(file.mimetype)) {
        const msg = `"${file.originalname}" must be ${kind.label}.`;
        return cb(new HttpError(400, msg, { [f.name]: msg }));
      }
      cb(null, true);
    },
  }).fields(fields.map((f) => ({ name: f.name, maxCount: f.max })));

  /** A failed multipart read as a 4xx error (a broken or cut-off form is the sender's problem). */
  const readError = (err) => {
    if (err instanceof HttpError) return err;
    if (err instanceof multer.MulterError) {
      // multer doesn't name the field when the total file count is exceeded; with one field it's that one
      const f = byName[err.field] || (err.code === 'LIMIT_FILE_COUNT' && fields.length === 1 ? fields[0] : null);
      const msg =
        err.code === 'LIMIT_FILE_SIZE'
          ? `${err.filename ? `"${err.filename}"` : 'File'} is too large (max ${f ? KINDS[f.kind].mb() : maxMb} MB).`
          : (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') && f
            ? `Too many files for "${f.name}".`
            : err.message;
      return new HttpError(400, msg, f ? { [f.name]: msg } : undefined);
    }
    if (err.syscall) return err; // the disk failed: a real server error
    return new HttpError(400, 'The form could not be read. Please try again.');
  };

  async function finish(req) {
    await claimStaged(req, byName);
    // Enforce the per-kind size limit (multer only supports one global limit).
    for (const [name, list] of Object.entries(req.files || {})) {
      const kind = KINDS[byName[name].kind];
      const big = list.find((f) => f.size > kind.mb() * MB);
      if (big) {
        const msg = `"${big.originalname}" is too large (max ${kind.mb()} MB).`;
        throw new HttpError(400, msg, { [name]: msg });
      }
    }
    // Shrink images in place (same path and format). This never fails the upload.
    const images = Object.entries(req.files || {}).flatMap(([name, list]) => (byName[name].kind === 'image' ? list : []));
    req.compression = await compressUploads(images);
    req.saved = {};
    for (const [name, list] of Object.entries(req.files || {})) {
      const root = kindRoot(KINDS[byName[name].kind]);
      req.saved[name] = list.map((f) => path.relative(root, f.path).split(path.sep).join('/'));
    }
  }

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      req.saved = {};
      return next();
    }
    mw(req, res, (err) => {
      if (err) {
        cleanupRequestFiles(req);
        return next(readError(err));
      }
      finish(req).then(
        () => next(),
        (e) => {
          cleanupRequestFiles(req);
          next(e);
        },
      );
    });
  };
}

export function cleanupRequestFiles(req) {
  for (const list of Object.values(req.files || {})) for (const f of list) removeFile(f.path, true);
}

const insideDir = (dir, p) => path.resolve(p).startsWith(path.resolve(dir) + path.sep);

/**
 * Delete a stored upload. Accepts a relative path (as stored in the DB) or an absolute one.
 * Absolute paths may also point into the private CV folder (cleaning up a request's files).
 */
export function removeFile(p, absolute = false) {
  if (!p || /^https?:\/\//.test(p)) return;
  const full = absolute ? p : path.join(config.uploadDir, p);
  if (!insideDir(config.uploadDir, full) && !(absolute && insideDir(config.cvDir, full))) return;
  fs.rm(full, { force: true }, () => {});
}

/** Absolute path of a stored CV (cv_file as kept in the DB), or null when it would leave the CV folder. */
export function cvPath(rel) {
  if (!rel || typeof rel !== 'string') return null;
  const full = path.resolve(config.cvDir, rel);
  return insideDir(config.cvDir, full) ? full : null;
}

/** Delete a stored CV. */
export function removeCv(rel) {
  const full = cvPath(rel);
  if (full) fs.rm(full, { force: true }, () => {});
}

/* ------------------------------------------------------------------ chunked uploads
 *
 * The admin panel sends every file in pieces before it submits the form, so no single request
 * is large or slow: a 2 GB video becomes a series of 8 MB requests. That keeps uploads under
 * request time limits (Azure drops any request that runs for more than about 4 minutes), and
 * a dropped connection only repeats one piece.
 *
 *   POST   /api/admin/upload-sessions                 { name, size, type } -> { id, chunkSize }
 *   PUT    /api/admin/upload-sessions/:id?offset=N    raw bytes            -> { received, complete }
 *   GET    /api/admin/upload-sessions/:id                                  -> { received, complete }
 *   DELETE /api/admin/upload-sessions/:id
 *
 * The form then carries `_staged` = JSON { field: [id, ...] } instead of the files, and
 * uploader() moves the finished files into place and checks them like any other upload.
 * Pieces live in DATA_DIR/upload-staging (never served) and are deleted after STAGE_IDLE_MS
 * without activity, or on restart.
 */
const CHUNK_BYTES = 8 * MB;
const STAGE_IDLE_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS_PER_USER = 200;
const stagingDir = path.join(config.dataDir, 'upload-staging');
const sessions = new Map();

fs.mkdirSync(stagingDir, { recursive: true });

function sweepStaging() {
  const now = Date.now();
  for (const s of sessions.values()) if (!s.busy && now - s.touched > STAGE_IDLE_MS) dropSession(s);
  // Files without a session are leftovers from a restart or a cancelled upload.
  fs.readdir(stagingDir, (err, names) => {
    if (!err) for (const n of names) if (!sessions.has(n)) fs.rm(path.join(stagingDir, n), { force: true }, () => {});
  });
}
sweepStaging();
setInterval(sweepStaging, 10 * 60 * 1000).unref();

function dropSession(s) {
  sessions.delete(s.id);
  if (!s.busy) fs.rm(s.path, { force: true }, () => {});
}

function sessionFor(req) {
  const s = sessions.get(req.params.id);
  if (!s || s.userId !== req.user.id) throw new HttpError(404, 'This upload has expired. Please try again.');
  s.touched = Date.now();
  return s;
}

const progress = (s) => ({ received: s.received, complete: s.received === s.size });

export const uploadSessionsRouter = express.Router();

uploadSessionsRouter.post('/', (req, res) => {
  const name = path.basename(String(req.body?.name ?? '').trim()).slice(-200);
  const size = Number(req.body?.size);
  const type = String(req.body?.type || 'application/octet-stream').slice(0, 200);
  const ext = path.extname(name).toLowerCase();
  const kinds = Object.values(KINDS).filter((k) => !k.private && k.ext.includes(ext));
  if (!kinds.length) throw new HttpError(400, `"${name}" is not a supported file type.`);
  if (!Number.isSafeInteger(size) || size < 1) throw new HttpError(400, `"${name}" is empty or has an invalid size.`);
  const maxMb = Math.max(...kinds.map((k) => k.mb()));
  if (size > maxMb * MB) throw new HttpError(400, `"${name}" is too large (max ${maxMb} MB).`);
  let mine = 0;
  for (const s of sessions.values()) if (s.userId === req.user.id) mine++;
  if (mine >= MAX_SESSIONS_PER_USER) throw new HttpError(429, 'Too many uploads in progress. Please wait and try again.');

  const id = crypto.randomBytes(16).toString('hex');
  const file = path.join(stagingDir, id);
  fs.writeFileSync(file, '');
  sessions.set(id, { id, userId: req.user.id, name, size, type, path: file, received: 0, busy: false, touched: Date.now() });
  res.status(201).json({ id, chunkSize: CHUNK_BYTES });
});

uploadSessionsRouter.get('/:id', (req, res) => res.json(progress(sessionFor(req))));

uploadSessionsRouter.put('/:id', async (req, res) => {
  const s = sessionFor(req);
  // The client resends from wherever the server actually is (e.g. after a dropped connection).
  if (s.busy || Number(req.query.offset) !== s.received) {
    return res.status(409).json({ error: 'Upload is out of step.', ...progress(s) });
  }
  const max = Math.min(CHUNK_BYTES, s.size - s.received);
  if (Number(req.get('content-length')) > max) throw new HttpError(413, `"${s.name}" is larger than expected.`);
  let n = 0;
  const limit = new Transform({
    transform(chunk, _enc, cb) {
      n += chunk.length;
      if (n > max) return cb(new HttpError(413, `"${s.name}" is larger than expected.`));
      cb(null, chunk);
    },
  });
  s.busy = true;
  try {
    await pipeline(req, limit, fs.createWriteStream(s.path, { flags: 'a' }));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (req.destroyed) return; // the browser went away mid-piece; it resumes from `received`
    throw err;
  } finally {
    // Whatever reached the disk is a valid prefix of the file, so that's where it continues.
    s.received = fs.statSync(s.path).size;
    s.busy = false;
    s.touched = Date.now();
  }
  res.json(progress(s));
});

uploadSessionsRouter.delete('/:id', (req, res) => {
  dropSession(sessionFor(req));
  res.status(204).end();
});

/** Move finished chunked uploads named in `_staged` into place, as if multer had received them. */
async function claimStaged(req, byName) {
  const raw = req.body?._staged;
  if (raw === undefined) return;
  delete req.body._staged;
  let staged;
  try {
    staged = JSON.parse(raw);
  } catch {
    staged = null;
  }
  if (!staged || typeof staged !== 'object' || Array.isArray(staged)) throw new HttpError(400, 'Invalid file reference.');
  req.files ||= {};
  for (const [field, ids] of Object.entries(staged)) {
    const f = byName[field];
    if (!f || KINDS[f.kind].private || !Array.isArray(ids)) throw new HttpError(400, `Unexpected file field "${field}".`);
    const list = (req.files[field] ||= []);
    if (list.length + ids.length > f.max) throw new HttpError(400, `Too many files for "${field}".`);
    const kind = KINDS[f.kind];
    for (const id of ids) {
      const s = sessions.get(String(id));
      if (!s || s.userId !== req.user?.id || s.busy || s.received !== s.size) {
        throw new HttpError(400, 'A file did not finish uploading or has expired. Please try again.');
      }
      if (!kind.ext.includes(path.extname(s.name).toLowerCase()) || !kind.mime.test(s.type)) {
        throw new HttpError(400, `"${s.name}" must be ${kind.label}.`);
      }
      sessions.delete(s.id);
      const dir = monthDir(kind);
      const filename = randomName(s.name);
      const dest = path.join(dir, filename);
      await moveFile(s.path, dest);
      list.push({ fieldname: field, originalname: s.name, mimetype: s.type, size: s.size, destination: dir, filename, path: dest });
    }
  }
}

async function moveFile(from, to) {
  try {
    await fs.promises.rename(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err; // DATA_DIR and UPLOAD_DIR on different disks
    await fs.promises.copyFile(from, to);
    await fs.promises.rm(from, { force: true });
  }
}
