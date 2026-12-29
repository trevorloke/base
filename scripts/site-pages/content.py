"""base.win content pages: every word on the pages under apps/front other than
the homepage and the privacy policy. To rebuild after an edit, from the repo root:
    python3 -I scripts/site-pages/build.py apps/front
It rewrites those pages and apps/front/sitemap.xml (see README.md).

Rules for the public site: every claim true of base.win today, or labelled as
coming; no version and no dates; drafts (terms, start) are noindex and stay out
of the sitemap and the footer.

Product claims come from the live homepage and FAQ (read 2026-12-04) and the business plan's
"Where base.win stands today" table. Prices come from the owner (2026-12-04) and the business plan.
To add a guide: copy one guide entry below, change it, and add its path to GUIDE_PATHS. Then run build.py."""

BOOK = "https://calendar.app.google/UmrChmWmgmzM3AAf9"
DEMO = "https://demo.base.win"

# The Democratize Fund line on /about/. Off until the owner says the Fund is
# set up (planned for January); then set True and rebuild.
FUND_PUBLISHED = False

# The founder block on /about/, as HTML, after the first section. Empty shows nothing.
FOUNDER_HTML = ""

# The fees, in small print but in plain sight: on /pricing/#fees and again on the sign-up form.
FEES_HTML = """<section class="band fees" id="fees"><div class="wrap">
<h2>Fees</h2>
<dl>
<div><dt>Setup</dt><dd>A one-time $19 fee for every new account. It covers setting up your web address and launching your campaign.</dd></div>
<div><dt>Donations</dt><dd>2.99% of each donation on the Free plan. 0.99% on every paid plan. Your payment processor's own fees also apply.</dd></div>
<div><dt>Online giving</dt><dd>Opens to campaigns in early 2027.</dd></div>
<div><dt>Usage</dt><dd>Texts and calls, email, website translation, and map and address lookups cost us each time you use them, so no plan's monthly price includes them. A new campaign starts with each one off, and a manager turns it on after seeing its estimated prices. Sign-in, security, receipt, and invitation emails are always sent. Usage isn't billed yet: for now, Settings counts what you use. When billing begins, it will be by what you use, on top of your plan, and we'll tell you first. AI features aren't available yet, and will work the same way.</dd></div>
<div><dt>Currency</dt><dd>All prices are in US dollars. Every fee is shown before you pay.</dd></div>
</dl>
</div></section>"""

P, A, G, CO = "Product", "Who it's for", "Guides", "Company"
PAGES = []


def page(**kw):
    PAGES.append(kw)


