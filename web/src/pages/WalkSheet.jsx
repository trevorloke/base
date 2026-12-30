// The paper walking list (/reports/walk): for a canvasser with no phone.
// No ?turf: choose a turf (names only — counting every turf is what
// ?outline=1 exists to avoid). With ?turf: the sheet, the same on screen and
// on paper — doors in walking order under street headings, the people at
// each door A–Z, a tick box under each answer in the campaign's own words,
// and a line for a note. Never a phone number or an email.
// (GET /api/quick-reports/walk, server/ext/reports/quick.js)
import { useMemo, useState } from 'react';
import { Link, Navigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiGet, ApiError } from '../api.js';
import { at } from '../base.js';
import { fmt } from '../components/AudienceBits.jsx';
import NameAz from '../components/NameAz.jsx';
import { NeedsSignal, noSignal, useOnline } from '../components/NoSignal.jsx';
import { useScripts } from '../components/ScriptLine.jsx';
import { useVotedMode } from '../components/Voted.jsx';
import { azSort } from '@base-win/shared/names';
import { floorLabel, floorOf, floorsShown } from '@base-win/shared/buildings';
import { doorParts, unitWords } from '@base-win/shared/units';
import { hasArea, isDesk } from '../Shell.jsx';
import { todayWords } from './QuickReport.jsx';
import { t as wt } from '../reports-words.js';
import './shifts.css';
import './quick.css';

// The outcomes a canvasser ticks, in plain words (shared/canvass.js OUTCOMES:
// no_answer, refused, moved, left_lit, inaccessible), then two asks.
const TICKS = ['notHome', 'refused', 'moved', 'leftFlyer', 'cantGetIn', 'sign', 'volunteer'];
const counted = (key, n) => wt(`reports.walk.${key}`, { n: Number(n), count: fmt(n) });
const SEARCH_FROM = 12;
const refused = (err) => err instanceof ApiError && err.status >= 400 && err.status < 500;

// The door script filled for paper: the campaign's name, and blanks to say.
const fillForPaper = (body, campaign) => String(body || '')
  .replace(/\{\{\s*first_name\s*\}\}/gi, '[their first name]')
  .replace(/\{\{\s*my_name\s*\}\}/gi, '[your name]')
  .replace(/\{\{\s*campaign\s*\}\}/gi, campaign || '');
// "Voting for Brindlemoor" reads "Last: voting for Brindlemoor".
const lastWord = (w) => (/^Voting for /.test(w) ? `voting for ${w.slice(11)}` : w);

function Chooser() {
  const { me } = useOutletContext() ?? {};
  const [find, setFind] = useState('');
  const turfs = useQuery({ queryKey: ['turfs', 'outline'], queryFn: () => apiGet('/turfs?outline=1') });
  const unplaced = useQuery({ queryKey: ['quick', 'walk', 'unplaced'], queryFn: () => apiGet('/quick-reports/walk/unplaced'), retry: false });
  const list = useMemo(() => [...(turfs.data?.turfs || [])].sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true })), [turfs.data]);
  const f = find.trim().toLowerCase();
  const shown = f ? list.filter((t) => String(t.name).toLowerCase().includes(f)) : list;
  return (
    <div className="ops-page qr-page">
      {/* Map alone (no Data): Reports isn't theirs, so back to the turfs. */}
      {hasArea(me, 'data') ? <Link className="ops-back" to="/reports">{wt('reports.walk.backReports')}</Link> : <Link className="ops-back" to="/turfs">{wt('reports.walk.backTurfs')}</Link>}
      <div className="ops-head"><h1>{wt('reports.walk.title')}</h1></div>
      {noSignal(turfs) ? <p className="qr-state"><NeedsSignal className="" /></p>
        : turfs.isPending ? <p className="qr-state" role="status">{wt('reports.walk.loading')}</p>
        : turfs.isError ? <p className="qr-state qr-state--bad" role="alert">{wt('reports.walk.unavailableRetry', { retry: <button key="r" type="button" className="btn btn-quiet ops-tap" onClick={() => turfs.refetch()}>{wt('reports.walk.tryAgain')}</button> })}</p>
        : !list.length ? (
          <div className="ops-empty-block"><p className="ops-empty">{wt('reports.walk.noTurfs')}</p><Link className="btn btn-quiet ops-tap" to="/map?draw=1">{wt('reports.walk.drawTurf')}</Link></div>
        ) : (
          <>
            <p className="ops-meta">{wt('reports.walk.choose')}</p>
            {list.length > SEARCH_FROM && (
              <input className="input ws-search" type="search" aria-label={wt('reports.walk.findTurf')} placeholder={wt('reports.walk.findTurf')} value={find} onChange={(e) => setFind(e.target.value)} />
            )}
            {shown.length ? (
              <ul className="ws-turfs">
                {shown.map((t) => <li key={t.id}><Link to={`/reports/walk?turf=${t.id}`}>{t.name}</Link></li>)}
              </ul>
            ) : <p className="ops-empty" role="status">{wt('reports.walk.noTurfNamed')}</p>}
          </>
        )}
      {unplaced.isError ? <p className="ws-unplaced">{wt('reports.walk.unavailable')}</p>
        : unplaced.data?.count > 0 && (
          <p className="ws-unplaced">
            {counted('unplaced', unplaced.data.count)}
            {/* Its own line, a whole control tall: the one way to the fix. */}
            <Link className="btn btn-quiet ops-tap ws-unplaced__go" to="/map">{wt('reports.walk.notOnMap')}</Link>
          </p>
        )}
    </div>
  );
}

