// buddy.js
// ------------------------------------------------------------
// The buddy avatar. Used in TWO places:
//   1. the top of the chat window
//   2. the small floating buddy when you minimize
//
// The buddy has "states" that change how it moves:
//   idle     -> gently bobs and blinks
//   thinking -> eyes look up, dots float above
//   talking  -> mouth opens and closes
//
// It's a placeholder drawn with SVG (shapes written as code).
// To use your own picture or GIF instead: ⚙ Settings -> "Choose avatar image".
// ------------------------------------------------------------

// The default buddy: a round purple blob. Each part has a class so CSS can animate it.
const BUDDY_SVG = `
<svg viewBox="0 -10 120 130" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <g class="dots">
    <circle cx="78" cy="14" r="4"/><circle cx="90" cy="8" r="4"/><circle cx="102" cy="4" r="4"/>
  </g>
  <g class="body">
    <ellipse class="shadow" cx="60" cy="112" rx="30" ry="5"/>
    <path class="blob" d="M60 20 C92 20 104 46 104 72 C104 98 86 106 60 106 C34 106 16 98 16 72 C16 46 28 20 60 20 Z"/>
    <ellipse class="cheek" cx="36" cy="78" rx="7" ry="4"/>
    <ellipse class="cheek" cx="84" cy="78" rx="7" ry="4"/>
    <g class="eyes">
      <ellipse class="eye" cx="45" cy="62" rx="6" ry="8"/>
      <ellipse class="eye" cx="75" cy="62" rx="6" ry="8"/>
    </g>
    <ellipse class="mouth" cx="60" cy="84" rx="8" ry="3"/>
  </g>
</svg>`;

// Put a buddy into `container`. `image` is an optional data URL of your own picture.
// Returns an object with setState('idle' | 'thinking' | 'talking').
function createBuddy(container, image) {
  container.classList.add('buddy', 'idle');
  if (image) {
    const img = document.createElement('img');
    img.src = image;
    img.alt = 'Assistant buddy';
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
