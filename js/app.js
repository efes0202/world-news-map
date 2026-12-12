import { COUNTRIES, BY_ISO2, flag } from './countries.js';
import { fetchCountryNews, fetchStory, fetchStoryForDomains, fetchTone } from './gdelt.js';
import { loadBias, lookup, LEANINGS, LEAN_COLORS, LEAN_SHORT, domainsByLeaning, biasMeta, allOutlets } from './bias.js';
import * as AI from './ai.js';

/* ---------- tiny helpers ---------- */
const $ = s => document.querySelector(s);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(3)) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
  return el;
}
const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function ago(d) {
  if (!d) return '';
  const s = (d.getTime() - Date.now()) / 1000, a = Math.abs(s);
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}
const minutes = ms => Math.max(1, Math.round(ms / 60000)) + ' min';
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3500); }
const isPhone = () => matchMedia('(max-width:760px)').matches;
const slug = s => s.replace(/\s+/g, '-');

/* ---------- article enrichment & grouping ---------- */
function enrich(a) {
  const o = lookup(a.domain);
  return { ...a, outlet: o ? o.name : a.domain, rating: o, leaning: o ? o.leaning : 'unrated', countryName: a.country };
}
const BUCKETS = [
  { key: 'left', label: 'Left & center-left', leanings: ['left', 'center-left'], color: LEAN_COLORS['left'] },
  { key: 'center', label: 'Center', leanings: ['center'], color: LEAN_COLORS['center'] },
  { key: 'right', label: 'Right & center-right', leanings: ['center-right', 'right'], color: LEAN_COLORS['right'] },
  { key: 'state', label: 'State media', leanings: ['state media'], color: LEAN_COLORS['state media'] },
  { key: 'unrated', label: 'Unrated outlets', leanings: ['unrated'], color: LEAN_COLORS['unrated'] },
];
const bucketOf = l => BUCKETS.find(b => b.leanings.includes(l)) || BUCKETS[4];

function leanBar(counts, total) {
  const segs = [...LEANINGS, 'unrated'].filter(l => counts[l]);
  return h('div', { class: 'bar', role: 'img', 'aria-label': 'Coverage by leaning: ' + segs.map(l => counts[l] + ' ' + l).join(', ') },
    segs.map(l => h('i', { style: 'width:' + (100 * counts[l] / total) + '%;background:' + LEAN_COLORS[l], title: LEAN_SHORT[l] + ': ' + counts[l] })));
}
function leanLegend(counts) {
  return h('div', { class: 'bar-legend' }, [...LEANINGS, 'unrated'].filter(l => counts[l]).map(l =>
    h('span', {}, h('i', { class: 'dotc', style: 'background:' + LEAN_COLORS[l] }), LEAN_SHORT[l] + ' ', h('b', { text: counts[l] }))));
}
const countBy = (arr, f) => arr.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
const badge = a => h('span', { class: 'badge l-' + slug(a.leaning), title: a.rating ? (LEAN_SHORT[a.leaning] + ' · ' + a.rating.source + ' · confidence: ' + a.rating.confidence + (a.rating.note ? ' · ' + a.rating.note : '')) : 'We have no rating for this outlet' }, LEAN_SHORT[a.leaning]);

function toneLabel(t) {
  if (t == null) return 'n/a';
  const v = t.toFixed(1);
  const w = t < -4 ? 'very negative' : t < -2 ? 'negative' : t < -0.5 ? 'slightly negative' : t <= 0.5 ? 'neutral' : t <= 2 ? 'slightly positive' : 'positive';
  return w + ' (' + v + ')';
}
function toneEl(t) {
  if (t == null) return null;
  const pos = Math.max(0, Math.min(100, (t + 10) / 20 * 100));
  return h('span', { class: 'track', title: 'GDELT average tone, -10 (negative) to +10 (positive)' }, h('i', { style: 'left:calc(' + pos + '% - 1px)' }));
}

/* ---------- map ---------- */
function homeTransform() {
  if (!isPhone() || mapH < mapW) return d3.zoomIdentity;
  const k = Math.min(3, (mapH * 0.6) / (mapW * 0.52));   // portrait phone: zoom in so the map fills the screen
  const [x, y] = projection([15, 30]);
  return d3.zoomIdentity.translate(mapW / 2 - k * x, mapH * 0.42 - k * y).scale(k);
}
const state = { view: 'country', selected: null, features: new Map(), world: null, snapshot: null, cmpToken: 0 };
let svg, g, path, projection, zoom, mapW = 0, mapH = 0;

