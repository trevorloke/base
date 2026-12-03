// What changed, release by release (FINEPRINT 6.2): the page the version
// line links to. It reads the same signed in, signed out and with no
// signal: the notes are in this build (shared/whatsnew.json, compiled from
// docs/releases/ by scripts/whatsnew-build.mjs), in this screen's own file,
// which the service worker keeps with the rest of the build.
//   /whats-new          the newest 8 releases, newest first
//   /whats-new/<id>     one release; a name that is none shows the list
//   /whats-new/next     the changes in no release yet, as the server lists
//                       them (GET /api/version `upcoming`). A client's
//                       server lists none, so there it shows the list.
// No buttons: turning a feature on is Settings' job. On a campaign's own
// website address the app does not answer at all, so this page is never on
// a public website. On the demo there is no such page (owner, Dec 1 2026:
// version information is the owner's own): it goes to the app's start.
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import notes from '@base-win/shared/whatsnew.json';
import { dateWords, dayIn, idLabel, isReleased, noteDay, saysOff } from '@base-win/shared/version';
import AuthPage from '../components/AuthPage.jsx';
import { useVersion } from '../components/Fineprint.jsx';
import { PAGE } from '../components/FineprintWords.js';
import { versionHidden } from '../demo.js';
import './whatsnew.css';

const RELEASES = Array.isArray(notes?.releases) ? notes.releases : [];
const ORDER = ['fix', 'change', 'new'];

// Fixed, Changed, New: each a list of the items' own words.
function Items({ items, level = 3 }) {
  const H = `h${level}`;
  return ORDER.filter((k) => items.some((it) => it.kind === k)).map((k) => (
    <section key={k} className="wn-kind">
      <H className="wn-kind__title">{PAGE.kinds[k]}</H>
      <ul className="wn-list">
        {items.filter((it) => it.kind === k).map((it) => (
          <li key={it.text}>{it.text}{k === 'new' && !saysOff(it) && <span className="wn-off"> · {PAGE.off}</span>}</li>
        ))}
      </ul>
    </section>
  ));
}

// A note's day (shared/version.js noteDay): "Released Dec 7, 2026" on a
// released place, the bare day where it is not released (staging cannot
// know whether Promote has run), and, before the note's day where the
// reader is, "Not yet released" where it is not released and no day at all
// where it is. Never a day still to come.
function When({ date, released }) {
  const d = noteDay(date, dayIn(new Date().toISOString()), released);
  if (!d) return null;
  if (d.kind === 'notYet') return <p className="wn-when">{PAGE.day.notYet}</p>;
  const day = <time dateTime={d.date}>{dateWords(d.date)}</time>;
  return <p className="wn-when">{d.kind === 'released' ? <>{PAGE.day.released} {day}</> : day}</p>;
}

function Note({ release, released }) {
  const next = Array.isArray(release.next) ? release.next : [];
  return (
    <article className="wn-note" id={release.id} data-release={release.id}>
      <h2 className="wn-note__title">{PAGE.version(idLabel(release.id))}</h2>
      <When date={release.release} released={released} />
      <Items items={release.items || []} />
      {next.length > 0 && (
        <section className="wn-kind wn-next">
          <h3 className="wn-kind__title">{PAGE.next}</h3>
          <ul className="wn-list">{next.map((n) => <li key={n.text}>{n.text}</li>)}</ul>
        </section>
      )}
    </article>
  );
}

// "Back": to the screen it was opened from; opened by its own address, to
// the app (Today when signed in, Sign in when not).
function Back() {
  const navigate = useNavigate();
  const inApp = useLocation().key !== 'default';
  return (
    <p className="wn-back">
      <Link to="/" onClick={(e) => { if (inApp) { e.preventDefault(); navigate(-1); } }}>{PAGE.back}</Link>
    </p>
  );
}

export default function WhatsNewPage() {
  const { id } = useParams();
  const { v, settled } = useVersion();
  if (versionHidden(v)) return <Navigate to="/" replace />;

  if (id === 'next') {
    if (!v && !settled) return <AuthPage className="whats-new"><p className="muted" role="status">{PAGE.loading}</p></AuthPage>;
    const upcoming = v && v.env !== 'production' && Array.isArray(v.upcoming) ? v.upcoming : [];
    if (!upcoming.length) return <Navigate to="/whats-new" replace />;
    return (
      <AuthPage className="whats-new" staging={v.env === 'staging'}>
        <Back />
        <h1>{PAGE.upcomingTitle}</h1>
        <p className="wn-lead">{PAGE.upcomingLead}</p>
        <div className="wn-note" data-release="next"><Items items={upcoming} level={2} /></div>
        <p className="wn-more"><Link to="/whats-new">{PAGE.all}</Link></p>
      </AuthPage>
    );
  }

  const one = id ? RELEASES.find((r) => r.id === id) : null;
  if (id && !one) return <Navigate to="/whats-new" replace />;
  const shown = one ? [one] : RELEASES;
  return (
    <AuthPage className="whats-new">
      <Back />
      <h1>{PAGE.title}</h1>
      {shown.length ? shown.map((r) => <Note key={r.id} release={r} released={isReleased(v)} />) : <p className="muted">{PAGE.none}</p>}
      {one && RELEASES.length > 1 && <p className="wn-more"><Link to="/whats-new">{PAGE.all}</Link></p>}
    </AuthPage>
  );
}
