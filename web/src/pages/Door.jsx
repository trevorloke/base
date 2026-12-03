// The door (/door/:id, in the desk app and the field app; EVENTS spec 4.12):
// guests checked in on a phone by scanning the QR on their place, typing its
// 6-character code, or finding their name; walk-ins; the live count. The
// event's own crew (a volunteer booked on a shift that works it) may use it,
// as may anyone with the Events area — the server decides (door.js).
//
// The phone keeps the guest list (GET /api/gatherings/:id/door: ids, the
// codes' hashes, statuses; names for the desk only), asked again every 30
// seconds while there is signal, so it doubles as the live count. A scan or a
// typed code is matched on the phone (doorMatch.js), so a check-in works with
// no signal: it waits in the outbox (offline.js) and is sent once, with the
// time it was tapped. A place already in says so; a cancelled one says "See
// the desk". Undo takes back this phone's tap within 15 minutes. With no
// signal, a walk-in is a note for the desk to add.
//
// The camera: the browser's own BarcodeDetector where it has one, else the
// vendored jsQR (vendor/jsqr.js, loaded only then). Never a price or whether
// a place was paid for. Words: shared/i18n/en/events.js (events.door.*).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fmtIn } from '@base-win/shared/dayparts';
import { action, apiGet } from '../api.js';
import { newClientId, pendingCheckins, queueAction, useOutbox } from '../offline.js';
import { phoneCopy, showingCopy, useKeepCopy } from '../components/OfflineCache.js';
import { zoneOf } from '../components/shiftTime.js';
import { isDesk } from '../Shell.jsx';
import { statusWord, t } from '../events-words.js';
import { matchCode, readCode } from './doorMatch.js';
import './door.css';

const REFRESH_MS = 30_000;
const UNDO_MS = 15 * 60_000;
const CONFLICT = ['cancelled', 'refunded', 'released', 'no_show', 'held', 'pending'];
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const clock = (iso, tz) => (iso ? fmtIn(iso, tz, { hour: 'numeric', minute: '2-digit' }) : '');

// The camera and its reader. onText(text) for each code read (the same code
// is not read twice within 3 seconds).
function Scanner({ onText, onClose }) {
  const video = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stream = null;
    let stop = false;
    let timer = null;
    let last = { text: '', at: 0 };
    const canvas = document.createElement('canvas');
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (stop) { stream.getTracks().forEach((x) => x.stop()); return; }
        const v = video.current;
        v.srcObject = stream;
        v.setAttribute('playsinline', 'true');
        await v.play();
        const Detector = globalThis.BarcodeDetector;
        let detect;
        if (Detector) {
          const d = new Detector({ formats: ['qr_code'] });
          detect = async () => (await d.detect(v))[0]?.rawValue || null;
        } else {
          const { default: jsQR } = await import('../vendor/jsqr.js');
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          detect = async () => {
            const w = Math.min(640, v.videoWidth || 0);
            if (!w) return null;
            const h = Math.round((v.videoHeight / v.videoWidth) * w);
            canvas.width = w; canvas.height = h;
            ctx.drawImage(v, 0, 0, w, h);
            const img = ctx.getImageData(0, 0, w, h);
            return jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })?.data || null;
          };
        }
        const tick = async () => {
          if (stop) return;
          try {
            const text = await detect();
            if (text && !(text === last.text && Date.now() - last.at < 3000)) {
              last = { text, at: Date.now() };
              onText(text);
            }
          } catch { /* a frame it couldn't read */ }
          timer = setTimeout(tick, 200);
        };
        tick();
      } catch { setFailed(true); }
    };
    if (!navigator.mediaDevices?.getUserMedia) setFailed(true); else start();
    return () => { stop = true; clearTimeout(timer); if (stream) stream.getTracks().forEach((x) => x.stop()); };
  }, [onText]);
  return (
    <div className="door-scan" data-testid="door-scanner">
      {failed ? <p className="door-said door-said--warn" role="status">{t('events.door.noCamera')}</p> : (
        <div className="door-video">
          <video ref={video} muted playsInline aria-label={t('events.door.scanHint')} />
          <span className="door-frame" aria-hidden="true" />
        </div>
      )}
      {!failed && <p className="muted door-hint">{t('events.door.scanHint')}</p>}
      <button type="button" className="btn ops-tap door-wide" onClick={onClose}>{t('events.door.scanStop')}</button>
    </div>
  );
}