# ---------------------------------------------------------------------------
# PRODUCT
# ---------------------------------------------------------------------------
page(path="/features/", nav="Features", group=P,
     card="Everything base.win does, on one page.",
     title="Features: campaign software on one record | base.win",
     desc="People, doors, calls, texts, email, shifts, donations, events, website, signs, media, training and get-out-the-vote, all on one record.",
     kicker="Features", hue="butter",
     h1="The whole campaign on [one] record",
     lead="A volunteer signs up on your website, gets a turf, logs a door and gives, all on one contact. Here is everything base.win does.",
     sections=[
         {"type": "features", "h": "The work does itself", "intro": "Most campaigns run on a dozen tools that never talk to each other. base.win replaces the stack and makes the work itself faster: no logging doors, no dialing, no blank page.", "items": [
             {"id": "city", "title": "City", "text": "Your campaign as its city, block by block. A real conversation lights its block in its turf's colour.",
              "bullets": ["A win meter that counts lit blocks against what each neighbourhood needs", "Each turf shows its crew", "Volunteers see the blocks they lit, and a wrap-up after every shift"]},
             {"id": "crews", "title": "Crews", "text": "See which shifts are short and, for each one, the nearest volunteers who are free then.",
              "bullets": ["Ask them in the app, with no text and no email", "The volunteer answers from their own Today screen"]},
             {"id": "decide", "title": "Decide", "text": "Anything drafted for your campaign waits here for a yes. A manager reads each draft before a word of it goes out.",
              "bullets": ["A manager approves or refuses each one", "Nothing a draft says is sent without that approval", "Next: agents that write the drafts overnight"]},
             {"id": "hands-free", "title": "Hands-free doors", "text": "The phone knows the door, shows the opener for that household, and turns a spoken debrief into notes and tags.",
              "bullets": ["Confirm with one tap, and the next door is queued", "Turf downloaded for walking without signal"]},
             {"id": "conversations", "title": "Conversations, not dialing", "text": "Callers talk. The rules engine picks the fastest legal way to connect each number.",
              "bullets": ["Coaching cards with what the voter said before", "Notes and follow-ups written for you"]},
             {"id": "circles", "title": "Circles and share packs", "text": "Captains grow a circle of neighbours in their own group chats, with the day's message, image, and tracked link ready to copy.",
              "bullets": ["Sign-ups, shifts, and gifts credited to the captain", "Volunteers post from their own accounts"]},
             {"id": "rules", "title": "Rules built in", "text": "Calling, texting, consent, and voters-list limits are enforced by the product, not left to a help article.",
              "bullets": ["The lawful path is the easy one", "Contribution limits checked before the receipt goes out"]},
         ]},
         {"type": "features", "h": "Everything in one place", "items": [
             {"id": "people", "title": "People", "text": "Every supporter, volunteer and donor in one list you can filter.",
              "bullets": ["Tags and support ratings on every person", "Import from a spreadsheet, a voter file or another tool's export; nothing is saved until you check it", "Export everything, any time"]},
             {"id": "doors", "title": "Doors and map", "text": "Draw turfs on the map, hand out walk lists and log each door.",
              "bullets": ["Colour-coded doors on the map", "The script for each door on screen", "If signal drops, logged doors are saved on the phone and send once you're back online"]},
             {"id": "calls-and-texts", "title": "Calls and texts", "text": "Run phone banks, and text or email any list.",
              "bullets": ["One-tap support ratings", "A STOP reply is recognised in 17 languages", "Opt-outs honoured across email and texts"]},
             {"id": "shifts", "title": "Volunteers and shifts", "text": "Schedule the week, fill each crew and mark who is here.",
              "bullets": ["\"Count me in\" sign-up for volunteers", "Shifts in your own calendar, by a standard calendar link", "A volunteer app with five tabs: Today, Map, Calls, Shifts and Training"]},
             {"id": "donations", "title": "Donations", "text": "Record each gift, send the receipt and see who to thank.",
              "bullets": ["A \"to thank\" list so nobody is missed", "Donors on the same record as supporters and volunteers", "Online giving into the campaign's own account, opening in early 2027"]},
             {"id": "email", "title": "Email and newsletters", "text": "Write a newsletter, test two subject lines and see who opened and clicked.",
              "bullets": ["Outreach templates and follow-up ladders", "A bounced address is never emailed again"]},
             {"id": "events", "title": "Events and tickets", "text": "Run galas and fundraisers with tickets and sponsor tables, or take RSVPs to a town hall.",
              "bullets": ["Seat guests and scan tickets at the door from a phone", "Reminders before and a thank-you after", "Paid tickets stay off until your financial agent has OK'd them"]},
             {"id": "website", "title": "Website", "text": "Build your site from sections and publish it at yourname.base.win, or on your own domain.",
              "bullets": ["Pages, news, petitions and a voter guide", "Any of 116 languages, each turned on by a manager, with right-to-left pages mirrored for you", "Sharing stays blocked until someone is named on the \"Authorized by\" line"]},
             {"id": "signs", "title": "Signs", "text": "Take sign requests at the door and track each sign from requested to installed.",
              "bullets": ["A list your sign crew works from"]},
             {"id": "media", "title": "Media relations", "text": "Keep your press list, send press releases to reporters and help volunteers write letters to the editor."},
             {"id": "training", "title": "Training", "text": "Build courses for volunteers, staff or the public from videos, documents and links, and see who has done each module."},
             {"id": "gotv", "title": "Get out the vote", "text": "Know who has voted, turf by turf, on election day.",
              "bullets": ["Practice mode before the day", "Voting places and scrutineers"]},
             {"id": "integrations", "title": "Your tools", "text": "With the popular provider we connect to, sign in with the account you already have, email from your own mailbox, attach files from your storage and send lists to a spreadsheet.",
              "bullets": ["Take sign-ups from a website or form service", "The mailbox, files and spreadsheets each stay off until a manager turns them on", "The app names each service under Settings"]},
         ]},
         {"type": "cards", "h": "Built for how campaigns really work", "items": [
             ("One list, nothing to copy", "Instead of juggling several tools that don't talk to each other, every job works from the same list."),
             ("Runs anywhere", "In a browser, on a computer or a phone. Nothing to install."),
             ("Tested on every change", "Every change to base.win is tested against more than 2,900 use cases."),
         ]},
     ])