async function initMap() {
  const topo = await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json').then(r => { if (!r.ok) throw new Error('map'); return r.json(); });
  const feats = topojson.feature(topo, topo.objects.countries).features.filter(f => f.properties.name !== 'Antarctica');
  const ratedIso = new Set(allOutlets().map(o => o.country));
  svg = d3.select('#map').append('svg').attr('role', 'application');
  g = svg.append('g');
  projection = d3.geoNaturalEarth1();
  path = d3.geoPath(projection);
  const list = [];
  g.selectAll('path.country').data(feats).join('path')
    .attr('class', d => 'country' + (COUNTRIES[d.id] && ratedIso.has(COUNTRIES[d.id].iso2) ? ' rated' : ''))
    .attr('data-id', d => d.id).attr('tabindex', null)
    .on('click', (e, d) => selectCountry(d))
    .on('mousemove', (e, d) => tip(e, d.properties.name))
    .on('mouseleave', () => ($('#tip').hidden = true));
  feats.forEach(f => { state.features.set(f.id, f); list.push(f.properties.name); });
  $('#country-list').append(...list.sort().map(n => h('option', { value: n })));
  zoom = d3.zoom().scaleExtent([1, 40]).on('zoom', e => { g.attr('transform', e.transform); g.selectAll('path.country').attr('stroke-width', null); });
  svg.call(zoom).on('dblclick.zoom', null);
  layoutMap();
  new ResizeObserver(() => layoutMap()).observe($('#map'));
}
function layoutMap() {
  const box = $('#map').getBoundingClientRect();
  if (!box.width || (Math.abs(box.width - mapW) < 1 && Math.abs(box.height - mapH) < 1)) return;
  mapW = box.width; mapH = box.height;
  svg.attr('viewBox', [0, 0, mapW, mapH]);
  projection.fitExtent([[8, 8], [mapW - 8, mapH - 8]], { type: 'Sphere' });
  // fill more of the screen: crop the empty poles a bit
  projection.scale(projection.scale() * 1.08);
  const t = projection.translate(); projection.translate([t[0], t[1] + mapH * 0.03]);
  zoom.extent([[0, 0], [mapW, mapH]]).translateExtent([[-mapW * 0.3, -mapH * 0.3], [mapW * 1.3, mapH * 1.3]]);
  g.selectAll('path.country').attr('d', path);
  svg.call(zoom.transform, homeTransform());
}
function tip(e, name) {
  const t = $('#tip'), r = $('.stage').getBoundingClientRect();
  t.textContent = name; t.hidden = false;
  t.style.left = Math.min(e.clientX - r.left + 12, r.width - 150) + 'px';
  t.style.top = e.clientY - r.top + 14 + 'px';
}
function mainLandmass(f) {
  if (f.geometry.type !== 'MultiPolygon') return f;
  let best = null, area = -1;
  for (const c of f.geometry.coordinates) { const ft = { type: 'Feature', geometry: { type: 'Polygon', coordinates: c } }; const a = d3.geoArea(ft); if (a > area) { area = a; best = ft; } }
  return best;
}
function zoomToFeature(f) {
  const [[x0, y0], [x1, y1]] = path.bounds(mainLandmass(f));
  const phone = isPhone();
  const panelOpen = $('#panel').classList.contains('open');
  const visW = panelOpen && !phone ? mapW - $('#panel').offsetWidth : mapW;
  const visH = panelOpen && phone ? mapH - $('#panel').offsetHeight : mapH;
  const dx = Math.max(1, x1 - x0), dy = Math.max(1, y1 - y0);
  const k = Math.max(1, Math.min(14, 0.7 / Math.max(dx / visW, dy / visH)));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const tr = d3.zoomIdentity.translate(visW / 2 - k * cx, visH / 2 - k * cy).scale(k);
  svg.transition().duration(650).call(zoom.transform, tr);
}
function markSelected(id) {
  g.selectAll('path.country').classed('selected', d => d.id === id);
}

/* ---------- panel ---------- */
function openPanel(tab) {
  const p = $('#panel');
  p.classList.add('open'); p.setAttribute('aria-hidden', 'false');
  p.classList.toggle('wide', tab === 'compare');
  setTab(tab);
  $('#hint').classList.add('hide');
}
function closePanel() {
  const p = $('#panel');
  p.classList.remove('open', 'expanded'); p.setAttribute('aria-hidden', 'true');
  state.selected = null; markSelected(null);
  history.replaceState(null, '', location.pathname + location.search);
  if (svg) svg.transition().duration(500).call(zoom.transform, homeTransform());
}
function setTab(tab) {
  state.view = tab;
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  document.querySelectorAll('.nav-btn').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === tab)));
  $('#panel').classList.toggle('wide', tab === 'compare');
  renderPanel();
}
function renderPanel() {
  const body = $('#panel-body');
  body.replaceChildren();
  if (state.view === 'compare') { renderCompareShell(body); }
  else if (state.selected) renderCountryShell(body);
  else body.append(h('p', { class: 'muted' }, 'Pick a country on the map (or use the search box) to see its latest news.'));
}