// What the last tap came to, big enough to read at arm's length.
function Said({ said, onUndo }) {
  if (!said) return null;
  return (
    <div className={['door-said', `door-said--${said.tone}`].join(' ')} role="status" aria-live="assertive" data-testid="door-said">
      <p className="door-said__big">{said.text}</p>
      {said.more && <p>{said.more}</p>}
      {said.undo && <button type="button" className="btn ops-tap" onClick={() => onUndo(said.undo)}>{t('events.door.undo')}</button>}
    </div>
  );
}

function Walkin({ g, desk, onSaid, onDone }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', email: '', phone: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    const name = f.name.trim();
    if (!name) return;
    setBusy(true); setError(null);
    try {
      if (offline()) {
        await queueAction('ticket.walkinNote', { gathering_id: g.id, name, client_id: newClientId(), client_at: new Date().toISOString() }, { who: name });
        onSaid({ tone: 'ok', text: t('events.door.walkinNoted') });
      } else {
        await action('ticket.walkin', { gathering_id: g.id, name, email: f.email.trim() || null, phone: f.phone.trim() || null, client_id: newClientId(), client_at: new Date().toISOString() });
        onSaid({ tone: 'ok', text: t('events.door.walkinIn', { name }) });
      }
      setF({ name: '', email: '', phone: '' }); setOpen(false);
      onDone();
    } catch (err) { setError(err?.message || ''); } finally { setBusy(false); }
  };
  if (!open) return <button type="button" className="btn btn-quiet ops-tap door-wide" onClick={() => setOpen(true)} data-testid="door-walkin">{t('events.door.walkin')}</button>;
  return (
    <form className="door-card" onSubmit={save} aria-labelledby="door-wi-h">
      <h2 id="door-wi-h">{t('events.door.walkin')}</h2>
      <div className="field"><label htmlFor="door-wi-n">{t('events.door.walkinName')}</label><input id="door-wi-n" className="input" value={f.name} maxLength={200} autoFocus onChange={set('name')} /></div>
      {desk && !offline() && (
        <>
          <div className="field"><label htmlFor="door-wi-e">{t('events.door.walkinEmail')}</label><input id="door-wi-e" className="input" type="email" inputMode="email" value={f.email} maxLength={320} onChange={set('email')} /></div>
          <div className="field"><label htmlFor="door-wi-p">{t('events.door.walkinPhone')}</label><input id="door-wi-p" className="input" type="tel" inputMode="tel" value={f.phone} maxLength={40} onChange={set('phone')} /></div>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn ops-tap ops-solid" disabled={busy || !f.name.trim()}>{t('events.door.walkinSave')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={() => setOpen(false)}>{t('events.guests.no')}</button>
      </div>
    </form>
  );
}

export default function Door() {
  const { me } = useOutletContext() ?? {};
  const { id } = useParams();
  const tz = zoneOf(me);
  const qc = useQueryClient();
  const name = `door:${id}`;
  const q = useQuery({
    queryKey: ['door', id], queryFn: () => apiGet(`/gatherings/${id}/door`), retry: false,
    refetchInterval: REFRESH_MS, refetchIntervalInBackground: false, ...phoneCopy(me, name),
  });
  useKeepCopy(me, name, q);
  const d = q.data;
  const g = d?.gathering;
  const desk = d?.access === 'desk' || (isDesk(me) && !d);
  // This phone's own taps since the list was loaded: ticket id → { at, cid };
  // with those still waiting in the outbox, so a reload with no signal
  // still knows who it let in.
  const [tapped, setMine] = useState({});
  const outbox = useOutbox();
  const mine = { ...(g ? pendingCheckins(g.id, outbox.items) : {}), ...tapped };
  const [said, setSaid] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState('');
  const [find, setFind] = useState('');
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['door', id] }), [qc, id]);

  const tickets = d?.tickets || [];
  const stateOf = (row) => (mine[row.id] ? 'checked_in' : row.st);
  const count = d ? { ...d.count, in: d.count.in + Object.keys(mine).filter((k) => !tickets.find((x) => x.id === k && x.st === 'checked_in')).length } : null;

  const answer = (r, who) => {
    const label = r.name || who || '';
    if (r.conflict) return { tone: 'bad', text: t('events.door.conflict'), more: t('events.door.conflictHint', { status: statusWord(r.conflict) }) };
    if (r.already) return { tone: 'warn', text: label ? t('events.door.alreadyName', { name: label, time: clock(r.at, tz) }) : t('events.door.already', { time: clock(r.at, tz) }) };
    return { tone: 'ok', text: label ? t('events.door.in', { name: label }) : t('events.door.inNoName'), ...(r.table ? { more: t('events.door.atTable', { table: r.table }) } : {}) };
  };

  // One check-in: the row from the kept copy when the phone knows it, else
  // the code itself for the server to find.
  const checkIn = async ({ row = null, code: raw = null, who = '' }) => {
    if (!g) return;
    const label = row?.n || who;
    if (row) {
      const st = stateOf(row);
      if (CONFLICT.includes(st)) {
        // Recorded for the desk all the same (a "See the desk" for them) —
        // marked a conflict, so this phone never counts it as let in.
        queueAction('ticket.checkin', { gathering_id: g.id, ticket_id: row.id, client_id: newClientId(), client_at: new Date().toISOString() }, { who: label, conflict: true }).catch(() => {});
        setSaid({ tone: 'bad', text: t('events.door.conflict'), more: t('events.door.conflictHint', { status: statusWord(st) }) });
        return;
      }
      if (st === 'checked_in') {
        const at = mine[row.id]?.at || row.at;
        setSaid({ tone: 'warn', text: label ? t('events.door.alreadyName', { name: label, time: clock(at, tz) }) : t('events.door.already', { time: clock(at, tz) }) });
        return;
      }
    } else if (offline()) {
      setSaid({ tone: 'bad', text: t('events.door.notFound') });
      return;
    }
    const cid = newClientId();
    const at = new Date().toISOString();
    setBusy(true);
    try {
      const input = { gathering_id: g.id, ...(row ? { ticket_id: row.id } : { code: raw }), client_id: cid, client_at: at };
      const r = await queueAction('ticket.checkin', input, { who: label });
      if (r.queued) {
        if (row) setMine((m) => ({ ...m, [row.id]: { at, cid } }));
        setSaid({ tone: 'ok', text: label ? t('events.door.in', { name: label }) : t('events.door.inNoName'), more: row?.tb ? `${t('events.door.atTable', { table: row.tb })} · ${t('events.door.saved')}` : t('events.door.saved'), undo: cid });
      } else {
        const res = r.result || {};
        const tid = res.ticket_id || row?.id;
        if (res.in && tid) setMine((m) => ({ ...m, [tid]: { at: res.at || at, cid } }));
        setSaid({ ...answer(res, label), ...(res.in ? { undo: cid } : {}) });
        refresh();
      }
    } catch (err) {
      setSaid({ tone: 'bad', text: err?.status === 404 ? t('events.door.notFound') : (err?.message || t('events.door.notFound')) });
    } finally { setBusy(false); }
  };

  const onCode = async (text) => {
    const r = readCode(text);
    if (!r) { setSaid({ tone: 'bad', text: t('events.door.badCode') }); return; }
    const row = await matchCode(g.id, tickets, text);
    await checkIn({ row, code: r.kind === 'code' ? r.code : r.short });
  };
  // The scanner's reads go through the latest list and state.
  const onScanRef = useRef(onCode);
  onScanRef.current = onCode;
  const onScan = useCallback((text) => { onScanRef.current(text); }, []);

  const undo = async (cid) => {
    try {
      await queueAction('ticket.checkin.undo', { client_id: cid });
      setMine((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v.cid !== cid)));
      setSaid({ tone: 'ok', text: t('events.door.undone') });
      refresh();
    } catch (err) { setSaid({ tone: 'bad', text: err?.message || '' }); }
  };

  const search = async (e) => {
    e.preventDefault();
    const words = find.trim();
    if (words.length < 2) { setFound({ rows: [], short: true }); return; }
    if (offline()) {
      // With no signal, the desk's own list has names; the crew's has none.
      const low = words.toLowerCase();
      const rows = desk ? tickets.filter((x) => String(x.n || '').toLowerCase().includes(low)).slice(0, 8).map((x) => ({ id: x.id, name: x.n, st: x.st, g: x.g, note: x.note, at: x.at })) : null;
      setFound(rows ? { rows } : { offline: true });
      return;
    }
    try { setFound(await apiGet(`/gatherings/${id}/find?q=${encodeURIComponent(words)}`)); } catch (err) { setFound({ rows: [], error: err?.message }); }
  };

  useEffect(() => { if (!said) return undefined; const x = setTimeout(() => setSaid((s) => (s === said ? { ...s, undo: null } : s)), UNDO_MS); return () => clearTimeout(x); }, [said]);

  if (q.error?.status === 403 || q.error?.status === 404) {
    return <div className="ops-page door-page"><p className="ops-empty" role="alert">{t('events.door.notYours')}</p></div>;
  }
  return (
    <div className="ops-page door-page" data-testid="door">
      {isDesk(me) && g && <Link to={`/gatherings/${g.id}`} className="ops-back">{t('events.one.back')}</Link>}
      {!g ? <p className="ops-meta" role="status">{t('events.door.loading')}</p> : (
        <>
          <h1 className="door-title">{g.title}</h1>
          <p className="door-count" data-testid="door-count" aria-live="polite">
            <strong>{t('events.door.count', { n: count.in, of: count.of })}</strong>
            {count.walkins > 0 && <span className="muted"> · {t('events.door.walkinsIn', { n: count.walkins })}</span>}
          </p>
          {showingCopy(q) && <p className="door-offline" role="status">{t('events.door.offline')} {t('events.door.copyFrom', { time: clock(d.at, tz) })}</p>}
          {g.cancelled && <p className="door-said door-said--bad" role="alert">{t('events.door.cancelled')}</p>}
          <Said said={said} onUndo={undo} />
          {scanning
            ? <Scanner onText={onScan} onClose={() => setScanning(false)} />
            : <button type="button" className="btn ops-tap ops-solid door-wide door-big" onClick={() => setScanning(true)} data-testid="door-scan">{t('events.door.scan')}</button>}
          <form className="door-card door-type" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { onCode(code); setCode(''); } }}>
            <label htmlFor="door-code">{t('events.door.typeLabel')}</label>
            <div className="door-row">
              <input id="door-code" className="input door-code" value={code} maxLength={64} autoCapitalize="characters" autoComplete="off" spellCheck={false}
                aria-describedby="door-code-h" onChange={(e) => setCode(e.target.value)} data-testid="door-code" />
              <button type="submit" className="btn ops-tap ops-solid" disabled={busy || !code.trim()}>{t('events.door.typeGo')}</button>
            </div>
            <p id="door-code-h" className="muted door-hint">{t('events.door.typeHint')}</p>
          </form>
          <form className="door-card" onSubmit={search} role="search">
            <label htmlFor="door-find">{t('events.door.findLabel')}</label>
            <div className="door-row">
              <input id="door-find" className="input" type="search" value={find} maxLength={80} autoComplete="off" onChange={(e) => setFind(e.target.value)} data-testid="door-find" />
              <button type="submit" className="btn ops-tap">{t('events.door.findGo')}</button>
            </div>
            {found?.short && <p className="muted">{t('events.door.findShort')}</p>}
            {found?.offline && <p className="muted">{t('events.door.findOffline')}</p>}
            {found?.rows && !found.short && found.rows.length === 0 && <p className="muted">{t('events.door.findNone')}</p>}
            {found?.rows?.length > 0 && (
              <ul className="door-found">
                {found.rows.map((r) => {
                  const kept = tickets.find((x) => x.id === r.id);
                  const st = kept ? stateOf(kept) : r.st;
                  return (
                    <li key={r.id} data-testid="door-found-row">
                      <span className="door-found__name">{r.name}{r.g && <span className="muted"> · {t('events.door.guest')}</span>}{r.note && <span className="muted"> · {t('events.door.hasNote')}</span>}{(r.table || kept?.tb) && <span className="muted"> · {r.table || kept.tb}</span>}</span>
                      {st === 'checked_in'
                        ? <span className="chip">{t('events.door.isIn')}</span>
                        : <button type="button" className="btn ops-tap ops-solid" disabled={busy} onClick={() => checkIn({ row: kept || { id: r.id, st: r.st, n: r.name }, who: r.name })}>{CONFLICT.includes(st) ? statusWord(st) : t('events.door.checkIn')}</button>}
                    </li>
                  );
                })}
              </ul>
            )}
            {found?.more && <p className="muted">{t('events.door.findMore')}</p>}
          </form>
          {!g.cancelled && <Walkin g={g} desk={desk} onSaid={setSaid} onDone={refresh} />}
          {d.mine?.length > 0 && (
            <section className="door-card" aria-labelledby="door-mine-h">
              <h2 id="door-mine-h">{t('events.door.mine')}</h2>
              <p className="muted">{t('events.door.mineHint')}</p>
              <ul className="door-found">{d.mine.map((k) => <li key={k.id}><span>{t('events.door.conflictRow', { name: k.name || '—', status: statusWord(k.conflict), time: clock(k.at, tz) })}</span></li>)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