page(path="/pricing/", nav="Pricing", group=P,
     card="Plans for every race, from $0 a month, opening in early 2027.",
     title="Pricing: plans from $0/mo, opening early 2027 | base.win",
     desc="Plans for every race, opening to new campaigns in early 2027: Free, Starter at $19/mo, season passes from $149, Team at $199/mo and Organization plans. Every fee listed clearly.",
     kicker="Pricing", hue="butter", h1="A plan for every [race]",
     lead="Every dollar you raise should go to the race, not to software. From early 2027, start on the Free plan and move up as your campaign grows.",
     sections=[
         {"type": "plans", "h": "Plans", "intro": "These plans open to new campaigns in early 2027. Until then, <a href=\"" + BOOK + "\" data-book target=\"_blank\" rel=\"noopener noreferrer\">book a call</a> and we'll set you up.", "items": [
             {"name": "Free", "price": "$0<small>/mo</small>",
              "for": "Any candidate starting out.",
              "includes": ["Website at yourname.base.win", "Field app for doors, calls and shifts", "Donation page, taking gifts online from early 2027", "Volunteer sign-up"]},
             {"name": "Starter", "price": "$19<small>/mo</small>",
              "for": "Campaigns that want the basics, with lower fees.",
              "includes": ["Everything in Free"]},
             {"name": "Campaign season pass", "price": "From $149", "highlight": True,
              "for": "Local and down-ballot races, priced by the number of voters.",
              "includes": ["$149 for under 10,000 voters", "$349 for 10,000 to 100,000", "$799 for over 100,000", "Or $49 a month", "Unlimited contacts and volunteers", "Your own domain"]},
             {"name": "Team", "price": "$199<small>/mo</small>",
              "for": "Slates, and mayoral or legislative campaigns.",
              "includes": ["Several candidates or staff teams", "Shared lists, separate books", "Priority support"]},
             {"name": "Organization", "price": "From $299<small>/mo</small>",
              "for": "Advocacy groups, unions, residents' associations and parties. Billed annually.",
              "includes": ["Always-on organizing", "Several campaigns at once", "White-label option"]},
             {"name": "Hibernate", "price": "$19<small>/mo</small>",
              "for": "Keep everything safe between elections.",
              "includes": ["Your list, website address and history, kept ready for the next run"]},
         ], "note": "Setup and donation fees apply. <a href=\"#fees\">See all fees</a>."},
         {"type": "cards", "h": "Want it done for you?", "items": [
             ("Launch package: $500 to $2,000, once", "We import your list, cut your turf, build your website and train your volunteer captain."),
         ]},
         {"type": "faq", "h": "Questions", "items": [
             ("How do I start?", "<a href=\"" + BOOK + "\" data-book target=\"_blank\" rel=\"noopener noreferrer\">Book a call</a> and we'll set it up with you, or <a href=\"" + DEMO + "\" target=\"_blank\" rel=\"nofollow noopener noreferrer\">try the demo</a> first. Online sign-up, one form that sets everything up, opens soon."),
             ("Why is there a free plan?", "So cost is never the reason someone doesn't run. The Free plan is offered on the same public terms to every candidate."),
             ("When does a paid plan make sense?", "When the lower donation fee covers it. See the fees below."),
             ("What isn't included in my plan?", "Anything that costs us each time you use it: texts and calls, email, website translation, and map and address lookups. A new campaign starts with each one off, and you turn it on yourself after seeing its estimated prices. Usage isn't billed yet. When it is, it will be by what you use, on top of your plan, and we'll tell you first. See the fees below."),
             ("What happens after election day?", "Move to Hibernate for $19 a month to keep your list, website address and history ready for next time, or export everything and close your account."),
             ("Can I leave and take my data?", "Yes. Export it as spreadsheets, or all of it in one file, whenever you like."),
         ]},
         {"type": "raw", "html": FEES_HTML},
     ],
     cta_h="Ready when you are", cta_p="Your app, your web address and your own walled database, set up for you. Or try the demo first.")

