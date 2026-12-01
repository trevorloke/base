// "1 saved change was for someone since deleted": a phone's queued knock,
// tag or sign for a person a manager has deleted is dropped (offline.js),
// and said here once, with no name.
import { useEffect, useState } from 'react';
import { DELETED_WRITES_EVENT } from '../peopleDeleted.js';

export default function DeletedWrites() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const on = (e) => setN((cur) => cur + (e.detail?.n || 1));
    window.addEventListener(DELETED_WRITES_EVENT, on);
    return () => window.removeEventListener(DELETED_WRITES_EVENT, on);
  }, []);
  if (!n) return null;
  return (
    <div className="toast" role="status" data-testid="deleted-writes">
      {n.toLocaleString('en-CA')} saved {n === 1 ? 'change was' : 'changes were'} for someone since deleted.{' '}
      <button type="button" className="btn btn-quiet" onClick={() => setN(0)}>OK</button>
    </div>
  );
}
