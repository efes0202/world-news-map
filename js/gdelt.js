// GDELT DOC 2.0 client: polite request queue, localStorage cache, retry on 429, stale/snapshot fallback.
// The API sends "Access-Control-Allow-Origin: *", so it can be called straight from the browser.
const BASE = 'https://api.gdeltproject.org/api/v2/doc/doc';
const MIN_GAP_MS = 5500;          // GDELT asks for at most 1 request / 5 s
const CACHE_TTL_MS = 15 * 60e3;   // fresh cache window
const CACHE_PREFIX = 'wnm:cache:v1:';

let lastStart = 0;
let chain = Promise.resolve();
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Runs fn after the previous queued request plus the minimum gap. */
function enqueue(fn, signal) {
  const run = chain.then(async () => {
    if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const wait = lastStart + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
    lastStart = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

function cacheGet(key) {
  try { const v = JSON.parse(localStorage.getItem(CACHE_PREFIX + key)); return v && v.t ? v : null; } catch { return null; }
}
function cacheSet(key, data) {
  try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), data })); }
  catch { // quota: drop old cache entries and try once more
    try {
      Object.keys(localStorage).filter(k => k.startsWith(CACHE_PREFIX)).forEach(k => localStorage.removeItem(k));
      localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), data }));
    } catch { /* ignore */ }
  }
}

export class GdeltError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; } // kind: rate_limit | network | bad_query | server
}

async function fetchOnce(params, signal) {
  const url = BASE + '?' + new URLSearchParams({ format: 'json', ...params });
  let res;
  try { res = await fetch(url, { signal }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new GdeltError('network', 'Could not reach GDELT. This is usually its rate limit: GDELT sends no CORS headers on HTTP 429, so browsers report it as a network error.'); }
  const text = await res.text();
  if (res.status === 429) throw new GdeltError('rate_limit', 'GDELT is rate limiting us (max 1 request per 5 seconds, shared per network).');
  if (!res.ok) throw new GdeltError('server', 'GDELT answered with HTTP ' + res.status + '.');
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (trimmed[0] !== '{') throw new GdeltError('bad_query', trimmed.slice(0, 160)); // GDELT returns plain-text errors
  try { return JSON.parse(trimmed); } catch { throw new GdeltError('server', 'GDELT returned malformed JSON.'); }
}

/**
 * Cached + queued GDELT call.
 * Resolves { data, from: 'network' | 'cache' | 'stale-cache', age, error? }.
 * Throws GdeltError only when nothing (not even stale cache) is available.
 */
export async function gdelt(params, { ttl = CACHE_TTL_MS, signal, onWait, retries = 3 } = {}) {
  const key = JSON.stringify(Object.entries(params).sort());
  const cached = cacheGet(key);
  if (cached && Date.now() - cached.t < ttl) return { data: cached.data, from: 'cache', age: Date.now() - cached.t };
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const data = await enqueue(() => fetchOnce(params, signal), signal);
      cacheSet(key, data);
      return { data, from: 'network', age: 0 };
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      lastErr = e;
      if ((e.kind === 'rate_limit' || e.kind === 'network') && attempt < retries) {
        const wait = 8000 + attempt * 7000;
        onWait && onWait({ attempt: attempt + 1, wait, error: e });
        await sleep(wait);
        continue;
      }
      break;
    }
  }
  if (cached) return { data: cached.data, from: 'stale-cache', age: Date.now() - cached.t, error: lastErr };
  throw lastErr;
}

/* ---------- query builders ---------- */

// sourcecountry: alone is a valid query. NOTE: keep free-text terms >= 3 characters; GDELT silently returns {} for shorter ones.
export function countryQuery(country) {
  return 'sourcecountry:' + (country.byName || !country.fips ? country.name.toLowerCase().replace(/[^a-z]/g, '') : country.fips);
}

export async function fetchCountryNews(country, opts = {}) {
  const r = await gdelt({ query: countryQuery(country), mode: 'artlist', maxrecords: '75', sort: 'datedesc', timespan: opts.timespan || '72h' }, opts);
  return { ...r, articles: normalize(r.data.articles) };
}

/** Topic coverage across all countries. */
export async function fetchStory(topic, opts = {}) {
  const q = quoteTopic(topic);
  const r = await gdelt({ query: q, mode: 'artlist', maxrecords: '250', sort: 'hybridrel', timespan: opts.timespan || '72h' }, opts);
  return { ...r, articles: normalize(r.data.articles) };
}

/** Topic coverage limited to a list of domains (to see more rated outlets). */
export async function fetchStoryForDomains(topic, domains, opts = {}) {
  const dq = '(' + domains.map(d => 'domain:' + d).join(' OR ') + ')';
  const r = await gdelt({ query: quoteTopic(topic) + ' ' + dq, mode: 'artlist', maxrecords: '100', sort: 'hybridrel', timespan: opts.timespan || '72h' }, opts);
  return { ...r, articles: normalize(r.data.articles) };
}

/** Average GDELT tone (negative = more negative wording) for a topic limited to some domains. */
export async function fetchTone(topic, domains, opts = {}) {
  const dq = domains && domains.length ? ' (' + domains.map(d => 'domain:' + d).join(' OR ') + ')' : '';
  const r = await gdelt({ query: quoteTopic(topic) + dq, mode: 'timelinetone', timespan: opts.timespan || '72h' }, opts);
  const pts = (r.data.timeline && r.data.timeline[0] && r.data.timeline[0].data) || [];
  const vals = pts.map(p => p.value).filter(v => typeof v === 'number');
  return { ...r, tone: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, points: vals.length };
}

function quoteTopic(topic) {
  const t = topic.trim().replace(/["()]/g, ' ').replace(/\s+/g, ' ');
  return t.includes(' ') ? '"' + t + '"' : t;
}

/** "20261212T083000Z" -> Date */
export function parseSeen(s) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}

export function normalize(list) {
  const seen = new Set();
  const out = [];
  for (const a of list || []) {
    if (!a || !a.url || !/^https?:\/\//i.test(a.url)) continue;
    const title = (a.title || '').replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const key = a.url;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      url: a.url, title, domain: (a.domain || '').toLowerCase().replace(/^www\./, ''),
      language: a.language || '', country: a.sourcecountry || '', seen: parseSeen(a.seendate), image: a.socialimage || '',
    });
  }
  return out;
}
