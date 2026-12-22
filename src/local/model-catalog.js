// model-catalog.js
// ------------------------------------------------------------
// 📚 Models the cat suggests in Settings → 🦙 Models → "Get more models".
// Each one is a llama.cpp download name: "user/repo:quant". llama-server
// fetches it from Hugging Face by itself (and the mmproj "eyes" if it can see).
//
//   job     what it's good at in this app
//   ───────  ─────────────────────────────────────────────────────────
//   chat    the main model (drop-down at the top)
//   quick   small and fast: short everyday messages (Routing → Quick model)
//   vision  can look at pictures (👀)
//   embed   🧠 memory search only (can't chat)
//
// Sizes are the download in GB. "fits" = fits a 24 GB graphics card with room
// for chat. A model bigger than your card still works: llama.cpp puts the rest
// in RAM, it's just slower.
// Checked on Hugging Face 2026-12-21 (Qwen4-35B-A3B is still the only Qwen4 you can download). Unsloth "UD" quants = their Dynamic quants.
// ------------------------------------------------------------

const CATALOG = [
  // ---------- 💬 Chat (main model) ----------
  { id: 'unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_XL', job: 'chat', name: 'Qwen3.8 27B', gb: 17.7, sees: true, fits: true,
    note: 'Smartest model that fits all on the card. Dense, steady speed.' },
  { id: 'unsloth/Qwen3.6-35B-A3B-GGUF:UD-Q4_K_XL', job: 'chat', name: 'Qwen3.6 35B-A3B', gb: 22.4, sees: true, fits: true,
    note: 'Very fast (only 3B active at a time). Good at tools. Tight fit on 24 GB.' },
  { id: 'unsloth/gemma-4-26B-A4B-it-GGUF:UD-Q4_K_XL', job: 'chat', name: 'Gemma 4 26B-A4B', gb: 17.0, sees: true, fits: true,
    note: 'Fast, friendly writing, built-in function calling.' },
  { id: 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS', job: 'chat', name: 'Qwen4 35B-A3B', gb: 32.0, sees: true, fits: false,
    note: 'Newest Qwen, best at tools. Bigger than 24 GB, so part runs in RAM. Has a built-in speed-up (see ⚡ Speed-up). Needs a recent llama.cpp.' },

  // ---------- ⚡ Quick (short messages) ----------
  { id: 'unsloth/Qwen3.5-4B-GGUF:UD-Q4_K_XL', job: 'quick', name: 'Qwen3.5 4B', gb: 2.9, sees: true, fits: true,
    note: 'Tiny and very fast. Can see pictures too.' },
  { id: 'unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL', job: 'quick', name: 'Qwen3.5 9B', gb: 6.0, sees: true, fits: true,
    note: 'Best small model for tools. Also a good backup or vision model.' },
  { id: 'unsloth/gpt-oss-20b-GGUF:Q4_K_M', job: 'quick', name: 'gpt-oss 20B', gb: 11.6, sees: false, fits: true,
    note: 'The same model you had in Ollama (gpt-oss:20b). Can\'t see pictures.' },

  // ---------- 👀 Vision ----------
  // (Every chat model above can see. These are small ones for when the chat model can't, like gpt-oss.)
  { id: 'unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL', job: 'vision', name: 'Qwen3.5 9B', gb: 6.0, sees: true, fits: true,
    note: 'Replaces qwen3-vl:8b from Ollama.' },

  // ---------- 🧠 Memory search ----------
  { id: 'unsloth/embeddinggemma-2-GGUF:Q8_0', job: 'embed', name: 'EmbeddingGemma 2', gb: 0.31, sees: false, fits: true,
    note: 'Default. Newer, longer notes (8K tokens).' },
  { id: 'ggml-org/embeddinggemma-300M-GGUF:Q8_0', job: 'embed', name: 'EmbeddingGemma 300M', gb: 0.33, sees: false, fits: true,
    note: 'The same model Ollama\'s "embeddinggemma" was.' }
];

// The memory-search model the app sets up by itself (llama-presets.ini, name "embeddinggemma").
const DEFAULT_EMBED = 'unsloth/embeddinggemma-2-GGUF:Q8_0';
const EMBED_ALIAS = 'embeddinggemma';

// 🔁 Old Ollama names ─► the llama.cpp download that replaces them.
const OLLAMA_TWINS = {
  'gpt-oss:20b': 'unsloth/gpt-oss-20b-GGUF:Q4_K_M',
  'qwen3-vl:8b': 'unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL',
  'qwen3:4b': 'unsloth/Qwen3.5-4B-GGUF:UD-Q4_K_XL',
  'qwen3:8b': 'unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL',
  embeddinggemma: DEFAULT_EMBED
};
function twinOf(ollamaName) {
  const n = String(ollamaName || '').replace(/^ollama:/, '').replace(/:latest$/, '');
  return OLLAMA_TWINS[n] || '';
}

// "unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL" ─► https://huggingface.co/unsloth/Qwen3.5-9B-GGUF
const pageOf = (id) => `https://huggingface.co/${String(id).split(':')[0]}`;
// A download name looks like "user/repo" or "user/repo:quant".
const isRepoId = (id) => /^[\w.-]+\/[\w.-]+(:[\w.-]+)?$/.test(String(id || '').trim());

module.exports = { CATALOG, DEFAULT_EMBED, EMBED_ALIAS, OLLAMA_TWINS, twinOf, pageOf, isRepoId };
