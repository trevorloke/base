// Google Analytics and the cookie choice on base.win's pages other than the
// front page. The same as the front page's own script (index.html), so an
// answer given on one page holds on every other: the same key in the
// browser (base.win's own, never shared with its other sites), the same ids.
// Analytics counts every visit with every Google cookie off; a yes turns
// the cookies and ad personalization on and sets up the Ads tag; a no
// clears Google's cookies. Tests: front-pages.test.js, front-ads.test.js.
(() => {
  const GA = 'G-8MMHXZZ7DT', TAG = 'AW-18608206853', BOOKED = `${TAG}/IcVZCLiFvMMdEIXoiqlF`, KEY = 'bw-cookies';
  const $ = (id) => document.getElementById(id);
  const bar = $('cookies'), yes = $('cookies-yes'), no = $('cookies-no');
  if (!bar || !yes || !no) return;
  let said = null, adsOn = false;
  try { said = localStorage.getItem(KEY); } catch { /* private window */ }
  // The answer is this site's own, in this browser: never a cookie that any
  // other *.base.win site (a campaign's website among them) could write.
  const keep = (v) => { said = v; bar.hidden = true; try { localStorage.setItem(KEY, v); } catch { /* private window */ } };
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  const cookies = (v) => ({ ad_storage: v, ad_user_data: v, ad_personalization: v, analytics_storage: v });
  const ads = () => { if (!adsOn) { adsOn = true; gtag('config', TAG); } };
  gtag('consent', 'default', cookies('denied'));
  if (said === 'yes') gtag('consent', 'update', cookies('granted'));
  gtag('js', new Date());
  gtag('config', GA);
  const s = document.createElement('script');
  s.async = true; s.src = `https://www.googletagmanager.com/gtag/js?id=${GA}`;
  document.head.appendChild(s);
  const forget = () => {
    gtag('consent', 'update', cookies('denied'));
    for (const c of document.cookie.split(';')) {
      const n = c.split('=')[0].trim();
      if (/^_(?:gcl_|gac_|ga$|ga_)/.test(n)) for (const d of ['', ';domain=base.win', ';domain=.base.win']) document.cookie = `${n}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/${d}`;
    }
  };
  yes.addEventListener('click', () => { keep('yes'); gtag('consent', 'update', cookies('granted')); ads(); });
  no.addEventListener('click', () => { keep('no'); forget(); });
  $('cookie-choice')?.addEventListener('click', () => { bar.hidden = false; yes.focus(); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('[data-book]')) return;
    gtag('event', 'generate_lead', { method: 'book_call' });
    if (said === 'yes') gtag('event', 'conversion', { send_to: BOOKED, value: 1.0, currency: 'CAD' });
  });
  if (said === 'yes') ads(); else if (said !== 'no') bar.hidden = false;
})();
