/* Google Ads conversion counting. Google's tag loads only for visitors who came from one of our Google ads in the last
   90 days, so nobody else's visit is sent to Google. It reports two things: a paid order (parts, setup, and rush, before
   shipping and tax) and a project request. Never a name, email, address, drawing, or file name.
   With the labels below empty, this file does nothing. They come from Google Ads > Goals > Conversions. */
(function () {
  'use strict';
  var ID = 'AW-18659093839', LABEL = { order: 'ufN0COiEgtgdEM_arMFF', request: 'LlBECPmGgtgdEM_arMFF' };
  var none = function () {}, KEY = 'hvcnc-gad', DAYS = 90;
  window.hvAds = { order: none, request: none };
  if (!LABEL.order || !LABEL.request) return;
  if (!/^(www\.)?hudsoncnc\.com$/.test(location.hostname) || navigator.globalPrivacyControl) return;
  var kept = {};
  try { kept = JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch (e) {}
  var keep = function () { try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch (e) {} };
  var q = new URLSearchParams(location.search), clean = new URLSearchParams();
  ['gclid', 'gbraid', 'wbraid'].forEach(function (k) { if (q.get(k)) clean.set(k, q.get(k)); });
  if (String(clean)) { kept.at = Date.now(); keep(); }
  if (!kept.at || Date.now() - kept.at > DAYS * 864e5) return;

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  gtag('js', new Date());
  gtag('set', { allow_google_signals: false, allow_ad_personalization_signals: false });   // counting only, no ads that follow people
  // The page address goes without Stripe checkout ids, quote ids, or typed searches.
  gtag('config', ID, { page_location: location.origin + location.pathname + (String(clean) ? '?' + clean : '') });
  var s = document.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
  document.head.appendChild(s);

  // Each order or request counts once, even if the page is refreshed. Google drops repeats by the number too.
  function send(kind, number, value) {
    kept.sent = kept.sent || [];
    if (!number || kept.sent.indexOf(number) >= 0) return;
    kept.sent = kept.sent.concat(number).slice(-20); keep();
    var c = { send_to: ID + '/' + LABEL[kind], transaction_id: number };
    if (value > 0) { c.value = value; c.currency = 'USD'; }
    gtag('event', 'conversion', c);
  }
  window.hvAds = { order: function (n, v) { send('order', n, v); }, request: function (n) { send('request', n); } };
})();
