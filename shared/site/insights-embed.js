// Website numbers for a campaign's website hosted elsewhere (server/ext/
// insights/public.js), served at {base.win address}/site-assets/insights.js.
// The website adds one line:
//
//   <script src="https://<campaign>.base.win/site-assets/insights.js" defer></script>
//
// and its address is allowed under Website → Numbers. Each page view (and
// each change of page in a single-page site) sends its path, the referring
// address on the first view, and the page address's query (utm_* only are
// kept) to {same address}/insights/v1/visit. No cookie, nothing kept in the
// browser, nothing sent with Do Not Track or Global Privacy Control, or
// from a headless browser. A conversion the website wants counted:
//
//   window.baseInsights.convert('signup' | 'volunteer' | 'donate' | 'contact' | 'petition' | 'rsvp', { amount_cents })
(function insights(win, doc) {
  var me = doc.currentScript;
  if (!me || !me.src) return;
  var nav = win.navigator || {};
  var quiet = nav.globalPrivacyControl === true || nav.doNotTrack === '1' || win.doNotTrack === '1' || nav.webdriver === true;
  var endpoint = me.src.replace(/\/site-assets\/insights\.js(?:[?#].*)?$/, '/insights/v1/visit');
  if (endpoint === me.src) return;
  var send = function (body) {
    if (quiet) return;
    var data = JSON.stringify(body);
    try {
      if (nav.sendBeacon && nav.sendBeacon(endpoint, data)) return;
    } catch (e) { /* the fetch below */ }
    try {
      win.fetch(endpoint, { method: 'POST', body: data, keepalive: true, credentials: 'omit', mode: 'cors', headers: { 'Content-Type': 'text/plain' } });
    } catch (e) { /* not counted */ }
  };
  var first = true;
  var last = '';
  var view = function () {
    var path = win.location.pathname;
    if (path === last) return;
    last = path;
    send({ e: 'view', path: path, ref: first ? doc.referrer : '', q: first ? win.location.search : '' });
    first = false;
  };
  win.baseInsights = {
    convert: function (kind, opts) {
      send({ e: 'convert', kind: String(kind || ''), amount_cents: opts && opts.amount_cents ? Math.round(Number(opts.amount_cents)) : 0 });
    },
    view: view,
  };
  // A single-page site's change of page.
  var hist = win.history;
  if (hist && hist.pushState) {
    var push = hist.pushState;
    hist.pushState = function () { var r = push.apply(this, arguments); setTimeout(view, 0); return r; };
    win.addEventListener('popstate', view);
  }
  view();
}(window, document));
