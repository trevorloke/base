// For the browser suite (e2e-fineprint.mjs) and screenshots: a server
// started with
//   FINEPRINT_NEXT_DIR=<folder> node --import ./server/test/fineprint-fixture.mjs server/index.js
// reads its unreleased files from that folder and not from
// shared/whatsnew-next/, so the suite decides what "not yet released" holds
// without writing into the checkout. The notes stay the repository's own,
// which is what the built app shows. Never in the Docker image
// (.dockerignore leaves server/test out), and not a setting: without this
// file loaded the name is read by nothing.
import { _setSharedForTest } from '../lib/version.js';

if (process.env.FINEPRINT_NEXT_DIR) _setSharedForTest({ next: process.env.FINEPRINT_NEXT_DIR });
