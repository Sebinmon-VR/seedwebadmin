/* Fetch wrapper for the admin API. Every request carries X-Requested-With (CSRF guard on the server). */

export class ApiError extends Error {
  constructor(message, status, fields) {
    super(message);
    this.status = status;
    this.fields = fields || {};
  }
}

function handle401(status, path) {
  if (status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new Event('auth:expired'));
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'X-Requested-With': 'fetch', Accept: 'application/json' };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection.', 0);
  }
  const isJson = (res.headers.get('content-type') || '').includes('json');
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    handle401(res.status, path);
    throw new ApiError((isJson && data.error) || `Request failed (${res.status}).`, res.status, isJson ? data.fields : null);
  }
  return data;
}

/**
 * Submit a form that may contain files, reporting progress from 0 to 1.
 * Each file is first sent to the server in pieces (see "chunked uploads" in server/upload.js),
 * so large files aren't cut off by request time limits and a dropped connection only repeats
 * one piece. The form itself then goes up with references to the finished files.
 */
export async function upload(path, formData, { method = 'POST', onProgress } = {}) {
  const fd = new FormData();
  const files = [];
  for (const [key, value] of formData.entries()) {
    if (value instanceof File && value.size > 0) files.push([key, value]);
    else fd.append(key, value);
  }
  const total = files.reduce((a, [, f]) => a + f.size, 0);
  let done = 0;
  const staged = {};
  for (const [key, file] of files) {
    const id = await uploadInPieces(file, (sent) => onProgress?.((done + sent) / total));
    done += file.size;
    (staged[key] ||= []).push(id);
  }
  if (files.length) fd.append('_staged', JSON.stringify(staged));
  onProgress?.(1);
  return api(path, { method, body: fd });
}

const SESSIONS = '/api/admin/upload-sessions';
const MAX_RETRIES = 8; // with back-off, rides out roughly two minutes without a connection
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function uploadInPieces(file, onProgress) {
  const { id, chunkSize } = await api(SESSIONS, {
    method: 'POST',
    body: { name: file.name, size: file.size, type: file.type || 'application/octet-stream' },
  });
  let offset = 0;
  let failures = 0;
  while (offset < file.size) {
    const start = offset;
    const piece = file.slice(start, Math.min(start + chunkSize, file.size));
    const r = await sendPiece(`${SESSIONS}/${id}?offset=${start}`, piece, (n) => onProgress(start + Math.min(n, piece.size)));
    if (r.ok) {
      offset = r.data.received;
      failures = 0;
      continue;
    }
    // 408/409/429/5xx and network errors are worth retrying; other errors are final.
    if (r.status >= 400 && r.status < 500 && ![408, 409, 429].includes(r.status)) {
      handle401(r.status, SESSIONS);
      throw new ApiError(r.data.error || `Upload failed (${r.status}).`, r.status);
    }
    if (++failures > MAX_RETRIES) throw new ApiError(`"${file.name}" could not be uploaded. Check your connection and try again.`, r.status);
    await wait(Math.min(30000, 1000 * 2 ** (failures - 1)));
    // Carry on from wherever the server got to.
    offset = Number.isInteger(r.data.received)
      ? r.data.received
      : await api(`${SESSIONS}/${id}`).then((s) => s.received, () => offset);
  }
  return id;
}

/** PUT one piece with XHR (fetch can't report upload progress). Resolves with { ok, status, data }. */
function sendPiece(url, blob, onProgress) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('X-Requested-With', 'fetch');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.responseType = 'json';
    xhr.timeout = 180000; // a stalled piece is retried, well before proxies give up on it
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data: xhr.response || {} });
    xhr.onerror = xhr.ontimeout = () => resolve({ ok: false, status: 0, data: {} });
    xhr.send(blob);
  });
}

export const get = (p) => api(p);
export const post = (p, body) => api(p, { method: 'POST', body });
export const patch = (p, body) => api(p, { method: 'PATCH', body });
export const put = (p, body) => api(p, { method: 'PUT', body });
export const del = (p) => api(p, { method: 'DELETE' });

export const qs = (params) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
};
