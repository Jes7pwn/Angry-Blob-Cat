// search.js
// ------------------------------------------------------------
// 🔎 Knowing new things: web search, weather and news.
//
//   web_search "llama.cpp new models"
//     │  engine (Settings → Services → Web):
//     ├─ DuckDuckGo  (default: free, no account)
//     ├─ SearXNG     (your own private search server, e.g. in Docker)
//     └─ Brave       (free API key, 2,000 searches a month)
//     ▼
//   top results: title, link, short snippet
//     ▼  the model then opens the best 1-2 with web_fetch and answers,
//        naming its sources.
//
//   weather  ─► Open-Meteo (free, no key): place name ─► coordinates ─► forecast
//   news     ─► RSS feeds you choose (Hacker News, BBC, The Verge... or your own)
// ------------------------------------------------------------

const { decodeEntities, stripTags } = require('./htmltext');

let ctx = { settings: null, braveKey: () => '' }; // braveKey: providers.readKey('brave')
function configure(c) { ctx = { ...ctx, ...c }; }
const cfg = () => ctx.settings.load().search;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

// Turn HTML bits like "&amp;" and "<b>" into plain text.
function plain(html) {
  return decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim();
}

// News feeds wrap HTML inside XML, so there are two layers to unpack:
//   "&lt;p&gt;Tom &amp;amp; Jerry&lt;/p&gt;" ─► "<p>Tom &amp; Jerry</p>" ─► "Tom & Jerry"
// Text inside <![CDATA[ ... ]]> skips the first layer.
function feedText(xml) {
  const html = String(xml || '').split(/<!\[CDATA\[([\s\S]*?)\]\]>/)
    .map((part, i) => (i % 2 ? part : decodeEntities(part))) // odd parts are the CDATA ones
    .join('');
  return plain(html);
}

// ---------- Search engines ----------

// DuckDuckGo's simple HTML page (no JavaScript). Each result looks like:
//   <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com">Title</a>
//   <a class="result__snippet" ...>Short text…</a>
function parseDuckDuckGo(html) {
  const results = [];
  const blocks = html.split(/<div[^>]+class="[^"]*\bresult\b[^"]*"/).slice(1);
  for (const b of blocks) {
    const a = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(b);
    if (!a) continue;
    let url = a[1].replace(/&amp;/g, '&');
    const real = /[?&]uddg=([^&]+)/.exec(url);
    if (real) url = decodeURIComponent(real[1]);
    if (url.startsWith('//')) url = `https:${url}`;
    if (/duckduckgo\.com\/y\.js|ad_domain=/.test(url)) continue; // ads
    const snip = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(b);
    results.push({ title: plain(a[2]), url, snippet: plain(snip?.[1]) });
  }
  return results;
}

async function duckduckgo(query) {
  const res = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', 'Accept-Language': 'en-US,en;q=0.9' },
    body: new URLSearchParams({ q: query, kl: cfg().region || 'us-en' }),
    signal: AbortSignal.timeout(12000)
  });
  const html = await res.text();
  if (/anomaly|challenge-form|captcha/i.test(html) && !/result__a/.test(html)) {
    throw new Error('DuckDuckGo asked for a robot check. Wait a minute, or switch the search engine to Brave (free key) or SearXNG in Settings → Services → Web.');
  }
  return parseDuckDuckGo(html);
}

async function searxng(query) {
  const base = (cfg().searxngUrl || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const res = await fetch(`${base}/search?${new URLSearchParams({ q: query, format: 'json' })}`, { signal: AbortSignal.timeout(15000) });
  if (res.status === 403) throw new Error('SearXNG said 403: turn on the JSON format (search: formats: [html, json] in its settings.yml).');
  if (!res.ok) throw new Error(`SearXNG answered ${res.status}.`);
  const data = await res.json();
  return (data.results || []).map((r) => ({ title: r.title, url: r.url, snippet: plain(r.content) }));
}

async function brave(query) {
  const key = ctx.braveKey();
  if (!key) throw new Error('Add your Brave Search API key in Settings → Services → Web (free at api-dashboard.search.brave.com).');
  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query, count: '10' })}`, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': key },
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) throw new Error(`Brave Search answered ${res.status}${res.status === 401 || res.status === 422 ? ' (check the API key)' : ''}.`);
  const data = await res.json();
  return (data.web?.results || []).map((r) => ({ title: plain(r.title), url: r.url, snippet: plain(r.description) }));
}

const ENGINES = { duckduckgo, searxng, brave };

async function webSearch({ query, count = 6 }) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Say what to search for.');
  const n = Math.min(10, Math.max(1, Number(count) || 6));
  const engine = ENGINES[cfg().engine] ? cfg().engine : 'duckduckgo';
  const results = (await ENGINES[engine](q)).filter((r) => r.url && /^https?:/i.test(r.url)).slice(0, n);
  if (!results.length) return `No results for "${q}". Try other words.`;
  return {
    query: q,
    engine,
    results,
    next: 'Open the 1-2 most relevant results with web_fetch before answering, and name the sites you used.'
  };
}

// ---------- 🌤️ Weather (Open-Meteo, no key needed) ----------

const WEATHER_CODES = {
  0: '☀️ clear', 1: '🌤️ mostly clear', 2: '⛅ partly cloudy', 3: '☁️ cloudy', 45: '🌫️ fog', 48: '🌫️ icy fog',
  51: '🌦️ light drizzle', 53: '🌦️ drizzle', 55: '🌧️ heavy drizzle', 56: '🌧️ freezing drizzle', 57: '🌧️ freezing drizzle',
  61: '🌦️ light rain', 63: '🌧️ rain', 65: '🌧️ heavy rain', 66: '🌧️ freezing rain', 67: '🌧️ freezing rain',
  71: '🌨️ light snow', 73: '🌨️ snow', 75: '❄️ heavy snow', 77: '🌨️ snow grains',
  80: '🌦️ showers', 81: '🌧️ showers', 82: '⛈️ heavy showers', 85: '🌨️ snow showers', 86: '❄️ heavy snow showers',
  95: '⛈️ thunderstorm', 96: '⛈️ thunderstorm with hail', 99: '⛈️ thunderstorm with hail'
};

// "auto" = Fahrenheit for the US, Celsius elsewhere (from your Windows region).
function useFahrenheit() {
  const u = cfg().units;
  if (u === 'fahrenheit') return true;
  if (u === 'celsius') return false;
  return /-(US|LR|MM)$/i.test(Intl.DateTimeFormat().resolvedOptions().locale || '');
}

async function geocode(place) {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: place, count: '1', language: 'en' })}`,
    { signal: AbortSignal.timeout(10000) });
  const data = await res.json();
  const hit = data.results?.[0];
  if (!hit) {
    // "Philadelphia, PA" -> try just "Philadelphia"
    if (place.includes(',')) return geocode(place.split(',')[0]);
    throw new Error(`I couldn't find a place called "${place}".`);
  }
  return { name: [hit.name, hit.admin1, hit.country_code].filter(Boolean).join(', '), lat: hit.latitude, lon: hit.longitude, tz: hit.timezone };
}