/* ---------- country view ---------- */
let countryToken = 0;
function countryRecord(f) {
  const c = COUNTRIES[f.id];
  return c ? { ...c } : { id: f.id, iso2: '', fips: '', name: f.properties.name, byName: true };
}
function selectCountry(f, { zoomTo = true } = {}) {
  const c = countryRecord(f);
  state.selected = c; markSelected(f.id);
  openPanel('country');
  if (zoomTo) setTimeout(() => zoomToFeature(f), 30);
  if (c.iso2) history.replaceState(null, '', '#country=' + c.iso2);
}
async function renderCountryShell(body) {
  const c = state.selected, token = ++countryToken;
  const outlets = allOutlets().filter(o => o.country === c.iso2);
  body.append(
    h('div', { class: 'c-title' }, h('span', { class: 'flag', text: flag(c.iso2) }), h('h2', { text: c.name })),
    h('p', { class: 'sub' }, 'Latest articles from media based in ' + c.name + ' (last 72 h, via GDELT).'),
  );
  const status = h('div'); const list = h('div');
  body.append(status, list);
  list.append(h('div', { class: 'skel' }), h('div', { class: 'skel' }), h('div', { class: 'skel' }));
  const live = (m) => status.replaceChildren(h('div', { class: 'progress' }, h('span', { class: 'spin' }), m));
  live('Contacting GDELT…');
  let res;
  try {
    res = await fetchCountryNews(c, { onWait: w => live('GDELT is busy (rate limit). Retrying in ' + Math.round(w.wait / 1000) + ' s… (' + w.attempt + '/3)') });
  } catch (e) {
    if (token !== countryToken) return;
    status.replaceChildren(); list.replaceChildren();
    const snap = state.snapshot && state.snapshot.countries && state.snapshot.countries[c.iso2];
    if (snap) {
      const arts = snap.articles.map(a => enrich({ ...a, seen: a.seen ? new Date(a.seen) : null }));
      status.append(h('div', { class: 'banner warn' }, 'Live news is unavailable right now (' + e.message + ') — showing a saved sample from ' + new Date(state.snapshot.generated).toLocaleString() + '.'));
      renderArticles(list, status, arts, c, outlets, true);
    } else {
      list.append(h('div', { class: 'banner err' }, h('div', {}, 'Could not load news for ' + c.name + '. ' + e.message),
        h('button', { class: 'btn small', onclick: () => renderPanel() }, 'Try again')));
      list.append(outletsBlock(outlets, c));
    }
    return;
  }
  if (token !== countryToken) return;
  status.replaceChildren(); list.replaceChildren();
  if (res.from === 'stale-cache') status.append(h('div', { class: 'banner warn' }, 'GDELT could not be reached (' + res.error.message + ') — showing cached results from ' + minutes(res.age) + ' ago.'));
  else if (res.from === 'cache') status.append(h('div', { class: 'banner info' }, 'Cached result from ' + minutes(res.age) + ' ago (refreshes after 15 min).'));
  renderArticles(list, status, res.articles.map(enrich), c, outlets, false);
}
function renderArticles(list, status, arts, c, outlets, fromSnapshot) {
  if (!arts.length) {
    list.append(h('div', { class: 'banner info' }, 'GDELT returned no articles for ' + c.name + ' in the last 72 hours. GDELT does not monitor every outlet, so small countries can have gaps.'), outletsBlock(outlets, c));
    return;
  }
  const counts = countBy(arts, a => a.leaning);
  const outletsN = new Set(arts.map(a => a.domain)).size;
  const rated = arts.filter(a => a.leaning !== 'unrated').length;
  let filter = 'all';
  const langs = [...new Set(arts.map(a => a.language).filter(Boolean))];
  const chipsEl = h('div', { class: 'chips' });
  const listEl = h('div');
  const draw = () => {
    chipsEl.replaceChildren(...[['all', 'All', arts.length], ...[...LEANINGS, 'unrated'].filter(l => counts[l]).map(l => [l, LEAN_SHORT[l], counts[l]])].map(([k, label, n]) =>
      h('button', { class: 'chip', 'aria-pressed': String(filter === k), onclick: () => { filter = k; draw(); } }, label, h('span', { class: 'n', text: n }))));
    listEl.replaceChildren(...arts.filter(a => filter === 'all' || a.leaning === filter).slice(0, 60).map(a => articleCard(a)));
  };
  draw();
  list.append(
    h('div', { class: 'card' },
      h('div', { class: 'sub', style: 'margin:0' }, arts.length + ' articles · ' + outletsN + ' outlets · ' + langs.join(', ') + ' · ' + rated + ' from rated outlets'),
      leanBar(counts, arts.length), leanLegend(counts)),
    chipsEl, listEl, outletsBlock(outlets, c));
}
function articleCard(a) {
  const isEn = /english/i.test(a.language);
  return h('article', { class: 'article' },
    h('div', { class: 'top' }, h('span', { class: 'outlet', text: a.outlet }), badge(a)),
    h('a', { class: 'title', href: a.url, target: '_blank', rel: 'noopener noreferrer', text: a.title }),
    h('div', { class: 'meta' },
      h('span', { text: a.seen ? ago(a.seen) : '' }), h('span', { text: a.language }), h('span', { text: a.domain }),
      !isEn && h('a', { href: 'https://translate.google.com/translate?sl=auto&tl=en&u=' + encodeURIComponent(a.url), target: '_blank', rel: 'noopener noreferrer' }, 'Translate'),
      h('button', { onclick: () => startCompareFrom(a) }, 'Compare this story →')));
}
function outletsBlock(outlets, c) {
  if (!outlets.length) return h('details', { class: 'more' }, h('summary', {}, 'Outlet ratings for ' + c.name), h('p', { class: 'muted small' }, 'No outlets from this country are rated yet, so every article shows as “unrated”.'));
  return h('details', { class: 'more' }, h('summary', {}, 'Rated outlets from ' + c.name + ' (' + outlets.length + ')'),
    h('p', { class: 'muted small' }, 'Approximate labels — see About. Hover a badge for source and confidence.'),
    outlets.map(o => h('div', { class: 'mini' }, o.name + ' ', h('span', { class: 'badge l-' + slug(o.leaning), text: LEAN_SHORT[o.leaning] }), h('div', { class: 'o', text: o.source + ' · confidence: ' + o.confidence + (o.note ? ' · ' + o.note : '') }))));
}