# ---------------------------------------------------------------------------
# WHO IT'S FOR (the three groups the business plan serves first)
# ---------------------------------------------------------------------------
page(path="/for/local-candidates/", nav="Local candidates and slates", group=A,
     card="Council, mayor and school board races, and civic slates.",
     title="Campaign software for local candidates and civic slates | base.win",
     desc="Run for council, mayor or school board with your list, doors, calls, volunteers, donations and website in one app. A Free plan opens in early 2027.",
     kicker="Local candidates and slates", hue="mint", h1="Win your [local] race",
     lead="Council, mayor and school board races are won at the door, on a small budget, by volunteers with day jobs. base.win gives a first-time candidate a whole campaign in an afternoon.",
     sections=[
         {"type": "cards", "h": "What you get", "tint": True, "items": [
             ("Your website", "Published on your own domain, with the \"Authorized by\" line checked before you share.", "/features/#website"),
             ("Doors", "Turfs, walk lists and the script for each door.", "/features/#doors"),
             ("Volunteers", "Shifts, crews and a five-tab volunteer app.", "/features/#shifts"),
             ("Donations", "Gifts, receipts and a \"to thank\" list.", "/features/#donations"),
             ("Signs", "From requested at the door to installed.", "/features/#signs"),
             ("Get out the vote", "Practice mode, voting places, scrutineers, and who has voted.", "/features/#gotv"),
         ]},
         {"type": "cards", "h": "Running as a slate?", "items": [
             ("The Team plan", "Several candidates on shared lists, with separate books, for $199 a month, from early 2027."),
         ]},
         {"type": "prose", "h": "Free guides", "html": "<p>Start with the <a href=\"/guides/door-knocking-script/\">door-knocking script</a>, a <a href=\"/guides/lawn-sign-program/\">lawn sign program</a> and the <a href=\"/guides/election-day-checklist/\">election day checklist</a>.</p>"},
     ])

page(path="/for/nomination-races/", nav="Nomination and leadership races", group=A,
     card="Sign up members and knock doors against a deadline.",
     title="Software for nomination and leadership contests | base.win",
     desc="Sign up members, track every contact and knock doors against the membership deadline. Campaign software for nomination and leadership contestants.",
     kicker="Nomination and leadership", hue="lilac", h1="Beat the [deadline]",
     lead="Nomination and leadership contestants sell memberships, track contacts and knock doors against a cut-off date. base.win is built for that sprint.",
     sections=[
         {"type": "cards", "h": "Built for a sprint", "items": [
             ("Every member on one list", "Sign-ups from the door, your website or an event land in one place."),
             ("Call and text to close", "Phone banks and texts to everyone who hasn't signed up yet."),
             ("Doors with a deadline", "Turfs and walk lists for the people you still need."),
             ("Up and running within hours", "Not weeks: the deadline won't wait for setup."),
             ("Bring your contacts", "Import from a spreadsheet or your phone's export; nothing is saved until you check it."),
             ("Walls between rivals", "Your list sits in its own walled database. Your opponent may use base.win too; they never see your data."),
         ]},
     ])

