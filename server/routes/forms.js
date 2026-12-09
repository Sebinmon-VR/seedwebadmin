/**
 * "Forms": forms built in the panel, shown on pages of the website, and the answers visitors
 * send through them ("Submissions").
 *
 * A form is a list of questions, stored as JSON in forms.fields:
 *   [{ id, type, label, required, placeholder, help, options }]
 *   type: text | textarea | email | phone | number | date | select | radio | checkboxes | checkbox
 * id is made from the label once and then kept, so answers keep lining up when a label changes.
 *
 * A submission keeps a snapshot of the questions with their answers (form_submissions.data), so
 * it stays readable after the form is changed or deleted.
 */
import express from 'express';
import { db, plain, plainAll } from '../db.js';
import { crudRouter, parseBody, insertRow, updateRow, getRow, uniqueValue, truthy } from '../crud.js';
import { HttpError, nowIso, pageParams, likeTerm, csvEscape, slugify, plainText, collapseSpace } from '../util.js';
import { validPhone } from './enquiries.js';

export const FIELD_TYPES = ['text', 'textarea', 'email', 'phone', 'number', 'date', 'select', 'radio', 'checkboxes', 'checkbox'];
const CHOICE = new Set(['select', 'radio', 'checkboxes']);
const MAX_FIELDS = 40;
const MAX_OPTIONS = 40;
/** Names the website's form uses itself (the honeypot and the page it was sent from). */
const RESERVED = new Set(['website', 'page']);
export const SUBMISSION_STATUSES = ['new', 'seen', 'done'];

const bad = (message) => new HttpError(422, message, { fields: message });

/** Check and tidy the questions of a form (a list, or the same as JSON text). */
export function cleanFields(input) {
  let list = input;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      throw bad('The questions of the form could not be read. Please try again.');
    }
  }
  if (!Array.isArray(list) || !list.length) throw bad('Add at least one question to the form.');
  if (list.length > MAX_FIELDS) throw bad(`A form can have ${MAX_FIELDS} questions at most.`);

  const ids = new Set();
  return list.map((f, i) => {
    const n = i + 1;
    const label = plainText(f?.label).slice(0, 160);
    if (!label) throw bad(`Question ${n} needs a name.`);
    if (!FIELD_TYPES.includes(f?.type)) throw bad(`Question ${n} (“${label}”): choose the kind of answer.`);
    const type = f.type;

    let id = /^[a-z][a-z0-9_]{0,39}$/.test(String(f.id || '')) ? String(f.id) : slugify(label).replace(/-/g, '_').slice(0, 32);
    if (!/^[a-z]/.test(id) || RESERVED.has(id)) id = `q_${id}`;
    const base = id;
    for (let k = 2; ids.has(id); k++) id = `${base}_${k}`;
    ids.add(id);

    const out = { id, type, label, required: truthy(f.required) };
    const placeholder = plainText(f.placeholder).slice(0, 120);
    if (placeholder && ['text', 'textarea', 'email', 'phone', 'number'].includes(type)) out.placeholder = placeholder;
    const help = plainText(f.help).slice(0, 200);
    if (help) out.help = help;
    if (CHOICE.has(type)) {
      const raw = Array.isArray(f.options) ? f.options : String(f.options ?? '').split(/\r?\n/);
      const options = [...new Set(raw.map((o) => plainText(o).slice(0, 100)).filter(Boolean))];
      if (options.length > MAX_OPTIONS) throw bad(`Question ${n} (“${label}”) has too many choices (${MAX_OPTIONS} at most).`);
      const least = type === 'checkboxes' ? 1 : 2;
      if (options.length < least) throw bad(`Question ${n} (“${label}”) needs at least ${least === 1 ? 'one choice' : 'two choices'}, one per line.`);
      out.options = options;
    }
    return out;
  });
}

