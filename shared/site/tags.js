// The cookie choice on a campaign's website (Website numbers, server/ext/
// insights/tags.js), served at {site}/site-assets/tags.js. Only on a page
// whose campaign added its own Google Analytics 4, Tag Manager or Meta
// Pixel id: the page carries the ids and the words as data
// (<script type="application/json" id="site-tags">), never as code.
//
//   · Nothing of Google's or Meta's loads before the visitor says yes.
//   · The choice is shown until they answer: Accept and No thanks side by
//     side and alike. The answer is kept in this browser (localStorage);
//     "Cookie choices" at the foot of the page asks again.
//   · A no after a yes clears their cookies (_ga…, _gid, _gcl…, _fbp, _fbc)
//     and draws the page again without them.
//   · A browser that says Do Not Track or Global Privacy Control is taken
//     as a no: no choice shown, nothing loaded.
// Without JavaScript nothing loads, so there is nothing to choose.
(function tags(win, doc, store) {
  var data = doc.getElementById('site-tags');
  if (!data) return;
  var cfg;
  try { cfg = JSON.parse(data.textContent || '{}'); } catch (e) { return; }
  var ids = cfg.ids || {};
  var words = cfg.words || {};
  if (!ids.ga4 && !ids.gtm && !ids.meta_pixel) return;
  var nav = win.navigator || {};
  if (nav.globalPrivacyControl === true || nav.doNotTrack === '1' || win.doNotTrack === '1') return;
  var KEY = 'site:tags';
  var get = function () { try { return store.getItem(KEY); } catch (e) { return null; } };
  var put = function (v) { try { store.setItem(KEY, v); } catch (e) { /* kept for this page only */ } };

  var loaded = false;
  var script = function (src) {
    var s = doc.createElement('script');
    s.async = true;
    s.src = src;
    doc.head.appendChild(s);
  };
  var load = function () {
    if (loaded) return;
    loaded = true;
    if (ids.ga4 || ids.gtm) {
      win.dataLayer = win.dataLayer || [];
    }
    if (ids.ga4) {
      win.gtag = win.gtag || function () { win.dataLayer.push(arguments); };
      win.gtag('js', new Date());
      win.gtag('config', ids.ga4);
      script('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ids.ga4));
    }
    if (ids.gtm) {
      win.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
      script('https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(ids.gtm));
    }
    if (ids.meta_pixel) {
      if (!win.fbq) {
        var q = function () { q.callMethod ? q.callMethod.apply(q, arguments) : q.queue.push(arguments); };
        q.queue = []; q.loaded = true; q.version = '2.0'; q.push = q;
        win.fbq = q;
        if (!win._fbq) win._fbq = q;
      }
      win.fbq('init', ids.meta_pixel);
      win.fbq('track', 'PageView');
      script('https://connect.facebook.net/en_US/fbevents.js');
    }
  };

  // Their cookies, on this host and each domain above it.
  var COOKIE = /^(_ga|_gid|_gat|_gcl|_fbp|_fbc)/;
  var clear = function () {
    var names = String(doc.cookie || '').split(';').map(function (c) { return c.split('=')[0].trim(); }).filter(function (n) { return COOKIE.test(n); });
    var host = String((win.location && win.location.hostname) || '');
    var parts = host.split('.');
    var domains = [''];
    for (var i = 0; i < parts.length - 1; i += 1) domains.push('; domain=.' + parts.slice(i).join('.'));
    names.forEach(function (n) {
      domains.forEach(function (d) { doc.cookie = n + '=; Max-Age=0; path=/' + d; });
    });
  };

  var STYLE = '.site-tags{position:fixed;left:12px;right:12px;bottom:12px;z-index:1000;max-width:560px;margin:0 auto;'
    + 'background:var(--paper,#fff);color:var(--ink,#111);border:1px solid var(--line,#ccc);border-radius:var(--radius,8px);'
    + 'padding:16px;box-shadow:0 4px 24px rgba(0,0,0,.18);font:16px/1.5 var(--font-body,system-ui,sans-serif)}'
    + '.site-tags p{margin:0 0 12px}.site-tags__row{display:flex;gap:12px;flex-wrap:wrap}'
    + '.site-tags button{flex:1 1 140px;min-height:48px;padding:10px 16px;border-radius:var(--radius,8px);cursor:pointer;'
    + 'font:600 16px/1.2 var(--font-body,system-ui,sans-serif);background:var(--paper,#fff);color:var(--ink,#111);border:2px solid var(--ink,#111)}'
    + '.site-tags button:focus-visible,.site-tags-change:focus-visible{outline:3px solid var(--link,#06c);outline-offset:3px}'
    + '.site-tags-change{background:none;border:0;padding:0;min-height:48px;color:inherit;text-decoration:underline;cursor:pointer;font:inherit}';
  var styled = false;
  var banner = null;
  var opener = null;
  var close = function () {
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    banner = null;
    if (opener && opener.focus) opener.focus();
    opener = null;
  };
  var answer = function (v) {
    var was = get();
    put(v);
    close();
    if (v === 'yes') load();
    else if (was === 'yes' || loaded) {
      clear();
      // What already loaded keeps running until the page is drawn again.
      if (loaded && win.location && win.location.reload) win.location.reload();
    }
  };
  var button = function (text, v) {
    var b = doc.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('data-choice', v);
    b.addEventListener('click', function () { answer(v); });
    return b;
  };
  var ask = function (from) {
    if (banner) return;
    if (!styled) {
      var st = doc.createElement('style');
      st.textContent = STYLE;
      doc.head.appendChild(st);
      styled = true;
    }
    opener = from || null;
    banner = doc.createElement('div');
    banner.className = 'site-tags';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', words.label || 'Cookie choice');
    var p = doc.createElement('p');
    p.textContent = words.banner || '';
    var row = doc.createElement('div');
    row.className = 'site-tags__row';
    var yes = button(words.accept || 'Accept', 'yes');
    row.appendChild(yes);
    row.appendChild(button(words.decline || 'No thanks', 'no'));
    banner.appendChild(p);
    banner.appendChild(row);
    doc.body.appendChild(banner);
    if (from && yes.focus) yes.focus();
  };
  // "Cookie choices" at the foot of the page, to ask again.
  var foot = doc.querySelector && doc.querySelector('footer');
  if (foot) {
    var change = doc.createElement('button');
    change.type = 'button';
    change.className = 'site-tags-change';
    change.textContent = words.change || 'Cookie choices';
    change.addEventListener('click', function () { ask(change); });
    foot.appendChild(change);
  }
  var kept = get();
  if (kept === 'yes') load();
  else if (kept !== 'no') ask(null);
}(window, document, (function () { try { return window.localStorage; } catch (e) { return null; } }())));
