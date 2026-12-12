// AI summaries (optional, bring-your-own-key) + a non-AI extractive fallback.
const LS_KEY = 'wnm:ai:v1';

export function loadSettings() {
  try { return Object.assign({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: '' }, JSON.parse(localStorage.getItem(LS_KEY)) || {}); }
  catch { return { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: '' }; }
}
export function saveSettings(s) { localStorage.setItem(LS_KEY, JSON.stringify(s)); }
export function clearSettings() { localStorage.removeItem(LS_KEY); }
export const hasKey = () => !!loadSettings().key;

const SYSTEM = 'You summarize how news outlets frame a story. You are given ONLY headlines (title, outlet, country) for one group of outlets. ' +
  'Rules: use only what the headlines say; never add facts, names, numbers or causes that are not in them; if the headlines are too few or too vague, say so plainly. ' +
  'Answer in English with 2-4 short bullet points starting with "- ". Describe emphasis and framing, not whether it is true.';

async function chat(messages, signal) {
  const s = loadSettings();
  if (!s.key) throw new Error('No API key set.');
  const url = s.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  let res;
  try {
    res = await fetch(url, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.key },
      body: JSON.stringify({ model: s.model, temperature: 0.2, messages }),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('Could not reach ' + url + ' (network error or the provider blocks browser requests / CORS).');
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try { msg = JSON.parse(text).error.message || msg; } catch { /* keep raw */ }
    throw new Error('AI provider error ' + res.status + ': ' + msg);
  }
  let out;
  try { out = JSON.parse(text).choices[0].message.content; } catch { throw new Error('Unexpected answer from the AI provider.'); }
  if (!out || !out.trim()) throw new Error('The AI provider returned an empty answer.');
  return out.trim();
}

const line = a => '- ' + a.title + ' [' + (a.outlet || a.domain) + (a.countryName ? ', ' + a.countryName : '') + ']';

export function summarizeGroup(topic, groupLabel, articles, signal) {
  const sample = articles.slice(0, 25).map(line).join('\n');
  return chat([
    { role: 'system', content: SYSTEM },
    { role: 'user', content: 'Topic: ' + topic + '\nGroup: ' + groupLabel + ' outlets (' + articles.length + ' articles)\nHeadlines:\n' + sample + '\n\nHow does this group frame the topic?' },
  ], signal);
}

export function compareGroups(topic, groups, signal) {
  const blocks = groups.map(g => '### ' + g.label + ' (' + g.articles.length + ' articles)\n' + g.articles.slice(0, 12).map(line).join('\n')).join('\n\n');
  return chat([
    { role: 'system', content: SYSTEM.replace('for one group of outlets', 'for several groups of outlets').replace('2-4 short', '3-5 short') },
    { role: 'user', content: 'Topic: ' + topic + '\n\n' + blocks + '\n\nCompare how the groups differ in emphasis and framing. If a group has too little coverage to compare, say so.' },
  ], signal);
}

/* ---------- extractive fallback (no AI) ---------- */
const STOP = new Set((
  'the a an and or of in on at to for from with by as is are was were be been it its this that these those he she they we you i his her their our your not no but if will would can could has have had do does did over after before into about more most new says say said us news video live update latest ' +
  'de het een en van in op te voor met is zijn was dat die dit niet ook maar om aan bij naar nog als uit door over meer ' +
  'le la les des du de un une et en que qui pour dans sur au aux pas est sont avec par plus ' +
  'der die das und ein eine ist nicht mit von zu den auf für im dem des sich auch als bei nach wie ' +
  'el los las y que en un una por con para del se su al es ' +
  'il lo gli di che per con una non del della ' +
  'в и на не что с по из за как это у о к от ' +
  've bir bu için ile da de ' + 'de do da em um uma os as para com no na'
).split(/\s+/));

export function tokenize(title) {
  return (title.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).filter(w => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
}

/** groups: [{key,label,articles}] -> adds keywords/distinctive/headlines to each. Pure function, no AI. */
export function extractive(groups, topic) {
  const topicWords = new Set(tokenize(topic));
  const dfs = groups.map(g => {
    const df = new Map();
    for (const a of g.articles) for (const w of new Set(tokenize(a.title))) if (!topicWords.has(w)) df.set(w, (df.get(w) || 0) + 1);
    return df;
  });
  const total = new Map();
  dfs.forEach(df => df.forEach((c, w) => total.set(w, (total.get(w) || 0) + c)));
  return groups.map((g, i) => {
    const n = Math.max(1, g.articles.length);
    const entries = [...dfs[i].entries()].filter(([, c]) => c >= 2 || g.articles.length < 6);
    const common = entries.sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w, c]) => ({ word: w, count: c }));
    const distinct = [...dfs[i].entries()].filter(([w, c]) => c >= 2 && groups.length > 1)
      .map(([w, c]) => ({ word: w, count: c, score: (c / n) / (((total.get(w) || c) - c + 0.5) / Math.max(1, groups.reduce((s, x) => s + x.articles.length, 0) - n) + 0.02) }))
      .sort((a, b) => b.score - a.score).slice(0, 5);
    const top = new Set(common.map(c => c.word));
    const seenOutlets = new Set();
    const heads = g.articles.map(a => ({ a, s: tokenize(a.title).filter(w => top.has(w)).length }))
      .sort((x, y) => y.s - x.s).filter(({ a }) => !seenOutlets.has(a.domain) && seenOutlets.add(a.domain)).slice(0, 3).map(x => x.a);
    return { ...g, keywords: common, distinctive: distinct, headlines: heads };
  });
}