const parseFields = (json) => {
  try {
    const list = JSON.parse(json || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

/* ---------------------------------------------------------------- forms (admin) */

const formFields = [
  { name: 'name', type: 'text', required: true, max: 120, label: 'Name' },
  { name: 'slug', type: 'text', max: 80, label: 'Short name' },
  { name: 'description', type: 'longtext', max: 600, label: 'Introduction' },
  { name: 'fields', type: 'longtext', required: true, max: 60000, label: 'Questions' },
  { name: 'submit_label', type: 'text', max: 40, label: 'Button' },
  { name: 'success_message', type: 'longtext', max: 400, label: 'Thank-you message' },
  { name: 'status', type: 'enum', values: ['published', 'draft'], label: 'Status' },
];

const formsCrud = crudRouter({
  table: 'forms',
  fields: formFields,
  search: ['name', 'description'],
  filters: ['status'],
  sort: 'name COLLATE NOCASE',
  prepare(data, { existing }) {
    if ('fields' in data) data.fields = JSON.stringify(cleanFields(data.fields));
    if ('slug' in data || !existing) {
      data.slug = uniqueValue('forms', 'slug', slugify(data.slug || data.name || existing?.name), existing?.id);
    }
    if ('status' in data && data.status === null) data.status = existing?.status ?? 'published';
  },
  serialize(f) {
    f.fields = parseFields(f.fields);
    const n = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(status = 'new'), 0) AS fresh FROM form_submissions WHERE form_id = ?`).get(f.id);
    f.submissions = n.total;
    f.submissions_new = n.fresh;
    f.pages = plainAll(db.prepare('SELECT id, title, slug, status FROM pages WHERE form_id = ? ORDER BY title COLLATE NOCASE').all(f.id));
    return f;
  },
});

export const formsRouter = express.Router();

/** Every form by name, for the "Form on this page" choice: { items: [{ id, name, status }] } */
formsRouter.get('/choices', (_req, res) => {
  res.json({ items: plainAll(db.prepare('SELECT id, name, slug, status FROM forms ORDER BY name COLLATE NOCASE').all()) });
});
// questions sent as a JSON list (rather than as text in a form post) are accepted too
formsRouter.use((req, _res, next) => {
  if (req.body && Array.isArray(req.body.fields)) req.body.fields = JSON.stringify(req.body.fields);
  next();
});
formsRouter.use(formsCrud);

/* ---------------------------------------------------------------- for the website */

/** A form the website may show (published), by 'id' or 'slug'. */
export const findPublishedForm = (column, value) =>
  plain(db.prepare(`SELECT * FROM forms WHERE status = 'published' AND ${column === 'id' ? 'id' : 'slug'} = ?`).get(value));

export const publicForm = (f) => ({
  id: f.id,
  slug: f.slug,
  name: f.name,
  description: f.description,
  fields: parseFields(f.fields),
  submit_label: f.submit_label || 'Send',
  success_message: f.success_message || 'Thank you! Your message has reached the school office.',
});

/**
 * Check a visitor's answers against the form and store them. body: { <question id>: answer },
 * plus `page` (where the form was filled in). Throws 422 with one message per question.
 */
export function createSubmission(form, body, { ip }) {
  const errors = {};
  const data = [];
  for (const f of parseFields(form.fields)) {
    let v = body?.[f.id];
    let value = '';
    if (f.type === 'checkboxes') {
      const picked = (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]).map((x) => collapseSpace(x));
      const chosen = (f.options || []).filter((o) => picked.includes(o));
      if (f.required && !chosen.length) errors[f.id] = `Please choose at least one: ${f.label}.`;
      value = chosen.join(', ');
    } else if (f.type === 'checkbox') {
      const on = truthy(Array.isArray(v) ? v[v.length - 1] : v);
      if (f.required && !on) errors[f.id] = `Please tick “${f.label}”.`;
      value = on ? 'Yes' : '';
    } else {
      if (Array.isArray(v)) v = v[v.length - 1];
      if (v && typeof v === 'object') v = '';
      value = f.type === 'textarea' ? String(v ?? '').replace(/\r\n?/g, '\n').trim() : collapseSpace(v);
      if (!value) {
        if (f.required) errors[f.id] = `${f.label} is required.`;
      } else if (f.type === 'textarea' ? value.length > 5000 : value.length > 300) {
        errors[f.id] = `${f.label} is too long.`;
      } else if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        errors[f.id] = 'Please enter a valid email address.';
      } else if (f.type === 'phone' && !validPhone(value)) {
        errors[f.id] = 'Please enter a valid phone number.';
      } else if (f.type === 'number' && !/^-?\d{1,15}(\.\d{1,6})?$/.test(value)) {
        errors[f.id] = `${f.label} must be a number.`;
      } else if (f.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(new Date(value).getTime()))) {
        errors[f.id] = `${f.label} must be a date.`;
      } else if ((f.type === 'select' || f.type === 'radio') && !(f.options || []).includes(value)) {
        errors[f.id] = `Please choose one of the options for ${f.label}.`;
      }
    }
    data.push({ id: f.id, label: f.label, type: f.type, value });
  }
  const list = Object.values(errors);
  if (list.length) throw new HttpError(422, list.length === 1 ? list[0] : 'Please check the highlighted answers.', errors);
  if (!data.some((d) => d.value)) throw new HttpError(422, 'Please fill in the form before sending it.');

  const now = nowIso();
  const id = insertRow('form_submissions', {
    form_id: form.id,
    form_name: form.name,
    data: JSON.stringify(data),
    page: plainText(body?.page).slice(0, 200) || null,
    status: 'new',
    ip: ip || null,
    created_at: now,
    updated_at: now,
  });
  return getRow('form_submissions', id);
}

/* ---------------------------------------------------------------- submissions (admin) */

const serializeSubmission = (row) => {
  const data = parseFields(row.data);
  return { ...row, data, summary: data.filter((d) => d.value).slice(0, 3).map((d) => d.value.replace(/\s+/g, ' ').slice(0, 80)).join(' · ') };
};

function listFilters(query) {
  const where = [];
  const params = [];
  if (/^\d+$/.test(String(query.form_id || ''))) {
    where.push('form_id = ?');
    params.push(Number(query.form_id));
  }
  if (SUBMISSION_STATUSES.includes(query.status)) {
    where.push('status = ?');
    params.push(query.status);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(query.from || '')) {
    where.push('created_at >= ?');
    params.push(new Date(`${query.from}T00:00:00`).toISOString());
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(query.to || '')) {
    const end = new Date(`${query.to}T00:00:00`);
    end.setDate(end.getDate() + 1);
    where.push('created_at < ?');
    params.push(end.toISOString());
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(`(data LIKE ? ESCAPE '\\' OR form_name LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\')`);
    params.push(likeTerm(q), likeTerm(q), likeTerm(q));
  }
  return { w: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

export const submissionsRouter = express.Router();

/** How many submissions wait in each status (all forms, or ?form_id=). */
submissionsRouter.get('/stats', (req, res) => {
  const { w, params } = listFilters({ form_id: req.query.form_id });
  const out = Object.fromEntries(SUBMISSION_STATUSES.map((s) => [s, 0]));
  let total = 0;
  for (const r of db.prepare(`SELECT status, COUNT(*) AS n FROM form_submissions ${w} GROUP BY status`).all(...params)) {
    out[r.status] = r.n;
    total += r.n;
  }
  res.json({ ...out, total });
});

/** A spreadsheet of the answers: one column per question (in the order they first appear). */
submissionsRouter.get('/export.csv', (req, res) => {
  const { w, params } = listFilters(req.query);
  const rows = plainAll(db.prepare(`SELECT * FROM form_submissions ${w} ORDER BY created_at DESC, id DESC LIMIT 20000`).all(...params)).map(serializeSubmission);
  const questions = [];
  for (const r of rows) for (const d of r.data) if (!questions.includes(d.label)) questions.push(d.label);
  const lines = [['ID', 'Received (UTC)', 'Form', 'Status', ...questions, 'Sent from', 'Internal notes'].map(csvEscape).join(',')];
  for (const r of rows) {
    const answers = new Map(r.data.map((d) => [d.label, d.value]));
    lines.push([r.id, r.created_at, r.form_name, r.status, ...questions.map((q) => answers.get(q) ?? ''), r.page, r.notes].map(csvEscape).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="form-submissions-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${lines.join('\r\n')}\r\n`);
});

submissionsRouter.get('/', (req, res) => {
  const { page, limit, offset } = pageParams(req.query);
  const { w, params } = listFilters(req.query);
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM form_submissions ${w}`).get(...params);
  const items = plainAll(db.prepare(`SELECT * FROM form_submissions ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset));
  res.json({ items: items.map(serializeSubmission), total, page, limit });
});

submissionsRouter.get('/:id', (req, res) => {
  const row = getRow('form_submissions', req.params.id);
  if (!row) throw new HttpError(404, 'Submission not found.');
  res.json(serializeSubmission(row));
});

submissionsRouter.patch('/:id', (req, res) => {
  const row = getRow('form_submissions', req.params.id);
  if (!row) throw new HttpError(404, 'Submission not found.');
  const data = parseBody(
    [
      { name: 'status', type: 'enum', values: SUBMISSION_STATUSES, label: 'Status' },
      { name: 'notes', type: 'longtext', max: 10000, label: 'Notes' },
    ],
    req.body,
    { partial: true },
  );
  if ('status' in data && data.status === null) delete data.status;
  data.updated_at = nowIso();
  updateRow('form_submissions', row.id, data);
  res.json(serializeSubmission(getRow('form_submissions', row.id)));
});

submissionsRouter.delete('/:id', (req, res) => {
  const info = db.prepare('DELETE FROM form_submissions WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) throw new HttpError(404, 'Submission not found.');
  res.json({ ok: true });
});

submissionsRouter.post('/bulk-delete', (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger).slice(0, 500) : [];
  const stmt = db.prepare('DELETE FROM form_submissions WHERE id = ?');
  let deleted = 0;
  for (const id of ids) deleted += Number(stmt.run(id).changes);
  res.json({ ok: true, deleted });
});
