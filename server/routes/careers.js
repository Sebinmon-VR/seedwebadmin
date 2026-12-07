/**
 * Careers: job openings shown on the website's Careers page, and the applications (with a CV)
 * sent from it. CVs are private files under config.cvDir that only signed-in admins can download.
 */
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { db, plain, plainAll } from '../db.js';
import { config } from '../config.js';
import { crudRouter, parseBody, insertRow, updateRow, getRow, uniqueValue } from '../crud.js';
import { uploader, cvPath, removeCv } from '../upload.js';
import { HttpError, nowIso, slugify, pageParams, likeTerm, csvEscape } from '../util.js';
import { validPhone } from './enquiries.js';

export const JOB_TYPES = ['full-time', 'part-time', 'contract', 'visiting', 'internship'];
export const JOB_STATUSES = ['draft', 'published', 'closed'];
export const APPLICATION_STATUSES = ['new', 'shortlisted', 'interview', 'hired', 'rejected'];

/* ---------------------------------------------------------------- job visibility */

/** Today's date at the school (India, which has no daylight saving), as YYYY-MM-DD. */
export const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

/** SQL for the openings the website shows: published and not past their closing date. */
export const openJobScope = () => ({
  where: [`status = 'published'`, '(closing_date IS NULL OR closing_date >= ?)'],
  params: [todayInIndia()],
});

/** draft | open | expired (published, but the closing date has passed) | closed */
export function jobState(j, today = todayInIndia()) {
  if (j.status === 'draft' || j.status === 'closed') return j.status;
  return j.closing_date && j.closing_date < today ? 'expired' : 'open';
}

/** SQL filter for ?state=open|expired|draft|closed on the jobs table. */
function jobStateWhere(state, where, params) {
  if (state === 'open') {
    const s = openJobScope();
    where.push(...s.where);
    params.push(...s.params);
  } else if (state === 'expired') {
    where.push(`status = 'published'`, 'closing_date < ?');
    params.push(todayInIndia());
  } else if (state === 'draft' || state === 'closed') {
    where.push('status = ?');
    params.push(state);
  }
}

/** An opening the website shows, looked up by id or slug, or null. */
export function findOpenJob(column, value) {
  const { where, params } = openJobScope();
  const col = column === 'slug' ? 'slug' : 'id';
  return plain(db.prepare(`SELECT * FROM jobs WHERE ${where.join(' AND ')} AND ${col} = ?`).get(...params, value)) || null;
}

/* ---------------------------------------------------------------- job openings (admin) */

const jobFields = [
  { name: 'title', type: 'text', required: true, max: 120, label: 'Job title' },
  { name: 'slug', type: 'text', max: 100, label: 'Slug' },
  { name: 'department', type: 'text', max: 80, label: 'Department' },
  { name: 'subject', type: 'text', max: 80, label: 'Subject' },
  { name: 'employment_type', type: 'enum', values: JOB_TYPES, label: 'Employment type' },
  { name: 'location', type: 'text', max: 120, label: 'Location' },
  { name: 'summary', type: 'longtext', max: 300, label: 'Summary' },
  { name: 'description', type: 'html', label: 'Description' },
  { name: 'requirements', type: 'html', label: 'Requirements' },
  { name: 'salary', type: 'text', max: 80, label: 'Salary' },
  { name: 'vacancies', type: 'int', min: 1, label: 'Vacancies' },
  { name: 'closing_date', type: 'date', label: 'Closing date' },
  { name: 'status', type: 'enum', values: JOB_STATUSES, label: 'Status' },
];

const jobApplicationCounts = db.prepare(
  `SELECT COUNT(*) AS n, COALESCE(SUM(status = 'new'), 0) AS fresh FROM applications WHERE job_id = ?`,
);

export const jobsRouter = crudRouter({
  table: 'jobs',
  fields: jobFields,
  search: ['title', 'department', 'subject', 'location', 'summary'],
  filters: ['status', 'employment_type'],
  sort: 'COALESCE(published_at, created_at) DESC',
  where: (q, where, params) => jobStateWhere(q.state, where, params),
  prepare(data, { existing }) {
    // An emptied choice keeps its value (or the default) rather than breaking a NOT NULL column.
    for (const [k, d] of [['employment_type', 'full-time'], ['status', 'published']]) {
      if (k in data && data[k] === null) data[k] = existing ? existing[k] : d;
    }
    // The slug is made once from the title, so links to an opening keep working when it is renamed.
    if ('slug' in data || !existing) {
      data.slug = uniqueValue('jobs', 'slug', slugify(data.slug || data.title || existing?.title), existing?.id);
    }
    const status = data.status ?? existing?.status ?? 'published';
    if (status === 'published' && !existing?.published_at) data.published_at = nowIso();
  },
  serialize(j) {
    j.state = jobState(j);
    const c = jobApplicationCounts.get(j.id);
    j.applications_count = c.n;
    j.applications_new = c.fresh;
    return j;
  },
});

/* ---------------------------------------------------------------- applications from the website */

