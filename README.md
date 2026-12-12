# World News Map (prototype)

Click a country on a world map, read the latest headlines from media **based in that country**, then
**compare a story** across left, center, right and state-run outlets, with a coverage bar, tone and a blindspot hint.

> Status: working prototype, v0.1. Plain HTML/CSS/JS, **no build step, no backend, no API key needed** to try it.
> Bias labels are approximate; AI summaries only work if you paste your own key. See *Limitations*.

## Run it

```bash
cd world-news-map
python3 -m http.server 8080     # or: npx serve .
# open http://localhost:8080
```

It also works on GitHub Pages as-is (Settings → Pages → deploy from branch `main`, folder `/`).
Open it over http(s); `file://` blocks the JSON/module loading.

## What it does

| Feature | How |
|---|---|
| World map, click a country | D3 v7 + `world-atlas` TopoJSON (110 m) from jsDelivr, SVG, zoom/pan, country finder box |
| Side panel / phone bottom sheet | CSS only; ≤760 px width becomes a bottom sheet (tap the handle to expand) |
| Latest news per country | GDELT DOC 2.0 `mode=artlist`, query `sourcecountry:<FIPS>`, newest first, last 72 h |
| Outlet leaning badges | `data/bias.json` (domain → leaning, source, confidence), ~150 outlets in 25 countries |
| Compare a story | topic → GDELT artlist (250 articles, all countries) → grouped by leaning and by country |
| Coverage bar, blindspot hint | computed in the browser from rated outlets only |
| Tone | GDELT `mode=timelinetone`, averaged, one request per leaning group (GDELT has no per-article tone in artlist) |
| "Perspectives" summaries | OpenAI-compatible `/chat/completions` with the **user's own key**; headlines only, strict "do not add facts" prompt |
| No-key fallback | **Not AI**: most common keywords, words typical for the group, and 3 representative headlines |
| Errors | request queue (1 per 5.5 s), retry on HTTP 429 with backoff, 15 min localStorage cache, stale cache fallback, bundled sample (`data/snapshot.json`), clear banners |

## Architecture

```
index.html            shell, dialogs, CDN scripts (d3, topojson-client), Inter font
css/style.css         dark theme, responsive layout (side panel / bottom sheet)
js/app.js             UI: map, panel, country view, compare view, dialogs, deep links
js/gdelt.js           GDELT client: queue, cache, retries, query builders, article normalizer
js/bias.js            loads data/bias.json, domain lookup (falls back to parent domains)
js/ai.js              settings in localStorage, chat-completions call, extractive (non-AI) fallback
js/countries.js       map id (ISO numeric) -> ISO2 / GDELT FIPS code / name
data/bias.json        curated outlet labels + metadata (read it, it carries its own warning)
data/snapshot.json    saved GDELT sample used when live data is unavailable (regenerate with tools/snapshot.mjs)
tools/snapshot.mjs    node script that rebuilds the snapshot
tests/e2e.mjs         Playwright smoke test (live or MOCK=1)
```

No framework and no bundler on purpose: it can be hosted anywhere static and is easy to read. User-controlled and
remote text (headlines, outlet names) is always inserted with `textContent`, never `innerHTML`.

Deep links: `#country=BE`, `#story=climate`.

## Data sources (and what we verified)

* **GDELT DOC 2.0** (`https://api.gdeltproject.org/api/v2/doc/doc`), free, keyless.
  * CORS: responses carry `Access-Control-Allow-Origin: *`, so the browser can call it directly (checked with a cross-origin request, including from the Playwright run). No proxy needed for the prototype.
  * **Gotcha:** only successful (HTTP 200) responses carry that header. A throttled request (HTTP 429) has none, so in a browser it shows up as a CORS/network error, not as "429". The client therefore treats network errors like rate limits (retry with backoff, then cache, then the bundled sample).
  * Rate limit: **one request per 5 seconds** per IP, otherwise HTTP 429 with a plain-text body. In practice the limit was hit often from our test machine (shared network), so the client queues and retries. Expect slow loads on busy networks.
  * `sourcecountry:BE` alone is a valid query and returns the article list with `sourcecountry` as a full name ("Belgium").
    Free-text terms shorter than 3 characters make GDELT silently return `{}`.
  * `artlist` returns: url, title, seendate, domain, language, sourcecountry, socialimage. **No tone and no English title** per article.
    Tone comes from separate `timelinetone` queries (one average per leaning group). English titles are not provided as JSON; instead GDELT matches English keywords against machine-translated text, and non-English cards get a "Translate" link (Google Translate).
  * Coverage: GDELT monitors a subset of the web. Small countries can have few or no results in 72 h, and local-language outlets are under-represented.
