// Outlet bias lookup (data/bias.json). Approximate; see README.
export const LEANINGS = ['left', 'center-left', 'center', 'center-right', 'right', 'state media'];
export const LEAN_COLORS = {
  'left': '#3b82f6', 'center-left': '#60a5fa', 'center': '#a3a3b2', 'center-right': '#fb923c', 'right': '#ef4444',
  'state media': '#a855f7', 'unrated': '#3a3f4b',
};
export const LEAN_SHORT = { 'left': 'Left', 'center-left': 'Center-left', 'center': 'Center', 'center-right': 'Center-right', 'right': 'Right', 'state media': 'State media', 'unrated': 'Unrated' };

let index = new Map();
let meta = null;
let all = [];

export async function loadBias(url = 'data/bias.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not load ' + url);
  const j = await res.json();
  meta = j.meta; all = j.outlets;
  index = new Map(all.map(o => [o.domain, o]));
  return j;
}
export const biasMeta = () => meta;
export const allOutlets = () => all;

/** Look up by domain, trying parent domains ("edition.cnn.com" -> "cnn.com"). Returns outlet or null. */
export function lookup(domain) {
  if (!domain) return null;
  let d = domain.toLowerCase().replace(/^www\./, '');
  while (d.includes('.')) {
    const hit = index.get(d);
    if (hit) return hit;
    d = d.slice(d.indexOf('.') + 1);
  }
  return null;
}
export const leaningOf = domain => (lookup(domain) || { leaning: 'unrated' }).leaning;

export function domainsByLeaning(leanings, perCountryLimit = 40) {
  return all.filter(o => leanings.includes(o.leaning)).map(o => o.domain).slice(0, perCountryLimit);
}
