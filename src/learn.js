// learn.js
// ------------------------------------------------------------
// 🧮 Learn and calculate:
//
//   math_calculate    exact math + units ("5 inch to cm", "sqrt(2)", "a^2+b^2" with a=3, b=4)
//   currency_convert  money between currencies (European Central Bank rates via frankfurter.dev, free, no key)
//   flashcard_*       spaced-repetition flashcards in Obsidian (Flashcards.md)
//
// Why a calculator tool? Language models guess at arithmetic. mathjs
// actually computes it (with 64 digits of precision), so the answer is exact.
//
// Spaced repetition in one picture:
//
//   new card ─► review tomorrow ─► got it? ─► wait longer (3 d, 8 d, 20 d …)
//                                   │
//                                   └ forgot? ─► back to tomorrow
//
// Each "good" answer multiplies the wait by the card's "ease" (starts at 2.5),
// so easy cards come back rarely and hard ones often. Repetition right
// before you'd forget is what makes formulas stick.
//
// Flashcards.md uses the same format as the Obsidian "Spaced Repetition"
// plugin (Question::Answer, with a <!--SR:...--> note), so you can review
// in Obsidian too.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let ctx = { memoryDir: () => '' };
function configure(c) { ctx = { ...ctx, ...c }; }

// ---------- 🧮 Calculator ----------
let M = null;   // high-precision math (BigNumber)
let F = null;   // exact fractions (1/3 stays 1/3)
let evalM = null;
let evalF = null;
function maths() {
  if (!M) {
    const { create, all } = require('mathjs');
    M = create(all, { number: 'BigNumber', precision: 64 });
    F = create(all, { number: 'Fraction' });
    // The model writes the expressions, so switch off the functions that
    // could change mathjs itself.
    evalM = M.evaluate; // keep our own copies before switching evaluate off inside expressions
    evalF = F.evaluate;
    const off = () => { throw new Error('That function is turned off.'); };
    for (const m of [M, F]) m.import({ import: off, createUnit: off, evaluate: off, parse: off, simplify: off, derivative: off, resolve: off, reviver: off }, { override: true });
  }
  return M;
}

function show(m, r) {
  if (r && m.isBigNumber(r) && r.isInteger() && r.abs().lt('1e60')) return r.toFixed();      // 2^100 → all digits
  return m.format(r, { precision: 15 }).replace(/(\.\d*?)0+(?=\D|$)/, '$1').replace(/\.(?=\D|$)/, '');
}

async function calculate({ expression, variables = {} }) {
  const m = maths();
  const expr = String(expression || '').trim()
    .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/√\s*\(?([\d.]+)\)?/g, 'sqrt($1)').replace(/π/g, 'pi').replace(/²/g, '^2').replace(/³/g, '^3');
  if (!expr) throw new Error('What should I calculate?');
  if (expr.length > 1000) throw new Error('That expression is too long.');
  const scope = {};
  for (const [k, v] of Object.entries(variables || {})) {
    if (!/^[a-zA-Z_]\w{0,20}$/.test(k)) continue;
    scope[k] = typeof v === 'number' || /^-?[\d.]+(e-?\d+)?$/i.test(String(v)) ? m.bignumber(String(v)) : evalM(String(v));
  }
  let r;
  try { r = evalM(expr, scope); } catch (e) { throw new Error(`I couldn't calculate "${expr}": ${e.message}`); }
  if (typeof r === 'function') throw new Error('That is a function, not a number. Give it values.');
  const out = { expression: expr, result: show(m, r) };
  if (Object.keys(scope).length) out.with = Object.fromEntries(Object.entries(variables).map(([k, v]) => [k, String(v)]));
  // A neat fraction too, when there is one (1/3 + 1/6 = 1/2).
  try {
    const fr = evalF(expr, Object.fromEntries(Object.entries(scope).map(([k, v]) => [k, F.fraction(v.toString())])));
    if (F.isFraction(fr) && Number(fr.d) > 1 && Number(fr.d) < 100000) out.fraction = F.format(fr, { fraction: 'ratio' });
  } catch { /* units, decimals, sqrt: no fraction */ }
  // Long decimals: give more digits too.
  if (m.isBigNumber(r) && !r.isInteger()) {
    const long = m.format(r, { precision: 30 });
    if (long.replace(/0+$/, '').length > out.result.length + 2) out.moreDigits = long;
  }
  return out;
}

