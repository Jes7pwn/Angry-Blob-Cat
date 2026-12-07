// buddy.js
// ------------------------------------------------------------
// Angry Blob Cat: the buddy avatar. Used in TWO places:
//   1. the top of the chat window
//   2. the small floating buddy when you minimize
//
// Chibi style = big head, big shiny eyes, tiny features.
//
//        /\        /\        <- cat ears (twitch now and then)
//       /  \______/  \
//      |   \\    //   |      <- grumpy little eyebrows
//      |   (O)  (O)   |      <- big shiny eyes (blink)
//      |  ~~   w   ~~ |      <- blush, cat mouth, whiskers
//       \____________/
//
// States (set by what the assistant is doing):
//   idle     -> bobs, blinks, ears twitch
//   thinking -> eyes look up, dots float above
//   talking  -> mouth opens and closes
//
// Colors come from the theme (⚙ Settings -> Theme), through CSS variables
// like --buddy-body. To use your own picture or GIF: Settings -> Theme ->
// "Choose avatar image".
// ------------------------------------------------------------

const BUDDY_SVG = `
<svg viewBox="0 -6 140 136" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <g class="dots">
    <circle cx="104" cy="8" r="4"/><circle cx="116" cy="2" r="4"/><circle cx="128" cy="-2" r="4"/>
  </g>
  <g class="body">
    <ellipse class="shadow" cx="70" cy="124" rx="40" ry="5"/>

    <!-- ears: outer triangle + pink inside -->
    <g class="ear ear-left">
      <path class="ear-outer" d="M22 52 L26 10 L58 34 Z"/>
      <path class="ear-inner" d="M29 44 L31 20 L50 35 Z"/>
    </g>
    <g class="ear ear-right">
      <path class="ear-outer" d="M118 52 L114 10 L82 34 Z"/>
      <path class="ear-inner" d="M111 44 L109 20 L90 35 Z"/>
    </g>

    <!-- the squishy blob body (wide and short = chibi) -->
    <path class="blob" d="M70 28 C112 28 128 56 128 82 C128 110 106 120 70 120 C34 120 12 110 12 82 C12 56 28 28 70 28 Z"/>

    <!-- grumpy brows -->
    <g class="brows">
      <path class="brow" d="M38 56 L58 63"/>
      <path class="brow" d="M102 56 L82 63"/>
    </g>

    <!-- big chibi eyes with shine -->
    <g class="eyes">
      <ellipse class="eye" cx="49" cy="76" rx="10" ry="12"/>
      <ellipse class="eye" cx="91" cy="76" rx="10" ry="12"/>
      <circle class="shine" cx="53" cy="71" r="3.5"/>
      <circle class="shine" cx="95" cy="71" r="3.5"/>
      <circle class="shine" cx="46" cy="81" r="1.6"/>
      <circle class="shine" cx="88" cy="81" r="1.6"/>
    </g>

    <ellipse class="cheek" cx="30" cy="94" rx="9" ry="5"/>
    <ellipse class="cheek" cx="110" cy="94" rx="9" ry="5"/>

    <!-- whiskers -->
    <g class="whiskers">
      <path d="M22 88 L4 84"/><path d="M22 94 L4 96"/>
      <path d="M118 88 L136 84"/><path d="M118 94 L136 96"/>
    </g>

    <!-- cat mouth ("w" shape) and an open mouth used while talking -->
    <path class="mouth-w" d="M62 94 Q66 100 70 94 Q74 100 78 94"/>
    <ellipse class="mouth-open" cx="70" cy="98" rx="6" ry="5"/>
  </g>
</svg>`;

