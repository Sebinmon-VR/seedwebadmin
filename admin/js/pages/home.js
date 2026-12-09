import { h, icon, fmt, emptyState, badge } from '../ui.js';
import { api } from '../api.js';
import { statusBadge } from './enquiries.js';

/**
 * Dashboard: what needs attention (new enquiries, applications, form submissions, a live
 * event), the key numbers, the things done most often, and the latest enquiries and events.
 * The numbers and lists come from /api/admin/dashboard.
 */
const ACTIONS = [
  ['#/website', 'layout', 'Edit a page'],
  ['#/website?new=1', 'plus', 'Add a new page'],
  ['#/posts?new=1', 'file', 'Write a news post'],
  ['#/notices?new=1', 'megaphone', 'Post a notice'],
  ['#/events?new=1', 'calendar', 'Add an event'],
  ['#/gallery?new=1', 'image', 'Upload photos'],
  ['#/videos?new=1', 'video', 'Add a video'],
  ['#/forms?new=1', 'form', 'Build a form'],
  ['#/people?new=1', 'idCard', 'Add a teacher'],
  ['#/jobs?new=1', 'briefcase', 'Add a job opening'],
];

export async function home(root, ctx) {
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const name = ctx.user.name.split(' ')[0];
  const site = ctx.brand?.website_url;
  const attention = h('div', { class: 'dash-attention', hidden: true });
  const lists = h('div', { class: 'home-lists' });

  root.append(
    h(
      'div',
      { class: 'page-head' },
      h('div', h('h1', 'Dashboard'), h('p', `${greet}, ${name}. Here is what is happening on your website.`)),
      h('div', { class: 'page-actions' }, site && h('a', { class: 'btn', href: site, target: '_blank', rel: 'noopener' }, icon('external'), 'View website'), h('a', { class: 'btn btn-primary', href: '#/website' }, icon('edit'), 'Edit pages')),
    ),
    attention,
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
  const plural = (n, one, many) => (n === 1 ? one : many);

  /* ---------------------------------------------------------- needs your attention */
  const alert = (href, lead, title, text, cls = '') => h('a', { class: `dash-alert ${cls}`, href }, lead, h('span', { class: 'dash-alert__text' }, h('strong', { class: 'truncate' }, title), h('span', { class: 'truncate' }, text)), icon('chevronRight'));
  const num = (n) => h('span', { class: 'dash-alert__num' }, n);
  const items = [];
  for (const e of d.live_events || []) items.push(alert('#/events?when=live', badge('Live', 'live'), e.title, 'Manage the live stream', 'live'));
  if (c.enquiries_new) items.push(alert('#/enquiries?status=new', num(c.enquiries_new), plural(c.enquiries_new, 'New admission enquiry', 'New admission enquiries'), 'Waiting for a call back'));
  if (c.applications_new) items.push(alert('#/applications?status=new', num(c.applications_new), plural(c.applications_new, 'New job application', 'New job applications'), 'CVs to read'));
  if (c.submissions_new) items.push(alert('#/submissions?status=new', num(c.submissions_new), plural(c.submissions_new, 'New form submission', 'New form submissions'), 'Not read yet'));
  if (items.length) {
    attention.replaceChildren(...items);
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
  const stat = (href, n, label) => h('a', { class: 'dash-stat', href }, h('span', label), h('b', String(n ?? 0)));
  const actionsCard = h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', 'Quick actions')),
    h('div', { class: 'dash-actions' }, ACTIONS.map(([href, iconName, label]) => h('a', { class: 'dash-action', href }, icon(iconName), h('span', label)))),
  );
  lists.replaceChildren(
    h(
      'div',
      { class: 'card dash-stats' },
      stat('#/website', c.pages_published, 'Pages you made'),
      stat('#/posts', c.posts_published, 'News posts'),
      stat('#/notices', c.notices_active, 'Notices showing'),
      stat('#/gallery', c.images, 'Photos'),
      stat('#/videos', c.videos, 'Videos'),
    ),
    h('div', { class: 'dash-cols' }, h('div', enquiriesCard, eventsCard), h('div', actionsCard)),
  );
}