function Sheet({ s, script, me }) {
  const steps = s.scale?.steps || [];
  const heads = [...steps.map((x) => x.word), ...TICKS.map((k) => wt(`reports.walk.tick.${k}`))];
  const cands = (s.scale?.candidates || []).map((c) => `${String(c.code).replace(/^4/, '')} ${c.name}`);
  const cols = heads.length + 2;
  // A door with no house number (a rural route, a site) would head its
  // own street and then repeat under it: those go last, under one heading.
  const doors = [...s.doors.filter((d) => d.house_number), ...s.doors.filter((d) => !d.house_number)];
  // A house or a building (the server's place, worked out before "Still to
  // knock" left any door out): its address once, then a line per door —
  // "Main", "Basement suite"; "Unit 201", floor by floor — each with its
  // people. A door on its own: its address, with its unit's words in front.
  const blocks = [];
  for (const d of doors) {
    const last = blocks[blocks.length - 1];
    const grouped = d.group != null && (d.place === 'house' || d.place === 'building');
    if (grouped && last?.group === d.group) last.doors.push(d);
    else blocks.push({ group: grouped ? d.group : null, place: grouped ? d.place : 'door', doors: [d] });
  }
  // (The server's words for the door's unit; worked out here when it sends none.)
  const wordsOf = (d) => d.unit_words ?? unitWords(doorParts(d).unit, 'door');
  let street = null;
  const body = [];
  const stateTag = (d) => (d.state === 'done' ? <span className="ws-door__state">{wt('reports.walk.done')}</span>
    : d.state === 'again' ? <span className="ws-door__state">{wt('reports.walk.again')}</span> : null);
  const peopleRows = (d) => [...d.persons].sort(azSort).map((p) => (
    <tr key={p.id}>
      <td className="ws-person">
        <NameAz person={p} />
        <span className="ws-person__facts">
          {[p.rating_word ? wt('reports.walk.last', { word: lastWord(p.rating_word) }) : '', p.voted_at ? wt('reports.walk.voted') : ''].filter(Boolean).join(' · ')}
          {p.no_contact && <>{p.rating_word || p.voted_at ? ' · ' : ''}<span className="ws-skip">{wt('reports.walk.skip')}</span></>}
        </span>
      </td>
      {heads.map((h) => <td key={h} className="ws-tick"><span className="ws-box" aria-hidden="true" /></td>)}
      <td className="ws-note"><span className="ws-line" aria-hidden="true" /></td>
    </tr>
  ));
  blocks.forEach((b, i) => {
    const d0 = b.doors[0];
    const head = d0.house_number ? (d0.street || wt('reports.walk.noStreet')) : wt('reports.walk.otherAddresses');
    if (head !== street) {
      street = head;
      body.push(<tbody key={`s${i}`}><tr className="ws-street"><th colSpan={cols} scope="colgroup">{head}</th></tr></tbody>);
    }
    const where = d0.house_number ? `${d0.house_number} ${d0.street}` : (doorParts(d0).shown || d0.address);
    if (b.place === 'door') {
      const done = d0.state === 'done';
      body.push(
        <tbody key={`d${i}`} className={`ws-door${done ? ' is-done' : ''}`}>
          <tr className="ws-door__addr">
            <td colSpan={cols}>
              {wordsOf(d0) ? `${wordsOf(d0)} · ` : ''}{where}
              {stateTag(d0)}
            </td>
          </tr>
          {peopleRows(d0)}
        </tbody>,
      );
      return;
    }
    const keys = b.doors.map((d) => doorParts(d).unit);
    const floors = b.place === 'building' && floorsShown(keys);
    const units = d0.units || b.doors.length;
    // A building on paper: one tbody per floor (or the whole building with
    // no floors), kept on one page where it fits; the address line opens the
    // first, and every later floor's line names the building on paper, so a
    // page the building runs on to says which building and floor it is. A
    // unit's line never ends a page without its people (quick.css).
    const groups = [];
    b.doors.forEach((d, j) => {
      const f = floors ? floorOf(keys[j]) : null;
      if (!groups.length || (floors && groups[groups.length - 1].floor !== f)) groups.push({ floor: f, rows: [] });
      groups[groups.length - 1].rows.push(
        <tr key={`u${j}`} className={`ws-unit${d.state === 'done' ? ' is-done' : ''}`}>
          <td colSpan={cols}><b>{d.unit_words || unitWords(keys[j], b.place)}</b>{stateTag(d)}</td>
        </tr>,
        ...peopleRows(d),
      );
    });
    groups.forEach((g, gi) => {
      body.push(
        <tbody key={`d${i}:${gi}`} className={`ws-door ws-door--${b.place}${gi ? ' ws-door--more' : ''}`}>
          {gi === 0 && (
            <tr className="ws-door__addr">
              <td colSpan={cols}>{where}{b.place === 'building' ? ` · ${counted('building', units)}` : ''}</td>
            </tr>
          )}
          {floors && (
            <tr className="ws-floor">
              <td colSpan={cols}>{gi > 0 && <span className="ws-floor__where">{where} · </span>}{floorLabel(g.floor)}</td>
            </tr>
          )}
          {g.rows}
        </tbody>,
      );
    });
  });
  return (
    <div className="ws-sheet">
      <h2>{wt('reports.walk.sheetTitle', { turf: s.turf.name })}</h2>
      <p className="ws-sub">{[s.pass?.name, counted('doors', s.counts.doors), counted('people', s.counts.people), wt('reports.walk.printedLower', { when: todayWords(me) })].filter(Boolean).join(' · ')}</p>
      <p className="ws-fill">{wt('reports.walk.fill')}</p>
      {cands.length > 0 && <p className="ws-who">{wt('reports.walk.who', { list: cands.join(' · ') })}</p>}
      {script && <div className="ws-script"><b>{wt('reports.walk.script')}</b>{script}</div>}
      {!s.doors.length ? (
        <p className="qr-state">{s.doors_shown === 'left' ? wt('reports.walk.noneLeft') : wt('reports.walk.noneYet')}</p>
      ) : (
        <table className="ws-table">
          <thead>
            <tr>
              <th scope="col">{wt('reports.walk.doorAndPeople')}</th>
              {heads.map((h) => <th key={h} scope="col" className="ws-tickh">{h}</th>)}
              <th scope="col" className="ws-noteh">{wt('reports.walk.note')}</th>
            </tr>
          </thead>
          {body}
        </table>
      )}
      {s.more > 0 && <p className="ws-foot">{wt('reports.walk.showingFirst', { count: fmt(s.doors.length) })}</p>}
      <p className="ws-foot qr-printonly">{wt('reports.walk.private')}</p>
    </div>
  );
}

