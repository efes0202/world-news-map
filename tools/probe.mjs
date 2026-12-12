// Probe GDELT with retry on 429 (the public API allows ~1 request / 5 s per IP).
const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function g(params, tries = 8) {
  const url = 'https://api.gdeltproject.org/api/v2/doc/doc?' + new URLSearchParams(params);
  for (let i = 0; i < tries; i++) {
    let res, text;
    try { res = await fetch(url); text = await res.text(); } catch (e) { await sleep(8000); continue; }
    if (res.status === 429) { await sleep(12000 + i * 6000); continue; }
    return { status: res.status, text };
  }
  return { status: 429, text: 'gave up' };
}
if (import.meta.url === 'file://' + process.argv[1]) {
  const qs = process.argv.slice(2);
  for (const q of qs) {
    const r = await g({ query: q, mode: 'artlist', format: 'json', maxrecords: '8', sort: 'datedesc', timespan: '48h' });
    console.log('Q:', q, '->', r.status, r.text.slice(0, 500).replace(/\n/g, ' '));
    await sleep(6000);
  }
}