/* ---------- compare view ---------- */
const SUGGEST = ['Ukraine', 'Gaza', 'climate', 'tariffs', 'artificial intelligence', 'election'];
const cmp = { topic: '', articles: new Map(), tone: {}, ai: {}, overall: null, stage: '', view: 'leaning', err: null, notices: [], controller: null };
let cmpRoot = null;

function renderCompareShell(body) {
  cmpRoot = body;
  const input = h('input', { id: 'cmp-input', type: 'search', placeholder: 'Topic, e.g. "Ukraine" or "interest rates"', value: cmp.topic, autocomplete: 'off', 'aria-label': 'Topic to compare' });
  const form = h('form', { class: 'cmp-form', onsubmit: e => { e.preventDefault(); runCompare(input.value); } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Compare'));
  body.append(
    h('p', { class: 'sub' }, 'Type a topic. We fetch the last 72 h of coverage from all countries, sort it by outlet leaning and show how coverage differs. Use English keywords; GDELT matches machine-translated text.'),
    form,
    h('div', { class: 'chips' }, SUGGEST.map(s => h('button', { class: 'chip', onclick: () => { input.value = s; runCompare(s); } }, s))),
    h('div', { id: 'cmp-out' }));
  drawCompare();
}
function startCompareFrom(a) {
  const words = [...new Set(AI.tokenize(a.title))].sort((x, y) => y.length - x.length).slice(0, 3);
  cmp.topic = /english/i.test(a.language) ? words.join(' ') : '';
  openPanel('compare');
  if (cmp.topic) runCompare(cmp.topic);
  else { const i = $('#cmp-input'); if (i) i.focus(); toast('This headline is not in English. Type English keywords for the story.'); }
}

async function runCompare(raw) {
  const topic = (raw || '').trim();
  if (topic.length < 3) { toast('Type at least 3 characters.'); return; }
  if (cmp.controller) cmp.controller.abort();
  const ctl = (cmp.controller = new AbortController());
  Object.assign(cmp, { topic, articles: new Map(), tone: {}, ai: {}, overall: null, err: null, notices: [], stage: 'Searching coverage (last 72 h)…' });
  history.replaceState(null, '', '#story=' + encodeURIComponent(topic));
  drawCompare();
  const opts = { signal: ctl.signal, onWait: w => { cmp.stage = 'GDELT is busy (rate limit). Retrying in ' + Math.round(w.wait / 1000) + ' s… (' + w.attempt + '/3)'; drawCompare(); } };
  const merge = (arts, tag) => { arts.forEach(a => { if (!cmp.articles.has(a.url)) cmp.articles.set(a.url, enrich(a)); }); };
  try {
    const r = await fetchStory(topic, opts);
    if (ctl.signal.aborted) return;
    merge(r.articles);
    if (r.from === 'stale-cache') cmp.notices.push('GDELT could not be reached (' + r.error.message + '). Showing cached results from ' + minutes(r.age) + ' ago.');
    else if (r.from === 'cache') cmp.notices.push('Cached result from ' + minutes(r.age) + ' ago.');
  } catch (e) {
    if (e.name === 'AbortError') return;
    const snap = state.snapshot && state.snapshot.story;
    if (snap && snap.topic.toLowerCase() === topic.toLowerCase()) {
      merge(snap.articles.map(a => ({ ...a, seen: a.seen ? new Date(a.seen) : null })));
      cmp.notices.push('Live data unavailable (' + e.message + '). Showing a saved sample from ' + new Date(state.snapshot.generated).toLocaleString() + '.');
      cmp.stage = ''; drawCompare(); return;
    }
    cmp.err = e.message; cmp.stage = ''; drawCompare(); return;
  }
  cmp.stage = cmp.articles.size ? 'Looking for more rated outlets…' : '';
  drawCompare();
  if (!cmp.articles.size) return;
  // Step 2: targeted queries per bucket so every leaning has a chance to show up, then tone per bucket.
  const targets = BUCKETS.slice(0, 4).map(b => ({ b, domains: domainsByLeaning(b.leanings, 30) }));
  let i = 0;
  for (const t of targets) {
    i++;
    cmp.stage = 'Looking for more rated outlets (' + i + '/4: ' + t.b.label + ')…'; drawCompare();
    try { const r = await fetchStoryForDomains(topic, t.domains, opts); if (ctl.signal.aborted) return; merge(r.articles); }
    catch (e) { if (e.name === 'AbortError') return; cmp.notices.push('Could not fetch extra coverage for ' + t.b.label + ' (' + e.message + ').'); }
    drawCompare();
  }
  i = 0;
  for (const t of targets) {
    i++;
    cmp.stage = 'Measuring tone (' + i + '/4)…'; drawCompare();
    try { const r = await fetchTone(topic, t.domains, opts); if (ctl.signal.aborted) return; cmp.tone[t.b.key] = r.tone; }
    catch (e) { if (e.name === 'AbortError') return; cmp.tone[t.b.key] = null; }
    drawCompare();
  }
  cmp.stage = ''; drawCompare();
}

function groupsNow() {
  const arts = [...cmp.articles.values()].sort((a, b) => (b.seen || 0) - (a.seen || 0));
  return BUCKETS.map(b => ({ key: b.key, label: b.label, color: b.color, articles: arts.filter(a => b.leanings.includes(a.leaning)) }));
}

function blindspot(arts) {
  const rated = arts.filter(a => a.leaning !== 'unrated');
  const left = rated.filter(a => ['left', 'center-left'].includes(a.leaning)).length;
  const right = rated.filter(a => ['center-right', 'right'].includes(a.leaning)).length;
  const center = rated.filter(a => a.leaning === 'center').length;
  const side = left + right;
  if (rated.length < 8) return { kind: 'info', text: 'Not enough rated coverage to judge blindspots (' + rated.length + ' rated of ' + arts.length + ' articles). Many outlets are still unrated, so absence here does not prove nobody covers it.' };
  if (side >= 5 && Math.min(left, right) / side < 0.2) {
    const low = left < right ? 'left-leaning' : 'right-leaning', high = left < right ? 'right-leaning' : 'left-leaning';
    return { kind: 'blind', text: 'Possible blindspot: among rated outlets, ' + Math.max(left, right) + ' ' + high + ' vs only ' + Math.min(left, right) + ' ' + low + ' articles. ' + (center ? center + ' center.' : '') + ' Check whether ' + low + ' outlets cover it under other words.' };
  }
  if (side < 5) return { kind: 'info', text: 'Few left- or right-leaning articles were found (' + left + ' left, ' + right + ' right). Mostly center or state media — try another keyword.' };
  return { kind: 'ok', text: 'No clear blindspot: both left-leaning (' + left + ') and right-leaning (' + right + ') rated outlets cover this.' };
}

function drawCompare() {
  const out = document.getElementById('cmp-out');
  if (!out || state.view !== 'compare') return;
  const scroll = $('#panel-body').scrollTop;
  out.replaceChildren();
  if (cmp.stage) out.append(h('div', { class: 'progress' }, h('span', { class: 'spin' }), cmp.stage));
  cmp.notices.forEach(n => out.append(h('div', { class: 'banner warn', text: n })));
  if (cmp.err) { out.append(h('div', { class: 'banner err' }, h('div', {}, 'Could not load coverage: ' + cmp.err), h('button', { class: 'btn small', onclick: () => runCompare(cmp.topic) }, 'Try again'))); return; }
  if (!cmp.topic) return;
  const arts = [...cmp.articles.values()];
  if (!arts.length) {
    if (!cmp.stage) out.append(h('div', { class: 'banner info' }, 'No articles found for “' + cmp.topic + '” in the last 72 hours. Try a broader or English keyword.'));
    else out.append(h('div', { class: 'skel' }), h('div', { class: 'skel' }));
    return;
  }
  const counts = countBy(arts, a => a.leaning);
  const rated = arts.filter(a => a.leaning !== 'unrated');
  const countries = new Set(arts.map(a => a.countryName).filter(Boolean));
  out.append(
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', { text: arts.length }), h('span', { text: 'articles' })),
      h('div', { class: 'stat' }, h('b', { text: countries.size }), h('span', { text: 'countries' })),
      h('div', { class: 'stat' }, h('b', { text: Math.round(100 * rated.length / arts.length) + '%' }), h('span', { text: 'from rated outlets' }))),
    h('div', { class: 'card' }, h('h3', {}, 'Coverage by leaning'), leanBar(counts, arts.length), leanLegend(counts)));
  const bs = blindspot(arts);
  out.append(h('div', { class: 'card' + (bs.kind === 'blind' ? ' blind' : ''), role: 'note' }, h('h3', {}, bs.kind === 'blind' ? '⚠ Blindspot hint' : 'Blindspot check'), h('div', { class: 'small', text: bs.text })));

  out.append(h('div', { class: 'seg' },
    h('button', { 'aria-pressed': String(cmp.view === 'leaning'), onclick: () => { cmp.view = 'leaning'; drawCompare(); } }, 'By leaning'),
    h('button', { 'aria-pressed': String(cmp.view === 'country'), onclick: () => { cmp.view = 'country'; drawCompare(); } }, 'By country')));
  if (cmp.view === 'country') drawByCountry(out, arts); else drawByLeaning(out);
  $('#panel-body').scrollTop = scroll;
}

function drawByLeaning(out) {
  const groups = groupsNow();
  const shown = groups.filter(g => g.articles.length);
  const ex = AI.extractive(shown.filter(g => g.key !== 'unrated'), cmp.topic);
  const exBy = Object.fromEntries(ex.map(g => [g.key, g]));
  const key = AI.hasKey();
  const aiBox = h('div', { class: 'card' }, h('h3', {}, 'Perspectives'));
  if (!key) {
    aiBox.append(h('div', { class: 'persp' }, h('h4', {}, 'AI summary: not connected'),
      h('div', {}, 'Connect an AI key to get a written comparison of how each group frames the story. Until then, each group below shows a plain keyword count (no AI, no interpretation).'),
      h('div', { style: 'margin-top:8px' }, h('button', { class: 'btn small primary', onclick: () => openAiDialog() }, 'Connect AI'))));
  } else {
    const busy = Object.values(cmp.ai).some(x => x.status === 'loading') || (cmp.overall && cmp.overall.status === 'loading');
    aiBox.append(h('div', { class: 'row' }, h('button', { class: 'btn small primary', disabled: busy || !!cmp.stage, onclick: () => runAiSummaries(groups) }, busy ? 'Summarizing…' : 'Generate AI summaries'),
      h('span', { class: 'muted small', style: 'margin-left:8px' }, cmp.stage ? 'Wait until loading finishes.' : 'Sends headlines only to your endpoint.')));
    if (cmp.overall) aiBox.append(aiBlock('How the groups differ', cmp.overall));
  }
  out.append(aiBox);
  for (const gr of shown) {
    const e = exBy[gr.key];
    const card = h('div', { class: 'card' });
    const cc = Object.entries(countBy(gr.articles, a => a.countryName || '?')).sort((a, b) => b[1] - a[1]).slice(0, 6);
    card.append(h('div', { class: 'group-head' }, h('i', { class: 'dotc', style: 'background:' + gr.color }), h('h3', { text: gr.label }), h('span', { class: 'cnt' }, gr.articles.length + ' articles')),
      h('div', { class: 'small muted' }, cc.map(([n, c]) => n + ' ' + c).join(' · ')));
    if (gr.key !== 'unrated') {
      const tv = cmp.tone[gr.key];
      card.append(h('div', { class: 'tone' }, 'Tone: ', tv === undefined ? (cmp.stage ? 'measuring…' : 'n/a') : toneLabel(tv), toneEl(tv)));
      if (key && cmp.ai[gr.key]) card.append(aiBlock('AI summary', cmp.ai[gr.key]));
      if (e) card.append(h('div', { class: 'persp' }, h('h4', {}, 'Keywords (automatic count, not AI)'),
        h('div', { class: 'kw' }, e.keywords.length ? e.keywords.map(k => h('span', {}, k.word, h('small', { text: '×' + k.count }))) : h('span', { class: 'muted' }, 'not enough headlines')),
        e.distinctive.length ? h('div', { class: 'small muted' }, 'More typical here than in other groups: ' + e.distinctive.map(d => d.word).join(', ')) : null,
        e.headlines.length ? h('ul', { style: 'margin:8px 0 0' }, e.headlines.map(a => h('li', { class: 'mini' }, h('a', { href: a.url, target: '_blank', rel: 'noopener noreferrer', text: a.title }), ' ', h('span', { class: 'o', text: '— ' + a.outlet })))) : null));
    } else {
      const top = Object.entries(countBy(gr.articles, a => a.domain)).sort((a, b) => b[1] - a[1]).slice(0, 8);
      card.append(h('div', { class: 'small muted' }, 'Most frequent unrated outlets (candidates for the rating list): ' + top.map(([d, c]) => d + ' ×' + c).join(', ')));
    }
    card.append(h('details', { class: 'more' }, h('summary', {}, 'All ' + gr.articles.length + ' headlines'), gr.articles.slice(0, 40).map(a => articleCard(a))));
    out.append(card);
  }
}
function aiBlock(title, st) {
  if (st.status === 'loading') return h('div', { class: 'persp ai' }, h('h4', {}, title), h('div', { class: 'progress' }, h('span', { class: 'spin' }), 'Asking the AI…'));
  if (st.status === 'error') return h('div', { class: 'banner err', text: 'AI error: ' + st.error });
  const lines = st.text.split('\n').map(s => s.trim()).filter(Boolean);
  return h('div', { class: 'persp ai' }, h('h4', {}, title + ' · AI-generated from headlines only, may be wrong'),
    h('ul', {}, lines.map(l => h('li', { text: l.replace(/^[-*•]\s*/, '') }))));
}
async function runAiSummaries(groups) {
  const ctl = cmp.controller;
  const usable = groups.filter(g => g.key !== 'unrated' && g.articles.length >= 2);
  usable.forEach(g => (cmp.ai[g.key] = { status: 'loading' }));
  cmp.overall = usable.length > 1 ? { status: 'loading' } : null;
  drawCompare();
  const topic = cmp.topic;
  for (const g of usable) {
    try { cmp.ai[g.key] = { status: 'done', text: await AI.summarizeGroup(topic, g.label, g.articles, ctl && ctl.signal) }; }
    catch (e) { if (e.name === 'AbortError') return; cmp.ai[g.key] = { status: 'error', error: e.message }; if (/401|403|key/i.test(e.message)) { cmp.overall = null; drawCompare(); return; } }
    drawCompare();
  }
  if (cmp.overall) {
    try { cmp.overall = { status: 'done', text: await AI.compareGroups(topic, usable, ctl && ctl.signal) }; }
    catch (e) { if (e.name === 'AbortError') return; cmp.overall = { status: 'error', error: e.message }; }
  }
  drawCompare();
}
function drawByCountry(out, arts) {
  const by = {};
  arts.forEach(a => { (by[a.countryName || 'Unknown'] ||= []).push(a); });
  const rows = Object.entries(by).sort((a, b) => b[1].length - a[1].length);
  out.append(h('p', { class: 'sub' }, rows.length + ' countries. Bar = leaning mix of that country’s articles. Tap a row to read its headlines.'));
  rows.slice(0, 40).forEach(([name, list]) => {
    const counts = countBy(list, a => a.leaning);
    const det = h('details', { class: 'more' }, h('summary', {}, name + ' · ' + list.length), list.slice(0, 15).map(a => articleCard(a)));
    out.append(h('div', { class: 'card', style: 'padding:10px 12px' },
      h('div', { class: 'group-head', style: 'margin:0' }, h('h3', { text: name }), h('span', { class: 'cnt', text: list.length })), leanBar(counts, list.length), det));
  });
}

/* ---------- dialogs ---------- */
function openAiDialog() {
  const s = AI.loadSettings();
  $('#ai-base').value = s.baseUrl; $('#ai-model').value = s.model; $('#ai-key').value = s.key;
  $('#dlg-ai').showModal();
}
function refreshAiDot() { $('#ai-dot').hidden = !AI.hasKey(); }
function initDialogs() {
  $('#btn-ai').onclick = openAiDialog;
  $('#ai-cancel').onclick = () => $('#dlg-ai').close();
  $('#ai-remove').onclick = () => { AI.clearSettings(); $('#ai-key').value = ''; refreshAiDot(); $('#dlg-ai').close(); toast('Key removed from this browser.'); drawCompare(); };
  $('#ai-form').addEventListener('submit', e => {
    e.preventDefault();
    const base = $('#ai-base').value.trim();
    if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(base)) { toast('Endpoint must start with https://'); return; }
    AI.saveSettings({ baseUrl: base, model: $('#ai-model').value.trim(), key: $('#ai-key').value.trim() });
    refreshAiDot(); $('#dlg-ai').close(); toast($('#ai-key').value.trim() ? 'Saved in this browser only.' : 'Saved without key.'); drawCompare();
  });
  $('#btn-about').onclick = () => {
    const m = biasMeta();
    $('#about-meta').replaceChildren(h('p', {}, h('strong', {}, 'Bias list v' + m.version + ' (' + allOutlets().length + ' outlets). '), m.warning),
      h('p', {}, 'Sources: ' + Object.entries(m.sources).map(([k, v]) => k).join('; ') + '.'));
    $('#dlg-about').showModal();
  };
  $('#about-close').onclick = () => $('#dlg-about').close();
  document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
}