// Stinky Blob Skunk: round ears, a white stripe down its head, white
// rings around its eyes (so they show on a dark body), and a huge fluffy
// striped tail that sways behind it.
//
//                   ___
//     o    o       /   \    <- fluffy tail (sways)
//    ( |stripe| ) / /|\ |
//    ( (O)  (O) )/ / | /
//    (    v     )___/
//
const SKUNK_SVG = `
<svg viewBox="0 -6 140 136" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <g class="dots">
    <circle cx="20" cy="8" r="4"/><circle cx="10" cy="2" r="4"/><circle cx="0" cy="-2" r="4"/>
  </g>
  <g class="body">
    <ellipse class="shadow" cx="66" cy="124" rx="44" ry="5"/>

    <!-- big fluffy tail, behind the body -->
    <g class="tail">
      <path class="tail-outer" d="M92 112 C124 112 140 88 138 58 C136 28 116 6 96 10 C82 13 80 28 90 36 C104 44 112 58 108 76 C104 94 92 102 84 108 Z"/>
      <path class="tail-stripe" d="M100 100 C120 96 130 76 128 56 C126 34 112 18 99 19 C110 30 118 46 117 64 C116 82 108 94 100 100 Z"/>
    </g>

    <!-- round ears -->
    <g class="ear ear-left">
      <circle class="ear-outer" cx="34" cy="38" r="11"/>
      <circle class="ear-inner" cx="34" cy="38" r="5.5"/>
    </g>
    <g class="ear ear-right">
      <circle class="ear-outer" cx="94" cy="38" r="11"/>
      <circle class="ear-inner" cx="94" cy="38" r="5.5"/>
    </g>

    <path class="blob" d="M64 30 C100 30 116 56 116 82 C116 108 98 120 64 120 C30 120 12 108 12 82 C12 56 28 30 64 30 Z"/>

    <!-- white stripe from the top of the head down between the eyes -->
    <path class="stripe" d="M56 31 Q64 26 72 31 L68 66 Q64 70 60 66 Z"/>

    <!-- soft, sleepy-smug brows -->
    <g class="brows">
      <path class="brow" d="M34 58 Q42 54 50 58"/>
      <path class="brow" d="M78 58 Q86 54 94 58"/>
    </g>

    <!-- eye rings make the eyes pop on a dark body -->
    <ellipse class="eye-ring" cx="43" cy="76" rx="13" ry="15"/>
    <ellipse class="eye-ring" cx="85" cy="76" rx="13" ry="15"/>
    <g class="eyes">
      <ellipse class="eye" cx="43" cy="77" rx="9.5" ry="11.5"/>
      <ellipse class="eye" cx="85" cy="77" rx="9.5" ry="11.5"/>
      <circle class="shine" cx="47" cy="72" r="3.5"/>
      <circle class="shine" cx="89" cy="72" r="3.5"/>
      <circle class="shine" cx="40" cy="82" r="1.6"/>
      <circle class="shine" cx="82" cy="82" r="1.6"/>
    </g>

    <ellipse class="cheek" cx="24" cy="96" rx="8" ry="5"/>
    <ellipse class="cheek" cx="104" cy="96" rx="8" ry="5"/>

    <!-- little pink nose and a smug smile -->
    <ellipse class="nose" cx="64" cy="92" rx="4" ry="3"/>
    <path class="mouth-w" d="M57 98 Q64 104 71 98"/>
    <ellipse class="mouth-open" cx="64" cy="101" rx="6" ry="5"/>
  </g>
</svg>`;

// All the characters you can pick in Settings -> Theme.
// To add your own animal: draw an SVG that uses the same class names
// (blob, ear, eyes, eye, mouth-w, mouth-open, dots...) so the
// animations and theme colors work, then add it here.
const CHARACTERS = {
  cat: {
    name: 'Angry Blob Cat',
    svg: BUDDY_SVG,
    greeting: 'Hmph. What do you need?',
    persona: 'a grumpy-but-lovable chibi cat blob. Add a little cat attitude ("hmph", "mrrp") now and then.'
  },
  skunk: {
    name: 'Stinky Blob Skunk',
    svg: SKUNK_SVG,
    greeting: 'Sniff sniff. Smells like a task!',
    persona: 'a smug, laid-back chibi skunk blob who jokes about being "a little stinky" and fluffs its tail when proud. Keep the jokes light.'
  }
};

// Put a buddy into `container`. `image` is an optional data URL of your own picture.
// Returns an object with setState('idle' | 'thinking' | 'talking').
function createBuddy(container, image, character = 'cat') {
  const ch = CHARACTERS[character] || CHARACTERS.cat;
  container.classList.remove(...Object.keys(CHARACTERS));
  container.classList.add('buddy', 'idle', character);
  if (image) {
    const img = document.createElement('img');
    img.src = image;
    img.alt = ch.name;
    img.className = 'buddy-img';
    container.replaceChildren(img);
  } else {
    container.innerHTML = ch.svg; // our own fixed SVG, safe to insert
  }
  return {
    setState(state) {
      container.classList.remove('idle', 'thinking', 'talking');
      container.classList.add(state);
    }
  };
}

window.createBuddy = createBuddy;
window.CHARACTERS = CHARACTERS;
