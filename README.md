# SEED Web Admin — Website Control Panel

A standalone control panel for managing a website's content, admission enquiries and job
applications. The website itself lives elsewhere. It reads content from this panel's
**public API** and posts its admission and job application forms here.

## Features

| Section | What admins can do |
|---|---|
| **Dashboard** | New enquiries, live and upcoming events, content counts, a 14-day enquiry chart, the latest job applications and quick actions |
| **Posts** | News and articles with a rich-text editor (headings, lists, links, inline images), cover image, category, draft/published status and scheduled publishing |
| **Photo gallery** | Drag and drop up to 50 photos at a time, sort them into albums, feature or hide photos, bulk delete or move to another album. Each album belongs to a **school year** (worked out automatically, or set under **Album details** with an event date) so the website can show albums by year. See [Photo albums by school year](#photo-albums-by-school-year) |
| **Image compression** | Every uploaded picture is made smaller automatically, with the same format, dimensions and visible quality (see [Image compression](#image-compression)) |
| **Videos** | Upload video files (MP4/WEBM/MOV) up to 2 GB with a progress bar, or paste YouTube, Instagram (reels and posts), Facebook or Vimeo links. The embed URL, the platform and (for YouTube) the thumbnail are worked out automatically |
| **Events & live** | Events with start and end times, venue, cover image, live-stream link and a **photo album**. A **Go live / End live** button, and a **Photos** button that opens the photo uploader for the event's album. An event also counts as live automatically between its start and end times. See [Event and calendar photos](#event-and-calendar-photos) |
| **Notices** | Circulars and announcements with a priority (normal, important, urgent), pin to top, scrolling-ticker flag, "show from" and "hide after" dates, and a PDF/Word/Excel attachment. Notices with the category **PTA** appear on the website's PTA page |
| **Academic calendar** | The school year at a glance: days grouped by month (June to May) with a title, note, type and photo album. Starts from the calendar built into the website; once saved here, the website shows this one. See [Academic calendar](#academic-calendar) |
| **Website text** | Every heading, paragraph, button and link on the website, page by page. Change words (with italic accent, bold and links), link addresses and YouTube videos; **Find & replace** across the whole site (e.g. a phone number, including its `tel:` and WhatsApp links); **Reset** brings back the original. See [Website text](#website-text) |
| **Website images** | Every picture built into the website, grouped by page, showing where each is used and its original size. Replace any picture (button or drag and drop) and the website shows the new one; **Reset** brings back the original. See [Website images](#website-images) |
| **Website documents** | PDFs and other files the website links to (academic calendar, fee structure…). Replace one and the website links to the new file; **Reset** brings back the original |
| **Faculty & PTA** | Teachers, staff and PTA members for the website's Faculty and PTA pages: name, role, group (Leadership, Primary… or PTA Executive Committee), qualification, subject, photo, a short "about" and an order within the group. Hide anyone without deleting them. See [Faculty & PTA](#faculty--pta) |
| **Student strength** | The number of children in each section (Montessori, Pre-Primary, Primary…) for the school year, with a running total. The website shows each section with its number of teachers from Faculty & PTA. See [Student strength](#student-strength) |
| **Admission enquiries** | An inbox filled by the website form. Status tabs (New, Contacted, Visited, Enrolled, Closed), search, date filters, internal notes, Call/WhatsApp/Email buttons, CSV export (opens in Excel), and manual entry for walk-ins and phone calls |
| **Job openings** | Vacancies for the website's Careers page: title, department, subject, employment type, location, a short summary, description and requirements (rich text), salary, number of posts and a closing date. Open, Draft, Closed, or Expired once the closing date has passed. See [Careers](#careers) |
| **Job applications** | An inbox filled by the Careers form, each with the candidate's CV (kept private). Status tabs (New, Shortlisted, Interview, Hired, Rejected), filter by opening, search, **Download CV**, internal notes, Call/WhatsApp/Email buttons and CSV export |
| **Website settings** | Institution name, logo, website address, contact details, address, map link, social links, and an "admissions open" switch with a message |
| **Website API** | Built-in developer page listing every endpoint, plus copy-paste admission and job application form snippets |
| **Admins** | Several admin accounts. Each admin can change their own profile and password |

The panel is responsive and works on phones.

## Tech

- **Node.js 22.13+** (uses the built-in `node:sqlite`, so there's no database server to install)
- Express 5, Multer (uploads), sharp (image compression), Helmet (security headers), sanitize-html
- The admin UI is plain HTML/CSS/JS ES modules with **no build step**
- Data is stored in `data/cms.sqlite`, files in `uploads/` and CVs in `data/private/cvs/`

## Getting started

```bash
npm install
cp .env.example .env      # then edit it (see below)
npm start                 # or: npm run dev  (auto-restarts on changes)
```

Open http://localhost:4000 and sign in.

On first start, an admin account is created from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. If no
password is set, a random one is printed in the console. To add an admin or reset a
password from the command line:

```bash
npm run admin:create -- someone@example.com '<new-password>' "Their Name"
```

### Configuration (`.env`)

| Variable | Purpose |
|---|---|
| `PORT` | Port to listen on (default `4000`) |
| `PUBLIC_BASE_URL` | Public URL of this panel, e.g. `https://admin.example.com`. Used to build absolute image/video URLs in the API |
| `ALLOWED_ORIGINS` | Comma-separated website origins allowed to call the API from the browser, e.g. `https://www.example.com,https://example.com`. `*` allows any origin |
| `WEBSITE_URL` | Optional. The website's address, where **Website text**, **Website images**, **Website documents** and **Academic calendar** find `site-content.json` and `site-images.json`. The **Website address** in Website settings takes precedence |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First admin account (used only when no admin exists yet) |
| `COOKIE_SECURE` | Set to `true` when served over HTTPS |
| `TRUST_PROXY` | Number of reverse proxies in front of the app (e.g. `1` behind nginx), so rate limits see real visitor IPs |
| `MAX_IMAGE_MB`, `MAX_VIDEO_MB`, `MAX_FILE_MB` | Largest file per upload, in MB (defaults `50`, `2048` and `100`). See [Large files](#large-files) |
| `IMAGE_COMPRESSION` | `on` (default), `lossless` or `off`. See [Image compression](#image-compression) |
| `IMAGE_QUALITY` | Quality used when re-encoding JPEG and WebP photos, 1–100 (default `85`) |
| `MAX_CV_MB` | Largest CV a candidate can attach on the Careers form, in MB (default `5`) |
| `DATA_DIR`, `UPLOAD_DIR` | Where the database and uploads are stored (default `./data`, `./uploads`; on Azure `/home/data/seedwebadmin`). CVs always go in `DATA_DIR/private/cvs`, so `UPLOAD_DIR` must not contain that folder (the app refuses to start if it does) |

## Large files

The panel sends every file to the server in 8 MB pieces, then saves the form. So:

- No single request is large or slow. Proxy and Azure request limits don't apply, and a 2 GB video uploads the same way as a small photo.
- If the connection drops, the upload carries on from the last piece once it's back (it keeps retrying for about two minutes).
- Gallery photos are saved one at a time. If one fails, the ones before it are kept and the rest stay in the list to retry.

Raise or lower the limits with `MAX_IMAGE_MB`, `MAX_VIDEO_MB` and `MAX_FILE_MB`. The practical limit
is disk space. Unfinished pieces are kept in `DATA_DIR/upload-staging`, which is never served,
and are deleted after 2 hours without activity or when the app restarts.

## Image compression

Pictures uploaded anywhere in the panel are compressed on the server before they are saved:
gallery photos, cover images, the logo, video thumbnails and images in posts. The file keeps its
format, its pixel dimensions and its link. Only the number of bytes changes.

| Image | What happens |
|---|---|
| PNG, lossless WebP | Recompressed losslessly. Each result is decoded and compared with the original pixel by pixel, and it is thrown away if any pixel differs |
| JPEG, lossy WebP (photos) | Re-encoded with MozJPEG/libwebp at `IMAGE_QUALITY` (85), keeping the colour profile and colour detail. The result is used only if it is at least 10% smaller, so photos that are already optimised are not re-encoded. Photos straight from a phone or camera often end up half the size or smaller |
| GIF, AVIF, animations, 16-bit and CMYK images, PNGs over 25 megapixels | Saved exactly as uploaded |

Compressed photos lose their camera metadata (EXIF data such as the GPS location, and embedded
thumbnails). The camera's rotation is applied first, so photos stay the right way up. If
compression fails or doesn't help, the original file is kept. After a gallery upload, the panel
shows how much space was saved.

Set `IMAGE_COMPRESSION=lossless` to keep every pixel exactly as uploaded: only PNG and lossless
WebP are recompressed, and JPEGs are stored untouched. Set `IMAGE_COMPRESSION=off` to turn
compression off.

To compress images that were uploaded before this feature existed, run this where the app runs:

```bash
npm run images:compress -- --dry-run   # report the savings without changing anything
npm run images:compress                # compress them in place (links stay the same)
```

The script is safe to run again, because images that are already compressed are left alone.

## Connecting your website

Base URL: `PUBLIC_BASE_URL/api/public`. Everything below only returns published, currently
visible content, with absolute file URLs. The **Website API** page inside the panel has
copy buttons and a ready-made form snippet.

| Method | Endpoint | Returns |
|---|---|---|
| GET | `/home` | Everything a homepage needs: settings, ticker, notices, live & upcoming events, latest posts, featured photos & videos, replaced pictures and documents (`site_images`), changed words (`site_text`), the academic calendar (`calendar`, `null` until one is saved), `open_jobs` (the number of open job openings) and `strength` (as in `/strength`, `null` until saved) |
| GET | `/settings` | Name, logo, contacts, social links, `admissions_open`, `admission_message` |
| GET | `/notices?category=&ticker=1&page=&limit=` | Visible notices, with pinned and urgent ones first. `category=PTA` gives the PTA page's notices |
| GET | `/notices/:id` | One notice |
| GET | `/events?when=upcoming\|live\|past` | Events with `state` (`upcoming`, `live`, `past`, `cancelled`), `live_embed_url`, `album` and `photo_count` (published photos in that album) |
| GET | `/events/:id` | One event |
| GET | `/posts?category=&q=&page=&limit=` | Published posts (summary fields) |
| GET | `/posts/:slug` | One post including `content` (sanitised HTML) |
| GET | `/gallery?album=&featured=1` | Photos |
| GET | `/gallery/albums` | Albums with `count`, `updated_at`, `first_at`, `cover_url` and `academic_year` (e.g. `"2025–26"`), plus `event_title` / `event_date` when an event (or a day on the academic calendar) uses the album. See [Photo albums by school year](#photo-albums-by-school-year) |
| GET | `/videos?category=&featured=1` | Videos with `video_url`, `embed_url`, `thumbnail_url` and `platform` (`youtube`, `instagram`, `facebook`, `vimeo`, `file` for uploads, or `link`) |
| GET | `/site-text` | Words changed under Website text, as `{ items: { key: value } }` |
| GET | `/calendar` | `{ calendar }`: the academic calendar saved under Academic calendar, or `null` |
| GET | `/site-images` | Pictures and documents replaced under Website images / Website documents, as `{ items: { key: url } }` |
| GET | `/people?group=&prefix=` | Faculty & PTA, as `{ items }` (not paginated). See [Faculty & PTA](#faculty--pta) |
| GET | `/strength` | `{ strength }`: children per section with their teachers, or `null`. See [Student strength](#student-strength) |
| GET | `/jobs` | Open job openings, newest first, as `{ items }` (not paginated). See [Careers](#careers) |
| GET | `/jobs/:slug` | One open job opening, or 404 |
| POST | `/enquiries` | Submits an admission enquiry |
| POST | `/applications` | Submits a job application with a CV (`multipart/form-data`) |

List endpoints return `{ items, total, page, limit, pages }`. Public responses may be cached
for up to a minute, which is why admins are told changes show "within a minute".

### What the website publishes about itself

Website text, images, documents and the academic calendar all work the same way: the
website's build writes lists of what it contains next to its pages, the panel reads them from
**Website settings → Website address** (or `WEBSITE_URL`), and stores only what admins
change. Until something is changed, the website shows its own built-in content, so the site
never depends on the panel to show its pages.

The lists are cached for 5 minutes; **Refresh list** reloads them. They are generated by the
website's build, so **the website must be rebuilt and deployed once** before new pages,
texts, pictures or documents appear in the panel (and again whenever its pages change).

#### Website images and documents

`<website address>/site-images.json`:

```json
{ "images": [
  { "key": "team/principal", "src": "assets/img/team/principal.webp",
    "label": "J P Karthika, Principal", "pages": ["About"], "group": "About" },
  { "key": "docs/Academic-Calendar-2025-26", "kind": "document", "src": "docs/Academic-Calendar-2025-26.pdf",
    "label": "Academic calendar", "pages": ["Home", "Academics"], "group": "Documents" }
] }
```

Items with `"kind": "document"` (keys starting with `docs/`) are listed under **Website
documents** and replaced with a PDF, Word, Excel, PowerPoint, text or image file; everything
else is a picture under **Website images**. The website asks for `/site-images` (or
`site_images` in `/home`) and swaps in the replacement wherever it uses that picture or links
to that document.

#### Website text

`<website address>/site-content.json`:

```json
{
  "version": 1,
  "generated": "2026-12-07T10:00:00.000Z",
  "pages": [
    { "id": "all", "label": "Every page: header, menu & footer", "url": "index.html" },
    { "id": "about", "label": "About", "url": "about.html" }
  ],
  "items": [
    { "key": "about/story/h2-3fa9c1", "page": "about", "section": "Our story", "anchor": "story",
      "type": "text", "label": "Heading", "default": "A seed planted in <em>Maranchery</em>" },
    { "key": "about/story/a-77b0e2@href", "page": "about", "section": "Our story", "anchor": "story",
      "type": "link", "label": "Link", "default": "#leadership", "parent": "about/story/a-77b0e2" }
  ],
  "calendar": { "year": "2025–26", "tags": [{ "value": "celebration", "label": "Celebration" }],
                "events": [{ "month": "Jun", "day": "02", "title": "Opening Day", "note": "", "tag": "milestone" }] }
}
```

Items are listed in page order, grouped by `section`; `anchor` (optional) is used for the
**View on website** link, and `parent` attaches a link, video or attribute to the text on the
same element. What can be saved is worked out from the key (so saving never depends on
reading the list):

| Key | Kind | Saved as |
|---|---|---|
| `page/section/tag-hash` | text | Inline HTML: `em`, `i`, `strong`, `b`, `u`, `s`, `small`, `sup`, `sub`, `mark`, `br` and `a` (http, https, mailto, tel or relative links). Empty hides the words. Up to 5000 characters |
| last part starts with `title-` | title | Plain words (the page title), not empty |
| `…@href` | link | `https://…`, `mailto:`, `tel:` or a page/file/anchor of the website (`admissions.html#enquire`, `docs/x.pdf`, `#top`). Other schemes are refused |
| `…@data-video`, `…@data-id` | video | A YouTube link or id, stored as the 11-character id |
| any other `…@attribute` | plain | Plain words (e.g. a meta description). Empty allowed |

Saving a text equal to the website's own words removes the change. Changes to texts the
website no longer has are listed under **No longer on the website**, with their original
words, so they can be deleted. The website asks for `/site-text` (or `site_text` in `/home`)
and swaps in the changed words.

Admin API: `GET /api/admin/site-text` (`?refresh=1` re-reads the list) returns
`{ website_url, error, pages, items }`; `PUT /api/admin/site-text` with
`{ changes: [{ key, value }] }` (up to 500; `value: null` resets) saves everything or nothing
(422 with `fields: { key: message }`).

#### Academic calendar

The website's built-in calendar comes from `calendar` in `site-content.json`. The
**Academic calendar** page starts from it; once saved, the panel's calendar is stored in the
database and served as `/calendar` (and `calendar` in `/home`):

```json
{ "calendar": { "year": "2026–27", "events": [
  { "month": "Jun", "day": "02", "title": "Opening Day", "note": "The new academic year begins",
    "tag": "milestone", "album": "Opening Day 2026–27", "photos": 14 }
] } }
```

`month` is `Jan`…`Dec`, `day` a two-digit day valid for that month (29 Feb allowed), `tag`
one of `celebration`, `learning`, `sports`, `arts`, `community`, `milestone`; events come
sorted by school year (June to May), then day. `photos` (published photos in `album`) is only
present when the day has an album. **Go back to the website's calendar** deletes the saved
calendar and `/calendar` returns `null` again.

#### Event and calendar photos

Events and calendar days can name a **Photo gallery album**. The **Photos** button (events
list) and **Add photos** (calendar) set the album to the event's name if it has none, then
open the photo uploader with that album filled in, so staff can upload many photos at once.
The website reads `album` and `photo_count` (events) or `album` and `photos` (calendar days)
and fetches the photos with `/gallery?album=<album>`.

#### Photo albums by school year

The website can show Photos albums under year tabs. The school year runs from June to May and
is written like `2025–26` (with an en dash). Every album in `/gallery/albums` has an
`academic_year` (never `null`) and `first_at` (when its first published photo was added):

```json
{ "items": [
  { "album": "Sports Day 2026", "count": 48, "updated_at": "2026-02-14T11:02:31.120Z",
    "first_at": "2026-02-14T10:40:05.002Z", "cover_url": "https://…/uploads/images/2026-02/….jpg",
    "event_title": "Sports Day", "event_date": "2026-02-14T03:30:00.000Z", "academic_year": "2025–26" }
] }
```

The year is the first of these that applies:

1. the **School year** set under **Album details** (select an album in Photo gallery, then **Album details**)
2. the **Event date** set there
3. the date of a published event whose **Photo album** is this album
4. the date of the academic-calendar day that uses the album
5. a school year written in the album's name: `Annual Day 2025-26`, `2025–26`, `2025/26` or `2025-2026`
6. a single year in the name (`Sports Day 2026`): `2025–26` if the album's first photo was added before June 2026, otherwise `2026–27`
7. the date the album's first photo was added

Dates are read in India time, so 31 May belongs to the year that is ending and 1 June starts the
next one. When an Event date is set, `event_date` is that day (`YYYY-MM-DD`) even if no event
uses the album. Album details are kept by album name: moving every photo to a new album name
starts it on the automatic year again.

Admin API: `GET /api/admin/gallery/albums` lists every album with `count` and, for named
albums, `year` (what the website shows), `academic_year` and `event_date` (set by hand, or
`null`), `auto_year` / `auto_source` (what **Automatic** gives and why: `event_date`, `event`,
`calendar`, `name` or `photos`) and `event_title`. `PUT /api/admin/gallery/albums/meta` with
`{ album, academic_year, event_date }` sets them (`"2025-26"` is stored as `"2025–26"`;
`null` or `""` clears one, a field left out is kept; 422 with `fields` for a year whose second
part doesn't follow the first, or an invalid date).

### Admission form

`POST /api/public/enquiries` accepts JSON or a normal form post.

- **Required:** `student_name`, `phone`
- **Optional:** `parent_name`, `email`, `class_applying`, `date_of_birth` (YYYY-MM-DD), `previous_school`, `message`, `source`

Spam protection:
- Each visitor is limited to 5 submissions per 10 minutes.
- Add a hidden `website` field to the form as a honeypot. Bots fill it in, and those submissions are silently dropped.

A plain HTML form with no JavaScript also works. Add a hidden `_redirect` field with the page
to return to. The visitor is sent back with `?enquiry=sent` or `?enquiry=error`. The
`_redirect` URL must be on one of the `ALLOWED_ORIGINS`.

```js
const res = await fetch('https://admin.example.com/api/public/enquiries', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ student_name: 'Riya', phone: '+91 98765 43210', class_applying: 'Grade 3' }),
});
const data = await res.json(); // { ok: true, message } or { error, fields }
```

## Faculty, PTA and student strength

### Faculty & PTA

The Principal and the three Heads of School the website shows by default are added to this list
once, the first time the panel starts (`server/seedPeople.js`, photos in `server/seed/people/`),
so they can be edited or removed here like anyone else. Deleting them does not bring them back.

### Videos

The five favourite videos the website shows by default ("Our favourite moments" on its Videos
page) are added to Videos once, marked as featured, the first time the panel starts
(`server/seedVideos.js`). The website's list is the panel's featured videos, newest first, so
adding, changing or removing one here changes the website. Deleting them does not bring them back.

### Photo gallery

The ten photos the website's Photo gallery page shows by default are added to the Photo gallery
once, the first time the panel starts (`server/seedGallery.js`, photos in `server/seed/gallery/`),
in the albums Celebrations, Wellness & nature and Learning. The website shows the panel's photos
instead of its own as soon as there is one. Deleting them does not bring them back.

One list of people feeds the website's **Faculty** page (teachers and staff, grouped by
section) and its **PTA** page (the PTA Executive Committee). Each person has a name, a role
(their designation, e.g. "Class teacher, Grade 2" or "President"), a **group**, and optionally
a qualification, subject, photo, a short "about" (plain text, up to 600 characters) and an
order (lower numbers show first within the group; 100 by default). **Hidden** people stay in
the panel but not on the website.

The group is free text with suggestions: Leadership, Montessori, Pre-Primary, Primary, Upper
Primary, Middle School, Subject teachers, Administration & support and PTA Executive
Committee. A group typed in different capitals joins the existing one ("primary" is saved as
"Primary").

`GET /api/public/people` returns the published people, ordered by group (A to Z), then order,
then name (500 at most):

```json
{ "items": [
  { "id": 7, "name": "Anitha K", "role": "Class teacher, Grade 2", "group": "Primary",
    "qualification": "M.A., B.Ed.", "subject": "English", "photo_url": "https://…/uploads/images/…",
    "bio": "…", "sort_order": 20 }
] }
```

- `?group=Primary`: one group (capitals don't matter).
- `?prefix=PTA`: every group whose name starts with "PTA" (capitals don't matter), for the PTA page.

The website puts the groups in its own order. `role`, `qualification`, `subject`, `photo_url`
and `bio` may be `null`; show `bio` as text, not HTML.

**PTA notices** are ordinary **Notices** with the category **PTA**: the PTA page lists them with
`/notices?category=PTA`.

Admin API: `/api/admin/people` (list with `?q`, `?group_name`, `?status`; create, update,
delete, bulk delete, like the other lists; the photo is the `photo` image field) and
`GET /api/admin/people/groups` (`{ items: [{ name, count, published }] }`).

### Student strength

How many children study in each section, for one school year. Saved under **Student strength**
and returned by `/strength` and as `strength` in `/home`:

```json
{ "strength": { "year": "2026–27", "updated_at": "2026-12-07T10:00:00.000Z", "total": 300,
  "sections": [
    { "name": "Montessori", "children": 45, "note": "Age 3–6", "teachers": 4 },
    { "name": "Primary", "children": 120, "note": null, "teachers": 9 }
  ] } }
```

`teachers` is the number of published people under Faculty & PTA whose group has the same name
as the section (capitals don't matter), so name the sections like the Faculty groups.
`total` adds up the children. Sections keep the order set in the panel. `year` and `note` may
be `null`; `strength` is `null` until something is saved, and again after **Clear**.

Admin API: `GET /api/admin/strength` (`{ strength, updated_at, groups }`), `PUT` with
`{ year, sections: [{ name, children, note }] }` (1 to 20 sections; a name up to 60 characters,
used once; children a whole number from 0 to 100000; a note up to 80 characters; the year up to
20 characters, `2026-27` saved as `2026–27`), answered with 422 and `fields` such as
`{ "sections.2.children": "…" }` when something needs fixing; `DELETE` clears it.

## Careers

**Job openings** fill the website's Careers page and **Job applications** collects what
candidates send from it.

### Job openings

An opening is shown on the website while its status is **Open** (`published`) and, if it has a
closing date, until the end of that day in India time. After that it shows as **Expired** in
the panel and disappears from the website by itself. **Closed** hides it at once; **Draft**
keeps it hidden until it's ready. Each opening gets a `slug` from its title when it is
created, which stays the same if the title changes later. Deleting an opening keeps its
applications (they keep the opening's title).

`GET /api/public/jobs` returns `{ items: [job] }` and `GET /api/public/jobs/:slug` one job:

```json
{ "id": 3, "slug": "primary-teacher-english", "title": "Primary Teacher – English",
  "department": "Primary", "subject": "English", "employment_type": "full-time",
  "location": "SEED Global School, Maranchery, Ponnani", "summary": "Teach English to Grades 1–4.",
  "description": "<p>…</p>", "requirements": "<ul><li>B.Ed</li></ul>", "salary": "As per norms",
  "vacancies": 2, "closing_date": "2027-01-15", "published_at": "2026-12-07T09:30:00.000Z" }
```

`employment_type` is one of `full-time`, `part-time`, `contract`, `visiting`, `internship`;
`description` and `requirements` are sanitised HTML; `department`, `subject`, `location`,
`summary`, `salary`, `vacancies` and `closing_date` (the last day to apply, `YYYY-MM-DD`) may be
`null`.

### Job application form

`POST /api/public/applications` takes `multipart/form-data` (send a `FormData` as it is and
don't set a `Content-Type` header):

- **Required:** `name`, `phone`, and the CV file in `cv` (PDF or Word: `.pdf`, `.doc`, `.docx`, up to `MAX_CV_MB`, default 5 MB)
- **Optional:** `email`, `qualification`, `experience`, `message`, and `job_id` (the opening's `id`; leave it out or empty for a general application)

Replies:

| Status | Body |
|---|---|
| 201 | `{ ok: true, message }` |
| 422 | `{ error, fields }` with a message per field (`name`, `phone`, `email`, `cv`, `job_id`). A missing CV, a CV of the wrong type or a CV over the size limit is reported on `cv`; an opening that has closed (or doesn't exist) on `job_id` ("This opening has closed.") |
| 400 | `{ error }` when the form itself can't be read |
| 429 | `{ error }` after 5 applications in 10 minutes from the same visitor (counted separately from admission enquiries) |

The same hidden `website` honeypot field as the admission form applies: when it is filled in,
the reply is a normal 201 but nothing (and no file) is kept.

```js
const res = await fetch('https://admin.example.com/api/public/applications', {
  method: 'POST',
  body: new FormData(document.querySelector('#job-form')), // includes the <input type="file" name="cv">
});
const data = await res.json(); // { ok: true, message } or { error, fields }
```

### CVs are private

CVs hold personal data, so they are **not** stored with the other uploads (which anyone can
open at `/uploads/...`). They go to `DATA_DIR/private/cvs/<yyyy-mm>/<random>.<ext>`, a folder
the app never serves. An admin downloads one with **Download CV**
(`GET /api/admin/applications/:id/cv`, signed-in admins only), which sends it as an attachment
with its original file name and `Cache-Control: private, no-store`. Deleting an application
deletes its CV. A CV is accepted only when both its extension and its MIME type are PDF or Word
(`application/octet-stream` is accepted too, as long as the extension is right).

CVs live inside `DATA_DIR`, so backing up `DATA_DIR` (as below) includes them. Treat those
backups as personal data.

Admin API: `GET /api/admin/jobs` (`?state=open|expired|draft|closed`, `?q`, `?employment_type`)
and the usual create/update/delete; `GET /api/admin/applications` (`?status`, `?job=<id>|none`,
`?q`), `/stats`, `/jobs` (openings with counts), `/export.csv`, `GET|PATCH|DELETE /:id` (status
and notes) and `GET /:id/cv`.

## Deploying to Azure App Service

Every push to `main` runs [.github/workflows/azure-deploy.yml](.github/workflows/azure-deploy.yml).
The workflow installs dependencies, starts the server and smoke-tests it, then deploys to Azure.

**Storage:** the app uses App Service's built-in persistent storage, so there's no separate storage account or database to create.
On Azure the app detects the platform and keeps the database and uploads in `/home/data/seedwebadmin`.
That folder survives restarts and redeploys. The site URL, HTTPS cookies and proxy settings are also detected automatically.

### One-time setup

1. **Create the Web App.** In the Azure portal, go to **Create a resource → Web App** and choose:
   - **Name:** `seedwebadmin` (or another name). The panel will be at `https://<name>.azurewebsites.net`.
   - **Publish:** Code. **Runtime stack:** Node 24 LTS. **Operating system:** Linux.
   - **Pricing plan:** Basic B1, which includes 10 GB of storage and Always On. Free F1 works for a trial, but it has 1 GB of storage and sleeps when idle.
2. **Configure it.** In the Web App:
   - **Settings → Environment variables.** Add:
     | Name | Value |
     |---|---|
     | `ADMIN_EMAIL` | the first admin's email |
     | `ADMIN_PASSWORD` | a strong password, used only to create the first admin |
     | `ALLOWED_ORIGINS` | your website's address, e.g. `https://www.yourschool.com,https://yourschool.com` |
   - **Settings → Configuration → General settings.** Set:
     - **Startup Command:** `npm start`
     - **SCM Basic Auth Publishing Credentials:** On (needed for the publish profile)
     - **Always On:** On (B1 and higher)
   - Keep **Scale out** at **1 instance**. The app uses a single SQLite file.
3. **Connect GitHub.** Go to **Overview → Download publish profile**. Then, in the GitHub repo, go to **Settings → Secrets and variables → Actions**:
   - New **secret** `AZURE_WEBAPP_PUBLISH_PROFILE`, with the whole contents of the downloaded file as its value.
   - If the Web App isn't named `seedwebadmin`, also add a **variable** `AZURE_WEBAPP_NAME` set to its name.
4. **Deploy.** In GitHub go to **Actions → Build and deploy to Azure App Service → Run workflow**, or push to `main`.
   Then open `https://<name>.azurewebsites.net` and sign in.

Until the secret exists, the workflow still builds and tests, but skips deployment with a warning.

### Good to know

- **Custom domain** (e.g. `admin.yourschool.com`): add it under **Custom domains**, then set `PUBLIC_BASE_URL=https://admin.yourschool.com`.
- **Backups:** everything lives in `/home/data/seedwebadmin` (`cms.sqlite`, `uploads/` and the candidates' CVs in `private/cvs/`). You can download it from **Advanced Tools (Kudu) → Debug console**.
- **Large videos:** uploads are sent in pieces, so Azure's 4-minute request limit doesn't apply. They do use the plan's storage (10 GB on B1). For many long videos, consider YouTube links, or a bigger plan.
- **Upload limits:** if you set `MAX_IMAGE_MB`, `MAX_VIDEO_MB` or `MAX_FILE_MB` under **Environment variables**, those values replace the defaults.
- **Logs:** **Monitoring → Log stream** shows the server output. That includes the generated admin password if `ADMIN_PASSWORD` was left empty.

### Other hosts

On any Node 22.13+ server, run `npm start` behind nginx or Caddy with HTTPS. Set
`PUBLIC_BASE_URL`, `COOKIE_SECURE=true` and `TRUST_PROXY=1`, and back up `data/` (which includes the CVs in `data/private/cvs/`) and `uploads/`.

## Security notes

- Passwords are hashed with scrypt.
- Sessions are httpOnly, SameSite=Strict cookies that last 7 days. Changing your password signs out your other devices.
- Admin API write requests must send an `X-Requested-With` header, which blocks cross-site request forgery.
- Login is rate-limited to 10 failed attempts per 15 minutes.
- Uploads are checked by both file extension and MIME type. SVG and HTML files are rejected, and stored files get random names.
- Upload pieces are accepted only from the signed-in admin who started the upload. They are capped at the declared file size and checked against the field's rules before the file is published.
- CVs from job applications are stored outside the public uploads folder and can only be downloaded by signed-in admins (see [CVs are private](#cvs-are-private)). Job applications are rate-limited to 5 per 10 minutes per visitor.
- Post HTML and Website text are sanitised on the server (Website text keeps only inline formatting and safe links).
- The CSV export escapes values that could run as spreadsheet formulas.

## Project layout

```
server/
  index.js          app setup, security headers, routing
  config.js db.js   configuration and SQLite schema
  auth.js           password hashing, sessions, admin guard
  upload.js         file upload rules and cleanup
  compress.js       image compression for uploads
  crud.js           shared list/create/update/delete logic
  website.js        reads the lists the website publishes (site-images.json, site-content.json)
  routes/           content, enquiries, careers (job openings, applications, CV downloads),
                    account/settings/dashboard, website text/images/calendar, people (Faculty & PTA),
                    strength, albums (school years), public API
admin/              the control panel UI (static files)
scripts/            command-line helpers
```