async function weather({ place, days = 3 }) {
  const where = String(place || cfg().place || '').trim();
  if (!where) throw new Error('Which place? (Tip: set your home town in Settings → Services → Web so you can just ask "what\'s the weather?")');
  const loc = await geocode(where);
  const f = useFahrenheit();
  const d = Math.min(7, Math.max(1, Number(days) || 3));
  const q = new URLSearchParams({
    latitude: loc.lat, longitude: loc.lon, timezone: loc.tz || 'auto', forecast_days: String(d),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
    temperature_unit: f ? 'fahrenheit' : 'celsius', wind_speed_unit: f ? 'mph' : 'kmh', precipitation_unit: f ? 'inch' : 'mm'
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`The weather service answered ${res.status}.`);
  const w = await res.json();
  const t = f ? '°F' : '°C';
  const c = w.current;
  return {
    place: loc.name,
    now: `${WEATHER_CODES[c.weather_code] || '?'}, ${Math.round(c.temperature_2m)}${t} (feels like ${Math.round(c.apparent_temperature)}${t}), ` +
      `humidity ${c.relative_humidity_2m}%, wind ${Math.round(c.wind_speed_10m)} ${f ? 'mph' : 'km/h'}`,
    days: w.daily.time.map((day, i) => `${new Date(`${day}T12:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}: ` +
      `${WEATHER_CODES[w.daily.weather_code[i]] || '?'}, ${Math.round(w.daily.temperature_2m_min[i])}–${Math.round(w.daily.temperature_2m_max[i])}${t}, ` +
      `rain chance ${w.daily.precipitation_probability_max[i] ?? '?'}%`),
    source: 'Open-Meteo'
  };
}

// ---------- 📰 News (RSS / Atom feeds) ----------

function parseFeed(xml) {
  const items = [];
  const isAtom = /<feed[\s>]/.test(xml) && !/<rss[\s>]/.test(xml);
  const blocks = xml.split(isAtom ? /<entry[\s>]/ : /<item[\s>]/).slice(1);
  for (const b of blocks) {
    const tag = (name) => (new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(b) || [])[1];
    const link = isAtom ? (/<link[^>]+href="([^"]+)"/.exec(b) || [])[1] : feedText(tag('link'));
    const date = tag('pubDate') || tag('published') || tag('updated') || tag('dc:date');
    items.push({
      title: feedText(tag('title')),
      link: link || '',
      date: date ? new Date(feedText(date)).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '',
      summary: feedText(tag('description') || tag('summary') || '').slice(0, 220)
    });
  }
  return items.filter((i) => i.title);
}

async function news({ feed, count = 8 }) {
  const feeds = cfg().feeds || [];
  const want = String(feed || '').trim().toLowerCase();
  let chosen;
  if (/^https?:\/\//.test(want)) chosen = [{ name: want, url: feed }];
  else if (want) chosen = feeds.filter((f) => f.name.toLowerCase().includes(want));
  else chosen = feeds.slice(0, 3);
  if (!chosen.length) return { error: `No feed matches "${feed}".`, yourFeeds: feeds.map((f) => f.name) };
  const n = Math.min(20, Math.max(1, Number(count) || 8));
  const out = [];
  for (const f of chosen.slice(0, 4)) {
    try {
      const res = await fetch(f.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
      out.push({ feed: f.name, items: parseFeed(await res.text()).slice(0, n) });
    } catch (err) {
      out.push({ feed: f.name, error: err.message });
    }
  }
  return { feeds: out, yourFeeds: feeds.map((f) => f.name) };
}

module.exports = { configure, webSearch, weather, news, parseDuckDuckGo, parseFeed, plain, geocode };