* **world-atlas** 110 m TopoJSON via jsDelivr (country shapes; Kosovo/N. Cyprus/Somaliland have no ISO id and use name-based queries).
* **Outlet labels**: `data/bias.json`, hand-compiled from AllSides / Media Bias Fact Check ratings and Wikipedia / press-freedom (RSF) ownership info, as remembered by the author. **They were not re-checked against those sites** and ratings change.
  Each row has `source`, `confidence` (high / medium / low) and sometimes a note. Unsure outlets are not in the file and show as **unrated**.

## Limitations (read before showing this to anyone)

1. **Bias labels are approximate.** One label per outlet, no per-article or per-topic nuance, no licensing check of AllSides/MBFC data. "State media" means state-owned or state-funded; it is a funding fact, not a quality judgment.
2. **Most articles will be unrated.** The list has ~150 outlets; GDELT sees thousands. Blindspot hints therefore say "not enough rated coverage" when rated < 8 articles, and the UI lists the most frequent unrated outlets so the list can be extended.
3. **Blindspot hint is a heuristic**, not proof: it only counts articles GDELT happened to index under your keyword.
4. **Tone** is GDELT's automatic sentiment score (-10..+10) over all matching articles from that group's domains; treat as rough.
5. **AI summaries need your own key**, and are only as good as the headlines (no article text is read). The prompt forbids adding facts, but LLMs can still err; the UI labels them "AI-generated". Without a key nothing is invented: you get the keyword view.
6. **Keys in the browser are fine for a prototype only.** The key is stored in `localStorage`, so any script on the page or anyone using the browser profile can read it, and the provider must allow browser (CORS) calls (OpenAI does; some do not). Production needs a small backend/proxy that holds the key.
7. In our test environment GDELT throttled most requests (shared IP), so the live browser runs mostly ended in the fallback path; `data/snapshot.json` holds real GDELT results for NL, DE, TR, UA, IL, CN and the story "Ukraine" (fetched 2026-12-12). Other countries show an error until the live call succeeds.
8. GDELT is rate limited and sometimes slow or down; the app degrades to cache → sample snapshot → error message.
9. Not tested on Safari/Firefox yet (Chrome desktop and a 390×844 phone viewport only).

## Tests

```bash
npm i playwright-core        # or point PLAYWRIGHT=/path/to/playwright-core
MOCK=1 node tests/e2e.mjs    # GDELT faked locally: checks UI logic, deterministic
node tests/e2e.mjs           # live GDELT (slow when rate limited)
```
Screenshots go to `/workspace/world-news-map-shots/` (override with `SHOTS=`).

## Roadmap to a real product

1. **Backend/proxy** (Cloudflare Worker / small Node service): caches GDELT per country and topic (solves rate limits and speed), holds the LLM key, adds rate limiting per user.
2. **Better news coverage**: add a keyed provider (NewsAPI.org, NewsData.io, GNews, or Mediastack) and RSS feeds of major outlets per country; merge and de-duplicate with GDELT.
3. **Story clustering**: group articles into one event with embeddings instead of keyword search, so "the same story" is real; per-story coverage bars like Ground News.
4. **Ratings you can defend**: licensed or open rating data, a transparent methodology, multiple raters per outlet, and a public "suggest/correct a rating" flow; per-topic leaning instead of one label.
5. **Summaries with sources**: LLM reads the actual article text (fair-use snippets), cites each claim to an article, and has a "show evidence" toggle; cache summaries server-side.
6. **Product features**: accounts and saved topics, alerts, time slider, country comparison ("how do Belgium and Russia cover X"), English translation of headlines, share links, i18n (Dutch UI).
7. **Quality & trust**: automated tests in CI, accessibility pass (keyboard map navigation), privacy page, monitoring, and a legal check on rating data and article snippets.
