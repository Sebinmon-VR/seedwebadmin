import { h, icon, badge, toast, confirmDialog, spinner, emptyState, debounce, fmt } from '../ui.js';
import { api, upload } from '../api.js';
import { ACCEPT, limits } from '../forms.js';
import { pageHead } from '../resource.js';

/**
 * Website documents: PDFs and other files the website links to (listed in the website's
 * site-images.json with kind "document"). Replace any of them here; Reset goes back to the original.
 */

const fileName = (url) => {
  try {
    return decodeURIComponent(new URL(url, location.href).pathname.split('/').pop());
  } catch {
    return '';
  }
};
const extOf = (name) => (String(name || '').match(/\.([a-z0-9]{1,5})$/i)?.[1] || '').toUpperCase();

/** ctx.embedded: inside Website pages (no page header); ctx.onPage(item): only that page's documents. */
export function siteDocuments(root, ctx = {}) {
  const state = { q: '', data: null };

  const refreshBtn = h('button', { class: 'btn', onclick: () => load(true) }, icon('refresh'), 'Refresh list');
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search documents…', 'aria-label': 'Search documents' });
  search.addEventListener('input', debounce(() => ((state.q = search.value.trim().toLowerCase()), render()), 200));
  const summary = h('span', { class: 'muted', style: 'font-size:13px' });
  const notice = h('div');
  const host = h('div', spinner());

  root.append(
    ctx.embedded ? '' : pageHead(
      'Website documents',
      'PDFs and other files your website links to, such as the academic calendar or the fee structure. Replace one and the website links to the new file within a minute. Reset brings back the original.',
      refreshBtn,
    ),
    h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search'), search), h('span', { class: 'spacer' }), summary), notice, host),
  );

  async function load(refresh = false) {
    if (refresh) host.replaceChildren(spinner());
    try {
      state.data = await api(`/api/admin/site-images${refresh ? '?refresh=1' : ''}`);
    } catch (e) {
      host.replaceChildren(emptyState({ iconName: 'alert', title: 'Could not load the documents', text: e.message }));
      return;
    }
    render();
  }

  const docs = () => state.data.items.filter((i) => i.kind === 'document');

  function render() {
    const { error, website_url: site } = state.data;
    notice.replaceChildren();
    if (error === 'missing') {
      summary.textContent = '';
      host.replaceChildren(
        emptyState({
          iconName: 'fileDown',
          title: 'Add your website’s address first',
          text: 'The panel reads the list of documents from your website. Enter its address (for example https://www.yourschool.com) in Website settings.',
          action: h('a', { class: 'btn btn-primary', href: '#/settings' }, 'Open Website settings'),
        }),
      );
      return;
    }
    if (error) notice.append(h('div', { class: 'alert', style: 'margin:12px 14px 0' }, error, ' Documents you already replaced are still listed.'));
    else if (site) notice.append(h('p', { class: 'muted si-source' }, 'Documents on ', h('a', { href: site, target: '_blank', rel: 'noopener' }, site.replace(/^https?:\/\//, '')), '.'));

    const all = docs().filter((i) => !ctx.onPage || ctx.onPage(i));
    summary.textContent = `${all.length} document${all.length === 1 ? '' : 's'} · ${all.filter((i) => i.url).length} replaced`;
    const shown = all.filter((i) => !state.q || [i.label, i.key, i.original_name || '', ...i.pages].some((s) => String(s).toLowerCase().includes(state.q)));
    if (!shown.length) {
      host.replaceChildren(
        emptyState({
          iconName: 'fileDown',
          title: all.length ? 'No documents match' : 'No documents found',
          text: all.length ? 'Try another search.' : 'The website did not list any documents. It may need to be rebuilt and published once.',
        }),
      );
      return;
    }
    host.replaceChildren(h('div', { class: 'doc-list' }, shown.map(row)));
  }

  function row(item) {
    const originalName = item.default_url ? fileName(item.default_url) : '';
    const currentName = item.url ? item.original_name || fileName(item.url) : originalName;
    const ext = extOf(currentName) || extOf(originalName) || 'FILE';

    const input = h('input', { type: 'file', accept: ACCEPT.file, hidden: true });
    const replaceBtn = h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => input.click() }, icon('upload'), item.url ? 'Replace again' : 'Replace');
    const resetBtn = item.url && h('button', { class: 'btn btn-sm', type: 'button', title: 'Go back to the original document', onclick: () => reset(item) }, icon('undo'), 'Reset');
    const openOriginal = item.default_url && h('a', { class: 'btn btn-sm btn-ghost', href: item.default_url, target: '_blank', rel: 'noopener' }, icon('external'), 'Open original');
    const openCurrent = item.url && h('a', { class: 'btn btn-sm btn-ghost', href: item.url, target: '_blank', rel: 'noopener' }, icon('external'), 'Open current');
    const bar = h('i');
    const progress = h('div', { class: 'si-progress', hidden: true }, bar);

    const el = h(
      'div',
      { class: `doc-row${item.url ? ' is-replaced' : ''}` },
      h('div', { class: 'doc-icon', 'aria-hidden': 'true' }, icon('file'), h('span', ext)),
      h(
        'div',
        { class: 'doc-body' },
        h('div', { class: 'doc-title' }, h('span', { class: 'doc-label' }, item.label), item.url ? badge('Replaced', 'green') : badge('Original')),
        h('div', { class: 'si-meta' }, item.on_website ? `On: ${item.pages.join(', ') || '—'}` : 'No longer linked from the website'),
        h(
          'div',
          { class: 'si-meta' },
          item.url ? [`Now: ${currentName}`, ` · replaced ${fmt.relative(item.updated_at)}`, originalName && ` · original: ${originalName}`] : originalName || item.key,
        ),
        progress,
      ),
      h('div', { class: 'doc-actions' }, openCurrent, openOriginal, replaceBtn, resetBtn, input),
    );

    const send = async (file) => {
      if (!file) return;
      const ext2 = `.${(file.name.split('.').pop() || '').toLowerCase()}`;
      if (!ACCEPT.file.split(',').includes(ext2)) return toast('Choose a PDF, Word, Excel, PowerPoint, text or image file.', 'error');
      if (file.size > limits.fileMb * 1024 * 1024) return toast(`That file is too large (max ${limits.fileMb} MB).`, 'error');
      const fd = new FormData();
      fd.append('key', item.key);
      fd.append('file', file);
      progress.hidden = false;
      replaceBtn.disabled = true;
      try {
        const saved = await upload('/api/admin/site-images/replace-document', fd, { onProgress: (p) => (bar.style.width = `${Math.round(p * 100)}%`) });
        Object.assign(item, { url: saved.url, original_name: saved.original_name, updated_at: saved.updated_at });
        toast('Document replaced. The website links to it within a minute.');
        render();
      } catch (e) {
        toast(e.message, 'error');
        progress.hidden = true;
        replaceBtn.disabled = false;
      }
    };
    input.addEventListener('change', () => send(input.files[0]));
    el.addEventListener('dragover', (e) => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      el.classList.add('is-drop');
    });
    el.addEventListener('dragleave', () => el.classList.remove('is-drop'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('is-drop');
      send(e.dataTransfer.files[0]);
    });
    return el;
  }

  async function reset(item) {
    if (!(await confirmDialog({ title: 'Go back to the original document?', message: `“${item.label}” will link to the website’s own file again.`, confirmText: 'Reset', danger: false }))) return;
    try {
      await api('/api/admin/site-images/reset', { method: 'POST', body: { key: item.key } });
      toast('Original document restored');
      if (item.on_website) Object.assign(item, { url: null, original_name: null, updated_at: null });
      else state.data.items.splice(state.data.items.indexOf(item), 1);
      render();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  load();
}
