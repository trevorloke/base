// The door's phone-side matching (web/src/pages/doorMatch.js) makes the same
// sums as the server's kept copy (ext/gatherings/door.js): a QR's address or
// a typed short code finds its place with no signal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortOf, codeOfScan, shortKey, codeKey, matchCode, readCode } from '../../web/src/pages/doorMatch.js';
import { shortHash, codeOf, QHASH_LEN } from '../ext/gatherings/door.js';
import { hashToken, seatCode, orderCode } from '../ext/gatherings/codes.js';
import { qrMatrix } from '../lib/qr.js';
import jsQR from '../../web/src/vendor/jsqr.js';

const gid = '0b6f1c9e-1f6a-4a6c-9a5e-0d5f7c1c2b3a';

test('a typed short code: any case, spaces and dashes; never 0, O, 1 or I', () => {
  assert.equal(shortOf('abc 2de'), 'ABC2DE');
  assert.equal(shortOf('ABC-2DE'), 'ABC2DE');
  assert.equal(shortOf('ABC0DE'), null);
  assert.equal(shortOf('ABCDE'), null);
  assert.equal(shortOf(''), null);
});

test('a scan: the place’s address or its code alone, as the server reads it', () => {
  const code = seatCode(orderCode(), gid);
  for (const text of [`https://example.org/k/${code}`, `http://localhost/site/k/${code}`, code, ` ${code} `, `https://example.org/k/${code}?x=1`]) {
    assert.equal(codeOfScan(text), code, text);
    assert.equal(codeOf(text), code, `server: ${text}`);
  }
  assert.equal(codeOfScan('https://example.org/t/short'), null);
  assert.deepEqual(readCode('abc2de'), { kind: 'short', short: 'ABC2DE' });
});

test('the phone’s hashes are the kept copy’s', async () => {
  assert.equal(await shortKey(gid, 'abc2de'), shortHash(gid, 'ABC2DE'));
  const code = seatCode(orderCode(), gid);
  assert.equal(await codeKey(code), hashToken(code).slice(0, QHASH_LEN));
  const tickets = [
    { id: 'a', s: shortHash(gid, 'ABC2DE'), q: 'f'.repeat(16) },
    { id: 'b', s: shortHash(gid, 'XYZ789'), q: hashToken(code).slice(0, QHASH_LEN) },
  ];
  assert.equal((await matchCode(gid, tickets, 'abc 2de')).id, 'a');
  assert.equal((await matchCode(gid, tickets, `https://example.org/k/${code}`)).id, 'b');
  assert.equal(await matchCode(gid, tickets, 'ZZZ222'), null);
  assert.equal(await matchCode(gid, tickets, 'nonsense'), null);
});

test('the vendored reader reads the QR a place’s page draws', () => {
  const text = `https://example.org/site/k/${seatCode(orderCode(), gid)}`;
  const m = qrMatrix(text);
  const px = 5; const quiet = 4; const n = (m.length + quiet * 2) * px;
  const data = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const my = Math.floor(y / px) - quiet; const mx = Math.floor(x / px) - quiet;
      const v = my >= 0 && my < m.length && mx >= 0 && mx < m.length && m[my][mx] ? 0 : 255;
      data.set([v, v, v, 255], (y * n + x) * 4);
    }
  }
  assert.equal(jsQR(data, n, n)?.data, text);
});
