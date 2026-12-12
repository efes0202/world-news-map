// Regenerates data/snapshot.json: a saved sample used as offline fallback when GDELT is rate limiting.
// Usage: node tools/snapshot.mjs [topic]    (takes a few minutes: GDELT allows ~1 request / 5 s)
import { writeFile, readFile } from 'node:fs/promises';
import { fetchCountryNews, fetchStory } from '../js/gdelt.js';
import { BY_ISO2 } from '../js/countries.js';

const ALL = ['BE', 'NL', 'US', 'GB', 'FR', 'DE', 'TR', 'RU', 'UA', 'IL', 'QA', 'CN', 'IN', 'BR'];
const topic = process.argv[2] || 'Ukraine';
// optional: ONLY=BE,US,GB limits the run to those countries and merges into the existing snapshot
const ISO = process.env.ONLY ? process.env.ONLY.split(',') : ALL;
const SKIP_STORY = !!process.env.NO_STORY;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const slim = a => ({ url: a.url, title: a.title, domain: a.domain, language: a.language, country: a.country, seen: a.seen ? a.seen.toISOString() : null });

async function withRetry(fn, label) {
  for (let i = 0; i < 6; i++) {
    try { return await fn(); } catch (e) { console.error(label, 'failed:', e.message, '- retry', i + 1); await sleep(20000); }
  }
  return null;
}

let snap = { generated: new Date().toISOString(), note: 'Saved sample from GDELT DOC 2.0 (last 72 h at generation time).', countries: {}, story: null };
if (process.env.ONLY) { try { snap = JSON.parse(await readFile(new URL('../data/snapshot.json', import.meta.url), 'utf8')); } catch {} }
for (const iso of ISO) {
  const r = await withRetry(() => fetchCountryNews(BY_ISO2[iso], { retries: 0 }), iso);
  if (r && r.articles.length) { snap.countries[iso] = { articles: r.articles.slice(0, 40).map(slim) }; console.log(iso, r.articles.length); }
}
const s = SKIP_STORY ? null : await withRetry(() => fetchStory(topic, { retries: 0 }), 'story');
if (s) { snap.story = { topic, articles: s.articles.slice(0, 150).map(slim) }; console.log('story', s.articles.length); }
await writeFile(new URL('../data/snapshot.json', import.meta.url), JSON.stringify(snap));
console.log('written', Object.keys(snap.countries).length, 'countries');
