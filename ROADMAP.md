# base.win — what we build, and what we don't

base.win is one product: the campaign's people, map, field, money, outreach
and **website** in one place. Every action anyone takes — on a doorstep, on a
phone, or on the website — lands on one person record, on the map, in time
for the next conversation. The aim is to be the one app that wins an
election (Imagine Surrey's in 2030, and our next clients'), by doing a few
things better than anyone, not by doing everything.

This is the filter. Each idea had to pass: **does it help win, and can we do
it better than the market?** Researched against New/Mode, Qomon, Solidarity
Tech, Action Network and Action Builder (November 2026), and against what a
BC campaign will need in 2030.

## Build now

1. **One product, base.win.** No more Ground, Web or Air: the app is base.win,
   and **Website** is an area of the admin like People or Donations.
2. **The website, inside base.win.** Pages built from modules (hero, text,
   what we stand for, donate, join, petition, volunteer, openings, events,
   news, promise tracker, team, groups, Q&A, video, quote…) that an admin
   adds, removes, reorders, hides and edits; any number of pages; drafts,
   preview and publish; a theme (colours with a built-in contrast check,
   fonts, logo, corners); header, footer, announcement bar, SEO. Imagine
   Surrey's site is rebuilt as its template; new clients start from a clean
   generic one. Served by base.win itself on the campaign's own domain.
3. **One record, no re-keying.** Every website sign-up, petition, pledge,
   RSVP, volunteer form, message, gift and membership becomes a person and a
   typed action in base.win the moment it happens: matched to who's already
   on file, placed on the map, consent recorded (CASL / PIPA), the referrer
   credited, and usable as a People filter — so in a list, a send, a phone
   bank or a pass ("signed the SkyTrain petition").
4. **Online money, built in (Stripe).** Donations (once or monthly) and
   memberships paid by card, Apple Pay or Google Pay. The contribution limit
   is checked before checkout and again when the payment lands (refunded if
   it would go over); the eligibility declaration is required; the receipt
   goes out by itself; nothing is retyped by the treasurer.
5. **Speed to lead.** Every new volunteer or message goes to a named
   organizer — whoever knows them, else the captain of the turf they live
   in, else the office — with a 24-hour clock on their Today. (Fast
   follow-up is what the 2025 Mamdani field team credited, per City & State.)
6. **Automations that react to everything.** Ladders gain website triggers
   (signed, pledged, RSVP'd, volunteered, gave, joined), shift triggers
   (booked, attended, no-show), a text step and goals that end a ladder
   when the person does the thing.
7. **Two-step sign-in** for everyone who can see the voter file: required
   before the public website shares a server with it.
8. **Path to win.** The win number per race, supporters found against it,
   the weekly pace needed, and which turfs to work next — on the map.
9. **⌘K.** One keystroke to any screen, any person, any action.
10. **Money truth.** Gifts made in another tool come in from its file —
    matched to the donor or set aside for a person to settle, checked
    against the year's limit, with no second receipt — so the limit, the
    donor tiers and next year's lapsed list are whole. The financial
    agent's filing dates are typed in and counted down. A person carries
    the list of electors' voter number.
11. **A group calendar.** Built: one Calendar page in both apps, where each
    person sees what is on it for them — their shifts, the website's
    events, the voting days, the filing dates for the money desk, and what
    managers add for everyone, for candidates, for one candidate, for
    managers or for a team. Each entry links straight to Google Calendar,
    and each person's own calendar link keeps all of it in their calendar
    (README, *Calendars*).

## Next (in order)

- **Integrations (the integrations strategy, Dec 2, 2026).** Build the
  plumbing once, then connect many tools; base.win stays the record for
  people, contact history and consent. A "no" from any tool travels
  everywhere; a "yes" is never pushed out on someone's behalf.
  - *Phase 1 (one quarter):* a log of which tools clients ask for;
    connection settings stored in each campaign's own database (Stripe,
    Mailchimp and CallHub first, environment settings kept as a fallback),
    so a campaign connects a tool with no deploy; a versioned API at
    `/api/v1/` with read-only tokens, and outbound webhooks signed in the
    Standard Webhooks format, queued inside the write's own transaction and
    built on the ladder payload rules (deny-by-default fields, consent and
    suppression applied, a delivery log, never on demo or sample data); an
    unlisted Zapier app on top; the processed-donation total per campaign,
    so the 0.99% fee is measured and invoiced, and restricted payment keys;
    CSV presets and a guide for moving from NationBuilder, CanadaHelps and
    Zeffy; an export shaped for the official agent; provenance tags on
    imports and purpose locks for voters-list data.
  - *Phase 2:* Mailchimp one-click sign-in; one verified base.win Google
    app; API write endpoints and the matching Zapier actions; the Zapier
    directory listing.
  - *Phase 3, only with a paying client waiting:* the first CRM (HubSpot or
    Salesforce, chosen from the request log), then Constant Contact behind
    a shared email-tool interface.
  - Rules: at most five native connectors at once, each with a named owner;
    everything else goes through Zapier or a signed deal that pays for it;
    a central "connect" service on ops.base.win only when a vendor forces
    it, designed to store nothing.

- **Candidates, next.** Call time is built. Held for the owner to choose:
  thank-yous handed from the treasurer to a candidate, and "Needs your OK"
  (the desk asks a candidate to OK a quote or a post). A "Knows: …" line on
  the call-time card is Relationships' to add; "Pledged $250" in a person's
  History is a small follow-up (the call already shows).

