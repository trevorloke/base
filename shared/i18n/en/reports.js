// English words for Data and Reports (area `reports`). So far only the
// newest: the nightly check of the books on Data → Check the records
// (web/src/pages/Data.jsx; the check is server/lib/bookcheck.js). They go
// through t() so a later translation needs no rewrite; the words written
// before them are still in those files. Not translated yet.
export default {
  // ── The nightly check of the books ──
  'reports.books.nightlyOk': 'Checked by itself {when}: {entries} entries check out.',
  'reports.books.nightlyBroken': 'Last night’s check failed at entry {entry}: something changed the record after it was written. Tell base.win support today, and don’t delete anything in the meantime.',
};
