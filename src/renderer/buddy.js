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

// Put a buddy into `container`. `image` is an optional data URL of your own picture.
// Returns an object with setState('idle' | 'thinking' | 'talking').
function createBuddy(container, image) {
  container.classList.add('buddy', 'idle');
  if (image) {
    const img = document.createElement('img');
    img.src = image;
    img.alt = 'Angry Blob Cat';
    img.className = 'buddy-img';
    container.replaceChildren(img);
  } else {
    container.innerHTML = BUDDY_SVG; // our own fixed SVG, safe to insert
  }
  return {
    setState(state) {
      container.classList.remove('idle', 'thinking', 'talking');
      container.classList.add(state);
    }
  };
}

window.createBuddy = createBuddy;