/* ---------- boot ---------- */
async function boot() {
  initDialogs(); refreshAiDot();
  $('#panel-close').onclick = closePanel;
  $('#sheet-handle').onclick = () => $('#panel').classList.toggle('expanded');
  document.querySelectorAll('.tabs button').forEach(b => (b.onclick = () => { if (!$('#panel').classList.contains('open')) openPanel(b.dataset.tab); else setTab(b.dataset.tab); }));
  document.querySelectorAll('.nav-btn').forEach(b => (b.onclick = () => { openPanel(b.dataset.view); }));
  $('#zoom-in').onclick = () => svg.transition().duration(250).call(zoom.scaleBy, 1.7);
  $('#zoom-out').onclick = () => svg.transition().duration(250).call(zoom.scaleBy, 1 / 1.7);
  $('#zoom-reset').onclick = () => svg.transition().duration(400).call(zoom.transform, homeTransform());
  $('#finder').addEventListener('change', e => {
    const name = e.target.value.trim().toLowerCase();
    const f = [...state.features.values()].find(x => x.properties.name.toLowerCase() === name);
    if (f) { selectCountry(f); e.target.value = ''; e.target.blur(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#panel').classList.contains('open') && !document.querySelector('dialog[open]')) closePanel(); });
  try { await loadBias(); } catch (e) { toast('Could not load outlet ratings: ' + e.message); }
  fetch('data/snapshot.json').then(r => (r.ok ? r.json() : null)).then(s => (state.snapshot = s)).catch(() => {});
  try { await initMap(); } catch (e) { $('#map').append(h('div', { class: 'banner err', style: 'margin:80px 20px' }, 'The map could not be loaded (' + e.message + '). Check your connection and reload.')); return; }
  // deep links: #country=BE or #story=topic
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('country') && BY_ISO2[hash.get('country').toUpperCase()]) {
    const c = BY_ISO2[hash.get('country').toUpperCase()];
    const f = state.features.get(c.id); if (f) selectCountry(f);
  } else if (hash.get('story')) { cmp.topic = hash.get('story'); openPanel('compare'); runCompare(cmp.topic); }
  window.__wnm = { ready: true, selectByIso: iso => { const c = BY_ISO2[iso]; const f = c && state.features.get(c.id); if (f) selectCountry(f); } };
}
boot();
