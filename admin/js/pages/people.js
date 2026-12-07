import { h, badge } from '../ui.js';
import { api } from '../api.js';
import { resourcePage, mainCell } from '../resource.js';

/**
 * Faculty & PTA: one list of people for the website's Faculty page (grouped by section) and its
 * PTA page (the PTA Executive Committee). The website picks the groups it shows.
 */

const STATUS_OPTIONS = [
  { value: 'published', label: 'Published' },
  { value: 'draft', label: 'Hidden' },
];

export const people = resourcePage({
  title: 'Faculty & PTA',
  description: 'Teachers and staff for the website’s Faculty page, and the PTA Executive Committee for its PTA page.',
  endpoint: '/api/admin/people',
  singular: 'person',
  plural: 'people',
  emptyIcon: 'idCard',
  emptyText: 'Add teachers, staff and PTA members, each in a group such as Primary or PTA Executive Committee. The website lists them under their group.',
  searchPlaceholder: 'Search name, role, group…',
  // a new person starts in the group being viewed
  defaults: (filters) => ({ status: 'published', sort_order: 100, group_name: filters.group_name || '' }),
  titleOf: (r) => r.name,
  deleteMessage: (r) => `“${r.name}” will be removed from the website, including their photo.`,
  filters: [
    {
      name: 'group_name',
      placeholder: 'All groups',
      load: () => api('/api/admin/people/groups').then((r) => r.items.map((g) => ({ value: g.name, label: `${g.name} (${g.count})` }))),
    },
    { name: 'status', placeholder: 'All statuses', options: STATUS_OPTIONS },
  ],
  columns: [
    {
      label: 'Person',
      render: (r) => mainCell({ thumb: r.photo_url, iconName: 'user', title: r.name, sub: [r.role, r.subject].filter(Boolean).join(' · ') }),
    },
    { label: 'Group', render: (r) => r.group_name },
    { label: 'Qualification', class: 'hide-sm', render: (r) => r.qualification || h('span', { class: 'faint' }, '—') },
    { label: 'Order', class: 'hide-sm nowrap muted', render: (r) => String(r.sort_order) },
    { label: 'Status', render: (r) => (r.status === 'published' ? badge('Published', 'green') : badge('Hidden')) },
  ],
  fields: [
    { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Anitha K' },
    { name: 'role', label: 'Role', placeholder: 'e.g. Class teacher, Grade 2', help: 'Their designation. For the PTA: President, Secretary…' },
    {
      name: 'group_name',
      label: 'Group',
      required: true,
      datalist: 'people/group_name',
      placeholder: 'e.g. Primary',
      help: 'The section of the Faculty page they appear in, or PTA Executive Committee for the PTA page.',
    },
    { name: 'qualification', label: 'Qualification', placeholder: 'e.g. M.A., B.Ed.' },
    { name: 'subject', label: 'Subject', datalist: 'people/subject', placeholder: 'e.g. English (optional)' },
    { name: 'sort_order', label: 'Order', type: 'number', help: 'Lower numbers show first within the group.' },
    { name: 'photo', label: 'Photo', type: 'image', help: 'Optional. A portrait (taller than wide) works best.' },
    { name: 'bio', label: 'About', type: 'textarea', rows: 3, span: 2, placeholder: 'A few lines about them (optional)', help: 'Plain text, up to 600 characters.' },
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      options: [
        { value: 'published', label: 'Published: shown on the website' },
        { value: 'draft', label: 'Hidden: not shown on the website' },
      ],
    },
  ],
});
