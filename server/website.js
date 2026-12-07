/**
 * Lists the website publishes about itself, next to its pages:
 *   <website>/site-images.json   pictures and documents ("Website images", "Website documents")
 *   <website>/site-content.json  words, links and the academic calendar ("Website text", "Academic calendar")
 * The website address comes from Website settings (or WEBSITE_URL).
 */
import { config } from './config.js';
import { isHttpUrl } from './util.js';
import { readSettings } from './routes/account.js';

export const websiteUrl = () => String(readSettings().website_url || config.websiteUrl || '').trim().replace(/\/+$/, '');

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map(); // file -> { url, at, value }

/**
 * Fetch and parse <website>/<file>.
 *   parse(json, base) -> fields for a good read
 *   empty()           -> the same fields when there is nothing to show
 * Resolves to { base, error, ...fields }. error is 'missing' when no website address is set,
 * or a sentence explaining what went wrong. Good reads are cached for 5 minutes; force skips the cache.
 */
export async function readWebsiteJson(file, { parse, empty, force = false, maxBytes = 5_000_000 }) {
  const base = websiteUrl();
  if (!base) return { base: null, error: 'missing', ...empty() };
  if (!isHttpUrl(base)) return { base, error: 'The website address in Website settings is not a valid link.', ...empty() };
  const url = `${base}/${file}`;
  const hit = cache.get(file);
  if (!force && hit && hit.url === url && Date.now() - hit.at < CACHE_MS) return hit.value;

  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000), redirect: 'follow' });
    if (!res.ok) throw new Error(`the website answered with status ${res.status}`);
    const text = await res.text();
    if (text.length > maxBytes) throw new Error('the list is too large');
    const json = JSON.parse(text);
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('the list is not in the expected format');
    const value = { base, error: null, ...parse(json, base) };
    cache.set(file, { url, at: Date.now(), value });
    return value;
  } catch (err) {
    const why = err.name === 'TimeoutError' ? 'the website took too long to answer' : err instanceof SyntaxError ? 'the list is not valid JSON' : err.message;
    return { base, error: `Could not read ${url} (${why}).`, ...empty() };
  }
}
