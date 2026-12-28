// Person profile. Top: name, rating, donor tier (desk), and Call · Text ·
// Email (desk) · Map. With the campaign's Twilio number connected, Call and
// Text open their card on Calls (the campaign's number, the STOP line, the
// Inbox, quiet hours) — never the phone's own dialler or Messages; Text is
// gone for anyone who opted out of texts. Then the rating card (one tap logs a contact; Call/Text
// set how it is logged, remembered per person for this tab so it survives a
// trip to the dialer). Everything else sits in sections that open on a tap —
// Details (their own note + edit live here), Tags, Roles, Signs, Shifts, Gifts
// and History (open by default). Volunteers see only what a door needs: Details
// (open), the rating card, one "Last contact" line and Signs. Their back link
// returns to wherever they came from (walk list, map, Calls).
import AddressField, { lookupAddress, pinOf } from '../components/AddressField.jsx';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams, useOutletContext, useNavigate, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  VOLUNTEER_ROLES, SUGGESTED_TAGS,
  SIGN_KINDS, SIGN_STATUSES,
} from '@base-win/shared/canvass';
import { ex } from '../brand.js';
import { NS } from '../base.js';
import { ratingByCode } from '@base-win/shared/scale';
import { SLATES as FALLBACK_SLATES, slateLabel } from '@base-win/shared/canvass';
import { placeLabel } from '@base-win/shared/shiftkinds';
import { whenText, zoneOf } from '../components/shiftTime.js';
import RatingButtons, { OUTCOMES, OutcomeButtons, RatingChip, focusRating, ratingSay, ratingText, useScale } from '../components/RatingButtons.jsx';
import SurveyQuestions, { PersonAnswers, answersTail, usePersonAnswers, useSurvey } from '../components/SurveyQuestions.jsx';
import { apiGet, fmtMoney, fmtDate, noAnswer } from '../api.js';
import { EngagementChip, PersonLadders, usePersonLadders } from '../components/LaddersBits.jsx';
import { queuedText, useThisDevice } from '../components/queued.js';
import { PersonFields, filledCount, usePersonFields } from '../components/FieldsBits.jsx';
import { useOutbox, applyOutboxToProfile, pendingAbout, logContact, holdNote } from '../offline.js';
import { useOnline } from '../components/NoSignal.jsx';
import {
  TagEditor, Icon, useAction, fmtShort, telHref, smsHref, textBody,
  canDesk, invalidatePersonData, isDnc, noCalls, tagWord, noSignal,
} from './People.jsx';
import QuickDetails from '../components/QuickDetails.jsx';
import { UnitSuggestions } from '../components/people.js';
import { doorLine } from '@base-win/shared/units';
import './people.css';
import { t as pt } from '../people-words.js';
import {
  TextingPersonLink, callsCard, noTexts, textingOn, useTextingPerson, useTextingStatus,
} from '../components/TextingCard.jsx';
import { IKnowThem, KnowMeChip, KnowsNudge, PersonKnows, ProfileKeyTies, usePersonKnows } from '../components/RelationshipsBits.jsx';
import NameFields from '../components/NameFields.jsx';
import VoterNumber from '../components/VoterNumber.jsx';
import { PersonSources } from '../components/UseLimits.jsx';
import { VotedRow, useVotedMode } from '../components/Voted.jsx';
import AgentFirstText from '../components/AgentFirstText.jsx';
import './gotv.css';
import SocialsBlock, { SocialsTyped } from '../components/SocialsBlock.jsx';
import { PersonTimeline, timelineCount, usePersonTimeline } from '../components/PersonTimeline.jsx';
import EmailSheet, { gmailNotReadyLine, gmailReady, notReadySaid, takeDraft, useGmail, useToast } from '../components/EmailSheet.jsx';
import { useGoogleReturn } from '../components/GoogleConnect.jsx';
import { connectWords } from '../components/gmailWords.js';
import MovePanel from '../components/MovePanel.jsx';
import ProfileMove, { addressWords } from '../components/ProfileMove.jsx';
import { DeletePersonLine } from '../components/DeletePeople.jsx';

// The donor chip. Every campaign has these two; a tier with a name of its
// own is a campaign's, and comes from its server with its label and its rank
// (donor.label, donor.rank: 0 the highest). A page kept from before the
// server sent them has a tier with no label: no chip until it is read again.
// Word lists read at render, so they follow the member's language.
const words = (prefix, map) => Object.defineProperties({}, Object.fromEntries(
  Object.entries(map).map(([k, w]) => [k, { enumerable: true, get: () => pt(`${prefix}.${w}`) }]),
));
const TIER_LABEL = words('people.pf.tier', { monthly: 'monthly', 'one-time': 'oneTime' });
const tierWord = (donor) => (donor?.tier ? TIER_LABEL[donor.tier] || donor.label || null : null);
// Ink, not yellow: the brand yellow is only ever the screen's one primary
// button. A named tier: the highest filled, any other outlined.
const TIER_CLASS = { monthly: 'chip chip-ok', 'one-time': 'chip' };
const tierClass = (donor) => TIER_CLASS[donor.tier] || (donor.rank === 0 ? 'chip pf-tier pf-tier--super' : 'chip pf-tier');

const OUTCOME_LABEL = words('people.pf.outcome', {
  contacted: 'contacted', no_answer: 'noAnswer', refused: 'refused', moved: 'moved', inaccessible: 'inaccessible',
  left_lit: 'leftLit',
  left_message: 'leftMessage',
});
const CHANNEL_LABEL = words('people.pf.channel', { door: 'door', phone: 'phone', text: 'text', in_person: 'inPerson', mainstreet: 'mainstreet', email: 'email' });
// Email is logged at the desk only, and only as Talked, No answer or Refused
// (an email reaches no door: Moved and No access aren't its to say).
const EMAIL_OUTCOMES = OUTCOMES.filter((o) => o.code === 'no_answer' || o.code === 'refused');
// "Rated 2 · Lean yes", "Rated 4 · Brindlemoor" or "No answer" — the field's own words.
const contactWord = (scale, c) => (c.rating ? `Rated ${ratingText(scale, c.rating)}` : OUTCOME_LABEL[c.outcome] || c.outcome);

// How this person is being reached (Door · Phone · Text), per person, kept for
// this tab: a phone may reload the page after the dialer or messages app.
// Until one is picked: Door — except at a desk computer (no dialer), for
// someone with a phone and no door on the map, where it is a phone call.
const CHANNEL_KEY = `${NS}person.channel`;
const readChannels = () => {
  try { return JSON.parse(sessionStorage.getItem(CHANNEL_KEY) || '{}') || {}; } catch { return {}; }
};
const atDeskComputer = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(hover: hover) and (pointer: fine)').matches);
const firstChannel = (person) => (atDeskComputer() && person?.phone && (person.lat == null || person.lng == null) ? 'phone' : 'door');
function useChannel(personId) {
  const [chans, setChans] = useState(readChannels);
  const saved = CHANNEL_LABEL[chans[personId]] ? chans[personId] : null;
  const setChannel = (c) => setChans((m) => {
    const next = { ...m, [personId]: c };
    try { sessionStorage.setItem(CHANNEL_KEY, JSON.stringify(next)); } catch { /* private mode: memory only */ }
    return next;
  });
  return [saved, setChannel];
}
const STATUS_CHIP = {
  assigned: 'chip', confirmed: 'chip chip-ok', declined: 'chip chip-danger', no_show: 'chip chip-danger', completed: 'chip',
  requested: 'chip chip-warn', installed: 'chip chip-ok', removed: 'chip chip-ghost',
};
// The Signs screen's words, for the chip and the switch.
const SIGN_STATUS_WORD = words('people.pf.sign', { requested: 'requested', installed: 'installed', removed: 'removed' });
// A request that never went up is taken back (sign.cancel), not "taken down".
const SIGN_CANCEL = 'cancel';
// Most-asked first, like the door card.
const SIGN_ORDER = ['lawn', 'window', 'large', 'billboard'];
const SIGN_SHORT = words('people.pf.signShort', { lawn: 'lawn', window: 'window', large: 'large', billboard: 'billboard' });
const SIGN_BUTTONS = [...SIGN_KINDS].sort((a, b) => SIGN_ORDER.indexOf(a.code) - SIGN_ORDER.indexOf(b.code));