page(path="/for/organizations/", nav="Organizations", group=A,
     card="Unions, residents' associations, advocacy groups and nonprofits.",
     title="Organizing software for unions and advocacy groups | base.win",
     desc="Keep your people organized all year: members, meetings, calls, texts, newsletters and training in one app. Organization plans, from $299/mo, open in early 2027.",
     kicker="Organizations", hue="peach", h1="Organized [all] year",
     lead="Unions, residents' associations, advocacy campaigns and nonprofits that canvass use the same tools all year, not just at election time.",
     sections=[
         {"type": "cards", "h": "What you get", "items": [
             ("Members in one list", "Filter to the people you need tonight."),
             ("Meetings and RSVPs", "Take RSVPs, check people in and send a reminder."),
             ("Calls, texts and newsletters", "With consent and opt-outs recorded on every person."),
             ("Training", "Courses for stewards and volunteers, and who has done them."),
             ("Several campaigns at once", "Run more than one campaign from the Organization plan, from early 2027."),
             ("White label", "We can customize base.win for you, including white-label versions."),
         ]},
     ])

# ---------------------------------------------------------------------------
# COMPANY
# ---------------------------------------------------------------------------
page(path="/trust/", nav="Trust and security", group=CO,
     card="Walled databases, neutrality and how your data is protected.",
     title="Trust, security and neutrality | base.win",
     desc="Every campaign's data in its own walled database, never pooled. Every lawful campaign on the same terms. Passkeys, two-step sign-in, and a tamper-evident history checked every night.",
     kicker="Trust", hue="sky", h1="Walls rivals can [trust]",
     lead="Your donor list took years of handshakes to build. base.win serves rival campaigns, so keeping each one's data apart is the whole job.",
     sections=[
         {"type": "cards", "h": "How your list is protected", "items": [
             ("A walled database", "Every campaign's data sits in its own walled database, never pooled with anyone else's."),
             ("No data products", "We never combine data across campaigns or build products from it."),
             ("Support visits on the record", "If base.win support opens your account to help, the visit shows in your history, and your managers can turn that off."),
             ("Passkeys", "Sign in with your phone or laptop's own unlock: no password and no code. We keep only the passkey's public half."),
             ("Two-step sign-in", "Your team signs in at your own base.win address. Two-step sign-in can be required for desk roles."),
             ("Permissions by role", "From volunteer to treasurer, each person sees what their role allows."),
             ("Tamper-evident history", "Every change is fingerprinted with a 256-bit code that takes in the one before it. Alter one entry and the chain no longer checks."),
             ("Checked every night", "The server replays each campaign's history once a day. If an entry changed after it was written, every manager is told which one."),
         ]},
         {"type": "prose", "h": "Neutral by design", "html": "<p>base.win serves every lawful campaign, any party or none, on the same public terms. Rivals can use base.win in the same race, behind the same walls.</p><h3>Where your data lives</h3><p>In the United States, in Oregon, over encrypted connections. It is yours: export it as spreadsheets, or all of it in one file, whenever you like.</p><h3>Consent</h3><p>base.win records consent and opt-outs for every person. An unsubscribe, or a STOP reply in any of 17 languages, is honoured across email and texts.</p><h3>Testing</h3><p>Voting day is the worst day for software to break, so every change is tested against more than 2,900 use cases before it reaches you.</p><p>Read our <a href=\"/privacy.html\">privacy policy</a>.</p>"},
         {"type": "table", "h": "Who helps us run base.win", "intro": "Subprocessors that may handle your campaign's data, under data-protection terms.", "cols": ["Company", "What for", "Where"], "rows": [
             ["Render", "Hosting your app and database", "United States (Oregon)"],
             ["Cloudflare", "Web addresses, network security and sign-up", "Global network"],
             ["Stripe", "Plan payments and online giving, from early 2027", "Canada and United States"],
             ["Resend", "Sending account emails", "United States"],
             ["Google", "Gmail, Calendar, Drive and Sheets, only if your managers turn them on", "Global"],
         ]},
     ])

