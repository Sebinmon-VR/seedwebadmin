import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'cms.sqlite'));

const JOURNAL = ['WAL', 'DELETE', 'TRUNCATE', 'PERSIST'].includes(config.sqliteJournalMode) ? config.sqliteJournalMode : 'WAL';
db.exec(`PRAGMA journal_mode = ${JOURNAL}; PRAGMA busy_timeout = 5000;`);

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    last_login_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS posts (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    slug         TEXT NOT NULL UNIQUE,
    category     TEXT,
    excerpt      TEXT,
    content      TEXT,
    cover_image  TEXT,
    status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    published_at TEXT,
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS gallery (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT,
    caption     TEXT,
    album       TEXT,
    file        TEXT NOT NULL,
    is_featured INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS videos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    description TEXT,
    category    TEXT,
    source      TEXT NOT NULL CHECK (source IN ('upload','link')),
    file        TEXT,
    url         TEXT,
    thumbnail   TEXT,
    is_featured INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    description TEXT,
    venue       TEXT,
    start_at    TEXT NOT NULL,
    end_at      TEXT,
    cover_image TEXT,
    live_url    TEXT,
    is_live     INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','cancelled')),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS notices (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    body         TEXT,
    category     TEXT,
    priority     TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','important','urgent')),
    attachment   TEXT,
    attachment_name TEXT,
    is_pinned    INTEGER NOT NULL DEFAULT 0,
    show_in_ticker INTEGER NOT NULL DEFAULT 0,
    publish_at   TEXT,
    expires_at   TEXT,
    status       TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS enquiries (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    student_name     TEXT NOT NULL,
    parent_name      TEXT,
    phone            TEXT NOT NULL,
    email            TEXT,
    class_applying   TEXT,
    date_of_birth    TEXT,
    previous_school  TEXT,
    message          TEXT,
    source           TEXT,
    status           TEXT NOT NULL DEFAULT 'new'
                     CHECK (status IN ('new','contacted','visited','enrolled','closed')),
    notes            TEXT,
    ip               TEXT,
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
  );

  -- Replacements for the website's built-in pictures ("Website images"). The key is the
  -- picture's path on the website without folder or extension, e.g. "team/principal".
  CREATE TABLE IF NOT EXISTS site_images (
    key           TEXT PRIMARY KEY,
    file          TEXT NOT NULL,
    original_name TEXT,
    updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Changed words on the website ("Website text"). The key comes from the website's
  -- site-content.json, e.g. "about/story/h2-3fa9c1" or "about/story/a-77b0e2@href".
  -- original = the website's own words when the change was saved (shown once the text is gone).
  CREATE TABLE IF NOT EXISTS site_text (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    original   TEXT,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Structured website data managed here, stored as JSON (key 'calendar' = the academic calendar,
  -- 'strength' = the number of children in each section).
  CREATE TABLE IF NOT EXISTS site_data (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Job openings shown on the website's Careers page. A published opening is visible until the
  -- end of its closing_date (YYYY-MM-DD, India time); 'closed' hides it straight away.
  CREATE TABLE IF NOT EXISTS jobs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    slug            TEXT NOT NULL UNIQUE,
    department      TEXT,
    subject         TEXT,
    employment_type TEXT NOT NULL DEFAULT 'full-time'
                    CHECK (employment_type IN ('full-time','part-time','contract','visiting','internship')),
    location        TEXT,
    summary         TEXT,
    description     TEXT,
    requirements    TEXT,
    salary          TEXT,
    vacancies       INTEGER CHECK (vacancies IS NULL OR vacancies >= 1),
    closing_date    TEXT,
    status          TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','closed')),
    published_at    TEXT,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Applications from the Careers form. job_title is a snapshot, so it survives the opening being
  -- deleted. cv_file is relative to the private CV folder (config.cvDir), never under /uploads.
  CREATE TABLE IF NOT EXISTS applications (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id        INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
    job_title     TEXT NOT NULL,
    name          TEXT NOT NULL,
    phone         TEXT NOT NULL,
    email         TEXT,
    qualification TEXT,
    experience    TEXT,
    message       TEXT,
    cv_file       TEXT,
    cv_name       TEXT,
    cv_size       INTEGER,
    status        TEXT NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new','shortlisted','interview','hired','rejected')),
    notes         TEXT,
    ip            TEXT,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Teachers, staff and PTA members ("Faculty & PTA"). group_name is the section of the website's
  -- Faculty page (Leadership, Primary…) or the committee (PTA Executive Committee).
  CREATE TABLE IF NOT EXISTS people (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    role          TEXT,
    group_name    TEXT NOT NULL,
    qualification TEXT,
    subject       TEXT,
    photo         TEXT,
    bio           TEXT,
    sort_order    INTEGER NOT NULL DEFAULT 100,
    status        TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','draft')),
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Details set by hand for a Photo gallery album, keyed by its name: the school year
  -- ("2025–26") and the day of the event (YYYY-MM-DD). Both optional.
  CREATE TABLE IF NOT EXISTS album_meta (
    album         TEXT PRIMARY KEY,
    academic_year TEXT,
    event_date    TEXT,
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Forms built in the panel ("Forms"). fields is a JSON list of questions:
  -- [{ id, type, label, required, placeholder, help, options }] (see server/routes/forms.js).
  CREATE TABLE IF NOT EXISTS forms (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL,
    slug            TEXT NOT NULL UNIQUE,
    description     TEXT,
    fields          TEXT NOT NULL DEFAULT '[]',
    submit_label    TEXT,
    success_message TEXT,
    status          TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- What visitors sent through a form. data is a JSON snapshot [{ id, label, type, value }], and
  -- form_name a copy of the form's name, so answers stay readable after the form changes or goes.
  CREATE TABLE IF NOT EXISTS form_submissions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    form_id    INTEGER REFERENCES forms(id) ON DELETE SET NULL,
    form_name  TEXT NOT NULL,
    data       TEXT NOT NULL,
    page       TEXT,
    status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','seen','done')),
    notes      TEXT,
    ip         TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Pages made in the panel ("Pages"). The website shows one at page.html?slug=<slug>.
  -- menu_group: where its link appears (none | menu | about | academics | student-life | gallery).
  CREATE TABLE IF NOT EXISTS pages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    menu_label  TEXT,
    menu_group  TEXT NOT NULL DEFAULT 'menu',
    summary     TEXT,
    content     TEXT,
    cover_image TEXT,
    form_id     INTEGER REFERENCES forms(id) ON DELETE SET NULL,
    sort_order  INTEGER NOT NULL DEFAULT 100,
    status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE INDEX IF NOT EXISTS idx_submissions_form   ON form_submissions(form_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_submissions_status ON form_submissions(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_pages_status       ON pages(status, sort_order);

  -- sections added to a page from the on-page editor (server/routes/sections.js)
  CREATE TABLE IF NOT EXISTS sections (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    page         TEXT NOT NULL,
    after        TEXT NOT NULL DEFAULT '',
    sort_order   INTEGER NOT NULL DEFAULT 0,
    type         TEXT NOT NULL DEFAULT 'text',
    style        TEXT NOT NULL DEFAULT 'light',
    title        TEXT,
    body         TEXT,
    image        TEXT,
    image_side   TEXT NOT NULL DEFAULT 'right',
    button_label TEXT,
    button_link  TEXT,
    items        TEXT,
    form_id      INTEGER REFERENCES forms(id) ON DELETE SET NULL,
    layout       TEXT NOT NULL DEFAULT 'grid',
    size         TEXT NOT NULL DEFAULT '',
    photos       TEXT,
    status       TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_sections_page ON sections(page, status, sort_order);

  CREATE INDEX IF NOT EXISTS idx_posts_status    ON posts(status, published_at);
  CREATE INDEX IF NOT EXISTS idx_people_group    ON people(status, group_name, sort_order);
  CREATE INDEX IF NOT EXISTS idx_gallery_album   ON gallery(album);
  CREATE INDEX IF NOT EXISTS idx_events_start    ON events(start_at);
  CREATE INDEX IF NOT EXISTS idx_notices_publish ON notices(status, publish_at);
  CREATE INDEX IF NOT EXISTS idx_enquiries_status ON enquiries(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_jobs_status     ON jobs(status, closing_date);
  CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_applications_job    ON applications(job_id);
`);

/* Migrations for databases made by older versions (CREATE TABLE IF NOT EXISTS never adds columns). */
const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
// An event can name the Photo gallery album that holds its photos.
if (!columns('events').includes('album')) db.exec('ALTER TABLE events ADD COLUMN album TEXT');
// A section can hold several photos (shown as a grid or a carousel), and its pictures have a size.
if (!columns('sections').includes('photos')) {
  db.exec(`ALTER TABLE sections ADD COLUMN layout TEXT NOT NULL DEFAULT 'grid'`);
  db.exec(`ALTER TABLE sections ADD COLUMN size TEXT NOT NULL DEFAULT ''`);
  db.exec('ALTER TABLE sections ADD COLUMN photos TEXT');
}

/** Small pieces of website data kept as JSON in site_data (hidden pages, switched-off modules…). */
export function readData(key, fallback = null) {
  const row = db.prepare('SELECT value FROM site_data WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) ?? fallback;
  } catch {
    return fallback;
  }
}
export function writeData(key, value, userId = null) {
  db.prepare(
    `INSERT INTO site_data (key, value, updated_by, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), userId);
}

/** Run fn inside a transaction; rolls back on throw. */
export function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Convert null-prototype rows from node:sqlite into plain objects. */
export const plain = (row) => (row ? { ...row } : row);
export const plainAll = (rows) => rows.map((r) => ({ ...r }));