function WalkOne({ turf }) {
  const { me } = useOutletContext() ?? {};
  const [params, setParams] = useSearchParams();
  const online = useOnline();
  const doors = params.get('doors') || '';
  const scriptOff = params.get('script') === 'off';
  const q = useQuery({
    queryKey: ['quick', 'walk', turf, doors],
    queryFn: () => apiGet(`/quick-reports/walk?turf=${encodeURIComponent(turf)}${doors ? `&doors=${doors}` : ''}`),
    placeholderData: keepPreviousData,
    retry: (n, err) => !refused(err) && n < 1,
  });
  const scripts = useScripts();
  const gotv = useVotedMode().on;
  const gotvScript = gotv ? scripts.data?.gotv_door : null;
  const door = gotvScript?.body ? gotvScript : scripts.data?.door;
  const s = q.data;
  const script = door?.body && !scriptOff ? fillForPaper(door.body, s?.campaign || me?.workspace?.name) : null;
  const set = (k, v) => { const n = new URLSearchParams(params); n.set(k, v); setParams(n, { replace: true }); };
  const dark = noSignal(q) || (!online && !s);
  const canPrint = Boolean(s) && !q.isPlaceholderData && online;
  const csv = at(`/api/quick-reports/walk.csv?turf=${encodeURIComponent(turf)}${doors ? `&doors=${doors}` : ''}`);
  const tooBig = q.isError && q.error?.status === 409;
  const shownDoors = s?.doors_shown || 'left';
  return (
    <div className="ops-page qr-page qr-print">
      <Link className="ops-back qr-noprint" to="/reports/walk">{wt('reports.walk.backChoose')}</Link>
      <div className="qr-printonly">
        <strong>{s?.campaign || me?.workspace?.name}</strong> · {wt('reports.walk.title')}
        <br />{me?.user?.name ? wt('reports.walk.printedBy', { when: todayWords(me), name: me.user.name }) : wt('reports.walk.printedOn', { when: todayWords(me) })}{s ? ` · ${counted('doors', s.counts.doors)}` : ''}
      </div>
      {/* On paper the sheet's own head says the turf. */}
      <div className="ops-head qr-noprint">
        <h1>{s?.turf?.name || (q.isError ? wt('reports.walk.title') : wt('reports.walk.loading'))}</h1>
        <div className="ops-head__actions qr-noprint">
          <button type="button" className="btn btn-primary ops-tap" disabled={!canPrint || tooBig} onClick={() => window.print()}>{wt('reports.walk.print')}</button>
          {s && !q.isError
            ? <a className="btn btn-quiet ops-tap" href={csv} download>{wt('reports.walk.csv')}</a>
            : <button type="button" className="btn btn-quiet ops-tap" disabled>{wt('reports.walk.csv')}</button>}
        </div>
      </div>
      {s && !q.isError && <p className="ws-csvnote qr-noprint">{wt('reports.walk.csvNote')}</p>}
      {s && (s.pass || door?.body) && (
        <div className="qr-noprint">
          {s.pass && (
            <div className="qr-chips" role="group" aria-label={wt('reports.walk.doorsGroup')}>
              {[['left', 'reports.walk.stillToKnock'], ['all', 'reports.walk.everyDoor']].map(([code, words]) => (
                <button key={code} type="button" className={`chip qr-chip${shownDoors === code ? ' is-on' : ''}`} aria-pressed={shownDoors === code} onClick={() => set('doors', code)}>{wt(words)}</button>
              ))}
            </div>
          )}
          {door?.body && (
            <div className="qr-chips" role="group" aria-label={wt('reports.walk.script')}>
              {[['on', 'reports.walk.scriptOn'], ['off', 'reports.walk.scriptOff']].map(([code, words]) => {
                const on = (code === 'off') === scriptOff;
                return <button key={code} type="button" className={`chip qr-chip${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => set('script', code)}>{wt(words)}</button>;
              })}
            </div>
          )}
        </div>
      )}
      {dark ? <p className="qr-state"><NeedsSignal className="" /></p>
        : q.isPending ? <p className="qr-state" role="status">{wt('reports.walk.loading')}</p>
        : tooBig ? <p className="qr-state qr-state--bad" role="alert">{q.error.message}. <Link to={`/map?turf=${encodeURIComponent(turf)}`}>{wt('reports.walk.openMap')}</Link></p>
        : q.isError && refused(q.error) ? <p className="qr-state qr-state--bad" role="alert">{q.error.status === 404 ? wt('reports.walk.noSuchTurf') : q.error.message}</p>
        : q.isError ? <p className="qr-state qr-state--bad" role="alert">{wt('reports.walk.unavailableRetry', { retry: <button key="r" type="button" className="btn btn-quiet ops-tap" onClick={() => q.refetch()}>{wt('reports.walk.tryAgain')}</button> })}</p>
        : <Sheet s={s} script={script} me={me} />}
    </div>
  );
}

export default function WalkSheet() {
  const { me } = useOutletContext() ?? {};
  const [params] = useSearchParams();
  if (!isDesk(me)) return <Navigate to="/" replace />;
  const turf = params.get('turf');
  return turf ? <WalkOne key={turf} turf={turf} /> : <Chooser />;
}