// ---------- 💱 Currency ----------
async function convertCurrency({ amount = 1, from, to }) {
  const a = Number(amount);
  const f = String(from || '').trim().toUpperCase();
  const t = String(to || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(f) || !/^[A-Z]{3}$/.test(t)) throw new Error('Use 3-letter currency codes, like USD, EUR, GBP, JPY.');
  if (!Number.isFinite(a)) throw new Error('The amount must be a number.');
  let rate;
  let date = '';
  try {
    const res = await fetch(`https://api.frankfurter.dev/v2/rate/${f.toLowerCase()}/${t.toLowerCase()}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`${res.status}`);
    const j = await res.json();
    rate = Number(j.rate);
    date = j.date || '';
    if (!Number.isFinite(rate)) throw new Error('no rate');
  } catch {
    // Older API, in case v2 changes.
    const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${f}&symbols=${t}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(res.status === 404 || res.status === 422 ? `I don't know the currency ${f} or ${t}.` : `The exchange-rate service answered ${res.status}.`);
    const j = await res.json();
    rate = Number(j.rates?.[t]);
    date = j.date || '';
    if (!Number.isFinite(rate)) throw new Error(`No rate for ${f} → ${t}.`);
  }
  const m = maths();
  const result = m.multiply(m.bignumber(String(a)), m.bignumber(String(rate)));
  return {
    answer: `${a} ${f} = ${Number(result.toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${t}`,
    rate: `1 ${f} = ${rate} ${t}`,
    ratesFrom: `European Central Bank${date ? `, ${date}` : ''} (updated once per working day)`
  };
}

// ---------- 🃏 Flashcards ----------
//
// Flashcards.md looks like:
//
//   #flashcards
//
//   ## Math
//   Pythagorean theorem: a² + b² = ?::c² (the long side squared)
//   <!--SR:!2026-12-12,3,250-->
//
// The SR note = next review date, days between reviews, ease × 100.
const cardsFile = () => path.join(ctx.memoryDir(), 'Flashcards.md');
// Dates in YOUR time zone (YYYY-MM-DD), so "due today" means your today.
const today = () => new Date().toLocaleDateString('en-CA');
const addDays = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA');
const idOf = (q) => crypto.createHash('sha1').update(q.trim().toLowerCase()).digest('hex').slice(0, 6);

function readCards() {
  let text = '';
  try { text = fs.readFileSync(cardsFile(), 'utf8'); } catch { /* none yet */ }
  const lines = text.split('\n');
  const cards = [];
  let deck = 'General';
  lines.forEach((line, i) => {
    const h = /^#{2,3}\s+(.+)/.exec(line);
    if (h) { deck = h[1].trim(); return; }
    const c = /^(.+?)::(.+)$/.exec(line);
    if (!c || line.startsWith('<!--')) return;
    const sr = /<!--SR:!(\d{4}-\d{2}-\d{2}),(\d+),(\d+)-->/.exec(lines[i + 1] || '');
    cards.push({ line: i, deck, question: c[1].trim(), answer: c[2].trim(), id: idOf(c[1]),
      due: sr ? sr[1] : today(), interval: sr ? Number(sr[2]) : 0, ease: sr ? Number(sr[3]) : 250, srLine: sr ? i + 1 : -1 });
  });
  return { text, lines, cards };
}
function writeLines(lines) {
  fs.mkdirSync(path.dirname(cardsFile()), { recursive: true });
  fs.writeFileSync(cardsFile(), lines.join('\n'));
}

async function addCard({ question, answer, deck = 'General' }) {
  const q = String(question || '').replace(/\s*\n\s*/g, ' ').replace(/::/g, ':').trim();
  const a = String(answer || '').replace(/\s*\n\s*/g, ' <br> ').replace(/::/g, ':').trim();
  if (!q || !a) throw new Error('A card needs a question and an answer.');
  const d = String(deck || 'General').replace(/[#\n]/g, '').trim() || 'General';
  const { text, lines, cards } = readCards();
  if (cards.some((c) => c.id === idOf(q))) return `There's already a card for "${q}".`;
  let out = text ? lines : ['#flashcards', '', 'Made with Angry Blob Cat. Review with /quiz in the app, or the Spaced Repetition plugin in Obsidian.', ''];
  const head = out.findIndex((l) => new RegExp(`^##\\s+${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i').test(l));
  const card = [`${q}::${a}`, `<!--SR:!${addDays(1)},1,250-->`];
  if (head === -1) {
    while (out.length && out[out.length - 1] === '') out.pop();
    out = [...out, '', `## ${d}`, ...card, ''];
  } else {
    // At the end of that deck (before the next heading).
    let end = head + 1;
    while (end < out.length && !/^#{1,3}\s/.test(out[end])) end++;
    while (end > head + 1 && out[end - 1] === '') end--;
    out.splice(end, 0, ...card);
  }
  writeLines(out);
  return `🃏 Card saved in "${d}" (id ${idOf(q)}). First review: tomorrow.`;
}

async function dueCards({ count = 10, deck = '' } = {}) {
  const { cards } = readCards();
  if (!cards.length) return 'No flashcards yet. Make some with flashcard_add (for example after explaining a formula).';
  const t = today();
  const due = cards.filter((c) => c.due <= t && (!deck || c.deck.toLowerCase() === String(deck).toLowerCase()))
    .sort((a, b) => a.due.localeCompare(b.due) || a.interval - b.interval);
  if (!due.length) {
    const next = cards.map((c) => c.due).sort()[0];
    return `Nothing due today 🎉 (${cards.length} cards). Next review: ${next}.`;
  }
  return {
    due: due.length,
    total: cards.length,
    howTo: 'Ask ONE question at a time. Wait for the user\'s answer, then show the right answer, ' +
      'and call flashcard_grade with again (forgot), hard, good or easy (how it went).',
    cards: due.slice(0, Math.min(30, Math.max(1, Number(count) || 10))).map((c) => ({ id: c.id, deck: c.deck, question: c.question, answer: c.answer }))
  };
}

// The scheduling rule (a simple version of SM-2, the classic flashcard method).
function schedule(card, grade) {
  let { interval, ease } = card;
  if (grade === 'again') { interval = 1; ease = Math.max(130, ease - 20); }
  else if (grade === 'hard') { interval = Math.max(1, Math.round(interval * 1.2)); ease = Math.max(130, ease - 15); }
  else if (grade === 'good') { interval = interval < 1 ? 1 : interval === 1 ? 3 : Math.round(interval * ease / 100); }
  else if (grade === 'easy') { interval = Math.max(4, Math.round(Math.max(1, interval) * ease / 100 * 1.3)); ease += 15; }
  else throw new Error('Grade must be again, hard, good or easy.');
  return { interval: Math.min(interval, 365), ease };
}

async function gradeCard({ id, grade }) {
  const { lines, cards } = readCards();
  const c = cards.find((x) => x.id === String(id).trim());
  if (!c) throw new Error(`No card with id "${id}". Get ids from flashcard_due.`);
  const g = String(grade || '').toLowerCase();
  const next = schedule(c, g);
  const sr = `<!--SR:!${addDays(next.interval)},${next.interval},${next.ease}-->`;
  if (c.srLine >= 0) lines[c.srLine] = sr; else lines.splice(c.line + 1, 0, sr);
  writeLines(lines);
  return `${{ again: '🔁', hard: '😬', good: '✅', easy: '🌟' }[g]} Next time: in ${next.interval} day${next.interval === 1 ? '' : 's'} (${addDays(next.interval)}).`;
}

async function cardStats() {
  const { cards } = readCards();
  if (!cards.length) return 'No flashcards yet.';
  const t = today();
  const decks = {};
  for (const c of cards) {
    const d = (decks[c.deck] ||= { cards: 0, dueToday: 0, learned: 0 });
    d.cards++;
    if (c.due <= t) d.dueToday++;
    if (c.interval >= 21) d.learned++; // 3+ weeks between reviews = you know it
  }
  return { total: cards.length, dueToday: cards.filter((c) => c.due <= t).length, decks, file: cardsFile() };
}

const dueCount = () => { try { const t = today(); return readCards().cards.filter((c) => c.due <= t).length; } catch { return 0; } };

module.exports = { configure, calculate, convertCurrency, addCard, dueCards, gradeCard, cardStats, dueCount, schedule };
