/* The project request form on the contact page. Files go up as soon as they're added, in 10 MB pieces that are retried,
   while the rest of the form is filled in. The server side is worker/requests.js. */
(function () {
  'use strict';
  var form = document.getElementById('request-form'), done = document.getElementById('request-done');
  if (!form || !window.fetch || !window.crypto) return;
  var $ = function (id) { return document.getElementById('rq-' + id); };
  var list = $('list'), sendBtn = $('send'), status = $('status'), bigErr = $('error'), filesErr = $('files-e'), drop = $('drop'), picker = $('files');
  var limits = { file: 200 * 1048576, files: 20, total: 500 * 1048576, part: 10 * 1048576 };
  var files = [], active = 0, sending = false, waiting = false, started = Date.now(), ref = uuid(), check = { key: '', token: '', id: null };
  form.hidden = false;

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    return Array.prototype.map.call(b, function (x, i) { return ([4, 6, 8, 10].indexOf(i) >= 0 ? '-' : '') + ('0' + x.toString(16)).slice(-2); }).join('');
  }
  var sizeText = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (out) { out.status = res.status; return out; });
    });
  }

  /* a panel's "Request this design" link arrives as ?design=HV-W01 */
  var code = ''; try { code = (new URLSearchParams(location.search).get('design') || '').toUpperCase(); } catch (err) {}
  if (/^HV-[WFCTGPXAS]\d{2}$/.test(code)) {
    $('design').value = code;
    $('project').value = { X: 'Flexible panels', A: 'Acoustic panels', S: 'Decorative screens' }[code.charAt(3)] || 'Wall / 3D panels';
    var note = document.querySelector('[data-design-note]');
    if (note) { note.querySelector('b').textContent = code; note.hidden = false; }
  }

  /* limits, and the bot check when it's turned on */
  fetch('/api/request').then(function (r) { return r.ok ? r.json() : null; }).then(function (c) {
    if (!c) return;
    limits = c;
    if (!c.check) return;
    check.key = c.check;
    window.hvCheck = function () {
      check.id = turnstile.render('#rq-check', { sitekey: check.key, appearance: 'interaction-only', callback: function (t) { check.token = t; }, 'expired-callback': function () { check.token = ''; } });
    };
    var s = document.createElement('script'); s.async = true; s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=hvCheck';
    document.head.appendChild(s);
  }).catch(function () {});

  /* ---------- files ---------- */
  function fail(el, text) { el.textContent = text || ''; el.hidden = !text; }
  function add(picked) {
    fail(filesErr);
    Array.prototype.forEach.call(picked, function (f) {
      if (files.some(function (x) { return x.file.name === f.name && x.file.size === f.size && x.file.lastModified === f.lastModified; })) return;
      if (files.length >= limits.files) return fail(filesErr, 'Up to ' + limits.files + ' files, please. Put the rest in a ZIP.');
      if (files.reduce(function (n, x) { return n + x.file.size; }, f.size) > limits.total) return fail(filesErr, 'Up to ' + sizeText(limits.total) + ' in one request, please. Send us a link to the rest in the description.');
      var x = { file: f, state: 'queued', sent: 0 }; files.push(x); draw(x);
    });
    next();
  }
  function draw(x) {
    if (!x.li) {
      x.li = document.createElement('li');
      x.li.innerHTML = '<span class="n"></span><span class="s"></span><span class="x"><button type="button" class="again" hidden>Retry</button><button type="button" class="rm">Remove</button></span><progress max="1" value="0"></progress>';
      x.li.querySelector('.n').textContent = x.file.name;
      x.li.querySelector('.rm').setAttribute('aria-label', 'Remove ' + x.file.name);
      x.li.querySelector('.again').setAttribute('aria-label', 'Retry ' + x.file.name);
      x.li.querySelector('progress').setAttribute('aria-label', 'Upload of ' + x.file.name);
      x.li.querySelector('.rm').onclick = function () {
        if (sending) return;
        x.state = 'gone'; if (x.xhr) x.xhr.abort();
        files.splice(files.indexOf(x), 1); x.li.remove(); fail(filesErr); picker.focus(); settle();
      };
      x.li.querySelector('.again').onclick = function () { x.state = 'queued'; x.sent = 0; draw(x); next(); };
      list.appendChild(x.li);
    }
    var size = sizeText(x.file.size), p = x.li.querySelector('progress');
    x.li.classList.toggle('bad', x.state === 'bad');
    x.li.querySelector('.again').hidden = !(x.state === 'bad' && x.canRetry);
    x.li.querySelector('.s').textContent = x.state === 'done' ? size + ', uploaded' : x.state === 'bad' ? x.why : x.state === 'up' ? size + ', uploading ' + Math.floor(100 * x.sent / x.file.size) + '%' : size + ', waiting';
    p.hidden = x.state === 'done' || x.state === 'bad'; p.value = x.sent / Math.max(1, x.file.size);
  }
  function next() {
    while (active < 2) {
      var x = files.filter(function (f) { return f.state === 'queued'; })[0];
      if (!x) break;
      active++; x.state = 'up'; draw(x);
      up(x).then(ended, ended);
    }
    settle();
  }
  function ended() { active--; next(); }
  function up(x) {
    var bad = function (why, retry) { if (x.state !== 'gone') { x.state = 'bad'; x.why = why; x.canRetry = !!retry; draw(x); } };
    if (!x.file.size) { bad('That file is empty.'); return Promise.resolve(); }
    if (x.file.size > limits.file) { bad('Over ' + sizeText(limits.file) + '. Send us a link to it in the description instead.'); return Promise.resolve(); }
    var etags = [], token, part;
    return again(function () { return post('/api/request/upload', { ref: ref, name: x.file.name, size: x.file.size }); }).then(function (r) {
      if (!r.token) { bad(r.error && r.error !== 'not_configured' && r.status < 429 ? r.error : 'Upload didn’t start.', r.status >= 429 || r.error === 'not_configured'); throw 0; }
      token = r.token; part = r.part;
      var n = Math.ceil(x.file.size / part), i = 0;
      return (function step() {
        if (x.state === 'gone') throw 0;
        if (i >= n) return;
        var from = i * part, blob = x.file.slice(from, Math.min(x.file.size, from + part));
        return again(function () { return piece(x, blob, i + 1, token, from); }).then(function (etag) { etags.push(etag); i++; x.sent = from + blob.size; draw(x); return step(); });
      })();
    }).then(function () { return again(function () { return post('/api/request/upload/done', { token: token, etags: etags }); }); }).then(function (r) {
      if (!r.ok) throw new Error('done');
      if (x.state === 'gone') return;
      x.token = token; x.state = 'done'; draw(x);
    }).catch(function (e) { if (e !== 0) bad('Upload stopped. Check your connection.', true); });
  }
  /* four tries, waiting a little longer each time */
  function again(fn, tries) {
    tries = tries || 0;
    return fn().then(function (r) { if (r && r.status >= 429 && r.error !== 'not_configured') throw r; return r; }).catch(function (e) {
      if (e === 0 || tries >= 3) { if (e && e.status) return e; throw e; }
      return wait([800, 2500, 7000][tries]).then(function () { return again(fn, tries + 1); });
    });
  }
  function piece(x, blob, n, token, from) {
    return new Promise(function (ok, no) {
      if (x.state === 'gone') return no(0);
      var q = x.xhr = new XMLHttpRequest();
      q.open('PUT', '/api/request/upload?n=' + n); q.setRequestHeader('x-upload', token); q.setRequestHeader('content-type', 'application/octet-stream'); q.timeout = 600000;
      q.upload.onprogress = function (e) { x.sent = from + Math.min(e.loaded, blob.size); if (x.state === 'up') draw(x); };
      q.onload = function () { var r = {}; try { r = JSON.parse(q.responseText); } catch (e) {} if (q.status === 200 && r.etag) ok(r.etag); else no(new Error('piece ' + q.status)); };
      q.onerror = q.ontimeout = function () { no(new Error('network')); };
      q.onabort = function () { no(0); };
      q.send(blob);
    });
  }
  picker.addEventListener('change', function () { add(picker.files); picker.value = ''; });
  ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { if (e.dataTransfer) add(e.dataTransfer.files); });
  form.addEventListener('dragover', function (e) { e.preventDefault(); });
  form.addEventListener('drop', function (e) { e.preventDefault(); });   /* a near miss doesn't open the file and lose the form */
  addEventListener('beforeunload', function (e) { if (sending || files.some(function (x) { return x.state === 'up' || x.state === 'queued'; })) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- sending ---------- */
  function mark(name, text) {
    var el = $(name); fail($(name + '-e'), text);
    if (text) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
  }
  var needed = { first: 'Enter your first name.', last: 'Enter your last name.', email: 'Enter your email so we can reply.', project: 'Pick the closest project type.', description: 'Tell us a little about the project.' };
  function problems() {
    var out = {};
    Object.keys(needed).forEach(function (k) { if (!$(k).value.trim()) out[k] = needed[k]; });
    if (!out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test($('email').value.trim())) out.email = 'Check this email address.';
    return out;
  }
  function show(errors) {
    var first;
    Object.keys(needed).forEach(function (k) { mark(k, errors[k]); if (errors[k] && !first) first = $(k); });
    if (first) first.focus();
    return !first;
  }
  Object.keys(needed).forEach(function (k) { $(k).addEventListener('input', function () { if ($(k).hasAttribute('aria-invalid') && !problems()[k]) mark(k); }); });
  function busy(text) { sendBtn.setAttribute('aria-disabled', String(!!text)); status.textContent = text || ''; }
  /* a request sent while files are still going up waits for them */
  function settle() {
    if (!waiting) return;
    var left = files.filter(function (x) { return x.state === 'up' || x.state === 'queued'; }).length;
    if (left) return busy('Sending when your file' + (left === 1 ? ' is' : 's are') + ' uploaded…');
    waiting = false; busy('');
    if (files.some(function (x) { return x.state === 'bad'; })) { fail(filesErr, 'A file didn’t upload. Retry or remove it, then send.'); return list.scrollIntoView({ block: 'center' }); }
    submit();
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending || waiting) return;
    fail(bigErr); fail(filesErr);
    if (show(problems())) { waiting = true; settle(); }
  });
  function submit() {
    var body = { ref: ref, took: Date.now() - started, check: check.token, files: files.map(function (x) { return x.token; }) };
    ['first', 'last', 'email', 'phone', 'company', 'project', 'design', 'material', 'quantity', 'size', 'needed', 'description', 'heard'].forEach(function (k) { body[k] = $(k).value; });
    body.leave_blank = form.elements.leave_blank.value;
    try { body.source = JSON.parse(localStorage.getItem('hvcnc-source') || 'null'); } catch (e) { /* not kept */ }
    sending = true; busy('Sending…');
    again(function () { return post('/api/request', body); }).then(function (r) {
      sending = false; busy('');
      if (r.ok) return finish(r);
      if (check.id !== null && window.turnstile) { check.token = ''; turnstile.reset(check.id); }
      if (r.errors) return show(r.errors);
      stuck(r.status < 429 && r.error);
    }).catch(function () { sending = false; busy(''); stuck(); });
  }
  function stuck(why) {
    bigErr.innerHTML = '<span></span> You can also email us at <a href="mailto:hudsonvalleycnc@gmail.com">hudsonvalleycnc@gmail.com</a>.';
    bigErr.firstChild.textContent = why || 'Your request didn’t send, and nothing you typed was lost. Check your connection and press Send again.';
    bigErr.hidden = false;
  }
  function finish(r) {
    document.getElementById('rq-done-text').textContent = r.practice ? 'This is a practice copy of the site, so nothing was really sent. On the real site, the shop gets it right away.' : 'Thanks, ' + $('first').value.trim() + '. We have it, and we usually reply within 24 hours to ' + $('email').value.trim() + '.';
    var ul = document.getElementById('rq-done-files'); ul.textContent = '';
    files.forEach(function (x) { var li = document.createElement('li'); li.textContent = x.file.name; ul.appendChild(li); });
    document.getElementById('rq-done-number').textContent = r.number ? 'Request ' + r.number : '';
    form.hidden = true; done.hidden = false;
    if (!r.practice && r.number && window.hvAds) window.hvAds.request(r.number);   // ads.js
    done.focus({ preventScroll: true }); done.scrollIntoView({ block: 'start' });
  }
  /* the name, email, and other contact details stay for the next one */
  document.getElementById('rq-again').addEventListener('click', function () {
    ref = uuid(); started = Date.now(); files = []; list.textContent = '';
    ['project', 'design', 'material', 'quantity', 'size', 'needed', 'description'].forEach(function (k) { $(k).value = ''; });
    if (check.id !== null && window.turnstile) { check.token = ''; turnstile.reset(check.id); }
    done.hidden = true; form.hidden = false; form.scrollIntoView({ block: 'start' }); $('project').focus({ preventScroll: true });
  });
})();
