# base.win — what we build, and what we don't

base.win is one product for an organization's people, map, field, money,
outreach and **website**. It is for **elections** (campaigns and slates at
every level, parties and year-round groups), **nonprofits** (advocacy
groups and charities) and **fundraising campaigns** (peer-to-peer, a public
drive with a goal, major gifts and capital campaigns, annual giving).

Every action anyone takes — on a doorstep, on a phone, or on the website —
lands on one person record, on the map, in time for the next conversation.
The core idea is relationships at scale: who knows whom, who brought whom,
and who should make the next ask. An organization grows its base through
its own people.

base.win was built for election campaigns first, so older items below say
"campaign". What is new for nonprofits and fundraising comes in the order
under *Next*.

Anywhere: nobody is turned away. Outside Canada, a customer gets base.win
as it is today, in English, and what Stripe supports in their country;
sign-up will say so plainly. No work on other languages, currencies, local
rules or where data is kept is promised for the next twelve months.

The filter for every idea: **does it help win, and can we do it better than
the market?** Ideas up to November 2026 were researched against the other
tools organizers use, and against what a BC campaign will need in 2030. For
elections, the aim is to be the one app that wins an election (Imagine
Surrey's in 2030, and our next clients'), by doing a few things better than
anyone, not by doing everything.

## Decided (Dec 7, 2026)

- **Self-serve first.** base.win must work with no help from us. A few
  larger customers are set up by hand, at a higher price.
- **Every guardrail ships on.** A manager can lift most of them after
  confirming the use is allowed. Two can never be lifted: contribution
  limits, and a person's "no".
- **What a good twelve months looks like.** Many organizations signed up by
  themselves and active every week; revenue that covers costs; a few
  well-known customers of different kinds; and Imagine Surrey delighted.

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

- **Integrations, phase 1 (one quarter). Being built now.** Build the
  plumbing once, then connect many tools; base.win stays the record for
  people, contact history and consent. A "no" from any tool travels
  everywhere; a "yes" is never pushed out on someone's behalf. One
  Integrations switch, turned on by a manager, covers all of it.
  - *Connecting a tool:* a manager with two-step sign-in connects Stripe,
    Mailchimp or CallHub in the app. The connection is stored sealed in
    that organization's own database. base.win's support cannot do it.
  - *Reading:* a read-only API, with tokens that managers make. It gives
    people (names, tags except money tags, consent state), lists and
    shifts. Gifts with amounts need their own permission. So do contact
    details, which follow consent. Never ratings, Private fields, voter
    numbers or notes.
  - *Telling other tools:* signed messages (the Standard Webhooks format)
    when a person is added, joins the newsletter, unsubscribes or says do
    not contact, gets a tag, books a shift or gives. The gift message
    carries no amount. Fields are left out unless allowed, and consent is
    applied. Only managers see the delivery log. Nothing is sent from the
    demo or from sample data.
  - An unlisted Zapier app on top.
  - *Moving in:* CSV presets and a guide for moving from other tools; each
    import is tagged with where it came from.
  - *Voters list:* people known only from the list of electors are included
    in what goes to outside tools; campaigns are trusted to follow the law.
  - *The official agent's export:* formats chosen for each campaign by its
    place, jurisdiction and race, not one fixed filing.
  - *Which tools to connect next (the request log):* managers ask from
    Settings → Services; the requests stay with that organization.
  - Rules: at most five native connectors at once, each with a named owner;
    everything else goes through Zapier or a signed deal that pays for it;
    a central "connect" service only when a vendor forces it, designed to
    store nothing.

- **Pick your kind of organization at sign-up.** You say what you are;
  base.win uses your words, shows the parts you need and hides the rest.
  One product underneath. Nonprofits and advocacy groups are the first new
  kind after elections. With it, set-up from one sentence, by AI that a
  person approves (governed AI): describe your organization, and base.win
  builds the website, the words, a goal and the first lists. It never
  contacts anyone by itself. The test is the first win, within ten minutes
  and with no help: a donation or campaign page published on the
  organization's own address, Stripe connected, and the first gift on a
  person's record.
  - *Connecting Stripe, and base.win's share:* at sign-up the organization
    connects its own Stripe account on Stripe's screen (Stripe Connect),
    with no key to paste. The same connection lets Stripe take base.win's
    share as the money moves, from the first gift; base.win sends no
    invoice. The share is 2.99% on the Free plan and 0.99% on paid plans,
    or a rate set for one organization. It is counted on real payments,
    not tests: donations, memberships and the contribution part of
    tickets, less refunds and lost disputes. A gift refunded in full for
    going over the limit is not counted.