- **Person search, next.** The release after it ships: drop the two old
  name indexes it no longer reads (`persons_ws_name_prefix_idx`,
  `persons_ws_last_prefix_idx`). Then, if the owner finds names still
  missed: names stored in composed form on import and save (a decomposed
  accent doesn't fold today), Jr/Sr/II in the names trigger (Kevin Smith Jr
  sorts under J), two-letter folds (ß → ss, æ → ae) as a new
  `person_fold2`, and the middle of a word or sound-alikes (pg_trgm or a
  phonetic key).

- **Governed AI.** "Ask base.win" (plain words → a filter you can see and
  edit), reply triage in the texting inbox, drafting and translation that a
  person approves. Runs under the asker's permissions; every write in the
  event log; never texts or calls voters by itself.
- **Every language Surrey speaks.** Per-language versions of pages, scripts
  and messages with a named reviewer; walk and call lists matched to
  volunteers' languages.
- **Events and attendance.** Started, off until a manager turns it on.
  Free events run end to end: an event shift (gala, fundraiser, town hall,
  rally, house party and more) gets its own page on the website with a
  booking form, a confirmation email with each place's QR code, guests and
  needs, tables, the room counted once, the guest list, a reminder the
  evening before, check-in at the door on a phone (camera, typed code or
  name; offline too) and calling it off with everyone told. Paid tickets are
  built, off until the financial agent signs off: a second switch a manager
  turns on, a price and a fair market value per ticket, Stripe checkout with
  the places held, the part above fair value logged as a contribution under
  the same limit, refunds of the whole order, cheques recorded at the desk,
  and contributions.csv for the financial agent. Next, in order: a tile on
  the base.win front page; then supporter-hosted events and attendance
  feeding ladders.
- **Between elections.** Write-to-council letters and batched petition
  deliveries; election cycles (2026 ratings carried into 2030 filters).
- **Supporter portal.** My actions, my referrals, renew my membership.
- **Closeness, and engagement with our own channels.** Off until a
  privacy lawyer has signed off and a manager turns it on, confirming that
  the website's /privacy page says what is counted, why, and how to see it
  or have it removed. Each campaign's own, never pooled.
  - *First, from what people do with us, with their yes:* a closeness score
    for each person who has said yes to it (a box at sign-up or in the
    supporter portal; without it they stay on the rungs, with no score).
    Its parts are shown the way Path to win shows a turf's: what they did
    on the website, which next-step rungs they have reached (pledge,
    petition, newsletter, shift, member, monthly, recruit), shifts booked
    and worked, gifts, and the people they brought in through their share
    links. Each part says what earned it and when; older actions count for
    less. The rungs still pick the next ask; the score shows how far along
    someone is and how recently they acted. It is shown on the person's
    record and to the person, never as a ranking or leaderboard, and it is
    not the priority score in Election-day scale. Messages people send us
    are kept so we can answer them, and count only if the person has said
    yes. Follower counts stay their own figure, never part of the score: a
    big following is not closeness.
  - *Then, our own pages as counts:* posts, comments, reactions, shares and
    followers on the campaign's own Facebook Page and Instagram account
    first, per post and per week, next to the share kits' sign-ups — one
    native connector under Integrations' rules. Numbers for the channel,
    not names on a record: a like, share or follow never lands on a person,
    even on a network that names who did it.
  - *Later:* comments and messages sent to our own Page or Instagram
    account listed in base.win, each with a link to answer it on Facebook
    or Instagram. Nobody is added to People because they commented. A
    comment counts toward a person's score only after that person has added
    their own handle in the supporter portal and said yes to it (a handle
    the desk typed or imported is not enough), and it comes out again if
    they say no.
  - *Never:* automatically matching emails or names to social profiles,
    scraping profiles, putting who liked or shared a post on a person's
    record, scoring anyone's political beliefs or guessing them from social
    activity, or giving the networks our list to build lookalike audiences.
    A person known only from the list of electors gets no score; the score
    never reads anything from that list, and the voters-list purpose locks
    (Integrations) keep the two apart. A person can see their score, its
    parts and how it is used, and ask for it to be corrected or removed;
    removing it also stops it being worked out again.
- **Election-day scale.** The public site as its own process behind a CDN;
  the region's map tiles cached for offline; explainable priority scores.

## Not building

- Pooled data across clients or machine-learning scores trained on other
  campaigns' supporters.
- Native syncs to sales CRMs (Pipedrive, Zoho) or US political tools (NGP
  VAN, ActBlue, Mobilize) before there is real demand: Zapier covers them.
- Direct posting to Facebook or Instagram.
- AI that texts, calls or chats with voters on its own; call recording.
- Points, badges and public leaderboards (simple team progress only).
- A social-media listening and posting suite (Starsign is a separate
  product): we count engagement with the campaign's own pages
  (*Closeness*, in Next), never what people say anywhere else.
- Automatically matching supporters' emails or names to social profiles,
  scraping profiles, or recording who liked or shared a post on a person's
  record.
- A shop (merchandise above market value can count as a contribution under
  LECFA; off until the financial agent signs off), federated parent/child
  networks. (Events moved to Next: free RSVPs are started; paid tickets are
  built and wait for the financial agent.)
