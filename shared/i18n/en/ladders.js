// English words for ladders (area `ladders`). So far only the newest lines
// of a "Send to a web address" step's log: who is never sent (a sample
// person) and where nothing is sent from (staging). They go through t()
// (web/src/components/LaddersWords.js) so a later translation needs no
// rewrite; the lines written before them are still in that file. Not
// translated yet. The server decides which line applies
// (server/ext/ladders/engine.js); server/test/ladders-words.test.js holds
// the words.
export default {
  // ── A "Send to a web address" step's log ──
  'ladders.hook.skippedSample': 'Skipped — sample person',
  'ladders.hook.stagingNotSent': 'Staging: not sent',
  // On the person's row of the ladder: {to} is the step's label.
  'ladders.hook.rowSample': 'not sent to {to} (sample person)',
};
