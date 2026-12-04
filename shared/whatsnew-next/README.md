# Changes that are in no release note yet

One small file per pull request: `<branch's short name>.json` (lower-case
letters, digits and hyphens). It holds what a client or a tester would
notice, in the release note's own item shape:

```json
[
  { "kind": "fix", "text": "The volunteer calendar shows shifts you can sign up for." }
]
```

- `kind` is `fix`, `new` (it also names its `feature`) or `change`.
- `text` is one line of 90 characters or fewer, in plain words.
- A pull request with nothing a client or tester would notice adds no file.

Staging reads this folder as it is and lists it under "Upcoming changes". A
client's server never shows it, nor does the demo, nor any service that
follows the `production` branch.

On Wednesday `node scripts/whatsnew-build.mjs --cut <yyyy-mm-dd>` (the day
the release will be promoted: a note is named for the day it reaches
production, `docs/PROMOTE.md`) turns these files into that release's note and deletes them
(`docs/PROMOTE.md`). Do not put the list in `docs/releases/`: Promote reads
every file there as a note.
