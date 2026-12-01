// "1 saved change was for someone since deleted": a phone's queued knock,
// tag or sign for a person a manager has deleted is dropped (offline.js),
// and said here once, with no name. A change that named several people goes
// on for the rest: "2 people in that change were since deleted and left out."
import { useEffect, useState } from 'react';
import { DELETED_WRITES_EVENT } from '../peopleDeleted.js';

export default function DeletedWrites() {
  const [n, setN] = useState(0);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const on = (e) => (e.detail?.leftOut ? setLeft((cur) => cur + (e.detail?.n || 1)) : setN((cur) => cur + (e.detail?.n || 1)));
    window.addEventListener(DELETED_WRITES_EVENT, on);
    return () => window.removeEventListener(DELETED_WRITES_EVENT, on);
  }, []);
  if (!n && !left) return null;
  return (
    <div className="toast" role="status" data-testid="deleted-writes">
      {n > 0 && <>{n.toLocaleString('en-CA')} saved {n === 1 ? 'change was' : 'changes were'} for someone since deleted.{' '}</>}
      {left > 0 && <>{left.toLocaleString('en-CA')} {left === 1 ? 'person' : 'people'} in a change {left === 1 ? 'was' : 'were'} since deleted and left out.{' '}</>}
      <button type="button" className="btn btn-quiet" onClick={() => { setN(0); setLeft(0); }}>OK</button>
    </div>
  );
}
