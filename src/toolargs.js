// toolargs.js
// ------------------------------------------------------------
// 🧾 Check a tool's inputs before anything happens.
//
// Every tool says which inputs it takes ("parameters" in tools.js). The model fills them in, and
// sometimes gets it wrong: broken JSON, a missing input, "loud" where a number belongs.
//
//   model's inputs ─► readable? ─► nothing missing? ─► right types? ─► tool (and its Yes/No)
//                        │ no          │ no               │ no
//                        └─────────────┴──────────────────┴─► "Error: …" back to the model,
//                                                             which fixes it and tries again
//
// Harmless slips are repaired instead: "5" → 5, "true" → true, 12 → "12", "Song" → "song".
// Only the top level is checked. An outside (MCP) tool's server checks its own finer rules.
// ------------------------------------------------------------

const show = (v) => { const t = JSON.stringify(v) ?? String(v); return t.length > 60 ? `${t.slice(0, 57)}…` : t; };
const TYPE_NAMES = { string: 'text', number: 'a number', integer: 'a whole number', boolean: 'true or false', array: 'a list', object: 'an object' };

// One value → { ok, value } for one JSON Schema type.
function toType(type, v) {
  const no = { ok: false };
  switch (type) {
    case 'string':
      if (typeof v === 'string') return { ok: true, value: v };
      return ['number', 'boolean'].includes(typeof v) ? { ok: true, value: String(v) } : no;
    case 'number':
    case 'integer': {
      const n = typeof v === 'string' && v.trim() ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n)) return no;
      return { ok: true, value: type === 'integer' ? Math.round(n) : n };
    }
    case 'boolean':
      if (typeof v === 'boolean') return { ok: true, value: v };
      if (/^\s*(true|false)\s*$/i.test(String(v))) return { ok: true, value: /true/i.test(v) };
      return no;
    case 'array':
    case 'object': {
      let x = v;
      if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return no; } }
      const isIt = type === 'array' ? Array.isArray(x) : !!x && typeof x === 'object' && !Array.isArray(x);
      return isIt ? { ok: true, value: x } : no;
    }
    case 'null': return v === null ? { ok: true, value: v } : no;
    default: return { ok: true, value: v }; // a type we don't know: leave it to the tool
  }
}

// schema = the tool's "parameters", args = an object or JSON text from the model.
// Returns { args } when they're fine (repaired if needed), or { error } in words the model can act on.
function check(schema, args) {
  let given = args ?? {};
  if (typeof given === 'string') {
    try { given = given.trim() ? JSON.parse(given) : {}; } catch {
      return { error: 'the inputs were not complete, valid JSON (maybe they were cut off). Send the whole tool call again, shorter if it was long.' };
    }
    given = given ?? {};
  }
  if (typeof given !== 'object' || Array.isArray(given)) return { error: `the inputs must be one JSON object, not ${show(given)}.` };

  const props = schema?.properties || {};
  const required = Array.isArray(schema?.required) ? schema.required : [];
  const out = { ...given };
  const problems = [];
  for (const [name, rule] of Object.entries(props)) {
    const v = out[name];
    if (v === undefined) continue;
    const types = [].concat(rule?.type || []);
    // null for an input means "not given", unless the tool really takes null.
    if (v === null && types.length && !types.includes('null')) { delete out[name]; continue; }
    if (types.length) {
      const exact = types.map((t) => toType(t, v)).filter((r) => r.ok);
      const hit = exact.find((r) => r.value === v) || exact[0];
      if (!hit) { problems.push(`"${name}" must be ${types.map((t) => TYPE_NAMES[t] || t).join(' or ')}, not ${show(v)}`); continue; }
      out[name] = hit.value;
    }
    if (Array.isArray(rule?.enum) && !rule.enum.includes(out[name])) {
      const same = rule.enum.find((x) => String(x).toLowerCase() === String(out[name]).trim().toLowerCase());
      if (same === undefined) problems.push(`"${name}" must be one of ${rule.enum.map(show).join(', ')}, not ${show(out[name])}`);
      else out[name] = same;
    }
  }
  const missing = required.filter((name) => out[name] === undefined || out[name] === null && ![].concat(props[name]?.type || []).includes('null'));
  if (missing.length) problems.unshift(`missing: ${missing.map((m) => `"${m}"`).join(', ')}`);
  return problems.length ? { error: `${problems.join('; ')}.` } : { args: out };
}

module.exports = { check };
