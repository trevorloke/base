// The card every signed-out screen sits on (sign in, set up, join, the
// two-step gate, "not for your role"): the campaign leads — its logo, or its
// initials and its name — and base.win is the quiet line at the foot, with
// the version this place runs and a link to what changed.
//   org      the campaign's name, when the screen knows it
//   staging  say "Staging" beside it, so nobody mistakes it for production
//   demo     say "Demo · made-up data" instead (the public demo, BASE_ENV=demo)
import { t as demoT } from '../demo.js';
import BrandMark, { HAS_LOGO } from './BrandMark.jsx';
import Fineprint from './Fineprint.jsx';

export default function AuthPage({ org, staging = false, demo = false, className = '', children }) {
  return (
    <div className={`auth-page${className ? ` ${className}` : ''}`}>
      {(org || HAS_LOGO || staging || demo) && (
        <div className={`auth-head${HAS_LOGO ? ' has-logo' : ''}`}>
          <BrandMark name={org} />
          {org && <span className="brand-org">{org}</span>}
          {staging && <span className="env-badge">Staging</span>}
          {demo && !staging && <span className="env-badge env-badge--demo">{demoT('demo.label')}</span>}
        </div>
      )}
      {children}
      {/* base.win, and which version this place runs (components/Fineprint.jsx). */}
      <p className="auth-foot"><Fineprint as="span" brandClass="brand" /></p>
    </div>
  );
}