const applicantFields = [
  { name: 'name', type: 'text', required: true, max: 120, label: 'Name' },
  { name: 'phone', type: 'text', required: true, max: 30, label: 'Phone' },
  { name: 'email', type: 'email', max: 160, label: 'Email' },
  { name: 'qualification', type: 'text', max: 200, label: 'Qualification' },
  { name: 'experience', type: 'text', max: 200, label: 'Experience' },
  { name: 'message', type: 'longtext', max: 3000, label: 'Message' },
];

export const GENERAL_APPLICATION = 'General application';
const cvRequired = () => `Attach your CV (PDF or Word, up to ${config.limits.cvMb} MB).`;
const lastValue = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
/** The applicant's file name, kept for display and downloads: no control characters, at most 200. */
const cleanFileName = (name) => String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(-200) || null;

const cvUpload = uploader({ cv: 'cv' });

/**
 * Reads the Careers form (multipart/form-data with the CV in `cv`). A CV of the wrong type or
 * size comes back as 422 { error, fields: { cv } }, like the form's other mistakes.
 */
export function receiveCv(req, res, next) {
  cvUpload(req, res, (err) => {
    if (err instanceof HttpError && err.details?.cv) return next(new HttpError(422, err.details.cv, { cv: err.details.cv }));
    next(err);
  });
}

/**
 * Validate and store an application. cv = { file (multer's file), saved (path inside the CV
 * folder) } or null. Every problem is reported at once: 422 { fields: { name, phone, email, cv, job_id } }.
 */
export function createApplication(body = {}, { cv, ip }) {
  const errors = {};
  let data = {};
  try {
    data = parseBody(applicantFields, body, { partial: false });
  } catch (err) {
    if (!(err instanceof HttpError) || !err.details) throw err;
    Object.assign(errors, err.details);
  }
  const phone = String(lastValue(body.phone) ?? '').trim();
  if (phone && !errors.phone && !validPhone(phone)) errors.phone = 'Please enter a valid phone number.';
  if (!cv?.saved) errors.cv = cvRequired();

  let job = null;
  const jobId = String(lastValue(body.job_id) ?? '').trim();
  if (jobId) {
    job = /^\d{1,9}$/.test(jobId) ? findOpenJob('id', Number(jobId)) : null;
    if (!job) errors.job_id = 'This opening has closed.';
  }
  if (Object.keys(errors).length) throw new HttpError(422, errors.job_id || Object.values(errors)[0], errors);

  const now = nowIso();
  const id = insertRow('applications', {
    ...data,
    job_id: job?.id ?? null,
    job_title: job?.title ?? GENERAL_APPLICATION,
    cv_file: cv.saved,
    cv_name: cleanFileName(cv.file?.originalname),
    cv_size: cv.file?.size ?? null,
    status: 'new',
    ip: ip || null,
    created_at: now,
    updated_at: now,
  });
  return getRow('applications', id);
}

/* ---------------------------------------------------------------- applications (admin) */

/** Admin view of an application: the CV's storage path stays on the server. */
const adminApplication = ({ cv_file: cvFile, ...a }) => ({
  ...a,
  has_cv: !!cvFile,
  cv_url: cvFile ? `/api/admin/applications/${a.id}/cv` : null,
});

/** ?status, ?job (an id, or "none" for applications without an opening) and ?q (name, phone, email, opening). */
function listFilters(query) {
  const where = [];
  const params = [];
  if (APPLICATION_STATUSES.includes(query.status)) {
    where.push('status = ?');
    params.push(query.status);
  }
  if (query.job === 'none') where.push('job_id IS NULL');
  else if (/^\d{1,9}$/.test(query.job || '')) {
    where.push('job_id = ?');
    params.push(Number(query.job));
  }
  const q = String(query.q || '').trim();
  if (q) {
    const cols = ['name', 'phone', 'email', 'job_title'];
    where.push(`(${cols.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    params.push(...cols.map(() => likeTerm(q)));
  }
  return { w: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

function deleteApplication(row) {
  db.prepare('DELETE FROM applications WHERE id = ?').run(row.id);
  removeCv(row.cv_file);
}

const CV_TYPES = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * Content-Disposition for a CV download: the applicant's file name, made safe and ending in the
 * stored file's extension, as a plain ASCII filename plus the exact UTF-8 one (RFC 6266 / 5987).
 */
function attachmentHeader(name, ext) {
  let base = String(name || '')
    .replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .replace(/\s+(?=\.[^.\s]*$)/, '') // "final .pdf" -> "final.pdf"
    .trim();
  if (path.extname(base).toLowerCase() !== ext) base = `${base || 'cv'}${ext}`;
  const ascii = base.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/[%;]/g, '_').replace(/\s+/g, ' ').trim();
  // e.g. a Malayalam name has no ASCII letters left: fall back to cv.pdf for old browsers
  const fallback = /[a-z0-9]/i.test(ascii.slice(0, -ext.length)) ? ascii : `cv${ext}`;
  const exact = encodeURIComponent(base).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${exact}`;
}

export const applicationsRouter = express.Router();

/** Counts per status (for the tabs and the menu badge), optionally for one opening (?job=). */
applicationsRouter.get('/stats', (req, res) => {
  const { w, params } = listFilters({ job: req.query.job });
  const rows = db.prepare(`SELECT status, COUNT(*) AS n FROM applications ${w} GROUP BY status`).all(...params);
  const out = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, 0]));
  let total = 0;
  for (const r of rows) {
    out[r.status] = r.n;
    total += r.n;
  }
  res.json({ ...out, total });
});