- **Charity receipts, fundraising pages, annual giving.**
  - *Canadian official donation receipts* for registered charities:
    numbered, with the statements an official receipt carries and a
    year-end summary, switched on by the charity. The charity stays
    responsible for its receipts. Other countries later, as settings.
  - *Fundraising pages:* a public drive with a goal, a deadline and a
    running total; peer-to-peer, where each supporter has a page and raises
    from people they know.
  - *Annual giving:* monthly donors, donors who gave last year and not
    this year, and a year-end appeal, each as a list a manager can open
    and send to.

- **The network map.** A map of people, not streets, and the first thing
  that makes relationships at scale real: who brought whom, who knows whom,
  the strongest connectors and the gaps, so leaders decide who makes each
  ask. With it, major gifts and capital campaigns: for each prospect, who
  knows them, the ask, the pledge, and the payments against it over time.

- **Parent and child organizations.** For parties, and for nonprofits with
  chapters. Each child runs itself and its people stay its own. A parent
  sees each child's counts and totals, and shares templates downward. It
  sees a child's people only where that child shares them. This is one
  customer's own structure; nothing is pooled between customers.

After those, in this order:

- **Governed AI, beyond set-up.** "Ask base.win" (plain words → a filter
  you can see and edit), reply triage in the texting inbox, drafting and
  translation that a person approves. Runs under the asker's permissions;
  every change it makes is logged; never texts or calls voters by itself.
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
    A person known only from the list of electors gets no score, and the
    score never reads anything from that list. A person can see their
    score, its parts and how it is used, and ask for it to be corrected or
    removed; removing it also stops it being worked out again.
- **Integrations, phases 2 and 3.**
  - *Phase 2:* Mailchimp one-click sign-in; one verified base.win Google
    app; API write endpoints and the matching Zapier actions; the Zapier
    directory listing.
  - *Phase 3, only with a paying client waiting:* the first CRM (HubSpot or
    Salesforce, chosen from the request log), then Constant Contact behind
    a shared email-tool interface.
- **Candidates, next steps.** Call time is built. Not decided yet:
  thank-yous handed from the treasurer to a candidate, and "Needs your OK"
  (the desk asks a candidate to OK a quote or a post). A "Knows: …" line on
  the call-time card is for Relationships (who knows whom) to add; "Pledged
  $250" in a person's History is a small follow-up (the call already
  shows).
- **Person search, next steps.** After it ships, drop the two old name
  indexes it no longer reads. Then, if names are still missed: accents
  typed as two characters, Jr/Sr/II (Kevin Smith Jr sorts under J),
  two-letter folds (ß → ss, æ → ae), the middle of a word and
  sound-alikes.
- **Between elections.** Write-to-council letters and batched petition
  deliveries; election cycles (2026 ratings carried into 2030 filters).
- **Election-day scale.** The public site as its own process behind a CDN;
  the region's map tiles cached for offline; explainable priority scores.

## Later

- **Every language Surrey speaks.** Per-language versions of pages, scripts
  and messages with a named reviewer; walk and call lists matched to
  volunteers' languages.
- **Events, next steps.** Started, off until a manager turns it on. Free
  events run end to end, from a page with a booking form to check-in at the
  door (README, *Events*). Paid tickets are built and off until the
  financial agent signs off, behind a second switch a manager turns on: a
  price and a fair market value per ticket, the part above fair market
  value logged as a contribution under the same limit, refunds of the whole
  order, cheques recorded at the desk, and contributions.csv for the
  financial agent. Next, in order: a tile on the base.win front page; then
  supporter-hosted events and attendance feeding ladders.
- **Unions, universities, businesses and sales teams.** They may sign up;
  nothing is built for them yet. Recurring dues beyond memberships, and
  invoices, wait with them; payment links are built only as far as
  fundraising needs them.

## Not building

- Pooled data across clients or machine-learning scores trained on other
  campaigns' supporters.
- Native syncs to sales CRMs or US political tools before there is real
  demand: Zapier covers them.
- Direct posting to Facebook or Instagram.
- AI that texts, calls or chats with voters on its own; call recording.
- Points, badges and public leaderboards (simple team progress only).
- A social-media listening and posting suite (Starsign is a separate
  product): we count engagement with the campaign's own pages, never what
  people say anywhere else, and never match people to social profiles
  (*Closeness*, in Next).
- A shop (merchandise above market value can count as a contribution under
  LECFA; off until the financial agent signs off).