page(path="/about/", nav="About", group=CO,
     card="Why base.win exists, and how to reach us.",
     title="About base.win | Made in Vancouver, Canada",
     desc="base.win is campaign software built by campaigners, made and run from Vancouver, Canada.",
     kicker="About", hue="pink", h1="Make everyone an [organizer]",
     lead="A world where anyone can organize, and everyone does. base.win gives people the tools and support they need to run, and to win.",
     sections=[
         {"type": "prose", "h": "Why base.win exists", "html": "<p>Campaigns are won by tired people on borrowed time, guarding a list that took years to build. base.win is made for the moments that decide a race, and most of what we promise comes with a number you can check.</p><p>Most campaigns still run on a voter file, a spreadsheet, a dialer, a texting tool, a donation page, a group chat, and a dozen logins that never talk to each other. That stack should be one walled workspace, and the work inside it should get faster: no logging doors, no dialing, no blank page.</p><p>Our purpose is to make taking part in democracy easy, fair, and trusted. base.win is made and run from Vancouver, Canada.</p>"},
         {"type": "prose", "h": "Who we build for first", "html": "<p>Local electoral organizations: municipal slates, candidates for mayor and council, school board races, and the riding associations behind provincial and federal candidates. Their races are short, their teams are mostly volunteers, and almost nobody builds for them well. We'd rather win that ground completely before we widen.</p>"},
         {"type": "prose", "h": "How we build", "html": "<p>Every screen and every feature is held to the same rules. One that breaks a rule doesn't ship.</p><ul><li>Start from the win number. Every screen ties back to the votes you need and the gap left.</li><li>Agents draft, people decide. Nothing goes out, gets spent, or gets published without a person's yes.</li><li>The work does itself. If a volunteer has to type it, dial it, or log it, the feature isn't finished.</li><li>Legal by default. The lawful path is the easy one.</li><li>Your data, walled. One campaign's data never helps another, except as de-identified outcomes.</li><li>Fun enough to come back. Nothing shames the people who did less.</li></ul>"},
     ] + ([{"type": "raw", "html": FOUNDER_HTML}] if FOUNDER_HTML else []) + ([
         {"type": "prose", "h": "10% to democracy", "html": "<p>10% of base.win's profits go to the Democratize Fund, which supports nonpartisan work to protect and expand democracy: election integrity, independent local news, civic education and access to the vote. It never funds parties, candidates or campaigns.</p>"},
     ] if FUND_PUBLISHED else []) + [
         {"type": "prose", "h": "Get in touch", "html": "<p>Email <a href=\"mailto:go@base.win\">go@base.win</a> or <a href=\"" + BOOK + "\" data-book target=\"_blank\" rel=\"noopener noreferrer\">book a call</a>.</p>"},
     ])

# ---------------------------------------------------------------------------
# SIGN UP AND AGREEMENT
# ---------------------------------------------------------------------------
def _read(name):
    import os
    return open(os.path.join(os.path.dirname(__file__), "pages", name)).read()


# The page asks the sign-up desk on hq.base.win (server/ext/start, at
# https://hq.base.win/start/api) whether sign-up is open; until it says yes,
# it shows "Sign-ups open soon" and no form. The progress page asks the same
# desk, and shows the button to set a password as soon as there is one.
page(path="/start/", nav="Start your campaign", group=P, noindex=True,
     card="Sign up and we set everything up for you.",
     title="Start your campaign | base.win",
     desc="Start your campaign on base.win: your campaign app, your web address and your own walled database, set up for you.",
     kicker="Get started", hue="mint", h1="Start your [campaign]",
     lead="Your campaign app, your web address and your own walled database, set up for you.",
     hero_buttons=False, no_cta=True,
     sections=[{"type": "raw", "html": _read("start_form.html").replace("{{BOOK}}", BOOK).replace("{{DEMO}}", DEMO)}],
     scripts=_read("start.js.html"))

