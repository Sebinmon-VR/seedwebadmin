import { h, icon, fmt, emptyState, badge } from '../ui.js';
import { api } from '../api.js';
import { statusBadge } from './enquiries.js';

/**
 * Home: "What would you like to do today?" Big, plain tasks that open the right form
 * straight away, with anything that needs attention (new enquiries, applications, a live
 * event) at the top. The numbers and lists come from /api/admin/dashboard.
 */
const GROUPS = [
  {
    title: 'Share news',
    tasks: [
      ['#/posts?new=1', 'file', 'Write a news post', 'Achievements, announcements and stories'],
      ['#/notices?new=1', 'megaphone', 'Post a notice', 'Holidays, exams and circulars'],
      ['#/events?new=1', 'calendar', 'Add an event or go live', 'Dates, venues and live streams'],
    ],
  },
  {
    title: 'Photos & videos',
    tasks: [
      ['#/gallery?new=1', 'image', 'Upload photos', 'Many at once, into an album for the day'],
      ['#/videos?new=1', 'video', 'Add a video', 'YouTube, Instagram, Facebook or a file'],
    ],
  },
  {
    title: 'Your website',
    tasks: [
      ['#/website', 'type', 'Change words on a page', 'Headings, paragraphs, phone numbers…'],
      ['#/site-images', 'layout', 'Replace a picture', 'Any photo built into the website'],
      ['#/site-documents', 'fileDown', 'Replace a document', 'Fee structure, calendar, certificates'],
    ],
  },
  {
    title: 'School & admissions',
    tasks: [
      ['#/people?new=1', 'idCard', 'Add a teacher', 'Faculty page, section by section, and the PTA'],
      ['#/strength', 'chart', 'Update student strength', 'Children in each section this year'],
      ['#/calendar', 'calendarDays', 'Academic calendar', 'The year’s days, with photos for each'],
      ['#/jobs?new=1', 'briefcase', 'Add a job opening', 'Shown on the Careers page'],
      ['#/enquiries', 'inbox', 'Admission enquiries', 'Call back parents who wrote in'],
    ],
  },
];

export async function home(root, ctx) {
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const name = ctx.user.name.split(' ')[0];
  const attention = h('div', { class: 'attention', hidden: true });
  const lists = h('div', { class: 'home-lists' });

  root.append(
    h('div', { class: 'home-hello' }, h('h1', `${greet}, ${name}`), h('p', 'What would you like to do today?')),
    attention,
    h(
      'div',
      { class: 'task-groups' },
      GROUPS.map((g) =>
        h(
          'section',
          { class: 'task-group' },
          h('h2', g.title),
          h(
            'div',
            { class: 'tasks' },
            g.tasks.map(([href, iconName, title, hint]) =>
              h('a', { class: 'task', href }, h('span', { class: 'task-icon' }, icon(iconName)), h('span', { class: 'task-text' }, h('strong', title), h('span', hint)), h('span', { class: 'task-go' }, icon('chevronRight'))),
            ),
          ),
        ),
      ),
    ),
    lists,
  );

  let d;
  try {
    d = await api('/api/admin/dashboard');
  } catch (e) {
    lists.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load the latest updates', text: e.message }));
    return;
  }
  const c = d.counts;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /* ---------------------------------------------------------- needs your attention */
  const items = [];
  for (const e of d.live_events || []) {
    items.push(h('a', { class: 'notice-card live', href: '#/events?when=live' }, badge('Live now', 'live'), h('strong', e.title), h('span', 'Manage the live stream')));
  }
  if (c.enquiries_new) {
    items.push(h('a', { class: 'notice-card', href: '#/enquiries?status=new' }, h('span', { class: 'notice-num' }, c.enquiries_new), h('strong', plural(c.enquiries_new, 'new admission enquiry', 'new admission enquiries')), h('span', 'Call them back')));
  }
  if (c.applications_new) {
    items.push(h('a', { class: 'notice-card', href: '#/applications?status=new' }, h('span', { class: 'notice-num' }, c.applications_new), h('strong', plural(c.applications_new, 'new job application', 'new job applications')), h('span', 'Read the CVs')));
  }
  const next = d.upcoming_events?.[0];
  if (next) {
    const dt = new Date(next.start_at);
    items.push(
      h(
        'a',
        { class: 'notice-card', href: '#/events?when=upcoming' },
        h('span', { class: 'date-chip' }, h('span', dt.toLocaleDateString(undefined, { month: 'short' })), h('b', dt.getDate())),
        h('strong', `Next: ${next.title}`),
        h('span', [fmt.relative(next.start_at), next.venue].filter(Boolean).join(' · ')),
      ),
    );
  }
  if (items.length) {
    attention.replaceChildren(h('h2', 'Needs your attention'), h('div', { class: 'notice-cards' }, items));
    attention.hidden = false;
  }

  /* ---------------------------------------------------------- latest */
  const enquiriesCard = h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', 'Latest enquiries'), h('a', { href: '#/enquiries' }, 'See all')),
    h(
      'div',
      { class: 'card-body' },
      d.recent_enquiries.length
        ? h(
            'div',
            { class: 'list' },
            d.recent_enquiries.slice(0, 4).map((e) =>
              h(
                'a',
                { class: 'list-item', href: `#/enquiries?id=${e.id}` },
                h('div', { class: 'avatar' }, fmt.initials(e.student_name)),
                h('div', { style: 'flex:1;min-width:0' }, h('div', { class: 'cell-title truncate' }, e.student_name), h('div', { class: 'cell-sub truncate' }, [e.class_applying, e.phone].filter(Boolean).join(' · '))),
                h('div', { style: 'text-align:right' }, statusBadge(e.status), h('div', { class: 'cell-sub' }, fmt.relative(e.created_at))),
              ),
            ),
          )
        : h('p', { class: 'muted' }, 'No enquiries yet. They arrive here from the website’s admission form.'),
    ),
  );
  const eventsCard = h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', 'Coming up'), h('a', { href: '#/events' }, 'All events')),
    h(
      'div',
      { class: 'card-body' },
      d.upcoming_events.length
        ? h(
            'div',
            { class: 'list' },
            d.upcoming_events.slice(0, 4).map((e) => {
              const dt = new Date(e.start_at);
              return h(
                'a',
                { class: 'list-item', href: '#/events?when=upcoming' },
                h('div', { class: 'date-chip' }, h('span', dt.toLocaleDateString(undefined, { month: 'short' })), h('b', dt.getDate())),
                h('div', { style: 'min-width:0' }, h('div', { class: 'cell-title truncate' }, e.title), h('div', { class: 'cell-sub truncate' }, [fmt.time(e.start_at), e.venue].filter(Boolean).join(' · '))),
              );
            }),
          )
        : h('p', { class: 'muted' }, 'Nothing planned yet. ', h('a', { href: '#/events?new=1' }, 'Add an event')),
    ),
  );
  lists.replaceChildren(
    h('div', { class: 'home-stats' },
      h('a', { href: '#/posts' }, h('b', c.posts_published), h('span', 'news posts')),
      h('a', { href: '#/notices' }, h('b', c.notices_active), h('span', 'notices showing')),
      h('a', { href: '#/gallery' }, h('b', c.images), h('span', 'photos')),
      h('a', { href: '#/videos' }, h('b', c.videos), h('span', 'videos')),
      h('a', { href: '#/jobs?state=open' }, h('b', c.jobs_open), h('span', 'open jobs')),
    ),
    h('div', { class: 'home-grid' }, enquiriesCard, eventsCard),
  );
}
