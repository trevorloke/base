# base.win's content pages

Every page under `apps/front` other than the homepage (`index.html`) and the
privacy policy (`privacy.html`) is built from this folder: features, pricing,
the three "for" pages, trust, about, the guides, the sign-up page and
its progress page, and the User Agreement. So is `apps/front/sitemap.xml`.

- `content.py`: every word on those pages, one entry per page.
- `pages/`: the longer pieces kept as HTML (the sign-up form and its script,
  the progress page, the User Agreement).
- `build.py`: turns them into `<page>/index.html` and the sitemap.

## Rebuild

Edit `content.py` (or a file in `pages/`), then from the repo root:

    python3 -I scripts/site-pages/build.py apps/front

It needs only Python 3, and writes the pages and the sitemap, nothing else.
Commit what it writes: `server/test/front-pages.test.js` rebuilds into a
temporary folder and fails if a page differs from the one committed.

## What the build keeps true

- Each page loads `/assets/site.css` and `/assets/consent.js` (the
  homepage's Google Analytics and cookie choice, shared so an answer holds on
  every page) and carries the homepage's cookie card.
- A page marked `noindex=True` gets `<meta name="robots" content="noindex">`
  and is left out of the sitemap. The User Agreement (a draft awaiting legal
  review), `/start/` and `/start/status/` are noindex; the agreement has no
  `group`, so it is in no footer.
- `/start/` shows "Sign-ups open soon" until the sign-up desk on HQ
  (`server/ext/start`, asked at `https://hq.base.win/start/api/config`)
  answers `{"open": true, ...}`. It loads Turnstile only when that answer
  gives a `turnstile_site_key`. `/start/` and `/start/status/` ask the desk
  with no cookie either way.
- The Democratize Fund line on `/about/` is off (`FUND_PUBLISHED = False` in
  `content.py`) until the Fund is set up.
- No dates and no version anywhere on the public site, the sitemap included
  (`server/test/front-no-version.test.js`).