// ─────────────────────────────────────────────────────────────────────────────
// A section that opens on a tap. Closed sections aren't rendered at all.
// ─────────────────────────────────────────────────────────────────────────────
function Section({ name, title, count, open, onToggle, children }) {
  const id = useId();
  // Its own address on the page ("pf-gifts"): History's entries lead here.
  return (
    <section className="pf-sec" id={`pf-${String(name).toLowerCase().replace(/[^a-z]+/g, '-')}`}>
      <h2 style={{ margin: 0, fontSize: 'inherit' }}>
        <button type="button" className="pf-sec__btn disclose" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          <span className="pf-sec__title">{title}</span>
          {count != null && count !== '' && <span className="pf-sec__count">{count}</span>}
        </button>
      </h2>
      {open && <div className="pf-sec__body" id={id}>{children}</div>}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Back: to the screen that opened this profile. People and Calls say who they
// are (router state); the door card and walk list just go back in history.
// Desks fall back to People; volunteers, who have no People list, to Today.
// ─────────────────────────────────────────────────────────────────────────────
function BackLink({ desk, className = 'eyebrow pf-back' }) {
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from;
  const inApp = location.key !== 'default'; // opened from another base.win screen
  if (from?.to) {
    return inApp
      ? <button type="button" className={className} onClick={() => navigate(-1)}>{from.label ? pt('people.pf.back.named', { label: from.label }) : pt('people.pf.back.back')}</button>
      : <Link to={from.to} className={className}>{from.label ? pt('people.pf.back.named', { label: from.label }) : pt('people.pf.back.back')}</Link>;
  }
  if (desk) return <Link to="/people" className={className}>{pt('people.pf.back.people')}</Link>;
  return inApp
    ? <button type="button" className={className} onClick={() => navigate(-1)}>{pt('people.pf.back.back')}</button>
    : <Link to="/" className={className}>{pt('people.pf.back.today')}</Link>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Header: name, rating, donor tier, Call · Text · Email · Map
// ─────────────────────────────────────────────────────────────────────────────
function Header({ person, donor, me, desk, onLog, onEmail, emailing = false, contacted, level, onEdit, keyLine = null }) {
  const texting = useTextingStatus(me);
  // true / false, or null while nobody knows (no signal, nothing kept): then
  // the Calls card, which says so — never a guess at the phone's own apps.
  const on = textingOn(texting);
  const txPerson = useTextingPerson(person.id, Boolean(on.sms && person.phone));
  const canText = Boolean(person.phone) && !noTexts(person) && !txPerson.data?.opted_out;
  const scale = useScale();
  const r = ratingByCode(scale, person.rating);
  const named = r?.band === 'opposed' && r.code !== '4'; // "4 · Brindlemoor" says it all
  // The date of the rating only when no contact says it below.
  const when = contacted ? '' : fmtShort(person.rated_at);
  const email = desk && person.email; // volunteers phone and knock; email is desk work
  // Why they can't be emailed one to one (the server's reach rule; desk only).
  const emailWhy = desk ? person.email_why || null : null;
  const dnc = emailWhy === 'do_not_contact' || isDnc(person);
  const emailTile = Boolean(email) && !emailWhy && !dnc;
  // Gmail decides the tile before anything opens: ready → the sheet; else the
  // phone's own mail app, which presets "Reached by: Email".
  const gmail = useGmail(emailTile);
  const viaGmail = emailTile && gmailReady(gmail.data);
  // Not while the Email sheet is open: it says what's in the way itself.
  const gmailLine = emailTile && !emailing ? gmailNotReadyLine(gmail.data) : null;
  const tiles = Boolean(person.phone || emailTile);
  const located = person.lat != null && person.lng != null;
  // The donor tier chip already says Donor: the level chip never repeats it
  // ("Donor · Volunteer" → "Volunteer"; just "Donor" → no level chip).
  const tierShown = Boolean(tierWord(donor));
  const shownLevel = level && tierShown && level.code === 'doer'
    ? { ...level, label: level.label.split(' · ').filter((w) => w !== 'Donor').join(' · ') }
    : level;
  return (
    <header className="pf-head">
      <BackLink desk={desk} />
      <div className="pf-title">
        <h1>
          {person.name}
          {person.kind === 'org' && <> <span className="chip chip-ghost">{pt('people.pf.org')}</span></>}
        </h1>
        {desk && <button type="button" className="btn btn-quiet pp-btn pf-edit" onClick={onEdit}>{pt('people.pf.edit')}</button>}
      </div>
      <div className="pf-meta">
        {r && <RatingChip code={person.rating} who />}
        {(!r || !named || when) && (
          <span className="pf-word">
            {r ? <>{!named && ratingSay(scale, person.rating)}{when && <span className="pf-when">{named ? '' : ' · '}{when}</span>}</> : pt('people.pf.notRated')}
          </span>
        )}
        {dnc && <span className="chip chip-danger">{pt('people.pf.dnc')}</span>}
        {!dnc && noCalls(person) && <span className="chip chip-danger">{pt('people.pf.noCall')}</span>}
        {!dnc && emailWhy === 'do_not_email' && <span className="chip chip-danger">{pt('people.pf.noEmail')}</span>}
        {!dnc && emailWhy === 'suppressed' && (
          <span className="chip chip-warn" title={pt('people.pf.bouncedWhy')}>{pt('people.pf.bounced')}</span>
        )}
        {desk && shownLevel?.label && <EngagementChip level={shownLevel} />}
        {/* In your own circle (My people on this phone): every role. */}
        <KnowMeChip person={person} me={me} />
        {/* donor is null for volunteers (the server hides money from them) */}
        {tierShown && (
          <span className={tierClass(donor)} title={Number(donor.monthlyCents) ? pt('people.pf.yearGivenMonthly', { amount: fmtMoney(donor.yearCents), monthly: fmtMoney(donor.monthlyCents) }) : pt('people.pf.yearGiven', { amount: fmtMoney(donor.yearCents) })}>
            {tierWord(donor)}
          </span>
        )}
      </div>
      {/* The ties that matter, at once (desk): "Knows Sofia Petrova Friend · Close · 2 more". */}
      {keyLine}
      {(tiles || person.address) && (
        <div className={`pf-acts${tiles ? '' : ' pf-acts--quiet'}`}>
          {person.phone && !noCalls(person) && (on.voice === false ? (
            <a className="btn pf-act" href={telHref(person.phone)} onClick={() => onLog('phone')}>
              <Icon name="phone" /> {pt('people.pf.act.call')}
            </a>
          ) : (
            <Link className="btn pf-act" to={callsCard(person, 'phone')}>
              <Icon name="phone" /> {pt('people.pf.act.call')}
            </Link>
          ))}
          {canText && (on.sms === false ? (
            <a className="btn pf-act" href={smsHref(person.phone, textBody(person, me))} onClick={() => onLog('text')}>
              <Icon name="text" /> {pt('people.pf.act.text')}
            </a>
          ) : (
            <Link className="btn pf-act" to={callsCard(person, 'text')}>
              <Icon name="text" /> {pt('people.pf.act.text')}
            </Link>
          ))}
          {emailTile && (viaGmail ? (
            <button type="button" className="btn pf-act" onClick={onEmail}>
              <Icon name="email" /> {pt('people.pf.act.email')}
            </button>
          ) : (
            <a className="btn pf-act" href={`mailto:${person.email}`} onClick={() => onLog('email')}>
              <Icon name="email" /> {pt('people.pf.act.email')}
            </a>
          ))}
          {person.address && (
            // Map selects ?person=<id>, and offers to place a pin when there is none
            // (person.locate is open to volunteers too). With no Call or Text
            // it's a quiet link, so the rating card stays the first big thing.
            <Link className={tiles ? 'btn pf-act' : 'btn btn-quiet pp-btn pf-maplink'} to={`/map?person=${person.id}`}
              title={located ? pt('people.pf.onTheMap') : pt('people.pf.noPin')}>
              <Icon name="map" /> {tiles ? pt('people.pf.act.map') : located ? pt('people.pf.onTheMap') : pt('people.pf.placeOnMap')}
            </Link>
          )}
        </div>
      )}
      {gmailLine && <p className="gm-tileline">{gmailLine}</p>}
    </header>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Rating card: big rating buttons + outcomes → contact.log. The channel is set
// by the Call / Text tiles (else Door); the manual switch sits under the note.
// ─────────────────────────────────────────────────────────────────────────────
// canMove: a Moved tap opens "Where did … go?" (the desk; a volunteer when
// the server says may_move); otherwise the office asks.
// onMoving(open) tells the page a panel is open (the desk's own move lines
// step aside); elsewhere: the desk's "Where to?" panel is open already, so a
// Moved tap is logged without a second panel.
// Names held until polls close (decision 9): a sheet typed into the plain
// Voted control above would go live at once, so the desk is pointed to
// Enter a sheet, whose names wait.
function SheetLine() {
  const mode = useVotedMode();
  const st = mode.status;
  // Held, as the rule has it: after polls close and not yet open today
  // (a CEO's yes alone doesn't send them; only `live` does).
  if (!mode.on || mode.practice || st?.send !== 'after_close' || st.send_open) return null;
  return (
    <p className="gv-sheetline">
      {pt('people.pf.sheet', { link: <Link key="link" to="/voted?tab=places">{pt('people.pf.sheetLink')}</Link> })}
    </p>
  );
}

function RatingCard({ person, refresh, channel, setChannel, cardRef, canMove = false, desk = false, household = [], onMoving = () => {}, elsewhere = false }) {
  const [moving, setMovingState] = useState(null); // the Moved tap's client id, while its panel is open
  const movingRef = useRef(null);
  const setMoving = (v) => { movingRef.current = v; setMovingState(v); onMoving(Boolean(v)); };
  useEffect(() => () => { if (movingRef.current) onMoving(false); }, []);
  const opensPanel = (outcome) => outcome === 'moved' && canMove && !elsewhere;
  const [note, setNoteState] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  // The note lives in a ref too, so leaving the profile can still send it
  // (as the door card does): a note that goes out with a tap is cleared at
  // once (and put back if it isn't saved), so it's never sent twice.
  const noteRef = useRef('');
  const setNote = (v) => { noteRef.current = v; setNoteState(v); };
  const latest = useRef(null);
  useLayoutEffect(() => { latest.current = { person, channel, refresh }; });
  const sendLeft = () => {
    const text = noteRef.current.trim();
    const ctx = latest.current;
    if (!text || !ctx?.person) return null;
    noteRef.current = '';
    // Through the outbox: with no signal it waits on this device.
    return logContact({ person_id: ctx.person.id, channel: ctx.channel, outcome: 'contacted', note: text }, { who: ctx.person.name })
      .then((r) => { if (!r.queued) ctx.refresh?.(); })
      .catch(() => { /* refused: nothing else to say on a screen that's gone */ });
  };
  // Sign-out sends it first (holdNote), while it's still theirs.
  useEffect(() => holdNote(() => { const sent = sendLeft(); if (sent) { setNoteState(''); setNoteOpen(false); } return sent; }), []);
  useEffect(() => () => { sendLeft(); }, []);
  // { text, what, queued }: the line under the buttons. A knock still in the
  // outbox says so, and the line turns to "✓ Sent" once the outbox empties.
  const [said, setSaid] = useState(null);
  const status = said?.text || '';
  const reachId = useId();
  // A Moved tap that opens the panel waits to refetch until the panel
  // closes: the profile holds still while it's open.
  const act = useAction((res, name, input) => (opensPanel(input?.outcome) ? null : refresh()));
  const outbox = useOutbox();
  const scale = useScale();
  useEffect(() => {
    if (!said?.queued || outbox.pending > 0 || outbox.flushing) return;
    setSaid(outbox.lastError
      ? { text: outbox.lastError, what: said.what, queued: false }
      : { text: `✓ Sent · ${said.what}`, what: said.what, queued: false });
  }, [said, outbox.pending, outbox.flushing, outbox.lastError]);
  // Contacts are kept as they were logged: "Change" (as on the field toasts)
  // brings you back to the rating row, and the next tap logs the fix.
  const change = () => { setSaid(null); focusRating(cardRef.current); };
  // The active survey's questions (door, or calls when reached by phone/text).
  const survey = useSurvey({ context: channel === 'door' ? 'door' : 'calls', personId: person.id, lat: person.lat, lng: person.lng });
  // Logged all the same (it happened), with the reason they shouldn't have been emailed in view.
  const emailWarn = person.email_why === 'do_not_contact' || isDnc(person) ? pt('people.pf.dnc')
    : person.email_why === 'do_not_email' ? pt('people.pf.noEmail') : null;

  const log = async (outcome, rating) => {
    const answers = outcome === 'contacted' ? survey.take() : [];
    // After "Save answers" the next tap finishes that same contact.
    const visitOf = survey.visitOf(channel);
    const sentNote = noteRef.current.trim();
    if (sentNote) noteRef.current = '';
    const res = await act.run('contact.log', {
      person_id: person.id, channel, outcome, rating: rating || undefined, note: sentNote || undefined,
      answers: answers.length ? answers : undefined, visit_of: visitOf,
    }, { who: person.name });
    if (!res) { survey.restore(answers); if (sentNote) setNote(note); }
    if (res) {
      survey.logged(res, { channel, outcome, rating, answers, visitOf });
      setNote('');
      setNoteOpen(false);
      // Not reached yet: the door card's words ("Saved on this phone — sends soon").
      const what = `${CHANNEL_LABEL[channel]} · ${contactWord(scale, { rating, outcome })}${answersTail(answers, res.result)}`;
      if (outcome === 'moved' && !canMove) {
        setSaid({ text: res.queued ? `${queuedText(res)} · Moved · the office will ask where` : pt('people.pf.movedAsk'), what, queued: Boolean(res.queued) });
        return;
      }
      setSaid({ text: res.queued ? `${queuedText(res)} · ${what}` : `✓ ${what}`, what, queued: Boolean(res.queued) });
      if (opensPanel(outcome)) setMoving(res.client_id || 'tap');
    }
  };

  return (
    <section className="card pf-rate" ref={cardRef} aria-label="Rate">
      <RatingButtons value={person.rating} onPick={(code) => log('contacted', code)} disabled={act.busy} />
      <OutcomeButtons items={channel === 'email' ? EMAIL_OUTCOMES : OUTCOMES} onPick={(o) => log(o)} disabled={act.busy} />
      {/* GOTV on: Voted ✓ (the desk's own mark, never held: it has no voting place). */}
      <VotedRow person={person} source={desk ? 'desk' : channel === 'phone' ? 'phone' : 'door'}
        toast={(text) => setSaid({ text, what: text, queued: false })} onMarked={refresh} />
      {desk && <SheetLine />}
      {channel === 'email' && emailWarn && <p className="gm-warn"><span className="chip chip-danger">{emailWarn}</span></p>}
      {moving && (
        <MovePanel key={moving} person={person} desk={desk} contactClientId={moving === 'tap' ? null : moving} where="profile"
          oldDoor={household} toast={(text) => setSaid({ text: `✓ ${text}`, what: text, queued: false })}
          onClose={() => { setMoving(null); refresh(); }} />
      )}
      <SurveyQuestions key={`questions-${person.id}`} survey={survey} disabled={act.busy} onSave={() => log('contacted')} />
      <div className="pf-rate__foot">
        {noteOpen ? (
          <div className="field pf-note">
            <label htmlFor="contact-note">{pt('people.pf.note.label')}</label>
            <input id="contact-note" className="input" autoFocus maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={pt('people.pf.note.example')} />
          </div>
        ) : (
          <button type="button" className="btn btn-quiet pp-btn pf-note-btn" onClick={() => setNoteOpen(true)}>{pt('people.pf.note.add')}</button>
        )}
        <div className="pf-reach">
          <span className="eyebrow" id={reachId}>{pt('people.pf.reachedBy')}</span>
          <div className="channel-toggle pf-channel" role="group" aria-labelledby={reachId}>
            {(desk ? ['door', 'phone', 'text', 'email'] : ['door', 'phone', 'text']).map((c) => (
              <button key={c} type="button" aria-pressed={channel === c} onClick={() => setChannel(c)}>{CHANNEL_LABEL[c]}</button>
            ))}
          </div>
        </div>
      </div>
      {act.error ? <p className="error" role="alert">{act.error}</p> : (
        <div className="pf-status-row">
          <p className="pf-status" role="status">{status}</p>
          {status && <button type="button" className="btn btn-quiet pp-btn pf-change" onClick={change}>{pt('people.pf.change')}</button>}
        </div>
      )}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Details: contact lines, socials, household, and Edit
// ─────────────────────────────────────────────────────────────────────────────
// The whole form at once, opened from the header's Edit or Details' "Edit
// details" (focus: the field to start in). Only what changed is sent, so a
// change someone else made meanwhile to another field stands. The address is
// one line with the doors it matches under it (AddressField): a pick moves
// the pin with the save; a new address nobody picked is looked up when it's
// saved, and the server keeps looking if it can't be found yet.
const EDIT_KEYS = ['kind', 'phone', 'email', 'address', 'unit', 'city', 'postal'];
// A record from before the parts were kept: the first word is the first
// name, the last the last name (as the server splits, ext/names).
const splitName = (name) => {
  const w = String(name || '').trim().replace(/\s+/g, ' ').split(' ');
  return w.length > 1 ? [w[0], w.slice(1, -1).join(' '), w[w.length - 1]] : [w[0] || '', '', ''];
};
function EditDetailsForm({ person, refresh, onClose, focus = 'name' }) {
  const [first0, middle0, last0] = person.first_name != null || person.last_name != null || person.middle_name != null
    ? [person.first_name || '', person.middle_name || '', person.last_name || ''] : splitName(person.name);
  const start = {
    name: person.name || '', first: first0, middle: middle0, last: last0, kind: person.kind || 'person', phone: person.phone || '', email: person.email || '',
    address: person.address || '', unit: person.unit || '', city: person.city || '', postal: person.postal || '',
  };
  const [form, setForm] = useState(start);
  const [pin, setPin] = useState(null); // { lat, lng } from a picked address
  const act = useAction(refresh, { needsSignal: true });
  const formRef = useRef(null);
  useEffect(() => { formRef.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const v = (s) => (s && s.trim() ? s.trim() : null);
  const moved = v(form.address) !== v(start.address) || v(form.unit) !== v(start.unit);
  const located = person.lat != null && person.lng != null;

  const submit = async (e) => {
    e.preventDefault();
    const patch = {};
    for (const k of EDIT_KEYS) {
      const next = k === 'kind' ? form[k].trim() : v(form[k]);
      const was = k === 'kind' ? start[k].trim() : v(start[k]);
      if (next !== was) patch[k] = next;
    }
    // Names: a person's first and last (the whole follows on the server); an
    // organization's one name.
    if (form.kind === 'org') {
      if (form.name.trim() !== start.name.trim() || patch.kind) patch.name = form.name.trim() || [form.first, form.middle, form.last].map((x) => x.trim()).filter(Boolean).join(' ');
    } else if (form.first.trim() !== start.first.trim() || form.middle.trim() !== start.middle.trim() || form.last.trim() !== start.last.trim() || patch.kind) {
      if (!form.first.trim() && !form.middle.trim() && !form.last.trim()) return;
      patch.first_name = form.first.trim() || null;
      patch.middle_name = form.middle.trim() || null;
      patch.last_name = form.last.trim() || null;
    }
    if (!Object.keys(patch).length) { onClose(); return; }
    if ('address' in patch) patch.house_number = null; // the number is read off the line
    let at = moved ? pin : null;
    if (moved && !at && patch.address) {
      const found = await lookupAddress(form.address);
      if (found) at = { lat: found.lat, lng: found.lng };
    }
    if (at) Object.assign(patch, { lat: at.lat, lng: at.lng });
    const res = await act.run('person.update', { id: person.id, ...patch });
    if (!res) return;
    onClose(moved && patch.address && !at ? pt('people.pf.savedFinding') : pt('people.pf.saved'));
  };

  const addrHint = !moved ? null
    : !form.address.trim() ? pt('people.pf.hint.noAddress')
      : located ? pt('people.pf.hint.moves') : pt('people.pf.hint.found');

  const kindField = (
    <div className="field" style={{ flex: '0 1 150px' }}>
      <label htmlFor="ed-kind">{pt('people.pf.kind')}</label>
      <select id="ed-kind" className="input" value={form.kind} onChange={set('kind')}>
        <option value="person">{pt('people.pf.kind.person')}</option>
        <option value="org">{pt('people.pf.kind.org')}</option>
      </select>
    </div>
  );
  return (
    <form className="inline-form pf-edit-form" onSubmit={submit} ref={formRef} aria-label={pt('people.pf.editDetails')}>
      {form.kind === 'org' ? (
        <div className="form-row">
          <div className="field">
            <label htmlFor="ed-name">{pt('people.pf.name')}</label>
            <input id="ed-name" className="input" required maxLength={300} autoFocus={focus === 'name'} value={form.name} onChange={set('name')} />
          </div>
          {kindField}
        </div>
      ) : (
        <>
          <NameFields id="ed" form={form} setForm={setForm} autoFocus={focus === 'name'} />
          <div className="form-row">{kindField}</div>
        </>
      )}
      <div className="form-row">
        <div className="field">
          <label htmlFor="ed-phone">{pt('people.pf.phone')}</label>
          <input id="ed-phone" className="input mono" type="tel" inputMode="tel" maxLength={40} autoFocus={focus === 'phone'} value={form.phone} onChange={set('phone')} />
        </div>
        <div className="field">
          <label htmlFor="ed-email">{pt('people.pf.email')}</label>
          <input id="ed-email" className="input" type="email" maxLength={320} autoFocus={focus === 'email'} value={form.email} onChange={set('email')} />
        </div>
      </div>
      <div className="form-row">
        <div style={{ flex: '3 1 220px' }}>
          <AddressField id="ed-address" value={form.address} autoFocus={focus === 'address'} placed={moved && Boolean(pin)}
            onChange={(val) => { setForm((f) => ({ ...f, address: val })); setPin(null); }}
            onPick={(a) => { setForm((f) => ({ ...f, address: a.address, unit: a.unit || f.unit, city: a.city || f.city, postal: a.postal || f.postal })); setPin(pinOf(a)); }}
            hint={addrHint} />
        </div>
        <div className="field" style={{ flex: '0 1 90px' }}>
          <label htmlFor="ed-unit">{pt('people.pf.unit')}</label>
          <input id="ed-unit" className="input" maxLength={40} list="ed-unit-words" value={form.unit} onChange={set('unit')} />
          <UnitSuggestions id="ed-unit-words" />
        </div>
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="ed-city">{pt('people.pf.city')}</label>
          <input id="ed-city" className="input" maxLength={120} value={form.city} onChange={set('city')} />
        </div>
        <div className="field" style={{ flex: '0 1 120px' }}>
          <label htmlFor="ed-postal">{pt('people.pf.postal')}</label>
          <input id="ed-postal" className="input mono" maxLength={20} value={form.postal} onChange={set('postal')} />
        </div>
      </div>
      {act.error && <p className="error">{act.error}</p>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary pp-btn" disabled={act.busy}>{pt('people.pf.save')}</button>
        <button type="button" className="btn btn-quiet pp-btn" onClick={() => onClose()}>{pt('people.pf.cancel')}</button>
      </div>
    </form>
  );
}

// editing: null, or the field the form opens on (the header's Edit, a tap on
// a line, or "Edit details" — the page holds it so the header can open it).
function Details({ person, household, atHouse = [], refresh, desk, me, editing, setEditing, move = null }) {
  const [saved, setSaved] = useState(null);
  // The number dials from your own phone only when calls through the campaign are off.
  const ownDialler = textingOn(useTextingStatus(me)).voice === false;
  if (desk && editing) {
    return <EditDetailsForm key={editing} person={person} refresh={refresh} focus={editing} onClose={(said) => { setEditing(null); setSaved(said || null); }} />;
  }
  // "Basement suite · 10388 134 St": at a house with suites its words are
  // the house's ("Suite B"), as the map and the walk list say them.
  const addr = [
    person.address ? doorLine(person, atHouse.length ? 'house' : 'door') : '',
    [person.city, person.postal].filter(Boolean).join('  '),
  ].filter(Boolean);
  const none = <span className="muted">—</span>;

  return (
    <>
      <ul className="contact-lines">
        <li>
          <span className="k">{pt('people.pf.phone')}</span>
          <span className="v">{person.phone
            ? (ownDialler && !noCalls(person) ? <a className="mono" href={telHref(person.phone)}>{person.phone}</a> : <span className="mono">{person.phone}</span>)
            : none}</span>
        </li>
        {desk && (
          <li>
            <span className="k">{pt('people.pf.email')}</span>
            <span className="v">{person.email ? (person.email_why ? person.email : <a href={`mailto:${person.email}`}>{person.email}</a>) : none}</span>
          </li>
        )}
        {!desk && (
          <li className="contact-lines__fix">
            <span className="k" />
            <span className="v">
              <QuickDetails person={person} me={me} onSaved={() => refresh()} />
            </span>
          </li>
        )}
        <li>
          <span className="k">{pt('people.pf.address')}</span>
          <span className="v addr-lines">{addressWords(person, move, desk) || (addr.length ? addr.map((l, i) => <div key={i}>{l}</div>) : none)}</span>
          {person.address && (
            <span className="act">
              <Link className="btn btn-quiet pp-btn" to={`/map?person=${person.id}`}>
                {person.lat != null && person.lng != null ? pt('people.pf.onMap') : pt('people.pf.placePin')}
              </Link>
            </span>
          )}
        </li>
      </ul>

      {person.note && (
        <div className="pf-their-note">
          <span className="eyebrow">{pt('people.pf.theirNote')}</span>
          <p>{person.note}</p>
        </div>
      )}

      {desk && <SocialsBlock person={person} refresh={refresh} />}

      {person.address && (desk || household.length > 0) && (
        <>
          <div className="card-head pf-sub"><span className="eyebrow">{pt('people.pf.sameAddress')}</span></div>
          {household.length === 0
            ? <p className="pf-empty">{pt('people.pf.noOneElse')}</p>
            : (
              <ul className="list-plain">
                {household.map((h) => (
                  <li key={h.id}>
                    <Link to={`/people/${h.id}`}>{h.name}</Link>
                    {h.rating && <RatingChip code={h.rating} who />}
                  </li>
                ))}
              </ul>
            )}
        </>
      )}
      {/* The other doors at this house (a main door and its suites): each
          its own door, its first person one tap away. */}
      {person.address && atHouse.length > 0 && (
        <p className="pf-athouse">
          {pt('people.pf.alsoHere')}{' '}
          {atHouse.map((h, i) => (
            <span key={`${h.unit}:${h.first_id || i}`}>
              {i > 0 && ' · '}
              {h.first_id
                ? <Link to={`/people/${h.first_id}`}>{pt('people.pf.unitPeople', { n: h.people, count: h.people, unit: h.unit_words })}</Link>
                : <span>{pt('people.pf.unitNobody', { unit: h.unit_words })}</span>}
            </span>
          ))}
        </p>
      )}

      {/* About the person, not the phone: its own row at the end of Details. */}
      {!desk && <div className="pf-iknow"><IKnowThem person={person} me={me} /></div>}

      {desk && (
        <div className="pf-row-acts">
          {saved && <span className="pf-saved" role="status">✓ {saved}</span>}
          <button type="button" className="btn pp-btn" onClick={() => setEditing('name')}>{pt('people.pf.editDetails')}</button>
        </div>
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tags, roles, signs, shifts, gifts, history
// ─────────────────────────────────────────────────────────────────────────────
function Tags({ person, refresh, desk }) {
  const [editing, setEditing] = useState(false);
  const act = useAction(refresh);
  const tags = Array.isArray(person.tags) ? person.tags : [];
  // Only what changed (person.tag): with no signal it waits on this device
  // and never undoes a tag someone else changed meanwhile.
  const save = (next) => {
    const add = next.filter((t) => !tags.includes(t));
    const remove = tags.filter((t) => !next.includes(t));
    if (add.length || remove.length) act.run('person.tag', { id: person.id, add, remove }, { who: person.name });
  };
  if (desk && editing) {
    return (
      <>
        <TagEditor
          tags={tags}
          suggestions={SUGGESTED_TAGS}
          disabled={act.busy}
          autoFocus
          onChange={save}
        />
        {act.error && <p className="error">{act.error}</p>}
        <div className="pf-row-acts">
          <button type="button" className="btn pp-btn" onClick={() => setEditing(false)}>{pt('people.pf.done')}</button>
        </div>
      </>
    );
  }
  return (
    <>
      {tags.length === 0
        ? <p className="pf-empty">{pt('people.pf.noTags')}</p>
        : (
          <div className="tag-chips">
            {tags.map((t) => (
              <Link key={t} to={`/people?tag=${encodeURIComponent(t)}`} className="chip pf-chip-link">{tagWord(t)}</Link>
            ))}
          </div>
        )}
      {desk && (
        <div className="pf-row-acts">
          <button type="button" className="btn pp-btn" onClick={() => setEditing(true)}>{pt('people.pf.editTags')}</button>
        </div>
      )}
    </>
  );
}

function Roles({ person, roles, refresh, desk }) {
  const [role, setRole] = useState('');
  const [detail, setDetail] = useState('');
  const act = useAction(refresh, { needsSignal: true });
  const def = VOLUNTEER_ROLES.find((r) => r.code === role);
  // What the second box asks for. One role's is an example of places, which
  // a campaign with its own set-up words its own way (brand.js ex).
  const hint = def?.code === 'community_committee' ? ex('role.community', def.detail) : def?.detail;
  const label = (code) => VOLUNTEER_ROLES.find((r) => r.code === code)?.label || code;

  const add = async (e) => {
    e.preventDefault();
    if (!role) return;
    const res = await act.run('volunteer.assign', { person_id: person.id, role, detail: detail.trim() || undefined });
    if (res) { setRole(''); setDetail(''); }
  };

  return (
    <>
      {roles.length === 0
        ? <p className="pf-empty">{pt('people.pf.noneYet')}</p>
        : (
          <div className="role-chips">
            {roles.map((r) => (
              <span key={r.id} className="chip removable">
                {label(r.role)}{r.detail ? <span className="d"> · {r.detail}</span> : null}
                {desk && (
                  <button type="button" className="chip-x" aria-label={pt('people.pf.removeRole', { role: label(r.role) })} disabled={act.busy}
                    onClick={() => act.run('volunteer.unassign', { id: r.id })}>×</button>
                )}
              </span>
            ))}
          </div>
        )}
      {desk && (
        <form className="role-add" onSubmit={add}>
          <div className="field">
            <label htmlFor="role-pick">{pt('people.pf.addRole')}</label>
            <select id="role-pick" className="input" value={role} onChange={(e) => { setRole(e.target.value); setDetail(''); }}>
              <option value="">—</option>
              {VOLUNTEER_ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
            </select>
          </div>
          {hint && (
            <div className="field">
              <label htmlFor="role-detail">{hint}</label>
              <input id="role-detail" className="input" maxLength={200} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder={hint} />
            </div>
          )}
          <button type="submit" className="btn pp-btn" disabled={!role || act.busy}>{pt('people.pf.add')}</button>
        </form>
      )}
      {act.error && <p className="error">{act.error}</p>}
    </>
  );
}

function Signs({ person, signs, refresh, desk }) {
  const act = useAction(refresh, { needsSignal: true });
  // sign.cancel (GET /api/actions, same key as the door card): only then can a
  // request that never went up be taken back from here.
  const actions = useQuery({ queryKey: ['actions'], queryFn: () => apiGet('/actions'), staleTime: 5 * 60_000 });
  const canCancel = Array.isArray(actions.data?.actions) && actions.data.actions.includes('sign.cancel');
  const kindLabel = (k) => SIGN_KINDS.find((s) => s.code === k)?.label || k;
  // A sign goes to an address: with none on file there's nowhere to put it.
  const noAddress = !String(person.address || '').trim();
  const setStatus = (s, v) => (v === SIGN_CANCEL
    ? act.run('sign.cancel', { id: s.id })
    : act.run('sign.update', { id: s.id, status: v }));
  return (
    <>
      {signs.length === 0 && <p className="pf-empty">{pt('people.pf.noSigns')}</p>}
      {signs.map((s) => {
        const cancelable = canCancel && s.status === 'requested';
        const options = cancelable ? ['requested', 'installed', SIGN_CANCEL] : SIGN_STATUSES;
        return (
          <div key={s.id} className="sign-row">
            <span>
              <strong>{kindLabel(s.kind)}</strong>
              {s.note ? <span className="muted"> · {s.note}</span> : null}
            </span>
            <span className="head-actions">
              <span className={STATUS_CHIP[s.status] || 'chip'}>{SIGN_STATUS_WORD[s.status] || s.status}</span>
              <select className="input" aria-label={pt('people.pf.signStatus')} value={s.status} disabled={act.busy}
                onChange={(e) => setStatus(s, e.target.value)}>
                {options.map((st) => (
                  <option key={st} value={st}>{st === SIGN_CANCEL ? pt('people.pf.cancelRequest') : SIGN_STATUS_WORD[st] || st}</option>
                ))}
              </select>
            </span>
          </div>
        );
      })}
      <div className="card-head pf-sub"><span className="eyebrow">{pt('people.pf.requestSign')}</span></div>
      <div className="pf-row-acts" style={{ marginTop: 0 }}>
        {SIGN_BUTTONS.map((k) => (
          <button key={k.code} type="button" className="btn pp-btn" disabled={act.busy || noAddress} title={k.label}
            onClick={() => act.run('sign.place', { kind: k.code, person_id: person.id })}>
            {SIGN_SHORT[k.code] || k.label}
          </button>
        ))}
      </div>
      {noAddress && (
        <p className="hint" style={{ marginTop: 'var(--s-2)' }}>
          {desk ? pt('people.pf.noAddressDesk') : pt('people.pf.noAddressVolunteer')}
        </p>
      )}
      {act.error && <p className="error">{act.error}</p>}
    </>
  );
}

// A shift's time on the campaign's clock (tz), as every shift screen says it.
function Shifts({ shifts, tz }) {
  if (shifts.length === 0) {
    return <p className="pf-empty">{pt('people.pf.noShifts', { link: <Link key="link" to="/shifts">{pt('people.pf.seeShifts')}</Link> })}</p>;
  }
  return (
    <ul className="list-plain">
      {shifts.map((s) => (
        <li key={s.assignment_id}>
          <span>
            <Link to={`/shifts/${s.id}`}>{s.title}</Link>
            <br />
            <span className="muted mono" style={{ fontSize: 12 }}>{whenText(s.starts_at, tz)}{s.location ? ` · ${placeLabel(s.location)}` : ''}</span>
          </span>
          <span className={STATUS_CHIP[s.status] || 'chip'}>{String(s.status || '').replace('_', ' ')}</span>
        </li>
      ))}
    </ul>
  );
}

const slatesOf = (me) => (Array.isArray(me?.org?.slates) && me.org.slates.length ? me.org.slates : FALLBACK_SLATES);
function Gifts({ person, gifts, totals, slates = FALLBACK_SLATES }) {
  return (
    <>
      {totals.length > 0 && (
        <div className="chip-row" style={{ margin: '0 0 var(--s-3)' }}>
          {/* total_cents is a sum()::bigint — may arrive as a string; fmtMoney coerces with Number() */}
          {totals.map((t) => (
            <span key={t.year} className="chip">
              {t.year} · <strong className="mono">{fmtMoney(Number(t.total_cents))}</strong>
            </span>
          ))}
        </div>
      )}
      {gifts.length === 0
        ? <p className="pf-empty">{pt('people.pf.noGifts')}</p>
        : (
          <ul className="pf-gifts">
            {gifts.map((g) => (
              <li key={g.id}>
                <span className="amt">{fmtMoney(g.amount_cents)}</span>
                <span className="when">{fmtDate(g.date)}</span>
                {g.method && <span className="chip">{g.method}</span>}
                {g.cadence === 'monthly'
                  ? <span className="chip chip-ok">{pt('people.pf.gift.monthly')}</span>
                  : <span className="chip chip-ghost">{pt('people.pf.gift.oneTime')}</span>}
                {slates.length > 1 && g.slate && g.slate !== slates[0].code && <span className="chip" title={pt('people.pf.gift.slate')}>{slateLabel(g.slate, slates)}</span>}
                {g.flagged && <span className="chip chip-warn" title={g.flag_reason || ''}>{pt('people.pf.gift.flagged')}</span>}
                {g.source === 'import' && <span className="chip" title={pt('people.pf.gift.importedWhy')}>{pt('people.pf.gift.imported')}</span>}
                {g.note && <span className="note">{g.note}</span>}
              </li>
            ))}
          </ul>
        )}
      <div className="pf-row-acts">
        <Link className="btn pp-btn" to={`/money?new=1&person=${person.id}`}>{pt('people.pf.logGift')}</Link>
      </div>
    </>
  );
}

// History is components/PersonTimeline.jsx: one list of everything. A
// contact still on this device goes to it in a row's words, as History has
// always said them ("Door · No answer", the note under it).
const waitingRow = (c) => ({
  id: c.id, at: c.created_at, pending: true, label: CHANNEL_LABEL[c.channel] || c.channel,
  title: OUTCOME_LABEL[c.outcome] || c.outcome, rating: c.rating || null, detail: c.note || null,
});

// ─────────────────────────────────────────────────────────────────────────────
// The screen
// ─────────────────────────────────────────────────────────────────────────────
export default function Person() {
  const { id } = useParams();
  const { me } = useOutletContext() ?? {};
  const desk = canDesk(me);
  const queryClient = useQueryClient();
  const [savedChannel, setChannel] = useChannel(id);
  // Desks open on the history; volunteers on phone + address.
  const location = useLocation();
  // "3 more" on the Calls card's key line opens their Knows (#knows).
  const [open, setOpen] = useState(() => (desk ? { history: true, ...(location.hash === '#knows' ? { knows: true } : {}) } : { details: true }));
  const [editing, setEditing] = useState(null); // the details form, open on this field (desk)
  // Which "Where did … go?" panel is open: the rate card's (after a Moved
  // tap) or the desk's move lines' — one at a time.
  const [movePanel, setMovePanel] = useState(null); // 'rate' | 'lines' | null
  useEffect(() => { setMovePanel(null); }, [id]);
  const ratingRef = useRef(null);
  const toggle = (key) => () => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const scale = useScale();

  const profile = useQuery({
    queryKey: ['person', id],
    queryFn: () => apiGet(`/persons/${id}`),
  });
  const ladders = usePersonLadders(id, desk); // engagement level + ladders (desk only)
  const answers = usePersonAnswers(id, desk); // survey answers (desk only)
  const fields = usePersonFields(id); // profile fields (a volunteer gets only theirs)
  const knows = usePersonKnows(id, desk); // who they know (desk only)
  // Knows opens by itself when they know anyone, unless it was opened or
  // closed by hand already.
  const knowsCount = knows.data?.knows?.length || 0;
  useEffect(() => {
    if (desk && knowsCount > 0) setOpen((o) => (o.knows === undefined ? { ...o, knows: true } : o));
  }, [desk, id, knowsCount]);
  const history = usePersonTimeline(id, desk); // History: everything, newest first (desk only)
  // What's saved on this device and not sent yet (a rating, a note, tags) is
  // shown as it will be, and said once under the name.
  const outbox = useOutbox();
  const online = useOnline();
  const device = useThisDevice();
  // The "Email Jane Doe" sheet (Gmail): null, or { draft } while open.
  const [emailing, setEmailing] = useState(null);
  const toast = useToast();
  // Back from Google's connect page (the sheet's "Connect again"): what it
  // said, once, and the sheet reopened with what was written.
  const googleCode = useGoogleReturn();
  const gmail = useGmail(desk);
  useEffect(() => {
    // Connecting Gmail's words, not sign-in's ("…or use your password").
    if (googleCode) toast.show(connectWords(googleCode));
  }, [googleCode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Back with a draft, connected or not (Cancel at Google, Google said no):
  // the message is on screen again, with what's in the way and the way back,
  // and taken now so it never pops up later unasked.
  useEffect(() => {
    if (!desk || emailing || (!gmail.data && !gmail.isError)) return;
    const draft = takeDraft(id);
    if (draft) setEmailing({ draft, said: notReadySaid(gmail.data) });
  }, [desk, id, gmail.data, gmail.isError]); // eslint-disable-line react-hooks/exhaustive-deps

  // Awaited by useAction so controls stay disabled until the profile refetches.
  // Covers the map (['doors']: pins, ratings, unlocated count after an address
  // edit), signs, Today, housemates' profiles, and Outreach's press audience
  // (['blasts'].mediaContacts counts media-tagged people with an email).
  const refresh = () => invalidatePersonData(queryClient);

  // Call / Text at the top: preset the channel, bring the rating card into view.
  const onLog = (ch) => {
    setChannel(ch);
    ratingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // The sheet closed: sent from Gmail, or handed to the mail app ('mailto').
  const emailDone = (how) => {
    setEmailing(null);
    if (how === 'sent') toast.show(pt('people.pf.sentGmail'));
    if (how) onLog('email');
  };
  // An entry in History that leads to a section here ("#gifts"): open it,
  // bring it into view, and put the keyboard on its heading.
  const openSection = (key) => {
    setOpen((o) => ({ ...o, [key]: true }));
    const sec = document.getElementById(`pf-${key}`);
    sec?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    sec?.querySelector('.pf-sec__btn')?.focus({ preventScroll: true });
  };

  const loaded = Boolean(profile.data?.person);
  useEffect(() => {
    if (loaded && desk && location.hash === '#knows') document.getElementById('pf-knows')?.scrollIntoView({ block: 'start' });
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  if (profile.isLoading) return <p className="muted">{pt('people.pf.loading')}</p>;
  // No signal and never opened here: they're there, it just can't load yet.
  if (noSignal(profile)) {
    return (
      <div className="pf-page">
        <BackLink desk={desk} />
        <p className="pp-offline" role="status">{pt('people.pf.noSignal')}</p>
      </div>
    );
  }
  if (profile.isError || !profile.data?.person) {
    // Only the server saying so means they're gone (a 502 mid-deploy doesn't).
    const gone = profile.error?.status === 404 || (!profile.isError && !profile.data?.person);
    return (
      <div className="pp-empty">
        <p>{profile.error?.status === 410 ? pt('people.pf.deleted') : gone ? pt('people.pf.gone') : noAnswer(profile.error) ? pt('people.pf.noAnswerSignal') : profile.error.message}</p>
        {profile.error?.body?.merged_into && (
          <Link className="btn btn-primary pp-btn" to={`/people/${profile.error.body.merged_into}`} replace>{pt('people.pf.merged')}</Link>
        )}
        <BackLink desk={desk} className="btn pp-btn" />
      </div>
    );
  }
  // Volunteers get gifts: [], totals: [], donor: null from the server.
  const {
    person, gifts = [], totals = [], contacts = [], roles = [], signs = [], shifts = [], donor = null, household = [],
  } = applyOutboxToProfile(profile.data, outbox.items);
  const waiting = pendingAbout(outbox.items, person.id);
  // Contacts still on this device: History shows them first, "Not sent yet".
  const notSent = contacts.filter((c) => c.pending).map(waitingRow);
  // Ladders and Answers come with reads of their own (none with no signal):
  // History leads to a section only while it's on the page.
  const showLadders = desk && (ladders.data?.runs?.length > 0 || ladders.data?.followups?.length > 0);
  const showAnswers = desk && answers.data?.answers?.length > 0;
  const linkedSections = ['signs', 'gifts', ...(showLadders ? ['ladders'] : []), ...(showAnswers ? ['answers'] : [])];
  const tags = Array.isArray(person.tags) ? person.tags : [];
  const thisYear = totals.find((t) => String(t.year) === String(new Date().getFullYear()));
  const last = contacts[0];
  const channel = savedChannel || firstChannel(person);
  // The header already shows the rating: the line adds when and how.
  const lastWhat = last && (last.rating
    ? (last.rating === person.rating ? '' : ratingText(scale, last.rating))
    : OUTCOME_LABEL[last.outcome] || last.outcome);

  return (
    <div className="pf-page">
      <Header person={person} donor={donor} me={me} desk={desk} onLog={onLog} onEmail={() => setEmailing({ draft: null })} emailing={Boolean(emailing)} contacted={contacts.length > 0} level={ladders.data?.level}
        onEdit={() => { setOpen((o) => ({ ...o, details: true })); setEditing('name'); }}
        keyLine={desk ? <ProfileKeyTies query={knows} household={household} onMore={() => openSection('knows')} /> : null} />
      {waiting > 0 && (
        <p className="ds-waiting" role="status">Saved on {device} — {online ? 'sends soon' : 'sends when you’re back online'}</p>
      )}

      {desk && emailing && (
        <EmailSheet key={`email-${person.id}`} person={person} gmail={gmail.data} draft={emailing.draft} said={emailing.said}
          onClose={(how) => emailDone(how)} onSent={() => { emailDone('sent'); refresh(); }} />
      )}
      {/* Moved: Needs an address, Address unknown, Moved here — the desk's lines and their Undo. */}
      {desk && (
        <ProfileMove key={`move-${person.id}`} person={person} move={profile.data.latest_move || null} open={Boolean(profile.data.move_open)}
          contacts={contacts} household={household} refresh={refresh} hidden={movePanel === 'rate'}
          onPanel={(on) => setMovePanel(on ? 'lines' : null)} />
      )}
      <RatingCard key={person.id} person={person} refresh={refresh} channel={channel} setChannel={setChannel} cardRef={ratingRef}
        canMove={desk || profile.data.may_move === true} desk={desk} household={household}
        onMoving={(on) => setMovePanel(on ? 'rate' : null)} elsewhere={movePanel === 'lines'} />
      {/* Undecided or not rated: a supporter who knows them (desk). */}
      {desk && <KnowsNudge query={knows} person={person} />}

      {/* Volunteers get one line instead of the full history. */}
      {!desk && last && (
        <p className="pf-last">
          {pt('people.pf.lastContact', { what: `${fmtShort(last.created_at)} · ${CHANNEL_LABEL[last.channel] || last.channel}${lastWhat ? ` · ${lastWhat}` : ''}` })}
        </p>
      )}

      <div className="pf-sections">
        <Section name="Details" title={pt('people.pf.sec.details')} open={!!open.details} onToggle={toggle('details')}>
          <Details person={person} household={household} atHouse={profile.data.at_house || []} refresh={refresh} desk={desk} me={me} editing={editing} setEditing={setEditing}
            move={profile.data.latest_move || null} />
        </Section>
        {/* The campaign's own fields (People → More → Profile fields); with no signal and no copy, it says so.
            The desk always has it: the voter number lives here (ext/voternumber). */}
        {(desk || fields.data?.fields?.length > 0 || noSignal(fields)) && (
          <Section name="More details" title={pt('people.pf.sec.more')} count={filledCount(fields) || ''} open={!!open.more} onToggle={toggle('more')}>
            {desk && <PersonSources key={`sources-${person.id}`} personId={person.id} />}
            {desk && <VoterNumber key={`voter-${person.id}`} personId={person.id} />}
            {desk && <SocialsTyped person={person} />}
            {(!desk || fields.data?.fields?.length !== 0) && <PersonFields key={person.id} query={fields} personId={person.id} manager={me?.role === 'manager'} tags={desk ? tags : []} />}
          </Section>
        )}
        {desk && (
          <Section name="Knows" title={pt('people.pf.sec.knows')} count={knows.data?.knows?.length || ''} open={!!open.knows} onToggle={toggle('knows')}>
            <PersonKnows person={person} query={knows} me={me} />
          </Section>
        )}
        {/* Tags and roles are desk work: volunteers can't change them (person.update / volunteer.* are desk-only). */}
        {desk && (
          <Section name="Tags" title={pt('people.pf.sec.tags')} count={tags.length || ''} open={!!open.tags} onToggle={toggle('tags')}>
            <Tags person={person} refresh={refresh} desk={desk} />
          </Section>
        )}
        {desk && (
          <Section name="Volunteer roles" title={pt('people.pf.sec.roles')} count={roles.length || ''} open={!!open.roles} onToggle={toggle('roles')}>
            <Roles person={person} roles={roles} refresh={refresh} desk={desk} />
          </Section>
        )}
        <Section name="Signs" title={pt('people.pf.sec.signs')} count={signs.length || ''} open={!!open.signs} onToggle={toggle('signs')}>
          <Signs person={person} signs={signs} refresh={refresh} desk={desk} />
        </Section>
        {/* Shifts and the full history are desk views; volunteers have Shifts and the line above. */}
        {desk && (
          <Section name="Shifts" title={pt('people.pf.sec.shifts')} count={shifts.length || ''} open={!!open.shifts} onToggle={toggle('shifts')}>
            <Shifts shifts={shifts} tz={zoneOf(me)} />
          </Section>
        )}
        {desk && (
          <Section name="Gifts" title={pt('people.pf.sec.gifts')} count={thisYear ? fmtMoney(Number(thisYear.total_cents)) : gifts.length || ''}
            open={!!open.gifts} onToggle={toggle('gifts')}>
            <Gifts slates={slatesOf(me)} person={person} gifts={gifts} totals={totals} />
          </Section>
        )}
        {showLadders && (
          <Section name="Ladders" title={pt('people.pf.sec.ladders')} count={ladders.data.runs.filter((r) => r.status !== 'done').length || ''} open={!!open.ladders} onToggle={toggle('ladders')}>
            <PersonLadders data={ladders.data} name={person.name} />
          </Section>
        )}
        {showAnswers && (
          <Section name="Answers" title={pt('people.pf.sec.answers')} count={answers.data.answers.length} open={!!open.answers} onToggle={toggle('answers')}>
            <PersonAnswers query={answers} />
          </Section>
        )}
        {desk && (
          <Section name="History" title={pt('people.pf.sec.history')} count={timelineCount(history, notSent.length)} open={!!open.history} onToggle={toggle('history')}>
            <PersonTimeline key={person.id} personId={person.id} name={person.name} all={history} pending={notSent}
              sections={linkedSections} onSection={openSection} />
          </Section>
        )}
        {/* Texts through the campaign's number with this person (desk). */}
        {desk && <TextingPersonLink personId={person.id} />}
        {/* The first agent drafts a first text; a manager decides (Settings → Agents). */}
        {desk && !noTexts(person) && <AgentFirstText person={person} />}
      </div>
      {/* A manager, with the campaign's switch on (components/DeletePeople.jsx). */}
      <DeletePersonLine me={me} person={person} />
      {toast.msg && <div className="toast gm-toast" role="status">{toast.msg}</div>}
    </div>
  );
}