page(path="/start/status/", nav="Setting up", group=None, noindex=True,
     card="", title="Setting up your campaign | base.win",
     desc="Your base.win campaign is being set up.",
     kicker="Setting up", hue="mint", h1="Setting up your [campaign]",
     lead="Sit back. Each step ticks off as it finishes, and the button to set your password shows here as soon as it's ready.",
     hero_buttons=False, no_cta=True,
     sections=[{"type": "raw", "html": _read("status.html")}])

# A draft awaiting legal review: noindex, in no footer, out of the sitemap.
page(path="/terms/", nav="User Agreement", group=None, noindex=True,
     card="The agreement every base.win account accepts.",
     title="User Agreement | base.win",
     desc="The base.win User Agreement: accounts, plans and fees, fair market value, online giving, acceptable use, your data and our Data Processing Terms.",
     kicker="Legal", hue="sky", h1="User [Agreement]",
     lead="The terms every base.win account accepts, in plain language. Questions? Email go@base.win.",
     hero_buttons=False, no_cta=True,
     sections=[{"type": "raw", "html": _read("terms.html")}])

# ---------------------------------------------------------------------------
# GUIDES
# ---------------------------------------------------------------------------
GUIDE_PATHS = ["/guides/door-knocking-script/", "/guides/lawn-sign-program/", "/guides/election-day-checklist/"]

page(path="/guides/", nav="All guides", group=G, card="Free how-to guides for campaigns.",
     title="Free campaign guides | base.win",
     desc="Free, practical guides for campaign teams: a door-knocking script, how to run a lawn sign program and an election day checklist.",
     kicker="Guides", hue="mint", h1="Free guides for [campaigns]",
     lead="Practical how-tos from people who've run campaigns. Use them with or without base.win.",
     sections=[{"type": "links", "h": "Guides", "paths": GUIDE_PATHS}])

page(path="/guides/door-knocking-script/", nav="Door-knocking script", group=G, kind="guide",
     card="A short, flexible script for canvassers, and how to adapt it.",
     title="Door-knocking script for canvassers (free template) | base.win",
     desc="A free door-knocking script for campaign volunteers: what to say at the door, how to ask for support, how to handle no and what to log after.",
     kicker="Guide", hue="mint", h1="A door-knocking [script] that works",
     lead="A good script is short enough to remember and loose enough to sound human. Here's a template your canvassers can use tonight, and how to adapt it.",
     sections=[
         {"type": "prose", "h": "The script", "html":
             "<ol><li><strong>Introduce yourself.</strong> &ldquo;Hi, I'm [name], a volunteer with [candidate] for [office]. Do you have a minute?&rdquo;</li>"
             "<li><strong>Say why you're here.</strong> One sentence on why the candidate is running, in plain words.</li>"
             "<li><strong>Ask, don't tell.</strong> &ldquo;What's the biggest issue for you in [place] right now?&rdquo; Then listen.</li>"
             "<li><strong>Connect.</strong> If the candidate has a position on what they raised, share it in a sentence. If not, say you'll pass it on, and do.</li>"
             "<li><strong>Ask for support.</strong> &ldquo;Can [candidate] count on your vote?&rdquo; Ask directly; a clear answer is the point of the visit.</li>"
             "<li><strong>Make the next ask.</strong> Supporters: a lawn sign, a volunteer shift or a donation. Undecided: what would help them decide?</li>"
             "<li><strong>Thank them and log it.</strong> Before the next door, record their support level, the issue they raised and any sign or volunteer request.</li></ol>"},
         {"type": "prose", "h": "Rating support", "html": "<p>Use a simple scale everyone applies the same way, for example: 1 strong support, 2 leaning support, 3 undecided, 4 leaning against, 5 strong against. Strong and leaning supporters get your get-out-the-vote contact; undecideds get a second visit or call.</p>"},
         {"type": "prose", "h": "Handling a no", "html": "<p>Thank them, mark them, and move on. Don't argue on a doorstep. A polite exit leaves the door open for next time, and the time you save goes to a voter you can still win.</p><h3>Safety and courtesy</h3><ul><li>Canvass in pairs where you can, and tell your organizer your route.</li><li>Respect &ldquo;no soliciting&rdquo; signs and any local rules on canvassing hours.</li><li>Never enter a home.</li></ul>"},
         {"type": "prose", "h": "In base.win", "html": "<p>The script for each door is on screen, and support ratings and sign requests are logged in a tap. See <a href=\"/features/#doors\">doors and map</a>.</p>"},
     ])