/** Openings to filter by, with their application counts, plus the count of general applications. */
applicationsRouter.get('/jobs', (_req, res) => {
  const items = plainAll(
    db
      .prepare(
        `SELECT j.id, j.title, j.department, j.subject, j.status, j.closing_date,
           COUNT(a.id) AS count, COALESCE(SUM(a.status = 'new'), 0) AS new_count
         FROM jobs j LEFT JOIN applications a ON a.job_id = j.id
         GROUP BY j.id ORDER BY COALESCE(j.published_at, j.created_at) DESC, j.id DESC`,
      )
      .all(),
  );
  const general = plain(
    db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(status = 'new'), 0) AS new_count FROM applications WHERE job_id IS NULL`).get(),
  );
  res.json({ items: items.map((j) => ({ ...j, state: jobState(j) })), general });
});

applicationsRouter.get('/export.csv', (req, res) => {
  const { w, params } = listFilters(req.query);
  const rows = plainAll(db.prepare(`SELECT * FROM applications ${w} ORDER BY created_at DESC, id DESC`).all(...params));
  const cols = [
    ['id', 'ID'],
    ['created_at', 'Received (UTC)'],
    ['status', 'Status'],
    ['job_title', 'Opening'],
    ['name', 'Name'],
    ['phone', 'Phone'],
    ['email', 'Email'],
    ['qualification', 'Qualification'],
    ['experience', 'Experience'],
    ['message', 'Message'],
    ['cv_name', 'CV file name'],
    ['notes', 'Internal notes'],
  ];
  const lines = [cols.map((c) => c[1]).join(',')];
  for (const r of rows) lines.push(cols.map(([k]) => csvEscape(r[k])).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="job-applications-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${lines.join('\r\n')}\r\n`);
});

applicationsRouter.get('/', (req, res) => {
  const { page, limit, offset } = pageParams(req.query);
  const { w, params } = listFilters(req.query);
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM applications ${w}`).get(...params);
  const items = plainAll(
    db.prepare(`SELECT * FROM applications ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset),
  );
  res.json({ items: items.map(adminApplication), total, page, limit });
});

applicationsRouter.get('/:id', (req, res) => {
  const row = getRow('applications', req.params.id);
  if (!row) throw new HttpError(404, 'Application not found.');
  const job = row.job_id ? getRow('jobs', row.job_id) : null;
  res.json({ ...adminApplication(row), job_state: job ? jobState(job) : null });
});

/** The CV, as a download. Signed-in admins only (requireAdmin covers /api/admin). */
applicationsRouter.get('/:id/cv', (req, res) => {
  const row = getRow('applications', req.params.id);
  if (!row) throw new HttpError(404, 'Application not found.');
  const file = cvPath(row.cv_file);
  if (!file || !fs.existsSync(file)) throw new HttpError(404, 'The CV file is missing.');
  const ext = path.extname(file).toLowerCase();
  res.set({
    'Content-Type': CV_TYPES[ext] || 'application/octet-stream',
    'Content-Disposition': attachmentHeader(row.cv_name, ext),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  // The path was checked to be inside the CV folder, so dotted folders above it (e.g. ~/.data) are fine.
  res.sendFile(file, { dotfiles: 'allow', cacheControl: false, lastModified: false });
});

applicationsRouter.patch('/:id', (req, res) => {
  const row = getRow('applications', req.params.id);
  if (!row) throw new HttpError(404, 'Application not found.');
  const data = parseBody(
    [
      { name: 'status', type: 'enum', values: APPLICATION_STATUSES, label: 'Status' },
      { name: 'notes', type: 'longtext', max: 10000, label: 'Notes' },
    ],
    req.body,
    { partial: true },
  );
  if (data.status === null) delete data.status;
  data.updated_at = nowIso();
  updateRow('applications', row.id, data);
  res.json(adminApplication(getRow('applications', row.id)));
});

applicationsRouter.delete('/:id', (req, res) => {
  const row = getRow('applications', req.params.id);
  if (!row) throw new HttpError(404, 'Application not found.');
  deleteApplication(row);
  res.json({ ok: true });
});

applicationsRouter.post('/bulk-delete', (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger).slice(0, 500) : [];
  let deleted = 0;
  for (const id of ids) {
    const row = getRow('applications', id);
    if (row) {
      deleteApplication(row);
      deleted++;
    }
  }
  res.json({ ok: true, deleted });
});
