// Settings → Services → Map background, managers: the campaign's street map,
// among the providers this server has a key for (ext/offline map.provider —
// one word kept in the campaign's settings, never a key). Each person can
// still switch on their own map (Show → Street map); this is what every map
// opens on until they do. Shown only where there are two or more.
//   s: the row ({ choices: [{ key, label }], chosen })
import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { action } from '../api.js';

export default function MapProviderPanel({ s, online }) {
  const qc = useQueryClient();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const choose = async (provider) => {
    setBusy(true); setError(null);
    try {
      await action('map.provider', { provider });
      await Promise.all([qc.invalidateQueries({ queryKey: ['connections'] }), qc.invalidateQueries({ queryKey: ['mapConfig'] })]);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="sv2-hook" role="group" aria-labelledby={`${id}-h`}>
      <p className="sv2-detail" id={`${id}-h`}>The campaign’s street map:</p>
      <div className="sv2-choices" role="radiogroup" aria-labelledby={`${id}-h`}>
        {s.choices.map((c) => (
          <button key={c.key} type="button" role="radio" aria-checked={s.chosen === c.key} className="chip sv2-choice"
            disabled={busy || !online} onClick={() => (s.chosen === c.key ? null : choose(c.key))}>{c.label}</button>
        ))}
      </div>
      <p className="sv2-for">Every map opens on it. Each person can still switch on their own phone (Map → Show → Street map).</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
