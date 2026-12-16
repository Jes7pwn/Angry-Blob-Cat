// player.js
// ------------------------------------------------------------
// The little YouTube Music player bar, used in BOTH the full chat
// window and the floating cat's mini chat.
//
//   [cover] Song title          ⏮  ⏯  ⏭  🎵
//           Artist
//
// It doesn't play anything itself: it shows what the hidden music
// window (src/music.js) is playing, and its buttons press that
// window's buttons.  🎵 shows the music window (sign in, browse).
// ------------------------------------------------------------

window.createPlayer = function createPlayer(el) {
  el.classList.add('player');
  el.innerHTML = `
    <img class="art" alt="" hidden />
    <div class="info"><div class="title"></div><div class="artist"></div><div class="warn" hidden></div></div>
    <button type="button" data-do="previous" title="Previous song">⏮</button>
    <button type="button" data-do="toggle" class="playpause" title="Play / pause">⏯</button>
    <button type="button" data-do="next" title="Next song">⏭</button>
    <button type="button" data-do="show" title="Open YouTube Music">🎵</button>`;

  el.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      if (b.dataset.do === 'show') window.assistant.musicShow();
      else window.assistant.musicControl(b.dataset.do);
    });
  });

  // If a cover picture can't load, just hide it.
  el.querySelector('.art').addEventListener('error', (e) => { e.target.hidden = true; });

  function show(st) {
    // Hide the whole bar until something has been played.
    el.hidden = !st || !st.title;
    if (el.hidden) return;
    el.querySelector('.title').textContent = st.title;
    el.querySelector('.artist').textContent = st.artist || '';
    el.title = `${st.title}${st.artist ? ' · ' + st.artist : ''}`;
    el.querySelector('.playpause').textContent = st.playing ? '⏸' : '▶';
    const art = el.querySelector('.art');
    art.hidden = !st.art;
    if (st.art && art.src !== st.art) art.src = st.art;
    el.classList.toggle('playing', !!st.playing);
    // ⚠ Not signed in / ad playing: say so under the song (hover for the fix).
    const warn = el.querySelector('.warn');
    const a = st.account || {};
    warn.hidden = !st.accountNote;
    warn.textContent = a.signedIn === false ? '⚠ Not signed in (ads)' : a.ad ? '⚠ Ad: not a Premium account' : '⚠ Not Premium';
    warn.title = st.accountNote || '';
  }

  window.assistant.onMusicState(show);
  window.assistant.musicState().then(show);
  return { show };
};
