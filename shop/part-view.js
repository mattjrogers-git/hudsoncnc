// The 3D side of the part picture: the Flat / 3D switch, Play the cut, full screen, and loading the 3D code the first time it's wanted.
// The page hands it a job whenever the part changes, and it draws again only when something you can see is different.
//   const view = partView({ board, reduced, onPick, count })
//   view.set(null)                                    nothing to show
//   view.set({ key, part, build(solid), look, bits, marks(solid, model), labels, aria }, { fresh })
//     key: changes when the 3D part would look different. part: changes with the drawing itself, so the view goes back to the start.
//     fresh: a drawing was just opened, so lift it off the page into 3D.
const ICON = {
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>', pause: '<path d="M8 5v14M16 5v14"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  big: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', small: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>', home: '<path d="M4 12a8 8 0 108-8 8 8 0 00-6 2.7L4 9M4 4v5h5"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
const DOING = { pocket: 'Cutting pockets', vcarve: 'V-carving', engrave: 'Engraving', bevel: 'Cutting the bevel', hole: 'Cutting holes', outline: 'Cutting the outline', done: 'Done' };

export function partView({ board, reduced = false, onPick = null, count = () => {} }) {
  board.insertAdjacentHTML('beforeend', `<div class="v3-host" hidden></div>
    <div class="v3-switch" role="group" aria-label="How to show your part" hidden><button type="button" data-v="flat" aria-pressed="true">Flat</button><button type="button" data-v="3d" aria-pressed="false">3D</button></div>
    <p class="v3-hint" hidden></p>
    <div class="v3-bar" hidden>
      <button type="button" class="v3-play">${icon('play')}<span>Play the cut</span></button>
      <span class="v3-now" hidden></span><input type="range" class="v3-seek" min="0" max="1000" value="0" aria-label="Where the cut is" hidden>
      <button type="button" class="v3-ico v3-end" aria-label="Back to the finished part" title="Back to the finished part" hidden>${icon('close')}</button>
      <span class="v3-gap"></span>
      <button type="button" class="v3-ico v3-home" aria-label="Reset the view" title="Reset the view">${icon('home')}</button>
      <button type="button" class="v3-ico v3-big" aria-label="Full screen" title="Full screen">${icon('big')}</button>
    </div>`);
  const q = (s) => board.querySelector(s), host = q('.v3-host'), sw = q('.v3-switch'), bar = q('.v3-bar'), hint = q('.v3-hint'), play = q('.v3-play'), now = q('.v3-now'), seek = q('.v3-seek'), end = q('.v3-end');
  let want = false, chose = false, job = null, viewer = null, solid = null, loading = null, drawn = '', part = '', model = null, broken = false, lift = false, spun = false, big = false, queued = 0;

  const on = () => want && !!job && !broken && job.key !== big3d;
  let big3d = null;       // the key of a part that is too detailed to draw in 3D
  function load() {
    return (loading ||= Promise.all([import('./viewer3d.js'), import('./solid.js')]).then(([v, s]) => {
      solid = s;
      viewer = v.createViewer(host, { reduced, onPick, onPlay: playing, room: { top: 48, bottom: 56 } }); viewer.lookOf = v.lookOf;
      viewer.el.addEventListener('pointerdown', () => { spun = true; hint.hidden = true; });
      viewer.el.addEventListener('keydown', () => { spun = true; hint.hidden = true; });
      if (big) viewer.big(true);
    }).catch((e) => { console.warn('3D view:', e); broken = true; say('This browser can’t show the 3D view, so here’s the flat drawing.'); refresh(); }));
  }
  let sayT = 0;
  function say(text, ms = 6000) { hint.textContent = text; hint.hidden = !text; clearTimeout(sayT); if (ms) sayT = setTimeout(() => { hint.hidden = true; }, ms); }
  function refresh() {
    const show = on(), ready = show && viewer && drawn === job.key;
    sw.hidden = !job || broken;
    board.classList.toggle('is-3d', !!ready);
    host.hidden = !show; host.style.visibility = ready ? '' : 'hidden'; bar.hidden = !ready;
    sw.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.v === '3d') === show)));
    if (!show && big) setBig(false);
    if (show && !ready && !queued) { queued = 1; Promise.resolve(load()).then(() => requestAnimationFrame(() => { queued = 0; draw(); })); }
  }
  function draw() {
    if (!on() || !viewer) return refresh();
    if (drawn !== job.key) {
      host.hidden = false; host.style.visibility = '';
      try {
        model = job.build(solid);
        if (!model) { big3d = job.key; say('This drawing has too much detail for the 3D view. The flat picture and the price are right.'); return refresh(); }
        const same = part === job.part, v = { ...viewer.view };
        viewer.paths(job.bits); viewer.show(model, viewer.lookOf(...job.look), { lift });
        if (same && !lift) { Object.assign(viewer.view, v); viewer.draw(); }
      } catch (e) { console.warn('3D view:', e); big3d = job.key; say('We couldn’t draw this one in 3D. The flat picture and the price are right.'); return refresh(); }
      drawn = job.key; part = job.part; lift = false;
      if (!spun) say(matchMedia('(pointer: coarse)').matches ? 'Drag sideways to spin. Pinch to zoom.' : 'Drag to spin. Double-click to zoom in.', 7000);
    }
    const m = job.marks(solid, model); viewer.mark(m.sel, m.warn); viewer.labels(job.labels || []); viewer.label(job.aria);
    refresh();
  }

  // ---------- Play the cut ----------
  let dragging = false;
  function playing(s) {
    board.classList.toggle('is-cutting', s.on);
    for (const e of [now, seek, end]) e.hidden = !s.on;
    q('.v3-home').hidden = s.on;
    play.innerHTML = s.on ? icon(s.playing ? 'pause' : 'play') : `${icon('play')}<span>${s.done ? 'Play it again' : 'Play the cut'}</span>`;
    play.classList.toggle('v3-ico', s.on); play.setAttribute('aria-label', s.on ? (s.playing ? 'Pause' : 'Play') : s.done ? 'Play it again' : 'Play the cut');
    if (s.on) { const t = DOING[s.kind] || ''; if (now.textContent !== t) now.textContent = t; if (!dragging) seek.value = Math.round(s.at * 1000); }
  }
  play.addEventListener('click', () => { if (!viewer) return; hint.hidden = true; if (viewer.playing) viewer.pause(); else { count('played the cut'); viewer.play(); } });
  seek.addEventListener('pointerdown', () => { dragging = true; }); addEventListener('pointerup', () => { dragging = false; });
  seek.addEventListener('input', () => viewer && viewer.seek(seek.value / 1000));
  end.addEventListener('click', () => { viewer.stop(); play.focus(); });
  q('.v3-home').addEventListener('click', () => viewer && viewer.reset());

  // ---------- full screen ----------
  // The board goes to the browser's top layer, above the header, and back to its place after.
  function setBig(v) {
    if (big === v) return; big = v;
    if (v) { board.setAttribute('popover', 'manual'); board.classList.add('is-big'); try { board.showPopover(); } catch { /* older browsers: the class alone covers the page */ } } else { board.classList.remove('is-big'); try { board.hidePopover(); } catch { /* not open */ } board.removeAttribute('popover'); }
    document.documentElement.classList.toggle('v3-lock', v);
    const b = q('.v3-big'); b.innerHTML = icon(v ? 'small' : 'big'); b.title = v ? 'Close full screen' : 'Full screen'; b.setAttribute('aria-label', b.title);
    if (viewer) viewer.big(v);
  }
  q('.v3-big').addEventListener('click', () => setBig(!big));
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && big) { setBig(false); q('.v3-big').focus(); } });
  board.addEventListener('toggle', (e) => { if (e.newState === 'closed' && big && !board.matches(':popover-open')) setBig(false); });

  sw.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; chose = true; want = b.dataset.v === '3d'; if (want) { count('3D view'); lift = drawn !== (job && job.key); } else if (viewer) viewer.stop(); refresh(); if (on() && viewer) draw(); });

  return {
    set(next, { fresh = false } = {}) {
      job = next;
      if (fresh && job) { if (!chose) want = true; lift = true; drawn = ''; if (want) hint.hidden = true; }
      if (!job && viewer) viewer.stop();
      if (on() && viewer && !queued) draw(); else refresh();
    },
    get viewer() { return viewer; },
  };
}