page(path="/guides/lawn-sign-program/", nav="Lawn sign program", group=G, kind="guide",
     card="How to collect, track and install lawn signs without losing any.",
     title="How to run a campaign lawn sign program | base.win",
     desc="How to run a campaign lawn sign program: collecting requests, routing install crews, tracking every sign and taking them down after election day.",
     kicker="Guide", hue="peach", h1="Run a lawn sign [program]",
     lead="Lawn signs are a supporter saying your name out loud on their street. The hard part isn't printing them; it's getting each one up quickly and knowing where they all are.",
     sections=[
         {"type": "steps", "h": "The program, start to finish", "items": [
             ("Check the rules first", "Find out when signs are allowed up, where they can go and when they must come down. Rules vary by city; your elections office or city hall can tell you."),
             ("Collect requests everywhere", "Ask at every door, on your website, at events and in your newsletter. Record the address and a phone number."),
             ("Batch by area", "Group requests by neighbourhood so each install crew gets one compact route."),
             ("Install within days", "A supporter who waits two weeks stops waiting. Aim for a regular install day each week."),
             ("Mark each sign installed", "Keep one list: requested, installed, damaged or missing. Replace missing ones fast."),
             ("Take them down", "Plan the take-down crew before election day, so every sign comes down on time."),
         ]},
         {"type": "prose", "h": "In base.win", "html": "<p>Canvassers take sign requests at the door, and your crew tracks each sign from requested to installed. See <a href=\"/features/#signs\">signs</a>.</p>"},
     ])

page(path="/guides/election-day-checklist/", nav="Election day checklist", group=G, kind="guide",
     card="Get-out-the-vote checklist for the final week and the day itself.",
     title="Election day checklist for campaigns (GOTV) | base.win",
     desc="A get-out-the-vote checklist for campaign teams: the week before, the night before, election day itself and what to do after the polls close.",
     kicker="Guide", hue="butter", h1="Your election day [checklist]",
     lead="Election day is when every conversation you've had turns into votes, or doesn't. Use this checklist to make sure your supporters get to the polls.",
     sections=[
         {"type": "checklist", "h": "The checklist", "groups": [
             ("The week before", [
                 "Pull your get-out-the-vote list: everyone who said they support you.",
                 "Check your supporters know where and when to vote. Point them to your official elections office for voting places.",
                 "Fill every election-day shift, with backups.",
                 "Confirm rides to the polls for anyone who needs one.",
                 "Run a practice of your get-out-the-vote plan.",
             ]),
             ("The night before", [
                 "Text or call every supporter with a reminder.",
                 "Send volunteers their shift, location and the script.",
                 "Charge phones and battery packs. Open walk lists before heading out, in case signal is weak.",
                 "Set up your campaign office or meeting point.",
             ]),
             ("Election day", [
                 "Open on time; check volunteers in as they arrive.",
                 "Knock on supporters' doors and call those not yet marked as voted.",
                 "Re-contact supporters through the afternoon until the polls close.",
                 "Keep volunteers fed, watered and thanked.",
             ]),
             ("After the polls close", [
                 "Send scrutineers or observers where you're allowed to.",
                 "Thank every volunteer and donor, whatever the result.",
                 "Take the signs down on time.",
                 "Keep your list; it's your head start for next time.",
             ]),
         ]},
         {"type": "prose", "h": "In base.win", "html": "<p>Practice mode, voting places, scrutineers and who has voted by turf are built in. See <a href=\"/features/#gotv\">get out the vote</a>.</p>"},
     ])

assert all(p["path"].startswith("/") and p["path"].endswith("/") for p in PAGES)
