/* Hudson Valley CNC: page behaviour, end mill cursor and carvable panels. */
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = matchMedia('(pointer: fine)').matches;

  /* ---------- where this visitor came from ----------
     The first and the latest outside site, ad link, or AI tool, kept in this browser. It is sent to the shop only with an
     order, a saved quote, or a project request (worker/source.js). Links in our own emails and coming back from Stripe
     don't count. */
  (function () {
    try {
      var q = new URLSearchParams(location.search), host = '';
      try { host = document.referrer ? new URL(document.referrer).hostname.toLowerCase().replace(/^www\./, '') : ''; } catch (e) {}
      if (host === location.hostname.replace(/^www\./, '') || /(^|\.)stripe\.com$|(^|\.)hudsoncnc\.com$/.test(host)) host = '';
      if (q.get('utm_source') === 'hvcnc') return;
      var t = { at: new Date().toISOString().slice(0, 10), page: location.pathname.slice(0, 80) }, any = false;
      if (host) { t.from = host.slice(0, 80); any = true; }
      ['source', 'medium', 'campaign', 'term', 'content'].forEach(function (k) { var v = q.get('utm_' + k); if (v) { t[k] = v.slice(0, 80); any = true; } });
      ['gclid', 'gbraid', 'wbraid', 'msclkid', 'rdt_cid', 'oppref'].forEach(function (k) { var v = q.get(k); if (v && !t.click) { t.click = k; t.id = v.slice(0, 200); any = true; } });
      if (q.has('quote') && !t.source) { t.source = 'connector'; any = true; }   // the pricing connector's order link
      var s = JSON.parse(localStorage.getItem('hvcnc-source') || 'null') || {};
      if (!any && s.first) return;
      if (!s.first) s.first = t;
      if (any) s.last = t;
      localStorage.setItem('hvcnc-source', JSON.stringify(s));
    } catch (e) { /* not kept */ }
  })();

  /* ---------- menu ---------- */
  var head = document.querySelector('.head'), mb = document.getElementById('menu-btn');
  if (mb) {
    var setMenu = function (o) {
      if (o) document.documentElement.style.setProperty('--menu-top', Math.max(0, Math.round(head.getBoundingClientRect().bottom)) + 'px');
      head.classList.toggle('open', o); document.documentElement.classList.toggle('menu-open', o);
      mb.setAttribute('aria-expanded', String(o)); mb.textContent = o ? 'Close' : 'Menu';
    };
    mb.addEventListener('click', function () { setMenu(!head.classList.contains('open')); });
    document.querySelectorAll('.nav a').forEach(function (a) { a.addEventListener('click', function () { setMenu(false); if (document.activeElement) document.activeElement.blur(); }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && head.classList.contains('open')) { setMenu(false); mb.focus(); } });
    addEventListener('resize', function () { if (head.classList.contains('open')) { if (innerWidth > 1080) setMenu(false); else setMenu(true); } });
  }

  /* ---------- reveal: only things below the fold get a pre-state, so the first frame is complete ---------- */
  if (!reduce && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.remove('pre'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.rv').forEach(function (el, i) {
      var r = el.getBoundingClientRect();
      if (r.top > innerHeight * 0.95) { el.classList.add('pre'); el.style.transitionDelay = ((i % 3) * 70) + 'ms'; io.observe(el); }
    });
  }

  /* ---------- counters ---------- */
  var fmtN = function (n) { return Math.round(n).toLocaleString('en-US'); };
  if ('IntersectionObserver' in window) {
    var co = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return; co.unobserve(e.target);
        var el = e.target, to = +el.dataset.count, small = el.querySelector('small'), t0 = performance.now();
        if (reduce) return;
        (function step(now) {
          var t = Math.min(1, (now - t0) / 1400), k = 1 - Math.pow(1 - t, 4);
          el.firstChild.nodeValue = fmtN(to * k);
          if (t < 1) requestAnimationFrame(step); else el.firstChild.nodeValue = fmtN(to);
        })(t0);
        void small;
      });
    }, { threshold: 0.6 });
    document.querySelectorAll('[data-count]').forEach(function (el) { co.observe(el); });
  }

  if (!fine) { var hint = document.querySelector("[data-hint]"); if (hint) hint.textContent = "Pick a tool, then swipe sideways across the sheet to carve it."; }

  /* ---------- industry peek image ---------- */
  var peek = document.querySelector('.peek'), peekImg = peek && peek.querySelector('img');
  var px = 0, py = 0, tx = 0, ty = 0, peekOn = false;
  if (peek && fine) {
    document.querySelectorAll('[data-peek]').forEach(function (row) {
      row.addEventListener('pointerenter', function () { peekImg.src = row.dataset.peek; peek.classList.add('on'); peekOn = true; });
      row.addEventListener('pointerleave', function () { peek.classList.remove('on'); peekOn = false; });
    });
  }

  /* ---------- end mill cursor: only over a cutting area; everywhere else keeps the visitor's own cursor ---------- */
  var em = document.querySelector('.em');
  var mx = -100, my = -100, cutEl = null;
  var useMill = em && fine && !reduce;
  // links, buttons, and fields inside a cutting area keep the normal cursor too
  function overCut(t) {
    var area = useMill && t && t.closest ? t.closest('[data-carve]') : null;
    if (area && t.closest('a, button, summary, label, input, textarea, select, [contenteditable]')) area = null;
    if (area === cutEl) return;
    if (cutEl) cutEl.classList.remove('milling');
    if (area) { area.classList.add('milling'); if (area.carver) em.style.setProperty('--cut', area.carver.toolWidth().toFixed(1) + 'px'); }
    cutEl = area;
    em.classList.toggle('hide', !area);
  }
  if (fine) {
    addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') { overCut(null); return; }
      mx = tx = e.clientX; my = ty = e.clientY;
      overCut(e.target);
    }, { passive: true });
    // the page can scroll under a still mouse
    addEventListener('scroll', function () { if (useMill && mx >= 0) overCut(document.elementFromPoint(mx, my)); }, { passive: true });
    root.addEventListener('pointerleave', function () { mx = my = -100; overCut(null); });
  }
  (function loop() {
    if (cutEl) em.style.transform = 'translate(' + mx + 'px,' + my + 'px)';
    if (peekOn) { px += (tx - px) * 0.18; py += (ty - py) * 0.18; peek.style.transform = 'translate(' + (px + 170) + 'px,' + (py - 40) + 'px) translate(-50%,-50%) scale(1)'; }
    requestAnimationFrame(loop);
  })();

  /* ---------- carvable panels ---------- */
  function rng(seed) { var s = seed; return function () { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
  function woodCanvas(w, h, base, grain, seed, fuzz) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var g = c.getContext('2d'), r = rng(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    // soft figure
    for (var i = 0; i < 18; i++) {
      var gx = r() * w, gy = r() * h, gr = (0.2 + r() * 0.5) * Math.max(w, h);
      var gd = g.createRadialGradient(gx, gy, 0, gx, gy, gr);
      gd.addColorStop(0, 'rgba(255,240,215,' + (0.05 + r() * 0.07) + ')'); gd.addColorStop(1, 'rgba(255,240,215,0)');
      g.fillStyle = gd; g.fillRect(0, 0, w, h);
    }
    // grain streaks
    for (var k = 0; k < h / 2.2; k++) {
      var y0 = r() * h, amp = 2 + r() * 10, f = 0.002 + r() * 0.004, ph = r() * 6.28, a = 0.03 + r() * 0.09;
      g.strokeStyle = 'rgba(' + grain + ',' + a + ')'; g.lineWidth = 0.4 + r() * 1.6; g.beginPath();
      for (var x = 0; x <= w; x += 12) { var y = y0 + Math.sin(x * f + ph) * amp + Math.sin(x * f * 4.3 + ph) * amp * 0.15; if (x) g.lineTo(x, y); else g.moveTo(x, y); }
      g.stroke();
    }
    if (fuzz) { var id = g.getImageData(0, 0, w, h), d = id.data; for (var p = 0; p < d.length; p += 4) { var n = (r() - 0.5) * fuzz; d[p] += n; d[p + 1] += n; d[p + 2] += n * 0.8; } g.putImageData(id, 0, 0); }
    return c;
  }
  var RIDGE = 'M0.00,40.00 C0.56,38.27 1.77,33.86 3.12,30.40 C4.47,26.94 5.81,22.92 7.50,20.80 C9.19,18.68 10.25,18.78 12.50,18.62 C14.75,18.46 16.85,19.77 20.00,19.93 C23.15,20.08 26.17,19.33 30.00,19.49 C33.83,19.65 37.21,20.56 41.26,20.80 C45.31,21.04 49.69,20.64 52.50,20.80 C55.31,20.96 55.48,21.20 56.88,21.67 C58.28,22.14 59.56,23.26 60.25,23.42 C60.95,23.58 60.56,23.41 60.74,22.54 C60.92,21.68 61.00,19.56 61.25,18.62 C61.50,17.68 61.56,17.78 62.12,17.31 C62.69,16.84 63.41,16.24 64.38,16.00 C65.35,15.76 66.26,15.76 67.50,16.00 C68.74,16.24 69.91,16.84 71.26,17.31 C72.61,17.78 73.65,18.07 75.00,18.62 C76.35,19.17 77.39,19.81 78.74,20.36 C80.09,20.91 81.15,21.20 82.50,21.67 C83.85,22.14 84.91,22.43 86.26,22.98 C87.61,23.53 88.65,24.10 90.00,24.73 C91.35,25.35 92.39,25.77 93.74,26.47 C95.09,27.18 96.15,27.95 97.50,28.66 C98.85,29.36 99.79,30.01 101.26,30.40 C102.72,30.79 104.16,30.76 105.62,30.84 C107.09,30.92 108.03,30.60 109.38,30.84 C110.73,31.07 111.77,31.20 113.12,32.14 C114.47,33.09 115.64,34.66 116.88,36.07 C118.12,37.49 119.44,39.29 120.00,40.00 L120,40 L0,40 Z M61.33,17.55 L61.33,9.35 L60.83,9.35 L60.83,7.55 L66.04,7.55 L66.04,9.35 L65.53,9.35 L65.53,17.55 Z';

  /* ---------- tools: the rack under the hero sheet sets the tool for every carvable panel and the cursor ---------- */
  // size: cut width in px on a 640px-wide sheet. layer: which cut map it marks.
  var TOOLS = {
    v:     { t: 'T1', name: '90° V-bit',    size: 11, layer: 'v',      rpm: '18,000 RPM', feed: '150 IPM', z: '−0.125', chip: 'fine' },
    e125:  { t: 'T2', name: '⅛″ end mill',  size: 6,  layer: 'pocket', rpm: '24,000 RPM', feed: '120 IPM', z: '−0.125', chip: 'fine' },
    e25:   { t: 'T3', name: '¼″ end mill',  size: 10, layer: 'pocket', rpm: '18,000 RPM', feed: '200 IPM', z: '−0.250', chip: 'chip' },
    e50:   { t: 'T4', name: '½″ end mill',  size: 15, layer: 'pocket', rpm: '16,000 RPM', feed: '300 IPM', z: '−0.250', chip: 'chip' },
    bowl:  { t: 'T5', name: '1″ bowl bit',  size: 38, layer: 'bowl',   rpm: '14,000 RPM', feed: '120 IPM', z: '−0.500', chip: 'big' },
    laser: { t: 'Laser', name: 'CO2 laser', size: 3.2, layer: 'burn',  rpm: '100 W · 60%', feed: '300 mm/s', z: 'focus', chip: 'smoke' }
  };
  var toolId = 'e50';
  try { var saved = localStorage.getItem('hvcnc-tool'); if (saved && TOOLS[saved]) toolId = saved; } catch (e) {}
  var carvers = [];
  var canFilter = (function () { try { var t = document.createElement('canvas').getContext('2d'); return 'filter' in t; } catch (e) { return false; } })();
  var burnPattern = null;
  function getBurnPattern(ctx, d) {
    if (burnPattern) return burnPattern;
    var p = document.createElement('canvas'); p.width = 8; p.height = Math.max(2, Math.round(2 * d));
    var g = p.getContext('2d');
    g.fillStyle = 'rgba(46,22,8,0.96)'; g.fillRect(0, 0, 8, p.height);
    g.fillStyle = 'rgba(92,48,18,0.9)'; g.fillRect(0, Math.floor(p.height / 2), 8, Math.max(1, Math.floor(p.height / 2)));
    burnPattern = ctx.createPattern(p, 'repeat');
    return burnPattern;
  }

  function Carver(el) {
    el.carver = this; this.el = el; this.kind = el.dataset.carve; this.canvas = el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.chips = []; this.dirty = true; this.last = null; this.demo = null; this.visible = true;
    this.used = { pocket: false, v: false, bowl: false, burn: false };
    this.readout = el.querySelector('[data-readout]');
    this.tag = el.querySelector('.tag');
    this.resize();
    var self = this;
    new ResizeObserver(function () { self.resize(); }).observe(el);
    el.addEventListener('pointermove', function (e) { self.move(e); }, { passive: true });
    el.addEventListener('pointerdown', function (e) { if (e.pointerType === 'touch') { self.last = null; self.move(e); } }, { passive: true });
    el.addEventListener('pointerleave', function () { self.last = null; });
    var rb = el.querySelector('[data-reset]');
    if (rb) rb.addEventListener('click', function () { self.clear(); self.startDemo(); });
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { self.visible = es[0].isIntersecting; if (self.visible && self.kind === 'sheet' && !self.demoDone) self.startDemo(); }).observe(el);
    var tick = function (now) { self.frame(now); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    carvers.push(this);
  }
  Carver.prototype.resize = function () {
    var r = this.el.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    var w = Math.max(2, Math.round(r.width)), h = Math.max(2, Math.round(r.height));
    if (w === this.w && h === this.h) return;
    var old = this.L;
    this.w = w; this.h = h; this.dpr = dpr;
    var W = Math.round(w * dpr), H = Math.round(h * dpr);
    this.canvas.width = W; this.canvas.height = H;
    var mk = function () { var c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
    this.L = { pocket: mk(), v: mk(), bowl: mk(), burn: mk() };
    this.Lc = {};
    for (var k in this.L) {
      this.Lc[k] = this.L[k].getContext('2d'); this.Lc[k].scale(dpr, dpr);
      if (old) this.Lc[k].drawImage(old[k], 0, 0, w, h);
    }
    this.t1 = mk(); this.t2 = mk();
    var seed = this.kind === 'band' ? 41 : 7;
    this.top = woodCanvas(W, H, '#ead9ba', '120,86,40', seed, 10);
    this.floor = woodCanvas(W, H, '#cdae80', '96,62,24', seed + 5, 16);
    this.unit = this.kind === 'band' ? 1.2 : Math.max(0.68, w / 640);
    this.base = 15 * this.unit; // pocket wall shading is sized for the ½″ mill so it stays put when the tool changes
    if (!old) this.layout();
    this.dirty = true;
  };
  Carver.prototype.ridgeTransform = function () {
    var w = this.w, h = this.h, s = (w * 0.78) / 120;
    // the shorter phone sheet carries the artwork higher, so the lettering clears the New sheet button
    return { s: s, x: (w - 120 * s) / 2, y: h * (h / w < 0.7 ? 0.56 : 0.66) - 40 * s };
  };
  Carver.prototype.layout = function () {
    var m = this.Lc.pocket, w = this.w, h = this.h;
    if (this.kind === 'band') {
      // pre-carved contour grooves so the band reads as a finished panel at rest
      m.save(); m.strokeStyle = '#000'; m.lineCap = 'round'; m.lineWidth = 10;
      for (var i = 0; i < 7; i++) {
        m.beginPath();
        for (var x = -20; x <= w + 20; x += 16) {
          var y = h * (0.12 + i * 0.13) + Math.sin(x * 0.006 + i * 0.9) * h * 0.05 + Math.sin(x * 0.017 + i) * h * 0.012;
          if (x < -10) m.moveTo(x, y); else m.lineTo(x, y);
        }
        m.stroke();
      }
      m.restore();
      this.used.pocket = true;
    }
  };
  Carver.prototype.clear = function () {
    for (var k in this.Lc) { this.Lc[k].clearRect(0, 0, this.w, this.h); this.used[k] = false; }
    this.chips.length = 0; this.layout(); this.dirty = true;
  };
  Carver.prototype.startDemo = function () {
    if (this.kind !== 'sheet') return;
    var T = this.ridgeTransform(), p = new Path2D(RIDGE), rows = [], step = this.base * 0.75;
    var top = T.y + 7.5 * T.s, bot = T.y + 40 * T.s;
    for (var y = top + step / 2, i = 0; y < bot; y += step, i++) rows.push({ y: y, dir: i % 2 });
    this.demo = { T: T, path: p, rows: rows, t0: performance.now(), dur: reduce ? 0 : 3600 };
    this.demoDone = true;
    if (reduce) this.runDemo(1);
  };
  Carver.prototype.runDemo = function (k) {
    var d = this.demo, m = this.Lc.pocket, T = d.T, w = this.w;
    var total = d.rows.length + 1.2, pos = k * total;
    var x0 = T.x - this.base, x1 = T.x + 120 * T.s + this.base;
    m.save(); m.translate(T.x, T.y); m.scale(T.s, T.s); m.clip(d.path); m.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    m.lineCap = 'round'; m.strokeStyle = '#000'; m.lineWidth = this.base;
    var tool = null;
    for (var i = 0; i < d.rows.length; i++) {
      var r = d.rows[i], f = Math.max(0, Math.min(1, pos - i)); if (f <= 0) break;
      var a = r.dir ? x1 : x0, b = r.dir ? x0 : x1, e = a + (b - a) * f;
      m.beginPath(); m.moveTo(a, r.y); m.lineTo(e, r.y); m.stroke();
      if (f < 1) tool = { x: e, y: r.y };
    }
    m.restore();
    this.used.pocket = true;
    // lettering, engraved after the pocket
    var lt = Math.max(0, Math.min(1, pos - d.rows.length));
    if (lt > 0) {
      m.save(); m.beginPath(); m.rect(0, 0, w * lt, this.h); m.clip();
      m.fillStyle = '#000'; m.textAlign = 'center'; m.textBaseline = 'middle';
      m.font = '600 ' + Math.round(w * 0.052) + 'px Archivo, Arial, sans-serif';
      try { m.letterSpacing = Math.round(w * 0.012) + 'px'; } catch (e) {}
      m.fillText('HUDSON VALLEY CNC', w / 2, T.y + 40 * T.s + this.h * 0.1);
      m.restore();
      if (lt < 1) tool = { x: w * lt, y: T.y + 40 * T.s + this.h * 0.1 };
    }
    this.demoTool = tool;
    if (tool && !reduce) this.spray(tool.x, tool.y, 2, 'chip');
    this.dirty = true;
  };
  Carver.prototype.toolWidth = function () { return TOOLS[toolId].size * this.unit; };
  Carver.prototype.move = function (e) {
    if (e.pointerType === 'mouse' && !fine) return;
    if (e.target.closest && e.target.closest('a, button, input, textarea, select')) { this.last = null; return; }
    var T = TOOLS[toolId];
    var r = this.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    var m = this.Lc[T.layer]; m.lineCap = 'round'; m.lineJoin = 'round'; m.strokeStyle = '#000'; m.lineWidth = this.toolWidth();
    m.beginPath(); if (this.last) m.moveTo(this.last.x, this.last.y); else m.moveTo(x - 0.01, y); m.lineTo(x, y); m.stroke();
    this.used[T.layer] = true;
    var dist = this.last ? Math.hypot(x - this.last.x, y - this.last.y) : 0;
    var n = T.chip === 'smoke' ? Math.min(4, 1 + dist * 0.12) : T.chip === 'big' ? Math.min(16, 2 + dist * 0.5) : T.chip === 'fine' ? Math.min(6, 1 + dist * 0.2) : Math.min(10, 1 + dist * 0.35);
    this.spray(x, y, n, T.chip);
    this.last = { x: x, y: y }; this.dirty = true;
    if (this.readout) this.readout.textContent = 'X ' + (x / this.w * 40).toFixed(3) + '  Y ' + ((1 - y / this.h) * 40 * this.h / this.w).toFixed(3) + '  Z ' + T.z + ' · ' + T.name + ' · ' + T.feed;
  };
  Carver.prototype.spray = function (x, y, n, kind) {
    if (reduce) return;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, s;
      if (kind === 'smoke') {
        this.chips.push({ k: 'smoke', x: x + (Math.random() - 0.5) * 4, y: y, vx: (Math.random() - 0.5) * 18, vy: -20 - Math.random() * 30, life: 0.9 + Math.random() * 0.8, max: 1.7, sz: 3 + Math.random() * 3 });
        if (Math.random() < 0.35) this.chips.push({ k: 'spark', x: x, y: y, vx: Math.cos(a) * 60, vy: Math.sin(a) * 60, life: 0.15 + Math.random() * 0.2, sz: 1 + Math.random() });
        continue;
      }
      s = kind === 'big' ? 70 + Math.random() * 220 : kind === 'fine' ? 30 + Math.random() * 110 : 40 + Math.random() * 160;
      var sz = kind === 'big' ? 2.4 + Math.random() * 4 : kind === 'fine' ? 0.8 + Math.random() * 1.4 : 1.5 + Math.random() * 2.8;
      this.chips.push({ k: 'chip', x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.5 + Math.random() * 0.7, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 20, sz: sz });
    }
    if (this.chips.length > 700) this.chips.splice(0, this.chips.length - 700);
  };
  // paint `fill` into a scratch canvas, keep it only inside `mask`, then draw it onto the sheet
  Carver.prototype.inMask = function (mask, fill, blur) {
    var c = this.ctx, W = this.canvas.width, H = this.canvas.height, t = this.t1.getContext('2d');
    t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, W, H);
    fill(t, W, H);
    t.globalCompositeOperation = 'destination-in'; t.drawImage(mask, 0, 0);
    if (blur && canFilter) { c.filter = 'blur(' + blur + 'px)'; c.drawImage(this.t1, 0, 0); c.filter = 'none'; }
    else c.drawImage(this.t1, 0, 0);
  };
  // the part of `mask` that is not covered by the mask shifted by (dx, dy): a wall in shadow or in light
  Carver.prototype.wall = function (mask, color, dx, dy, blur) {
    var c = this.ctx, W = this.canvas.width, H = this.canvas.height, t = this.t1.getContext('2d');
    t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, W, H);
    t.fillStyle = color; t.fillRect(0, 0, W, H);
    t.globalCompositeOperation = 'destination-in'; t.drawImage(mask, 0, 0);
    t.globalCompositeOperation = 'destination-out'; t.drawImage(mask, dx, dy);
    if (blur && canFilter) {
      var u = this.t2.getContext('2d');
      u.globalCompositeOperation = 'source-over'; u.clearRect(0, 0, W, H);
      u.filter = 'blur(' + blur + 'px)'; u.drawImage(this.t1, 0, 0); u.filter = 'none';
      u.globalCompositeOperation = 'destination-in'; u.drawImage(mask, 0, 0);
      c.drawImage(this.t2, 0, 0);
    } else c.drawImage(this.t1, 0, 0);
  };
  Carver.prototype.compose = function () {
    var c = this.ctx, d = this.dpr, L = this.L, U = this.used, floor = this.floor;
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over';
    c.drawImage(this.top, 0, 0);
    var b = this.base * d;
    if (U.pocket) {
      this.inMask(L.pocket, function (t) { t.drawImage(floor, 0, 0); });
      this.wall(L.pocket, 'rgba(52,32,10,0.55)', Math.max(2, b * 0.22), Math.max(2, b * 0.22));
      this.wall(L.pocket, 'rgba(255,246,228,0.6)', -Math.max(1.5, b * 0.12), -Math.max(1.5, b * 0.12));
    }
    if (U.bowl) {
      // round-bottom cove: deeper floor, soft walls
      var bw = TOOLS.bowl.size * this.unit * d;
      this.inMask(L.bowl, function (t, W, H) { t.drawImage(floor, 0, 0); t.fillStyle = 'rgba(80,46,14,0.2)'; t.fillRect(0, 0, W, H); });
      this.wall(L.bowl, 'rgba(48,28,8,0.62)', bw * 0.34, bw * 0.34, bw * 0.16);
      this.wall(L.bowl, 'rgba(255,244,222,0.55)', -bw * 0.2, -bw * 0.2, bw * 0.12);
    }
    if (U.v) {
      // V-groove: one wall in shadow, one in light, a thin floor line where they meet
      var vk = TOOLS.v.size * this.unit * d * 0.5;
      this.inMask(L.v, function (t, W, H) { t.drawImage(floor, 0, 0); t.fillStyle = 'rgba(70,40,12,0.22)'; t.fillRect(0, 0, W, H); });
      this.wall(L.v, 'rgba(66,38,12,0.5)', vk, vk);
      this.wall(L.v, 'rgba(255,246,226,0.62)', -vk, -vk);
    }
    if (U.burn) {
      var pat = getBurnPattern(c, d);
      this.inMask(L.burn, function (t, W, H) { t.fillStyle = 'rgba(120,66,24,0.42)'; t.fillRect(0, 0, W, H); }, 2.2 * d);
      this.inMask(L.burn, function (t, W, H) { t.fillStyle = pat; t.fillRect(0, 0, W, H); });
    }
  };
  Carver.prototype.frame = function (now) {
    if (!this.visible) { this.prev = now; return; }
    var dt = Math.min(0.05, ((now - (this.prev || now)) / 1000)); this.prev = now;
    if (this.demo && this.demo.dur) {
      var k = Math.min(1, (now - this.demo.t0) / this.demo.dur);
      this.runDemo(k);
      if (k >= 1) { this.demo = null; this.demoTool = null; }
    }
    if (!this.dirty && !this.chips.length) return;
    this.compose(); this.dirty = false;
    var c = this.ctx, d = this.dpr; c.setTransform(d, 0, 0, d, 0, 0);
    for (var i = this.chips.length - 1; i >= 0; i--) {
      var p = this.chips[i]; p.life -= dt;
      if (p.life <= 0) { this.chips.splice(i, 1); continue; }
      if (p.k === 'smoke') {
        p.vx *= 0.97; p.x += p.vx * dt; p.y += p.vy * dt; p.sz += dt * 14;
        var a = Math.min(1, p.life / p.max) * 0.16;
        c.fillStyle = 'rgba(70,66,62,' + a.toFixed(3) + ')'; c.beginPath(); c.arc(p.x, p.y, p.sz, 0, 7); c.fill();
        continue;
      }
      if (p.k === 'spark') {
        p.x += p.vx * dt; p.y += p.vy * dt;
        c.fillStyle = 'rgba(255,' + (120 + Math.round(Math.random() * 80)) + ',40,' + Math.min(1, p.life * 5).toFixed(2) + ')';
        c.fillRect(p.x - p.sz / 2, p.y - p.sz / 2, p.sz, p.sz);
        continue;
      }
      p.vx *= 0.9; p.vy *= 0.9; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.globalAlpha = Math.min(1, p.life * 2);
      c.fillStyle = i % 3 ? '#d9bb8a' : '#f1e3c6'; c.fillRect(-p.sz, -p.sz * 0.4, p.sz * 2, p.sz * 0.8); c.restore();
    }
    if (this.demoTool) {
      var t = this.demoTool, rr = this.base * 0.5;
      c.save(); c.translate(t.x, t.y);
      c.fillStyle = 'rgba(30,20,8,0.25)'; c.beginPath(); c.arc(3, 4, rr + 3, 0, 7); c.fill();
      c.fillStyle = '#b9c1c7'; c.beginPath(); c.arc(0, 0, rr + 1, 0, 7); c.fill();
      c.rotate(now / 30); c.strokeStyle = '#59626a'; c.lineWidth = 1.4;
      for (var q = 0; q < 3; q++) { c.rotate(Math.PI * 2 / 3); c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(rr * 0.6, rr * 0.2, rr, rr * 0.6); c.stroke(); }
      c.restore(); this.dirty = true;
    }
    if (this.chips.length) this.dirty = true;
  };
  Carver.prototype.showTool = function (changing) {
    var T = TOOLS[toolId];
    if (this.tag) {
      this.tag.classList.toggle('chg', !!changing);
      this.tag.classList.toggle('laser', toolId === 'laser' && !changing);
      this.tag.lastChild.nodeValue = changing ? 'M6 ' + T.t + ' · changing tool' : (toolId === 'laser' ? 'Laser on · ' + T.rpm : 'Spindle on · ' + T.rpm);
    }
    if (this.readout && changing) this.readout.textContent = (toolId === 'laser' ? 'Switching to laser head' : 'M6 ' + T.t + ' · loading ' + T.name);
  };
  document.querySelectorAll('[data-carve]').forEach(function (el) { new Carver(el); });

  var rackBtns = [].slice.call(document.querySelectorAll('[data-tool]'));
  var swapTimer = null;
  function setTool(id, quiet) {
    if (!TOOLS[id]) return;
    toolId = id;
    try { localStorage.setItem('hvcnc-tool', id); } catch (e) {}
    rackBtns.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tool === id)); });
    if (em) { em.dataset.tool = id; if (!quiet && !reduce) { em.classList.add('swap'); } }
    carvers.forEach(function (c) { c.last = null; c.showTool(!quiet); });
    clearTimeout(swapTimer);
    swapTimer = setTimeout(function () {
      if (em) em.classList.remove('swap');
      carvers.forEach(function (c) { c.showTool(false); });
    }, quiet || reduce ? 0 : 650);
  }
  rackBtns.forEach(function (b) { b.addEventListener('click', function () { setTool(b.dataset.tool); }); });
  // phones show fewer tools, so a saved tool that is hidden there falls back to the ½″ mill
  var savedBtn = rackBtns.filter(function (b) { return b.dataset.tool === toolId; })[0];
  if (savedBtn && getComputedStyle(savedBtn).display === 'none') toolId = 'e50';
  setTool(toolId, true);

  /* ---------- scroll-linked: drifting photo strips and process rails ---------- */
  var drifts = [].slice.call(document.querySelectorAll('[data-drift]'));
  var rails = [].slice.call(document.querySelectorAll('[data-steps]'));
  if (drifts.length || rails.length) {
    var ticking = false;
    var update = function () {
      ticking = false;
      var vh = innerHeight;
      drifts.forEach(function (el) {
        if (reduce) return;
        var r = el.parentNode.getBoundingClientRect();
        if (r.bottom < -200 || r.top > vh + 200) return;
        var over = Math.max(0, el.scrollWidth - el.parentNode.clientWidth);
        var k = Math.min(1, Math.max(0, (vh - r.top) / (vh + r.height)));
        el.style.transform = 'translate3d(' + (-over * (0.1 + k * 0.8)).toFixed(1) + 'px,0,0)';
      });
      rails.forEach(function (el) {
        var r = el.getBoundingClientRect(), line = vh * 0.62;
        var p = Math.min(1, Math.max(0, (line - r.top) / Math.max(1, r.height)));
        el.style.setProperty('--p', p.toFixed(3));
        [].forEach.call(el.children, function (li) { li.classList.toggle('on', li.getBoundingClientRect().top < line); });
      });
    };
    var onScroll = function () { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    addEventListener('load', onScroll);
    update();
  }

  /* ---------- in-page section nav: highlight the section in view ---------- */
  var jump = document.querySelector('[data-jump]');
  if (jump && 'IntersectionObserver' in window) {
    var jLinks = [].slice.call(jump.querySelectorAll('a[href^="#"]')), jVis = {}, jCur = null, jWrap = jump.querySelector('.wrap') || jump;
    var jo = new IntersectionObserver(function (es) {
      es.forEach(function (e) { jVis[e.target.id] = e.isIntersecting; });
      var cur = null;
      jLinks.forEach(function (a) { if (!cur && jVis[a.getAttribute('href').slice(1)]) cur = a; });
      if (cur === jCur) return; jCur = cur;
      jLinks.forEach(function (a) { a.classList.toggle('on', a === cur); if (a === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
      if (cur && jWrap.scrollWidth > jWrap.clientWidth) jWrap.scrollTo({ left: cur.offsetLeft - jWrap.clientWidth / 2 + cur.offsetWidth / 2, behavior: reduce ? 'auto' : 'smooth' });
    }, { rootMargin: '-30% 0px -60% 0px' });
    jLinks.forEach(function (a) { var t = document.getElementById(a.getAttribute('href').slice(1)); if (t) jo.observe(t); });
  }

  /* ---------- project filters (Work page); a #key in the address preselects one ---------- */
  var fbar = document.querySelector('[data-filters]');
  if (fbar) {
    var fItems = [].slice.call(document.querySelectorAll('[data-cat]')), fBtns = [].slice.call(fbar.querySelectorAll('button[data-f]'));
    var has = function (el, f) { return f === 'all' || (' ' + el.dataset.cat + ' ').indexOf(' ' + f + ' ') >= 0; };
    fBtns.forEach(function (b) { var s = document.createElement('sup'); s.textContent = fItems.filter(function (i) { return has(i, b.dataset.f); }).length; b.appendChild(s); });
    var applyF = function (f) {
      fBtns.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.f === f)); });
      fItems.forEach(function (i) {
        var on = has(i, f);
        if (on && i.hidden) { i.hidden = false; i.classList.remove('in'); void i.offsetWidth; i.classList.add('in'); }
        else if (!on) i.hidden = true;
      });
    };
    fBtns.forEach(function (b) { b.addEventListener('click', function () {
      applyF(b.dataset.f);
      try { history.replaceState(null, '', b.dataset.f === 'all' ? location.pathname + location.search : '#' + b.dataset.f); } catch (e) {}
    }); });
    var fromHash = function () {
      var fh = location.hash.slice(1);
      if (!fh || !fBtns.some(function (b) { return b.dataset.f === fh; })) return;
      applyF(fh);
      var fAll = document.getElementById('all');
      if (fAll) setTimeout(function () { fAll.scrollIntoView(); }, 80);
    };
    fromHash(); addEventListener('hashchange', fromHash);
  }

  /* ---------- lightbox for galleries ---------- */
  var groups = document.querySelectorAll('[data-lightbox]');
  if (groups.length && window.HTMLDialogElement) {
    var dlg = document.createElement('dialog');
    dlg.className = 'lb';
    dlg.setAttribute('aria-label', 'Photo viewer');
    dlg.innerHTML = '<figure><img alt=""><figcaption></figcaption></figure><button class="x" type="button" aria-label="Close">✕</button><button class="pv" type="button" aria-label="Previous photo">←</button><button class="nx" type="button" aria-label="Next photo">→</button>';
    document.body.appendChild(dlg);
    var lbImg = dlg.querySelector('img'), lbCap = dlg.querySelector('figcaption'), list = [], at = 0;
    var show = function (i) {
      at = (i + list.length) % list.length;
      var a = list[at], im = a.querySelector('img');
      lbImg.src = a.getAttribute('href'); lbImg.alt = im ? im.alt : '';
      lbCap.textContent = a.dataset.cap || (im ? im.alt : '');
    };
    groups.forEach(function (g) {
      var links = [].slice.call(g.querySelectorAll('a[href]'));
      links.forEach(function (a, i) {
        a.addEventListener('click', function (e) { e.preventDefault(); list = links; show(i); dlg.showModal(); });
      });
    });
    dlg.querySelector('.x').addEventListener('click', function () { dlg.close(); });
    dlg.querySelector('.pv').addEventListener('click', function () { show(at - 1); });
    dlg.querySelector('.nx').addEventListener('click', function () { show(at + 1); });
    dlg.addEventListener('click', function (e) { if (e.target === dlg || e.target.tagName === 'FIGURE') dlg.close(); });
    dlg.addEventListener('keydown', function (e) { if (e.key === 'ArrowLeft') show(at - 1); if (e.key === 'ArrowRight') show(at + 1); });
  }
  /* ---------- special-order materials: any [data-special] button opens this list (Matt, 2026-12-16) ----------
     What can be ordered in for a job, summarized from the suppliers' stock lists. Don't name the suppliers here. */
  var spBtns = document.querySelectorAll('[data-special]');
  if (spBtns.length && window.HTMLDialogElement) {
    var SPECIAL = [
      ['Plywood', [
        ['Baltic birch', '1/8″ to 1″, in 5′ × 5′, 4′ × 8′, and 5′ × 10′ sheets. B grade for large, clear panels, plus prefinished, film-faced, and fire-rated.'],
        ['Hardwood veneer plywood', 'Walnut, white and red oak (plain, rift, and quartered), maple, cherry, ash, sapele, teak, anigre, and birch. Veneer, MDF, or particleboard core, raw or prefinished, 1/8″ to 1″.'],
        ['Other plywood', 'Poplar, lauan, meranti, maple apple ply, FSC-certified panels, fir AC and AB, marine fir, MDO sign plywood, pressure-treated, and fire-retardant.'],
      ]],
      ['MDF, hardboard, and panels', [
        ['MDF', '1/16″ to 1 1/2″: standard, moisture-resistant, fire-rated, no added formaldehyde, ultralight, and veneered.'],
        ['HDF and hardboard', 'Thin HDF and tempered hardboard, from about 1/16″.'],
        ['Melamine', 'White, black, and colors, one or two sides, on MDF or particleboard core.'],
        ['Lightweight platform panels', 'Foam-core and honeycomb panels for stages, displays, and sets.'],
        ['Other boards', 'Particleboard, fire-rated flakeboard, Homasote, and Upson board.'],
        ['Laminate', 'High-pressure laminate from the major lines (Wilsonart, Formica, Nevamar, and Pionite), laminated to the core you pick.'],
      ]],
      ['Plastics', [
        ['Acrylic', 'Cast and extruded, 1/16″ to 1″: clear, black, white, colors, frosted, mirror, non-glare, and textured.'],
        ['Polycarbonate', 'Clear sheet and twinwall.'],
        ['PVC', 'Expanded PVC board in white, black, and colors from 1 mm to 3/4″, multi-layer PVC, and rigid gray PVC.'],
        ['HDPE', 'Natural and black HDPE, marine board, woodgrain board, solid-color board, and two-color engravable sign board.'],
        ['Engineering plastics', 'UHMW, polypropylene, acetal, ABS, PETG, and PTFE.'],
        ['Corrugated plastic', '4 mm in white, black, and natural.'],
      ]],
      ['Sign and composite', [
        ['Aluminum composite (ACM)', '3 mm and 6 mm, in colors, brushed, and print-ready finishes.'],
        ['Aluminum sheet', 'Mill finish and painted, .040″ to .125″.'],
        ['Foam board', 'Gator-style hard-faced board from 3/16″ to 1 1/2″, paper-faced foam board, and rigid insulation foam.'],
        ['HDU sign foam', 'High-density urethane for carved and dimensional signs.'],
      ]],
    ];
    var spDlg = document.createElement('dialog');
    spDlg.className = 'sp';
    spDlg.setAttribute('aria-labelledby', 'sp-h');
    spDlg.innerHTML = '<div class="sp-in"><button class="sp-x" type="button" aria-label="Close">✕</button>' +
      '<span class="eyebrow">Special order</span><h2 id="sp-h">Materials we order in for your job</h2>' +
      '<p class="sp-lede">Beyond what’s in stock and on the price tool, we can get these and cut them on our 5′ × 10′ router or laser. Most arrive in 3 days to 2 weeks. Tell us what you need and we’ll quote it.</p>' +
      SPECIAL.map(function (g) {
        return '<section><h3>' + g[0] + '</h3><dl>' + g[1].map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') + '</dl></section>';
      }).join('') +
      '<div class="sp-go"><a class="btn" href="contact.html">Ask for a quote <span class="arr">→</span></a><span>Don’t see it? Ask anyway: we can source most sheet goods.</span></div></div>';
    document.body.appendChild(spDlg);
    spBtns.forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); spDlg.showModal(); }); });
    spDlg.querySelector('.sp-x').addEventListener('click', function () { spDlg.close(); });
    spDlg.addEventListener('click', function (e) { if (e.target === spDlg) spDlg.close(); });
  }
  /* ---------- looping clips: play only while on screen, and never for reduced motion ---------- */
  document.querySelectorAll('video[data-loop]').forEach(function (v) {
    if (reduce || !('IntersectionObserver' in window)) { v.controls = true; return; }
    new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { var p = v.play(); if (p && p.catch) p.catch(function () { v.controls = true; }); } else v.pause(); });
    }, { threshold: 0.25 }).observe(v);
  });
})();
