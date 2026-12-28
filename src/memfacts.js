// memfacts.js
// ------------------------------------------------------------
// 🧠 Reads the one-line facts in Memories.md, to answer three questions:
//
//   sameFact(a, b)     is this the same fact again?        ─► don't save it twice
//   conflicts(lines)   do some facts disagree?             ─► keep them all, but say so
//   aboutCat(fact, me) is this about the cat, not the user? ─► it belongs in Soul.md
//
// Two kinds of disagreement are noticed:
//
//   yes / no       "Sam likes tea"      ✗  "Sam does not like tea"
//   one answer     "Sam lives in Rome"  ✗  "Sam lives in Oslo"
//
// It is plain word rules, not AI: quick, the same every time, and it can miss a
// disagreement written in unusual words. It never changes or deletes anything.
// ------------------------------------------------------------

// "- 2026-12-08 · David likes lofi." ─► "David likes lofi"
function bare(line) {
  return String(line || '').replace(/[‘’]/g, '\'').replace(/^\s*-\s+/, '').replace(/^\d{4}-\d{2}-\d{2}\s*·\s*/, '')
    .replace(/\s+/g, ' ').trim().replace(/[.!\s]+$/, '');
}
const sameFact = (a, b) => bare(a).toLowerCase() === bare(b).toLowerCase();

const NEGATION = /\b(?:(?:does|do|did) not|(?:is|are|was|has|have|can|will) not|cannot|no longer|not|never)\b/g;
// The helper verb goes away with its "not" (does not like ─► like); "is" and friends stay (is not tall ─► is tall).
const dropNot = (m) => (/^(is|are|was|has|have|can|will) /.test(m) ? m.split(' ')[0] : m === 'cannot' ? 'can' : ' ');

// One fact ─► { key: the words without yes/no, no: true when it says "not", slot, value }
function parse(line, userNames = []) {
  const fact = bare(line);
  if (!fact || fact.startsWith('🖼️')) return null; // kept pictures are not facts
  let t = fact.toLowerCase().replace(/[,;:"“”()]/g, ' ')
    .replace(/\bcan't\b/g, 'cannot').replace(/\bwon't\b/g, 'will not').replace(/n't\b/g, ' not')
    .replace(/\b(?:cannot stand|hates?|dislikes?)\b/g, 'not like').replace(/\b(?:loves?|enjoys?)\b/g, 'like')
    .replace(/\b(?:any ?more|really|also)\b/g, ' ')
    .replace(/^(?:the )?user\b|^(?:i|my)\b/, 'user').replace(/'s\b/g, '');
  let count = 0;
  t = t.replace(NEGATION, (m) => { count++; return dropNot(m); }).replace(/\s+/g, ' ').trim();
  // "The user's name is Sam" is known? Then "Sam likes tea" and "The user likes tea" are about the same person.
  for (const n of userNames) if (t === n || t.startsWith(`${n} `)) { t = `user${t.slice(n.length)}`; break; }
  const key = t.split(' ').map((w) => (w === 'has' ? 'have' : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)).join(' ');
  const no = count % 2 === 1;
  return { line, key, no, ...(no ? {} : oneAnswer(t)) };
}

// Things a person has only one of, so two different answers disagree.
const ONE_ANSWER = [
  [/^(.+?) (?:name is|is named) (.+)$/, 'name'],
  [/^(.+?) lives? (?:in|at) (.+)$/, 'home'],
  [/^(.+?) works? (?:at|for) (.+)$/, 'work'],
  [/^(.+?) (?:birthday is|was born)(?: on| in)? (.+)$/, 'birthday'],
  [/^(.+?) is (\d{1,3})(?: years old)?$/, 'age'],
  [/^(.+? favou?rite .+?) is (.+)$/, 'favorite'],
  [/^(.+? (?:time ?zone|job|hometown|address|phone number|e-?mail(?: address)?)) is (.+)$/, 'detail']
];
function oneAnswer(t) {
  for (const [re, kind] of ONE_ANSWER) {
    const m = t.match(re);
    if (m) return { slot: `${kind}|${m[1].replace('favourite', 'favorite')}`, value: m[2] };
  }
  return {};
}
// "Rome" and "Rome since 2020" agree; "Rome" and "Oslo" don't.
function differ(a, b) {
  const [x, y] = [a, b].map((v) => v.split(' '));
  return !x.every((w) => y.includes(w)) && !y.every((w) => x.includes(w));
}

// Groups of lines that disagree: [[line, line], …], in the order of the file.
function conflicts(lines) {
  const names = lines.map((l) => bare(l).match(/^(?:(?:the )?user's|my) name is (\S+)$/i)?.[1].toLowerCase()).filter(Boolean);
  const facts = lines.map((l) => parse(l, names)).filter(Boolean);
  const groups = new Map();
  const add = (k, f) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); };
  for (const f of facts) {
    add(`yes/no|${f.key}`, f);
    if (f.slot) add(f.slot, f);
  }
  const out = [];
  for (const [k, g] of groups) {
    const clash = k.startsWith('yes/no|')
      ? g.some((f) => f.no) && g.some((f) => !f.no)
      : g.some((f, i) => g.slice(i + 1).some((x) => differ(f.value, x.value)));
    if (clash) out.push(g.map((f) => f.line));
  }
  return out;
}

// ---------- Is this fact about the cat? ----------
// me = the cat's name from Soul.md. Returns 'name' (it gives the USER the cat's name),
// 'cat' (it is about the cat itself) or ''.
//   "The user is called Neko"        ─► 'name'
//   "Neko is grumpy"                 ─► 'cat'
//   "Sam's dog's name is Neko"       ─► ''      (another Neko: fine)
function aboutCat(fact, me) {
  if (!me) return '';
  const t = bare(fact);
  const cat = me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const end = '(?![\\w-])';
  const m = t.match(new RegExp(`^(.*?)(?:'s)?\\s*\\b(?:name\\s+is|(?:is|am)\\s+(?:called|named|known\\s+as)|goes\\s+by|\\w+\\s+to\\s+be\\s+called)\\s+(?:the\\s+name\\s+)?${cat}${end}`, 'i'));
  // The user = "the user", "my", "his", or one word such as a person's name.
  if (m && /^(?:the user|[^\s']*)$/i.test(m[1].trim())) return 'name';
  if (new RegExp(`^${cat}(?:'s\\s|\\s+(?:is|was|has|can|will|should|[a-z]+s)${end})`, 'i').test(t)) return 'cat';
  return '';
}

module.exports = { bare, sameFact, conflicts, aboutCat };
