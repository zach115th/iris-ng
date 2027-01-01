# Changelog

All notable changes to `iris-next` (a fork of DFIR-IRIS) are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) loosely, and
versions follow [SemVer 2.0](https://semver.org/) with `+iris-next.<build>` build
metadata appended to the upstream version we forked from.

Inherited upstream changelog (versions ≤ v2.5.0-beta.1) lives in upstream's release
notes: <https://github.com/dfir-iris/iris-web/releases>.

---

## [IRIS-NG-v2.54.5] — 2027-01-01

A dependency release for the UI's build. **No migration** - the database head stays at `c9d4e2b7f1a6`. Only the app
image is rebuilt: no Python requirement changes, and the UI's built files are the same as 2.54.4's. The nginx and
database images, the chart's templates and the guest-portal tunnel agent do not change.

### Changed
- **ws 8.23.0 → 8.23.4** with **engine.io-client 6.6.8 → 6.6.9** (Dependabot alert #183). The UI's socket.io-client
  pulls ws in through engine.io-client, whose Node build uses it; engine.io-client 6.6.9 accepts ws 8.23, so the npm
  `overrides` entry that held ws at 8.23.0 since 2.37.1 is gone. 8.23.4 is past the four advisories 8.23.0 was
  affected by, each a WebSocket peer against the other end of the connection: a frame arriving in many tiny chunks
  (one byte per TLS record) held the event loop for seconds (GHSA-25qv-j4h4-x525), a compressed frame went on
  inflating after the size limit was passed (GHSA-8862-65x6-997w), each small fragment of an unfinished message kept
  its whole read buffer alive (GHSA-rx28-c24h-x234), and frames timed against a compressed one threw an uncaught
  error (GHSA-w7p6-25gg-jppr). engine.io-client 6.6.9 also changes its Node-side cookie, upgrade and close handling.
- Nothing IRIS ships contains either package and nothing in IRIS runs them: the UI loads socket.io-client's prebuilt
  browser bundle (`js/core/socket.io.js`, unchanged), which uses the browser's own WebSocket.

### Compatibility
- Nothing to change. The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.54.5`, the 2.54.5 images, or chart 1.54.5. No migration from 2.54.x. An install
  on 2.53.x or earlier also takes 2.54.0's migration `c9d4e2b7f1a6` (and, on 2.50.x or earlier, 2.51.0's
  `e4c7b1d9f3a8` and the earlier ones its entry names): `update.sh` dumps the database first; with the images or the
  chart, take a dump yourself. With OpenID Connect sign-in, an install on 2.54.3 or earlier reads 2.54.4's
  client-credentials note first.

---

## [IRIS-NG-v2.54.4] — 2027-01-01

A dependency release: three Python packages, among them Authlib 1.10.0 for OpenID Connect sign-in, and the browser
libraries. **No migration** - the database head stays at `c9d4e2b7f1a6`. The app image changes (Python packages and
the browser libraries); the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Changed
- **Authlib 1.9.12 → 1.10.0** (Dependabot #242), the OpenID Connect client behind *Sign in with SSO*. It fixes
  GHSA-7wgf-r6fq-5h3c, a slow RSA key import in `authlib.jose`, which IRIS's sign-in does not use (the client reads
  the provider's keys through joserfc). For the sign-in it changes:
  - the discovery document's issuer is also checked by Authlib. It accepts exactly what IRIS's own check accepts; a
    mismatch is now logged as `discovery failed: MismatchingIssuerError: ...` naming the issuer the document gave
    (IRIS's own line had named `None`);
  - an ID token refused for its signature, audience, issuer, nonce, expiry or `alg: none` is logged as
    `InvalidIDTokenError` with the same reason as before;
  - the ID token's signing algorithms are those the provider lists in `id_token_signing_alg_values_supported` (RS256
    when it lists none), never `none`;
  - the client ID and secret sent with `client_secret_basic` (IRIS's default) are form-encoded first, as RFC 6749
    section 2.3.1 asks: see Compatibility;
  - a sign-in started before the update and finished after it is refused once; signing in again works.

  New and existing users, sign-out, the provider's errors, a wrong audience, issuer, signature, nonce or expiry,
  `alg: none`, inactive users, a provider without an end-session endpoint, discovery unavailable at start and the
  local fallback switched off give the same results as with 1.9.12.
- **python-engineio 4.16.0 → 4.16.1** (#242), the live updates' transport (still pinned). It drops JSONP polling: a
  polling request carrying `j=N` got its data back wrapped in a script, and now gets plain polling. IRIS's pages never
  ask for JSONP. The address check is unchanged: behind a proxy, a foreign `Origin` and the plain-http spelling of the
  page's own address are refused, with or without `X-Forwarded-Host`.
- **psycopg 3.3.10 → 3.3.11** (#242), the PostgreSQL driver: a thread-safe cache of value converters, errors in
  pipeline mode read to the end, malformed binary data refused as a data error, fixes to the prepared-statement cache
  (IRIS prepares no statements). Values read and written, their types and the raw-SQL queries are the same.
- **The browser libraries** (Dependabot #241): chart.js 4.6.3 → 4.6.4 (the charts), html2canvas-pro 2.6.8 → 2.7.0
  (the PNG exports), jquery-validation 1.22.1 → 1.23.0 (the asset, IOC and task dialogs' checks), marked 18.4.2 →
  18.4.4 (the pages' Markdown), sweetalert2 11.26.28 → 11.26.40 (the dialogs), vis-network 10.3.1 → 10.3.18 (the
  alert graph) and vis-timeline 8.6.3 → 8.8.5 (the visual timelines). They look and work as before: jquery-validation
  1.23.0 changes how fields sharing one name and limits given as empty values are checked, and IRIS's dialogs have
  neither.
- **The UI's build** (#241): vite 8.4.4 → 8.4.6 with rolldown 1.6.0, @sveltejs/vite-plugin-svelte 7.3.3 → 7.4.0,
  globals 17.15.0 → 17.15.1. The sign-in page's two compiled scripts are rebuilt (one under a new name); every other
  built file is as the libraries above leave it.

### Compatibility
- **OpenID Connect client credentials.** Authlib 1.10.0 form-encodes the client ID and secret before sending them as
  HTTP Basic credentials to the token endpoint. A client ID and secret made only of letters, digits and `- . _ ~` are
  sent as before; any other character (`+`, `/`, `=`, `:` among them) is sent percent-encoded, and the provider must
  decode it, as the standard asks. If sign-in fails at the token step after the update with such a secret, check the
  provider's handling, or issue a secret without those characters.
- **Database:** no migration. **API:** unchanged.
- Packages IRIS does not pin are resolved when an image is built. Built from this release's source on 2027-01-01, the
  image also gets simple-websocket 1.2.2 → 1.3.2 (under python-engineio: type hints, and an empty `Origin` header
  treated as a missing one, as python-engineio already did) and wcwidth 0.9.6 → 0.9.7 (under prompt_toolkit; terminal
  text widths).

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.54.4`, the 2.54.4 images, or chart 1.54.4. With OpenID Connect sign-in, read the
  client-credentials note above first. No migration from 2.54.x. An install on 2.53.x or earlier also takes 2.54.0's
  migration `c9d4e2b7f1a6` (and, on 2.50.x or earlier, 2.51.0's `e4c7b1d9f3a8` and the earlier ones its entry names):
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.54.3] — 2026-12-30

A dependency release for the UI's linter. **No migration** - the database head stays at `c9d4e2b7f1a6`. Only the app
image is rebuilt: no Python requirement changes, and the UI's built files are the same as 2.54.2's. The nginx and
database images, the chart's templates and the guest-portal tunnel agent do not change.

### Changed
- **minimatch 11.0.10 → 11.0.31** (Dependabot #239), with **@isaacs/nonrecursive-glob-match 1.1.0 → 1.1.14** and
  **brace-expansion 5.1.0 → 5.1.6**, the versions 11.0.31 asks for. ESLint uses minimatch to match the files it lints
  against the patterns of its configuration. 11.0.31 is past every published advisory 11.0.10 was affected by: a
  pattern of many unclosed `[` compiled in time quadratic in its length (GHSA-j45f-28x4-x885; 3.6 s for a 60,000
  character pattern on 11.0.10, 10 ms on 11.0.31), long patterns that merged slowly (GHSA-p9q2-3w37-w9wr), the shared
  pattern cache retaining memory or answering for different options (GHSA-69rp-mmxg-f33g, GHSA-x3pc-7mcg-p4r2,
  GHSA-49wm-jrhm-7jr8, GHSA-2mvf-44v5-7m6v); 1.1.14 is past both advisories of its matching engine, where nested
  `!(...)` patterns could take seconds (GHSA-5r2g-5pfx-4x5m, GHSA-5prq-qm3m-j776). A pattern past the engine's work
  limit is now refused instead of being matched slowly. ESLint compiles only the project's own patterns against the
  project's own files, so none of these was reachable here; the lint findings are the same.
- All three are development dependencies (npm); building the UI does not run the linter.

### Compatibility
- Nothing to change. The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.54.3`, the 2.54.3 images, or chart 1.54.3. No migration from 2.54.x. An install
  on 2.53.x or earlier also takes 2.54.0's migration `c9d4e2b7f1a6` (and, on 2.50.x or earlier, 2.51.0's
  `e4c7b1d9f3a8` and the earlier ones its entry names): `update.sh` dumps the database first; with the images or the
  chart, take a dump yourself.

---

## [IRIS-NG-v2.54.2] — 2026-12-29

The timeline analysis on the case Timeline page opens as a drawer beside the Timelines bar, and the cards get the room
it leaves. **No migration** - the database head stays at `c9d4e2b7f1a6`. Only the app image changes (four browser
scripts, a stylesheet, the Timeline page's template and one help text file); the nginx and database images, the
chart's templates and the guest-portal tunnel agent do not.

### Changed
- **The timeline analysis is a drawer.** It sat on the right of the cards and kept its place whatever else was open,
  so the cards, the Search table and the working timeline shared what was left. A rail on the left now holds two
  tabs, *Timelines* and *Analysis*. The analysis opens on the left, after the Timelines bar when that is open, and the
  cards move right. It starts closed and each browser remembers the choice; the panel has a close button. Opening it
  moves the keyboard focus into the panel, closing it puts the focus back on the tab.
- **While closed it keeps running.** The analysis refreshes as before. The *Analysis* tab shows a spinner while a run
  is going, a dot for a new analysis not yet opened (remembered per case) and a red dot when the last run failed; the
  tab's title says the same in words, for screen readers too. Opening the panel clears the marks.
- **More room for the cards.** The panel takes about a third of the screen, 360 to 640 px. A card is up to 640 px wide
  beside it and up to 960 px while it is closed; a child card ends where its parent does. The Search view's table
  fills the room after the drawers.
- **On a narrow page** the cards (down to 300 px) or the Search table (down to 360 px) give way first, then the panel
  down to 360 px, then the Timelines bar folds - only while the page would still be short with it open; a bar opened by
  hand stays open. The panel never closes by itself.
- What the panel shows, its *Re-run* and its refresh are unchanged. The help texts for the panel and the Timelines bar
  name the new tabs.

### Compatibility
- **Database:** no migration. **API:** unchanged.
- The analysis panel starts closed after the update; an analyst opens it once from the *Analysis* tab and the browser
  keeps it open. The browser stores two new keys, `irisTlAiOpen` and `irisTlAiSeen:<case id>`.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.54.2`, the 2.54.2 images, or chart 1.54.2. No migration from 2.54.0 or 2.54.1.
  An install on 2.53.x or earlier also takes 2.54.0's migration `c9d4e2b7f1a6` (and, on 2.50.x or earlier, 2.51.0's
  `e4c7b1d9f3a8` and the earlier ones its entry names): `update.sh` dumps the database first; with the images or the
  chart, take a dump yourself.

---

## [IRIS-NG-v2.54.1] — 2026-12-29

Code scanning fixes in the case Timeline page's Search view and Timelines bar, added in 2.54.0; the page looks and
behaves as before. **No migration** - the database head stays at `c9d4e2b7f1a6`. Only the app image changes (three
browser scripts); the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Security
- **The Timeline page's first state reaches the page only as whole numbers** (code scanning alerts #65 and #66, "DOM
  text reinterpreted as HTML"). The page carries its first state - the Search view's limits and the case's named
  timelines - as JSON inside the page, and the Search view and the Timelines bar read it back from there. A few of its
  values were written into the page as they stood: the number in *Shortened to N characters*, the one in *Load N more*
  (also the page size asked of the server), the longest name the name fields take, and a timeline's id in the bar's
  rows and in the *Move to* / *Add to* / *Remove from* menus. The server writes those values from its own settings and
  the timelines' ids, so nothing could be injected that way. Each is now read back as a whole number, else its default
  (4000 characters, 200 rows, 64 characters; an id that is not a whole number becomes 0, which names no timeline), and
  a timeline's colour, already limited to six hex digits, is rebuilt digit by digit.
- **The Search view's bulk menus take their name from a fixed list** (code scanning alert #67, "DOM text reinterpreted
  as HTML"). A click on *Move to*, *Add to*, *Remove from* or *Verdict* read the button's menu name back from the page
  and wrote it into the menu's buttons. The page only ever writes those four names, so nothing reached the menu that
  way; a click now takes one of the four, and any other name opens no menu and leaves an open one as it is.

### Compatibility
- **Database:** no migration. **API:** unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.54.1`, the 2.54.1 images, or chart 1.54.1. No migration from 2.54.0. An install
  on 2.53.x or earlier also takes 2.54.0's migration `c9d4e2b7f1a6` (and, on 2.50.x or earlier, 2.51.0's
  `e4c7b1d9f3a8` and the earlier ones its entry names): `update.sh` dumps the database first; with the images or the
  chart, take a dump yourself.

---

## [IRIS-NG-v2.54.0] — 2026-12-29

Named timelines, a Search view and a Timelines bar on the case Timeline page; the card view stays as it is. **One
migration**, `c9d4e2b7f1a6` (additive: two tables). Only the app image changes (Python code, the Timeline page's
template, four new scripts and a stylesheet, the timeline's script and one help text file); the nginx and database
images, the chart's templates and the guest-portal tunnel agent do not.

### Added
- **Named timelines.** A case's master timeline, shown as *MAIN*, holds every event, as before. Beside it a case can
  have up to 50 named timelines, each a set of the case's events - an event in as many as you put it in: a thread of
  the investigation, one host's story, what goes into a report. Names are up to 64 characters and unique within the
  case whatever their letter case; `main`, `master` and `working` are reserved. With full access to the case you
  create, rename, recolour, reorder and delete them (deleting one never deletes an event), and add events to one, move
  them onto one or remove them from one, up to 5,000 events at a time. *Move* takes the events off the timelines you
  are looking at (off every named timeline when none is ticked) and puts them on the one you chose; moving them onto
  MAIN only takes them off. MAIN loses no event.
- **The Timelines bar.** A rail on the left of the timeline opens into a panel listing MAIN, the named timelines with
  their event counts, and *Working*, which opens the working timeline's panel. Ticking one or more named timelines
  shows only their events, in the cards and in the Search view. In the Search view the bar also holds *Fields*: each
  field's values among the events found (up to 50 each) with their counts, a click adding the value to the search.
  Your browser remembers whether the bar was open.
- **The Search view**, a second way to look at the case's events beside the cards (*Cards* / *Search*):
  - a search box read on the server, in the Alerts page's language: `field:value`, quoted phrases, `AND`, `OR`, `NOT`,
    parentheses, a `-` in front of a term to leave it out, ranges and comparisons, `*` wildcards, and bare text over
    the title, content, raw data, source and tags. The fields are `title`, `content`, `raw`, `source`, `tag`,
    `category`, `asset`, `ioc`, `verdict`, `is` (`flagged`, `unflagged`, `child`, `parent`, `summary`, `graph`),
    `timeline`, `user` (`user:me` for you), `date`, `added` and the ids. A mistake is shown where it is in the search;
    a search is up to 2,000 characters.
  - a time range (presets from the last hour to the last year, or from / to in UTC), a histogram of the events over
    time (drag across bars, or double-click one, to narrow the range to them), and a table of the events found, oldest
    or newest first, 200 at a time, each row unfolding into the event's content and raw data;
  - with full access, pick rows and add them to a named timeline, move them onto one or remove them from one, or drag
    them onto a timeline in the bar (a drop moves them; with Alt held it adds them);
  - the address keeps the view, the search, the ticked timelines, the order and the range, and *Copy link* copies it.
- Help texts for the Timelines bar, the Search view and its Fields list.

### Changed
- **The running timeline analysis panel keeps its room on narrow screens.** Where the page would leave the panel less
  than 360 px, or the cards would run under it (as they could at about 1,500 px wide), the cards - or the Search
  view's table - narrow instead, down to 300 px (360 px for the table), and the panel's left edge moves only as far as
  needed; its right edge, height and content are unchanged. While the page would still be short with the Timelines
  bar open, the bar folds to its rail, once; open it by hand and it stays open. Wide screens are unchanged.
- **Duplicates keep their timelines:** when *Find duplicates* removes an event, the event it repeats takes its named
  timelines, and *Duplicate* puts the copy on the original's.
- **A case export** (`.iris-case`) carries the named timelines, and an import recreates them.

### Compatibility
- **Database:** one migration, `c9d4e2b7f1a6`, additive - `case_timeline` and `case_timeline_event`, removed with
  their case or event. No existing row changes. 2.53.x does not start on the migrated database: going back needs the
  dump taken before.
- **API:** new routes - `GET` and `POST /api/v2/cases/<id>/timelines`, `PUT` and `DELETE
  /api/v2/cases/<id>/timelines/<timeline id>`, `POST /api/v2/cases/<id>/timelines/assign` and `GET
  /api/v2/cases/<id>/timeline/search` (reading needs read access to the case, changing full access).
  `/case/timeline/advanced-filter` takes an optional `timeline_id` list (an event in any of them; anything but whole
  numbers answers 400), and a case export adds `named_timelines`. Every other call answers as before.
- `scripts/import_vanilla_db.sh` lists the two new tables.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.54.0`, the 2.54.0 images, or chart 1.54.0. **One migration** at the first start:
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself. An install on 2.50.x or
  earlier also takes 2.51.0's migration `e4c7b1d9f3a8` and the earlier ones its entry names.

---

## [IRIS-NG-v2.53.2] — 2026-12-24

A security hardening release. **No migration** - the database head stays at `e4c7b1d9f3a8`. Only the app image
changes (python-engineio); the nginx and database images, the chart's templates and the guest-portal tunnel agent do
not.

### Security
- **The live updates' connection no longer trusts `X-Forwarded-Host`.** The socket.io layer behind the live updates
  (the alert queue's *new alerts* badge) accepts a browser's connection only from IRIS's own address. In the published
  2.53.1 images, with python-engineio 4.15.3, that check also accepted the address a request named in
  `X-Forwarded-Host`, which IRIS's default nginx configuration passes on unchanged: a request naming another host there,
  with that host as its `Origin`, was accepted. python-engineio 4.16.0, now pinned, reads the forwarded headers only
  when asked to - IRIS applies the proxy's `X-Forwarded-Proto` itself (2.53.1) and never `X-Forwarded-Host` - so such a
  request is refused (400). A web page cannot add that header to a request to another site without asking that site
  first (a CORS preflight), and IRIS's socket.io refuses a foreign site's preflight, so no way is known to use this from
  a user's browser; the check is closed all the same.

### Changed
- **python-engineio 4.15.3 → 4.16.0, now pinned** (it comes with Flask-SocketIO, through python-socketio). An image IRIS
  publishes and one built from source now carry the same version: 2.53.1's published images carried 4.15.3, while a
  source build of the same tag got 4.16.0. Live updates behind an https proxy work as in 2.53.1.

### Compatibility
- **Database:** no migration. **API:** unchanged.
- A proxy in front of IRIS must pass the browser's own `Host` (IRIS's nginx does): the socket.io layer no longer takes
  the address from `X-Forwarded-Host`, and IRIS's pages never did (only `X-Forwarded-Proto` and `X-Forwarded-For` are
  read from the proxy). An install built from 2.53.1's source behaves the same already.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.53.2`, the 2.53.2 images, or chart 1.53.2. No migration from 2.51.x - 2.53.1. An
  install on 2.50.x or earlier also takes 2.51.0's migration `e4c7b1d9f3a8` (and the earlier ones its entry names):
  dump the database first (`update.sh` does). An install that builds from source takes 2.53.1 or later (2.53.1's entry
  says why).

---

## [IRIS-NG-v2.53.1] — 2026-12-24

A fix and a dependency release: live updates behind an HTTPS proxy, a security fix in urllib3, four more Python
packages, the browser libraries, Node 26.15.1 for the UI's build and cloudflared 2026.12.2 for the guest-portal tunnel
agent. **No migration** - the database head stays at `e4c7b1d9f3a8`. The app image changes (one source file, Python
packages and the browser libraries); the nginx and database images and the chart's templates do not; the tunnel agent,
built on each install, moves to the new cloudflared.

### Fixed
- **Live updates behind an HTTPS proxy.** The socket.io connection behind the alert queue's live *new alerts* badge
  was judged against the plain http of the hop between the proxy and the app. IRIS now applies the proxy's
  `X-Forwarded-Proto` before the socket.io layer sees a request, so the browser's own https address is accepted.
  python-engineio 4.16.0 (released on 2026-12-24, not pinned by IRIS) no longer reads that header by itself: with it,
  every earlier version refused these connections behind nginx or an Ingress - the badge never rose and the browser
  showed 400 answers for `/socket.io/`. The published 2.53.0 images carry python-engineio 4.15.3 and work; an earlier
  version built from source since 4.16.0's release (`scripts/update.sh` builds one) does not. Behind an https proxy
  the plain-http spelling of the page's own address (`http://` with the same host) is refused now, as a foreign
  address always was.

### Security
- **urllib3 2.8.0 → 2.8.1** (Dependabot #234), the HTTP library behind IRIS's outbound requests through `requests`
  (webhook deliveries, MISP, cve.org lookups, the update check). It fixes GHSA-8qhf-47q9-4g2j - a reply compressed as
  several gzip members was read with data repeated, a webhook receiver's reply in the delivery log among them - and
  GHSA-3964-798m-7ccq - a server sending a negative chunk size could hold a read past its timeout while memory grew. A
  chunk size written with a `0x` prefix is refused now too.

### Changed
- **pypdf 7.4.1 → 7.4.2** (#234), which fills the ICS forms: the memory cap on decoding ASCII85 streams
  (GHSA-rv89-cpj4-746j) completed, and fixes for damaged cross-reference offsets. The seven exported forms are the
  same.
- **qrcode 8.2 → 8.3.1** (#234), the MFA setup code: it chooses the code's mask differently, so the picture can look
  different; it holds the same link, and authenticator apps read it as before.
- **Authlib 1.9.11 → 1.9.12** (#234): fixes in OAuth 1, which IRIS does not use; OpenID Connect sign-in works as before.
  Authlib 1.10.0 (GHSA-7wgf-r6fq-5h3c, a slow RSA key import in `authlib.jose`, which IRIS's sign-in does not use) also
  changes the OpenID Connect client's checks and is left for a release of its own.
- **Flask-SocketIO 5.7.2 → 5.7.3** (#234): documentation only.
- **The browser libraries** (Dependabot #233): marked 18.4.1 → 18.4.2 (the pages' Markdown: two slow inputs fixed;
  notes look as before), vis-network 10.1.7 → 10.3.1 and vis-timeline 8.6.0 → 8.6.3 (the alert graph and the visual
  timelines), sweetalert2 11.26.27 → 11.26.28 (the dialogs) and html2canvas-pro 2.6.6 → 2.6.8 (the PNG exports). They
  look and work as before.
- **The UI's build:** Node 26.15.0 → 26.15.1 (Dependabot #232; #235 for `docker-compose.dev.yml`'s `new-ui` service), a
  patch release; Node runs only while the app image is built - no image contains it - and builds the same files.
  svelte 5.63.0, vite 8.4.4. Development only, in no image: @playwright/test 1.66.1 and axios 1.23.0 in the end-to-end
  tests (Dependabot #236; Dependabot alerts #178 and #179 were fixed by axios 1.22.0), postcss-selector-parser 7.2.1 in
  the linter (alert #177).
- **The guest-portal tunnel agent:** cloudflared 2026.12.0 → 2026.12.2 (Dependabot #231): Go 1.27.5, and connections to
  Cloudflare use TLS 1.3 only. It adds a "tunnel bootstrap" step that reaches `api.cftunnel.com` on port 443 once
  Cloudflare turns it on for an account: a host that cannot reach that address keeps retrying and never connects.
  `scripts/update.sh` rebuilds the agent when `PORTAL_TUNNEL_AGENT_KEY` is set in `.env`.

### Compatibility
- **Database:** no migration. **API:** unchanged.
- Packages that IRIS does not pin are taken at their newest when an image is built. This release's published images
  carry python-engineio 4.15.3, as 2.53.0's did: their build reused a package layer resolved before 4.16.0 was
  released. An image built from this release's source gets python-engineio 4.16.0, whose socket.io address check no
  longer trusts `X-Forwarded-Proto` or `X-Forwarded-Host` by itself - a request naming another host in
  `X-Forwarded-Host` no longer has that host's address accepted; 4.15.3 still accepts it, as 2.53.0 did. Live updates
  behind an https proxy work with either version. Both carry simple-websocket 1.2.2 (2.53.0: 1.2.1, not listed in its
  entry), whose fix is in a server function IRIS does not call.
- The sign-in and demo pages load a slightly larger Svelte runtime with svelte 5.63.0: about 107 KB instead of 99 KB.
- Pillow 13.0.0 (under qrcode) has an advisory without a fixed release yet, GHSA-rr9w-vmjp-9cg9 in `ImageMath`; IRIS
  never calls `ImageMath`.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.53.1`, the 2.53.1 images, or chart 1.53.1. No migration from 2.51.x - 2.53.0. An
  install that builds from source (`update.sh`) should take 2.53.1 rather than an earlier tag: built now, an earlier
  tag gets python-engineio 4.16.0 and loses the live updates behind its proxy. An install on 2.50.x or earlier also
  takes 2.51.0's migration `e4c7b1d9f3a8` (and the earlier ones its entry names): dump the database first (`update.sh`
  does).

---

## [IRIS-NG-v2.53.0] — 2026-12-21

Run menus: a lightning bolt runs an AI workflow, a webhook or a module's action on a case or one of its items. No
migration (the database head stays `e4c7b1d9f3a8`). Only the app image changes (the item menus' code, the AI
workflows' trigger, three page templates, the case pages' scripts with a new script and stylesheet, two glossary
files and one tutorial); the nginx and database images, the chart's templates and the guest-portal tunnel agent do
not.

### Added
- **Run menus.** A *Run* button with a lightning bolt sits on the case header (on every case tab), beside *Edit* on
  the detail panes of an asset, an IOC, a task and an evidence item, and in a note's toolbar. Its menu lists what can
  run on that one item, in three groups: the AI workflows offered there, the webhooks with an entry for that kind of
  item, and the modules' manual actions - the list and the call the older item menus use. A long menu gets a filter;
  every name is drawn as text. Running needs full access to the case: with less, the entries are greyed out and a
  line says why. An empty menu says how to add something, naming only the Settings pages you can open; a list that
  could not be read offers *Try again*. In a narrow pane the button shows the bolt alone.
- **Each AI workflow picks its Run menus** (under the trigger's *Run by hand*): case, alert, asset, IOC, note, task,
  evidence item and timeline event; a timeline event's entries are in the event dialog's menu. Run from an item of a
  case, the workflow runs on that case and gets the item as its trigger: `trigger.object_type`, `trigger.object_id`,
  `trigger.object_name` and the item's fields as `trigger.data` (for example `trigger.data.ioc_value`) - the data a
  webhook sends by hand. The activity line names the item.
- Help terms for the *Run* button and for a workflow's *Run menus*.

### Changed
- The case header's *Case actions* menu no longer lists the modules' actions (*Processors*), and a note's three-dot
  menu is gone: both are in the Run menus. The IOC intel panel's *Run enrichment* and the menus of the legacy tables
  behind *Show legacy* stay.
- A case's or an alert's *Suggestions* panel offers a workflow under *Run workflow* only when its Cases or Alerts menu
  is ticked (every workflow saved before 2.53.0 has both).
- The alert queue's IOC menu lists no AI workflows: a workflow runs on the case of what it is run on, and an alert's
  IOC has none.
- The trigger's by-hand box reads *Somebody can run it by hand*, and the built-in tutorial *Build your first AI
  workflow* names it and sends you to the case's *Run* menu.

### Compatibility
- **Database:** no migration.
- **API:** additive. `GET /dim/hooks/options/<type>/list` also lists AI workflows (`module_name` `aiwf:<id>`) for
  assets, IOCs, notes, tasks, evidence items and timeline events when a workflow ticks that menu; `POST
  /dim/hooks/call` runs such an entry on the case the request names (`cid`), and an item of another case is refused
  in the reply. An AI workflow's trigger takes `manual_menus`, a list of `case`, `alert`, `asset`, `ioc`, `note`,
  `task`, `evidence` and `event`: a trigger without it keeps `case` and `alert`, a value that is not a list or an
  unknown name is refused, and *Run by hand* with an empty list leaves the workflow incomplete (it cannot be switched
  on). `GET /api/v2/manage/ai-workflows/vocab` gains `menus` and `menus_default`. Webhook deliveries sent by hand are
  unchanged.
- **Workflow files:** 2.52.0 and earlier drop `manual_menus` from an imported workflow, which is then offered in the
  case's and the alert's menus.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.53.0`, the 2.53.0 images, or chart 1.53.0. No migration from 2.51.x or 2.52.0.
  An install on 2.50.x or earlier takes 2.51.0's migration `e4c7b1d9f3a8` (and the earlier ones its entry names):
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.52.0] — 2026-12-20

Three new tutorials and a key to jump to a case. No migration (the database head stays `e4c7b1d9f3a8`). Only the app
image changes (three new tutorials, the tutorials' code and vocabulary, one glossary file, two page templates and two
scripts); the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Added
- **Three built-in tutorials** (user menu -> Tutorials), eight in all:
  - *Shortcuts for power users* (everyone, 8 steps): Ctrl+K to jump to a case, Ctrl+/ to search everything, the
    button at the top of each case section, the wand that reads a date pasted from a log, and the keys of the
    Markdown editors and the alert queue.
  - *Automate IRIS with the API* (everyone, 8 steps): the API key on your profile page, that it acts as you, a
    service account for unattended scripts, a first call, renewing the key, the API reference, and webhooks for calls
    the other way round. No step shows the key.
  - *Build your first AI workflow* (server administrators, 21 steps): a workflow run by hand from the case menu that
    gathers the case and notifies its owner - built on the canvas, checked, saved, tried in a test run and switched
    on; its last step offers to delete it.
- **Ctrl+K (Cmd+K on a Mac) jumps to a case** from any page: the case switcher opens as *Jump to a case* with its
  search box focused, and the case you pick opens on its Summary, from the list or with Save. A double click on Save
  switches once, and a switch the server refuses leaves the dialog open. Inside a code editor the key stays the
  editor's (in the Markdown editors it makes a link). The header's *Switch case* button behaves as before.
- **A tutorial step can offer to delete the AI workflow the run made** (clean-up kind `ai_workflow`): only a
  workflow the user made after the run started, and only while they may still delete it - they hold *AI workflows
  manage* or server administrator, and own the workflow or are a server administrator. The deletion is recorded in
  the activity log.

### Changed
- The *current case* help text names the new key.

### Compatibility
- **Database:** no migration.
- **API:** unchanged.
- **Tutorial format:** `iris-ng-tutorial/1` gains the clean-up kind `ai_workflow`; 2.51.2 and earlier refuse a
  tutorial that uses it.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.52.0`, the 2.52.0 images, or chart 1.52.0. No migration from 2.51.x. An
  install on 2.50.x or earlier takes 2.51.0's migration `e4c7b1d9f3a8` (and the earlier ones its entry names):
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.51.2] — 2026-12-20

Help icons and glossary brought up to date. No migration (the database head stays `e4c7b1d9f3a8`). Only the app image
changes (fifteen glossary files, two page templates, two scripts and one stylesheet); the nginx and database
images, the chart's templates and the guest-portal tunnel agent do not.

### Changed
- **"Learn more" links.** 145 glossary terms gain a link to their wiki section: AI workflows, webhooks,
  vulnerabilities, asset flags, tutorials, war-room decisions and scope, the alert queue, the case queue, dashboards,
  search, global tasks, IRIS's address and the AI prompts.
- **Ten new terms, each with its (i) icon:** in the keystore dialog *Name*, *Secret*, *Scope*, *Which workflows may
  use it* and *Allowed hosts*; on the Suggestions page the tabs and *Addressed to me*; on the workflows page *Export,
  Import and Duplicate* (beside Import) and *Versions*; on a webhook's Deliveries tab *Deliveries*. The glossary
  holds 571 terms.
- *Workflow templates*, a term that had no icon anywhere, sits in the Library dialog.

### Fixed
- Eleven help texts named pages under "Manage" that the Settings menu holds since 2.41.0 (Report templates, DIM
  tasks, Modules, Case objects, Customers, Case templates); the *AI workflows manage* permission's line names
  Settings -> AI -> Workflows and Keystore.
- The keystore dialog keeps a label and its help icon on one line.

### Compatibility
- **Database:** no migration.
- **API:** unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.51.2`, the 2.51.2 images, or chart 1.51.2. No migration from 2.51.0 or 2.51.1.
  An install on 2.50.x or earlier takes 2.51.0's migration `e4c7b1d9f3a8` (and the earlier ones its entry names):
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.51.1] — 2026-12-20

Export and Duplicate keep a keystore reference. No migration (the database head stays `e4c7b1d9f3a8`). Only the app
image changes (three scripts of the AI workflows page and one help text); the nginx and database images, the chart's
templates and the guest-portal tunnel agent do not.

### Fixed
- **AI workflows: Export and Duplicate keep `{{ key('NAME') }}`.** An HTTP request's password or secret header that
  holds a keystore reference alone was emptied by Export (from the list and from the editor) and by Duplicate, as a
  typed secret is - 2.51.0's entry says an export keeps it, but only the library did. A reference names an entry and
  never holds a value: Export and Duplicate now keep it, as the library does, and still leave typed secrets out.
  Duplicate says secrets were not copied only when one was left out.
- The workflow editor shows a secret field as a reference only when the server reads it as one (the same length limit
  and white space).
- The library's notice, the JSON guide and the HTTP request node's help text say a reference stays.

### Compatibility
- **Database:** no migration.
- **API:** unchanged. A file exported by 2.51.0 holds an empty value where a password or secret header held a
  reference: write the reference again after importing it.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.51.1`, the 2.51.1 images, or chart 1.51.1. No migration from 2.51.0. An install
  on 2.50.x or earlier takes 2.51.0's migration `e4c7b1d9f3a8` (and the earlier ones its entry names): `update.sh`
  dumps the database first; with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.51.0] — 2026-12-20

The keystore: API keys and other values that AI workflows and webhooks read as `{{ key('NAME') }}`, kept in one place
instead of copied into each one. **One migration**, `e4c7b1d9f3a8` (additive: two tables and one column). Only the
app image changes (Python code, a new page with its template, script and stylesheet, the workflow editor's and the
webhooks page's scripts, and two help text files); the nginx and database images, the chart's templates and the
guest-portal tunnel agent do not.

### Added
- **Settings -> AI -> Keystore** (for anybody holding *AI workflows manage*, and server administrators): entries with
  a name (A-Z, 0-9 and _, up to 64 characters), a value, a description, and a switch saying whether the value is a
  secret. A secret's value is stored sealed and never shown again - the list says only that it is set, and an edit
  that leaves the value empty keeps it. A plain entry may be made secret, never the other way round; the name and the
  scope stay as they were made. The list shows each entry's scope, allowed hosts and when a workflow step or a webhook
  delivery last used it, with *Copy key()*, edit and delete.
- **Personal and shared entries.** Anybody on the page adds personal entries; only the workflows they own read them,
  and only they or a server administrator change or delete them. A server administrator adds shared entries, read by
  every webhook and by every workflow, or only by the workflows whose owner is in one of the groups the entry names
  (at most 50). A shared secret must name the hosts it may be sent to (at most 50; `example.org`, or `*.example.org`
  for every host below it). A server administrator sees every entry, never a secret value; anybody else sees their own
  entries and the shared ones their workflows may read, a shared one marked when their own entry of the same name
  takes its place. At most 2,000 entries, values up to 8,192 characters, descriptions up to 2,000.
- **`{{ key('NAME') }}` in AI workflows and webhooks**, written as a whole `{{ }}` and nothing else inside it:
  - A **secret** entry fills in only an HTTP request - a workflow's HTTP request node or a webhook - either as a whole
    secret field (the token or password, a secret header or query value, a webhook's signing secret) or inside the
    address, a header or the body. A **plain** entry fills in any template.
  - Webhooks read shared entries only.
  - It is checked when you save and again before each request is sent: the entry exists and may be used there, and a
    secret goes only to a host its entry allows. A workflow that names a missing entry, or a host the entry does not
    allow, saves but cannot be switched on until that is fixed; a secret used outside an HTTP request is refused. A
    webhook is refused at save for either.
  - The value is masked in a run's steps and in the webhooks' delivery log, inside an address too. A secret shorter
    than four characters is still sent but is not masked.
  - A webhook delivery whose entry is missing, unreadable or no longer allowed for its host waits and is tried again,
    as one whose own secret cannot be read does.
- **A workflow reads its owner's keystore**, once the owner has saved it or switched it on. Anybody else who may edit
  it - a server administrator too - cannot add a `key()` reference to it, send a request that reads one to another
  scheme or host, or stop such a request checking its receiver's certificate (403). A workflow handed to a new owner
  reads no entry until that owner saves it or switches it on, and one that was switched on and reads entries is
  switched off as it changes hands.
- The workflow editor and the webhooks page show a secret field that holds `{{ key('NAME') }}` as text, and say
  where to add an entry. Two help texts describe the keystore.

### Compatibility
- **Database:** one migration, `e4c7b1d9f3a8`, additive - `ai_keystore_entry`, `ai_keystore_share` and
  `ai_workflow.keystore_owner_id`. The only change to existing rows: each workflow reads its owner's keystore from the
  start. 2.50.x does not start on the migrated database: going back needs the dump taken before.
- **API:** new routes - `GET` and `POST /api/v2/manage/ai-keystore`, `GET`, `PUT` and `DELETE
  /api/v2/manage/ai-keystore/<id>` (*AI workflows manage* or server administrator; a secret value is never in a
  reply) - and `switched_off` in the reply of a workflow's sharing route when a change of owner switched it off.
  Typed secrets keep working as before; export and the library keep a `key()` reference (a name, never a value) and
  still leave typed secrets out. Every other call answers as before.
- `scripts/import_vanilla_db.sh` lists the two new tables.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.51.0`, the 2.51.0 images, or chart 1.51.0. **One migration** at the first start:
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself. An install on 2.49.x or
  earlier also takes 2.50.0's migration `a6d3f9c2e7b5`, one on 2.48.x or earlier 2.49.0's `f2c7a9e4b6d1`, and one on
  2.45.x or earlier 2.46.0's `d5b9e3f7a1c4` (their entries below).

---

## [IRIS-NG-v2.50.1] — 2026-12-19

A fix release for the Suggestions page. **No migration** - the database head stays at `a6d3f9c2e7b5`. Only the app
image changes (two Python files, the Suggestions page's template, script and stylesheet, and one help text file); the
nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Fixed
- **The Suggestions page follows workflow sharing.** It was written before 2.50.0 let workflows be shared, and it
  showed builders what the workflows page hides from them:
  - The Workflow filter listed every workflow's name to everybody holding *AI workflows manage*. It now lists the
    workflows the viewer may open: their own, those open to every builder and those shared with one of their groups;
    a server administrator still sees every one.
  - A dry run (what a test run left) is shown only to a builder who may open its workflow, as well as what it is about:
    in the To review and Dry runs tabs, by its link, and when answering its question. Before, every builder who could
    open the case or alert saw it.
  - The *Why?* link to the run that made a suggestion is drawn only when the viewer may open that run; before, it could
    lead to a page answering "not found".
  - Open suggestions are unchanged: whoever sees one still sees its workflow's name.
- **The switched-off note** named the switch's old place (Settings -> AI -> AI workflows). It now says that a server
  administrator switches AI workflows on again in Server settings -> AI, as a link for a server administrator.

### Compatibility
- **API:** a suggestion in the replies of `GET /api/v2/ai-suggestions`, `GET /api/v2/ai-suggestions/<id>` and the
  accept, dismiss and answer routes carries `run_open` (true when the viewer may open the run that made it). For
  somebody who is not a server administrator, `status=test` and `status=review` leave out the dry runs of workflows
  they may not open, and such a dry run answers 404 by its id, its question's answer too. Every other call answers as
  before.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.50.1`, the 2.50.1 images, or chart 1.50.1. No migration. An install on 2.49.x
  or earlier also takes 2.50.0's migration `a6d3f9c2e7b5`, and the older migrations its entry names: dump the
  database first (`update.sh` does).

---

## [IRIS-NG-v2.50.0] — 2026-12-19

The AI workflows page rebuilt - categories, a library of workflows to start from, sharing with groups, a page of every
run, a Run dialog and a guide to the workflow file - and the Suggestions page turned into a review queue. **One
migration**, `a6d3f9c2e7b5` (additive: three tables and three columns). Only the app image changes (Python code,
templates, static scripts and styles, the workflow templates and help texts); the nginx and database images, the
chart's templates and the guest-portal tunnel agent do not.

### Added
- **Categories.** Workflows are filed under categories from one list every workflow builder shares (at most 100, names
  up to 64 characters). Any builder adds, renames or deletes a category; deleting one leaves its workflows
  uncategorised. Filing a workflow is its owner's.
- **The library** (*Library* on the page, `?view=library`): the five built-in templates and the workflows builders
  publish for each other, under fixed categories (Triage, Investigation, Enrichment, Hunting, Reporting, Operations,
  Other), with a search. A published entry never carries an HTTP request's password or secret header values. Adding
  one opens it in the editor as a new workflow, not saved yet and switched off. Publishing a workflow is its owner's;
  an entry is replaced or removed by its publisher or a server administrator, and stays after its workflow is
  deleted.
- **Sharing with groups.** Every workflow has an owner - its maker; a server administrator can hand it to someone
  else. Besides the owner and the server administrators, a workflow is open to every builder (nobody, view and test,
  or edit) and to the groups it is shared with (each to view or to edit, at most 50). Viewing lets you open it, test
  it, export it and duplicate it; editing also lets you change its graph, name and description, restore a version and
  cancel a run. Its Active switch, category, limits and sharing, publishing it and deleting it stay the owner's. A
  workflow nobody shared with you is left out of the lists, the Runs page and the category counts. A new workflow is
  its owner's alone until shared.
- **Runs** (`?view=runs`, `?view=runs&run=<id>`): every run of the workflows you can open, filtered by workflow,
  status, case or alert, each with its steps.
- **A Run dialog.** Run makes a test run by default. A run for real is offered only when workflows are switched on,
  the workflow is switched on and its trigger lets it be run by hand; otherwise the dialog says why not. Either kind
  of run needs a case or alert you can open.
- **JSON guide:** a description of the workflow file - its fields, every node type with its settings, the events,
  the actions a Suggest node proposes, the fields a template can read and the limits - built from the same vocabulary
  the server checks against, with an example (the built-in template with the fewest nodes) and Copy.
- **The canvas** lays a graph out left to right or top to bottom (stored as `"direction": "TB"` in the graph; left to
  right stores nothing), with a minimap, Fit, cut and duplicate; the node palette is in groups (Trigger, AI, Logic,
  Integration, Human, IRIS, Flow), with a search, and a node is dragged from it onto the canvas.
- **API** (`/api/v2/manage/ai-workflows`): `GET /runs` (`workflow_id`, `status`, `entity_type`, `entity_id`, `before`,
  `limit`); `GET` and `PUT /<id>/sharing`; `GET` and `POST /categories`, `PUT` and `DELETE /categories/<id>`, `PUT
  /<id>/category`; `GET /library`, `GET` and `DELETE /library/<id>`, `POST /<id>/publish`. A workflow in a reply
  carries `owner_id`, `owner`, `builders_access`, `shares`, `category_id`, `published_id` and the caller's `access`
  (`view`, `edit` or `manage`).
- **The Suggestions page** (`/suggestions`) becomes a review queue:
  - Tabs: To review, Open, Dry runs, Accepted, Dismissed, Expired, All. To review holds the open suggestions and
    questions and, for somebody who builds AI workflows, the dry runs. Dry runs - what test runs in the workflow
    editor left - are shown to those who build workflows only, read-only: a dry run is never accepted and goes with
    its run.
  - Filters: the workflow, cases or alerts, the severity, and *Addressed to me* (the cases you own or are on the team
    of, the alerts you own). Reset clears them; a line says how many are shown.
  - Each suggestion is a row that unfolds into its rationale, its actions or question, and what each action did. A
    link to one (`?suggestion=<id>`) unfolds and outlines it, on any tab.
  - Accept asks first: a dialog lists what will run, each action of a bundle with a tick box. An unticked action is
    not run and is recorded as skipped; at least one runs (to run none, dismiss). Dismiss asks for an optional reason
    in the same kind of dialog.
- **Suggestions API** (`/api/v2/ai-suggestions`): the list's `status` takes several values separated by commas, and
  `review` (the open ones, plus the dry runs for somebody who builds workflows); new filters `about` (`case` or
  `alert`), `workflow_id`, `severity` and `mine=1`; the reply carries `manager`. `GET /<id>` answers a dry run's
  suggestion to somebody who builds workflows and can open what it is about and cites. `POST /<id>/accept` takes
  `skip`, the places of the actions to leave out (0 = the first): each is `skipped` in the results, in the
  `ai_suggestion.accepted` webhook body too, and the activity line counts them.

### Changed
- **The page** (Settings -> AI -> Workflows; the menu entry was *AI workflows*): the list shows each workflow's switch,
  category, triggers, owner, version, runs and open suggestions, with its buttons, which wrap onto two rows when the
  panel is narrow.
- **The AI workflows switch and the daily token budget** moved to Server settings -> AI. The Workflows page shows a
  line only while workflows are switched off or the day's budget is used up.
- The built-in templates are filed under the library's categories and spaced for the new canvas.
- The sidebar's entry is *Suggestions* (formerly *AI Suggestions*); it and the Suggestions chips of the case header
  and the alert pane show a lightbulb.

### Compatibility
- **Database:** one migration, `a6d3f9c2e7b5`, additive - `ai_workflow_category`, `ai_workflow_library`,
  `ai_workflow_share`, and `ai_workflow.category_id` / `owner_id` / `builders_access`. The only change to existing
  rows: each workflow's owner becomes its maker, and every builder may edit it. 2.49.x does not start on the migrated
  database: going back needs the dump taken before.
- **Who may do what:** before, anybody holding *AI workflows manage* could change, switch and delete every workflow.
  A workflow made before 2.50.0 stays open to every builder to view, test and edit, but switching it on or off, its
  category, its limits, its sharing, publishing and deleting it are now its maker's or a server administrator's (a
  server administrator's alone when its maker's account is gone).
- **API:** new routes and fields. For somebody who is not a server administrator, a workflow they may not open is
  left out of the lists and answers 404, and a change their level does not allow - an owner-only field (`is_enabled`,
  `category_id`, `runs_per_hour`, `tokens_per_run`, `dedup_minutes`, `skip_while_active`), switching, deleting,
  publishing or sharing - answers 403 naming it. On `/api/v2/ai-suggestions`, `status=test` answers 403 to anybody
  who does not build workflows (400 to everybody before), and a wrong `about`, `workflow_id`, `severity` or `mine`
  answers 400. Every other existing call answers as before. Runs started by an event, a schedule, by hand from a case
  or an alert, or by another workflow are unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.50.0`, the 2.50.0 images, or chart 1.50.0. **One migration** at the first start:
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself. An install on 2.48.x or
  earlier also takes 2.49.0's migration `f2c7a9e4b6d1`, and one on 2.45.x or earlier 2.46.0's `d5b9e3f7a1c4` (their
  entries below).

---

## [IRIS-NG-v2.49.1] — 2026-12-18

A dependency release: Python 3.14.11 and four Python packages for the app, the browser libraries, and Node 26.15.0 for
the UI's build. **No migration** - the database head stays at `f2c7a9e4b6d1`. Only the app image changes; the nginx and
database images, the chart's templates and the guest-portal tunnel agent do not.

### Changed
- **Python 3.14.10 → 3.14.11** (Dependabot #224), both stages of the app image. A security and bug-fix release:
  `http.cookies` refuses a `;` in an attribute value, `http.client` reads Content-Length and chunk sizes as RFC 9112
  writes them, and there are fixes in `http.cookiejar`, `getaddrinfo`, imaplib's STARTTLS (IRIS's IMAP poller connects
  over TLS from the start, without STARTTLS) and asyncio's TLS memory use; expat 2.11.0. The base image also brings
  Debian's updated glibc, OpenSSL 3.5.10 and libzstd. What changes for IRIS:
  - A date written as eight digits followed by more digits (`2026112410`) was read as its first eight, and day 0 at
    24:00 (`2020-01-00T24:00`) as the next day's midnight; both are refused now. The case queue's date filter and the
    alert search answer 400, and the API's date and date-time fields refuse them as not valid. Correct dates read as
    before.
  - A server IRIS calls (a webhook receiver, MISP, an AI backend) that answers with a malformed Content-Length (`+5`,
    `1_0`) now fails that request instead of being read up to the stated length.
- **psycopg 3.3.9 → 3.3.10** (Dependabot #229), the database driver: bug fixes only - a prepared statement is no longer
  left on the server after an empty or failed query, a number out of range sent in binary raises an error, JSON works
  under a connection encoding other than UTF-8.
- **pypdf 7.3.1 → 7.4.1** (#229, past the 7.4.0 it proposed), which fills the ICS forms. 7.4.1 fixes
  GHSA-rv89-cpj4-746j, memory use while decoding a crafted ASCII85 stream; IRIS opens only the forms it ships, which
  hold none. The seven exported forms are the same.
- **pyotp 2.12.4 → 2.12.5** (#229), behind MFA: a `/` in the authenticator label is now percent-encoded. The label is
  the account's e-mail address, so only an address holding `/` reads differently in the authenticator app's setup
  link; the codes are the same.
- **idna 3.21 → 3.22** (#229), international host names: a domain holding a right-to-left label (Arabic, Hebrew) has
  every label checked by the Bidi rule, so one with a label starting with a digit is refused. E-mail validation already
  refused such addresses, and URLs read as before.
- **The browser libraries** (Dependabot #227): cytoscape 3.35.0 → 3.35.1 (the case graph: fixes in its graph
  algorithms; an empty graph exports as a 1x1 PNG), DataTables 3.1.6 → 3.1.8 (every table: a header's ordering control
  always names the ordering in its label, fixes in search and in a failed load), marked 18.4.0 → 18.4.1 (the pages'
  Markdown: parser fixes for edge cases; notes written the usual way render the same), sweetalert2 11.26.26 → 11.26.27
  (its version string only) and vis-network 10.1.5 → 10.1.7 (the alert graph). Tables, the case graph, the alert
  graph, the visual timeline and the dialogs look and work as before.
- **The UI's build:** Node 26.14.0 → 26.15.0 (Dependabot #225; #228 for `docker-compose.dev.yml`'s `new-ui` service), a
  security release. Node runs only while the app image is built - no image contains it - and builds the same files.
  eslint 10.17.0, svelte 5.61.0, vite 8.4.3; in the end-to-end tests @playwright/test 1.66.0.

### Compatibility
- The API is unchanged, except the two misread date forms above, refused now.
- The sign-in and demo pages load a larger Svelte runtime with svelte 5.61.0: about 98 KB (27 KB compressed) instead of
  2 KB.
- Packages that IRIS does not pin are taken at their newest when an image is built, so they can be newer than 2.49.0's
  too.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.49.1`, the 2.49.1 images, or chart 1.49.1. No migration. An install on 2.48.x or
  earlier also takes 2.49.0's migration `f2c7a9e4b6d1` (its entry below): dump the database first (`update.sh` does).

---

## [IRIS-NG-v2.49.0] — 2026-12-17

AI workflows and Suggestions: workflows built as a graph of nodes run on a case or an alert - started by an event, a
schedule, by hand or by another workflow - and leave suggestions and questions that an analyst accepts, edits,
dismisses or answers. Nothing changes a case or an alert until someone accepts a suggestion, and then only with that
person's own access. **One migration**, `f2c7a9e4b6d1` (additive: five tables and two server settings). Only the app
image changes (Python code, templates, static scripts, prompts, workflow templates and help texts); the nginx and
database images, the chart's templates and the guest-portal tunnel agent do not.

### Added
- **AI workflows** (Settings -> AI -> AI workflows, `/manage/ai-workflows`; a new group permission, *AI workflows
  manage*, beside server administrator). A canvas editor: a palette of node types, connections dragged from an output
  port onto a node, keyboard control (Tab, arrows, Enter, Delete, copy / paste, undo / redo), a settings panel per
  node, problems listed while you work, versions with Restore, Export / Import (`iris-ng-ai-workflow/1`, imported
  switched off), a test run on a case or an alert you pick (its suggestions kept with the run; HTTP requests and
  notifications only when ticked), and a run inspector with each node's input, output, AI request and reply, tokens
  and duration. New starts blank or from five built-in templates, each created switched off: Alert triage, Case
  kickoff, Closure review, Stale case nudge and IOC enrichment over HTTP.
- **Nodes:** Trigger, Gather data, Find related (open cases and recent alerts sharing an IOC value or an asset name),
  AI step (instructions and up to 20 typed reply fields; one JSON reply per step), Condition, Set variables, Suggest,
  Ask an analyst (a form; the run waits up to 7 days), HTTP request (the webhooks' sender, secrets sealed), Notify,
  Delay (1 minute to 7 days), Run workflow (at most two deep), Stop and Note. A graph has no cycles, so every run
  ends. There is no code node.
- **Starts:** an event (any of the webhooks' events, only once the change is committed; a condition, a dedup window
  per case or alert, one active run per object and an hourly cap), a schedule (every 15 minutes to 12 hours, or daily
  at a UTC time, on the open cases or alerts a condition matches, at most 50 a time), by hand (Run workflow… in the
  Suggestions panel, the item menus of cases and alerts) or from another workflow.
- **Limits:** per run 50 nodes, 10 AI steps, a token budget (50,000 by default) and one hour of work; a daily token
  budget for every workflow together (1,000,000 by default) and a switch for all of them, at the top of the list.
  AI steps run on the AI worker's queue after analysts' own AI requests. Runs are kept 90 days, decided suggestions
  365.
- **Suggestions:** up to 10 actions each. On a case: create a task, add tags, add a note, add an IOC, add an asset,
  change the owner, state or outcome, flag an asset, attach to a war room. On an alert: merge into a case, escalate to
  a new case, change its status, severity, owner or tags, comment. Accepting runs each action as the analyst, through
  the same code the page uses for that change (module hooks, webhooks, activity, history and notifications follow),
  with the access its route needs; Edit and accept changes the arguments first, and the server checks them again; the
  first action that fails stops the rest. A dismissed suggestion is not offered again for 30 days. A suggestion is
  seen by whoever can open its case or alert and every object it cites - never by guests.
- **Where analysts see them:** a *Suggestions · N* chip in the case header and in the alert's detail pane, opening a
  panel (Accept, Edit and accept, Dismiss, Answer, History, Run workflow…), and the *AI Suggestions* page
  (`/suggestions`, in the sidebar).
- **Notifications:** two bell events, "An AI workflow suggests something or asks you" and "A message from an AI
  workflow" (the Notify node), email off by default. **Webhooks:** five events in a new group, AI workflows
  (`ai_suggestion.created`, `ai_suggestion.accepted`, `ai_suggestion.dismissed`, `ai_suggestion.answered`,
  `ai_workflow_run.failed`), 161 events in all; none of them starts a workflow.
- **AI Prompts:** the AI step's system prompt (`ai_workflow_step`) is editable in Settings -> AI Prompts, and *AI
  workflows* is a feature an AI backend can be pinned to.
- **Conditions** gain number comparisons (`gt`, `gte`, `lt`, `lte`), in cluster rules, investigation flows and webhook
  conditions too.
- **API:** `/api/v2/manage/ai-workflows` (workflows, versions, checks, test runs, runs, templates, the vocabulary and
  the two server settings), `/api/v2/ai-workflows` (manual starts) and `/api/v2/ai-suggestions` (list, count,
  accept, dismiss, answer); `GET /api/v2/cases/<id>/header` gains `suggestions_open` and `ai_workflows_active`.

### Fixed
- The case header's Unlink (2.48.0) was refused on the visual timeline page, which carried no form token; it carries
  one now.

### Notes
- Three code scanning findings on the new editor were fixed before this release, none reachable from what a user
  types: a settings path naming `__proto__` or `constructor` writes nothing; the editor's element ids come from a count,
  not `Math.random()`; the vocabulary's limits reach the page's markup only as whole numbers.

### Compatibility
- **Database:** one migration, `f2c7a9e4b6d1`, additive - `ai_workflow`, `ai_workflow_version`, `ai_workflow_run`,
  `ai_workflow_run_step`, `ai_suggestion`, and `server_settings.ai_workflows_enabled` / `ai_workflows_daily_tokens`.
  2.48.0 does not start on the migrated database: going back needs the dump taken before.
- **API:** new routes and fields only; every existing call answers as before. The alerts' update, escalate, merge and
  comment logic moved into one place that the routes and the suggestions both call; the routes answer as before.
- **Permission:** *AI workflows manage* is in the Administrators group's permissions; give it to another group in
  Manage -> Groups if wanted.
- Nothing runs until someone makes and switches on a workflow; an AI step needs an AI backend (Server settings ->
  AI).

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.49.0`, the 2.49.0 images, or chart 1.49.0. **One migration** at the first start:
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself. An install on 2.45.x or
  earlier also takes 2.46.0's migration `d5b9e3f7a1c4` (its entry below).

---

## [IRIS-NG-v2.48.0] — 2026-12-16

Three access checks corrected, the case page's header showing the case's outcome, linked alerts, war rooms and your
tasks, and a Search box in every page's top bar. **No migration** - the database head stays at `d5b9e3f7a1c4`. Only the
app image changes (Python files - two of them new -, six templates - two new -, three scripts - one new - and two help
text files); the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Security
- **A task update through the v2 API needs full access to the case.** `PUT /api/v2/cases/<case>/tasks/<task>` accepted
  read-only access, so a user who could only read a case could change its tasks. It now answers 403 to such a user, as
  the task update of the case pages always did.
- **Merging alerts into a case needs full access to that case.** Alert merge (`POST /alerts/merge/<id>`), unmerge
  (`POST /alerts/unmerge/<id>`), batch merge (`POST /alerts/batch/merge`) and an alert cluster's escalation into an
  existing case (`POST /api/v2/alert-clusters/<id>/escalate` with `"mode": "merge"`) checked only that the user is
  assigned the case's customer. A user denied that case, or allowed only to read it, could merge alerts into it, which
  adds their IOCs, assets and a note to the case, or unmerge them from it. Each now also needs full access to the
  target case.
- **Customer access is compared with the level a case route needs.** When a user has no stored access entry for a
  case, IRIS falls back to the user's access to the case's customer, and it accepted that access whatever level the
  route needed: a member with read-only customer access could, for example, add tasks to the customer's cases or update
  them. The customer's level is now compared with the level the route needs, as a stored entry always was, and a level
  that carries deny is refused. Reading through customer access, and full customer access, work as before.

### Added
- **The case's outcome in the case header**, as a chip (the choices of Edit Case Details). Someone with full access to
  the case changes it from the chip, on a closed case too.
- **Linked alerts in the case header**: a bell with the number of alerts linked to the case. It lists the newest 20 the
  viewer may see (alerts of customers the viewer can access; the others are counted as hidden), with **Unlink**, which
  removes that alert's link to this case only - the alert keeps its status. The list needs read access to the case and
  the Alerts read permission; Unlink is offered with full access to the case and the Alerts write permission.
- **War rooms in the case header**: a shield with the number of rooms the case is attached to. The count covers every
  room; the list shows the rooms the viewer belongs to (every room for a server administrator or a holder of the
  read-all-rooms permission) and says how many are hidden.
- **"N tasks for you" in the case header**: the viewer's open tasks on the case (any status but Done or Canceled, a task
  with no status included), the first 10 listed.
- **A Search box in the top bar of every page** (hidden below 992 px wide; Ctrl + / or Cmd + / jumps to it). From two
  characters it shows up to five matches of each kind - cases, IOCs, assets, timeline events, tasks, notes, evidence
  and comments - newest first. In a case it starts on that case; **Everywhere** covers every case, as the Search page
  does (the Search permission, not limited by case access). Matching ignores case and finds the text anywhere in a
  field, with `%` and `_` taken literally; a case number, with or without its hash sign, finds that case. Each search
  writes one activity line, as the Search page does. **Open in Search** opens the Search page with the same text, kind
  and scope (`?q=`, `?kind=`, `?scope=case`), which the page fills in and runs.
- **API:** `GET /api/v2/cases/<id>/header` carries `status_id`, `outcome_name`, `outcomes`, `can_edit`, `my_tasks` and
  `war_rooms`; `GET /api/v2/cases/<id>/linked-alerts` and `GET /search/quick` are new.

### Fixed
- A case update (Edit Case Details, `PUT /api/v2/cases/<id>`, the GraphQL case update) stored any number as the case's
  outcome, and a value outside the outcome list made every page naming the outcome fail. It is now refused with a
  message.

### Compatibility
- **API:** the writes above now answer 403 where they were accepted before - the v2 task update for a user with
  read-only access to the case; alert merge, unmerge and batch merge for a user without full access to the target case
  (the alert cluster's escalation answers 400, as for its other refusals); a route that needs full access, for a
  customer member with read-only customer access and no access entry for the case. A case update naming an outcome
  that does not exist answers 400. Every other call answers as before.
- **An administrator** whose own access to a case is denied can no longer merge alerts into it, as the case's own pages
  already refused.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.48.0`, the 2.48.0 images, or chart 1.48.0. No migration. An install on 2.45.x
  or earlier also takes 2.46.0's migration `d5b9e3f7a1c4` (its entry below): `update.sh` dumps the database first;
  with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.47.0] — 2026-12-15

Search can be narrowed to chosen cases. **No migration** - the database head stays at `d5b9e3f7a1c4`. Only the app
image changes (three Python files, one of them new, the Search page's template and script, and one help text file);
the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Added
- **Search in cases.** A picker under the Search page's search field narrows a search to the cases you pick. With
  none picked a search covers every case, as before; with cases picked, each of the eight kinds (IOCs, notes,
  comments, assets, tasks, evidence, timeline events, cases) looks only in those cases. Type part of a case's name,
  its number (`30` or `#30`), its SOC ID or its customer to find it. **Current case** picks the case the page was
  opened from, **Search all cases** clears the picks, and a line above the results says what the last search covered.
- **`case_ids` on `POST /search`**: a list of case numbers, at most 200, duplicates dropped. Absent, `null` or `[]`
  searches every case. A narrowed search's activity line names its cases (`Started a search for X on T in cases #12,
  #30`); a search of every case keeps the old line.
- **`GET /search/cases?q=`**, the picker's list, under the Search permission: at most 100 cases as `case_id`, `name`,
  `customer_name` and `closed`. `q` matches a case's name, SOC ID or customer (`%` and `_` are plain characters there)
  or its number; the case whose number it is comes first, then open cases before closed ones, newest first.

### Fixed
- The Search page's help said IOCs with no TLP are not found. They are listed since 2.44.1.

### Compatibility
- **API:** every existing call answers as before. `POST /search` with a body that is not a JSON object, or with a
  `case_ids` that is not a list of case numbers, answers 400 with a message and logs no search.
- **Search still covers every case on the server**, whatever the user's case access. The picker lists the same cases,
  with their customers, to whoever holds the Search permission, as Search's own *cases* results do.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.47.0`, the 2.47.0 images, or chart 1.47.0. No migration. An install on 2.45.x
  or earlier also takes 2.46.0 - 2.46.2's changes (their entries below), 2.46.0's migration `d5b9e3f7a1c4` included:
  `update.sh` dumps the database first; with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.46.2] — 2026-12-15

Code scanning alert #59 in the webhooks, two slow paths in the server's Markdown rendering, and a correction to
2.46.1's entry. **No migration** - the database head stays at `d5b9e3f7a1c4`. Only the app image changes (three Python
files); the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Security
- **The name of a module hook is no longer read with a pattern code scanning reads as slow** (code scanning alert #59,
  "Polynomial regular expression used on uncontrolled data"). Since 2.46.0 the webhooks look at the name of every
  module hook IRIS calls, to keep what a deletion event describes before the object is gone, and a hook name can come
  from a request: `POST /dim/hooks/call`, which runs a module on chosen items, takes it from its body. IRIS matched the
  pattern against the whole name, a time in proportion to the name (about 0.1 seconds for 12 MB); read as a search that
  may start anywhere, as the scanner reads every pattern, it takes a time growing with the square of the name, about 6
  seconds for 120 KB. The same check in the webhooks' *Import*, reading a module's `trigger_on` list, is changed
  likewise. Both are now plain string tests, with the same answer for every name.
- **Markdown with a long line of `![`, or with many sized images, no longer takes seconds to render on the server.**
  Before the server renders Markdown it drops the ` =WxH` size the old editor wrote after an image's address (since
  2.42.0). That runs on every Markdown text the server renders, among them an alert's description and note (which a
  mail rule fills from an incoming email), a case's description, summary and closing note in the case queue and its
  preview, war-room SitReps (their preview takes the text of a member or of a responder guest), notes, decisions and
  Board notes, cluster narratives and the `.docx` report. Two parts of it took a time growing with the square of the
  text:
  - the size was found with a pattern that started again at every `![` and read on to the next `]` or line break, the
    kind of pattern code scanning reports as "Polynomial regular expression used on uncontrolled data": about 2
    seconds for a 64 KiB line of `![`, 34 seconds for 256 KiB;
  - when one sized image sat in code, every sized image was judged by reading the whole text again: about 11 seconds
    for 400 images on one line, one of them in code.

  The images are now found in one pass, and which sizes sit in code is read in a few passes over the text: on a 1 MiB
  line of `![` this step takes a few milliseconds, on the 400 images about 0.1 seconds. The result is the same as
  before, except for a text that already holds a character of Unicode's private use area and has more than 16 sized
  images, one of them in code: it now keeps every size as written, so those images show as text.

### Changed
- **2.46.1's entry no longer names code scanning alert #59.** It named that alert for the webhooks' body template
  check, a change of the same kind; the alert is the deletion hook check above. The 2.46.1 tag keeps its first wording.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.46.2`, the 2.46.2 images, or chart 1.46.2. No migration. An install on 2.45.x
  or earlier also takes 2.46.0's changes (its entry below), its migration `d5b9e3f7a1c4` included: `update.sh` dumps
  the database first; with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.46.1] — 2026-12-15

A code scanning fix in the webhooks added in 2.46.0, and a slow search in their Import. **No migration** - the
database head stays at `d5b9e3f7a1c4`. Only the app image changes (two Python files); the nginx and database images,
the chart's templates and the guest-portal tunnel agent do not.

### Security
- **A webhook's body template is no longer checked with a pattern code scanning reads as slow** ("Polynomial regular
  expression used on uncontrolled data"). To tell a JSON text that is one `{{ expression }}`
  (sent with the expression's own type) from any other text, the webhooks used a pattern that starts with optional
  white space. IRIS matched it against the whole text, which takes a time in proportion to the text; read as a search
  that may start anywhere, as the scanner reads every pattern, it takes a time growing with the square of a run of
  white space. The text is a server administrator's template. The check is now made with plain string tests, with the
  same answer for every text.

### Fixed
- **Import from the webhook module could take seconds on an unusual body** (Settings → Webhooks → *Import*). Its
  search for the module's `${{ path }}` tokens started again at every `${{` that no `}}` closed on the same line, a
  time growing with the square of the line: about 16 seconds for a 64 KiB line of `${{`. The module's configuration is
  written by server administrators only. The tokens are now found in one pass, the same ones as before, and such a
  line takes under a millisecond.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.46.1`, the 2.46.1 images, or chart 1.46.1. No migration. An install on 2.45.x
  or earlier also takes 2.46.0's changes (its entry below), its migration `d5b9e3f7a1c4` included: `update.sh` dumps
  the database first; with the images or the chart, take a dump yourself.

---

## [IRIS-NG-v2.46.0] — 2026-12-15

IRIS's own webhooks: Settings → Integrations → Webhooks sends IRIS's events to other systems, with a delivery log,
retries and signing, and can take over the webhook module's configuration. Also a fix to the item menus' module
entries and two fixes to `scripts/update.sh`. **One migration**, `d5b9e3f7a1c4` (two tables and a column) - take a
database dump first. Only the app image changes; the nginx and database images, the chart's templates and the
guest-portal tunnel agent do not.

### Added
- **Webhooks** (Settings → Integrations → Webhooks, server administrators). The webhook module sends one JSON body by
  POST, with no retry, no timeout and no record of what it sent: a send that failed was written only to the worker
  log, and comment and deletion events never left IRIS. IRIS's own webhooks:
  - **156 events**: the module's 56 hook events, and 100 more for war rooms, decisions, alert clusters,
    vulnerabilities, case files and asset flags. The new events are sent once their change is saved, never for one
    that was rolled back; modules do not receive them.
  - **The request**: the method (POST, PUT, PATCH, GET, DELETE), the address, query values, headers, basic or bearer
    sign-in, a signing secret, the TLS check, a timeout, the proxy, and how long to keep trying (not at all, 1 hour,
    24 hours - the default -, 3 days).
  - **The body**: the IRIS event as JSON, a template of your own, or none, with ready-made bodies for Slack, Teams,
    Discord, Mattermost, a Jira comment and plain text; a preview built from a recent real object; *Send test* shows
    the request and the reply.
  - **Conditions** on the event's type, the customer, the case, the severity, the TLP and who acted - a webhook can
    skip the changes its own receiver writes back.
  - **Deliveries**: every attempt with its request, reply and error, kept 30 days, and *Resend*. A delivery is tried
    again after 1, 5 and 15 minutes, then 1, 3, 6 and 12 hours, on no connection, a timeout, 408, 425, 429 (its
    `Retry-After` honoured) or a 5xx; any other reply fails at once. Retries are kept in the database, so a restart
    loses none, and while a receiver is down its webhook waits.
  - **Headers** `X-IRIS-Event`, `X-IRIS-Delivery` (the same on every retry, so a receiver can drop duplicates),
    `X-IRIS-Timestamp` and `X-IRIS-Signature` (HMAC-SHA256 of the timestamp and the body). Redirects are not followed;
    link-local and cloud metadata addresses are refused.
  - **Secrets** (passwords, tokens, secret headers, signing secrets) are stored encrypted with a key derived from
    `SECRET_KEY` and never shown again; after a `SECRET_KEY` change the page asks for them again.
  - **Item menus**: a webhook can add an entry to the menus of cases, alerts, IOCs, assets, notes, timeline events,
    tasks, evidence and global tasks.
  - **A failing webhook** is reported to server administrators once, in the bell and by email, and once more when it
    works again (notification *A webhook starts failing or works again*, both on by default).
  - **Import** copies the webhook module's webhooks, switched off, and lists what differs; **Switch over** turns the
    module off and the copies of its active webhooks on, in one step. The module stays available.
- **IRIS's address** (Settings → Server settings → General): webhook bodies link to it, and notification emails carry
  full links once it is set (they carried a path).

### Fixed
- **A module could be run on another case's object.** The item menus' module entries (`POST /dim/hooks/call`) loaded
  an IOC or an alert by its number, checking only access to the case named in the request. An IOC or asset is now
  taken when it belongs to that case or to an alert you can open, and an alert when you can open it (the alerts read
  permission and access to its customer); anything else is reported as not found. On the alerts page, an alert's
  asset menu now works: the asset was looked up only in the case.
- **`scripts/update.sh` ended with "the app did not report ready within 600s"** after an update that had worked: its
  ready check could fail on a long app log. On installs with the guest-portal tunnel, its tunnel step also rebuilt and
  recreated the services the agent depends on, and the database restarted under the freshly started app. The ready
  check reads the whole log now, and the tunnel step builds only the agent and starts what is stopped. The fix reached
  `main` on 2026-12-14; `git show origin/main:scripts/update.sh > scripts/update.sh` takes it.

### Changed
- The module hook `on_postload_global_task_delete` carries the deleted task's id; it carried the request's body.

### Compatibility
- **API:** every existing call answers as before, apart from `POST /dim/hooks/call` above. New:
  `/api/v2/manage/webhooks` and the routes under it (server administrators). The server settings carry
  `instance_url`.
- **Modules** receive the same hooks as before; the 100 new events are not module hooks. The webhook module works as
  before until you switch over.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.46.0`, the 2.46.0 images, or chart 1.46.0. **One migration**, `d5b9e3f7a1c4`:
  tables `webhook` and `webhook_delivery`, column `server_settings.instance_url`. `update.sh` dumps the database
  first; with the images or the chart, take a dump yourself - going back to 2.45.0 needs it.
- **To move from the webhook module:** set IRIS's address (Server settings → General), open Settings → Webhooks,
  *Import*, check each copy with *Preview* and *Send test*, then *Switch over*.

---

## [IRIS-NG-v2.45.0] — 2026-12-14

Logged time reaches webhooks: a module hook of its own when a time entry is added, changed or deleted, and the case's
total in the case data. **No migration** - the database head stays at `c3f8a1d6e9b2`. Only the app image changes; the
nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Added
- **A module hook for logged time, `on_postload_case_time_update`** (#221). Adding, changing or deleting a time entry
  fired no hook, so a sync of a case to another system (Jira, for example) saw logged time only when something else on
  the case changed. One hook covers the three; its data is the case, as for `on_postload_case_update`. It fires after
  the entry is saved, stays silent when an edit changed nothing, and a failing module never undoes the saved time.
  `on_postload_case_update` is not fired for time: the MISP sync listens to it, and would refresh the case's MISP event
  for every entry.
- **The case data carries `total_minutes`** (#221): the minutes logged on the case, 0 when none - the number
  `GET /api/v2/cases/<id>/time-entries` returns. Webhooks get it in the body of every case hook, and it is in
  `GET /case/meta`, the case lists, the JSON export and a report template's data (`{{ case.total_minutes }}`). It is
  read-only, and hourly rates and costs are not part of it.

### Fixed
- Changing or deleting a time entry that does not exist, and logging time on a case that does not exist, answered 500.
  They answer 404.

### Compatibility
- **API:** every existing call answers as before, apart from the 404s above; the case data gains one field.
- **To receive logged time**, add `on_postload_case_time_update` to a webhook's `trigger_on` (Settings → Modules →
  IrisWebHooks). A webhook on `all` or `all_update` gets it too, once that configuration has been
  saved again: the module registers to hooks when it is saved.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.45.0`, the 2.45.0 images, or chart 1.45.0. No migration. An install on 2.43.x or
  earlier also takes 2.44.0 - 2.44.4's changes (their entries below).

---

## [IRIS-NG-v2.44.4] — 2026-12-14

A dependency release: the Python packages, the chart and timeline libraries, and the guest-portal tunnel agent.
**No migration** - the database head stays at `c3f8a1d6e9b2`. The app image and the tunnel agent change; the nginx and
database images and the chart's templates do not.

### Changed
- **SQLAlchemy 2.1.9 → 2.1.10** (Dependabot #219). Fixes an SQL injection through a name taken from user input
  (GHSA-r8f3-r58r-x62g, high). It needs a schema translate map, SQL Server, psycopg2 or PyMySQL; IRIS uses none of them
  and takes the names in its SQL from fixed lists. A bulk update also no longer leaves a loaded object holding values
  its row does not have.
- **Authlib 1.9.10 → 1.9.11** (#219), which handles OpenID Connect sign-in. Fixes GHSA-j9px-qhmf-w8c3,
  GHSA-vg67-6p2g-mfhc, GHSA-7j7q-pr24-2r3f (high) and GHSA-2c3j-qwxw-7hg9; IRIS's sign-in uses none of the affected
  parts. Signing in and out behaves as before.
- **pypdf 7.2.0 → 7.3.1** (#219, past the 7.3.0 it proposed), which fills the ICS forms. Fixes GHSA-q6rc-4jr6-xr5p and
  GHSA-qhwx-25gm-r8w7, memory use while reading a crafted PDF; IRIS opens only the forms it ships. The seven exported
  forms look the same.
- **pyotp 2.12.2 → 2.12.4** (#219), behind MFA's one-time codes. It accepts a stored secret of 80 bits or more again
  (112 since 2.12.0), so an account holding one of 80 to 111 bits no longer needs *Reset MFA*, and it logs a warning for
  one below 128 bits - the length, never the secret. The secrets IRIS makes have 160 bits.
- **idna 3.20 → 3.21** (#219): international host names in URLs and e-mail addresses. Nothing IRIS does changes.
- **cryptography: at least 51.0.1** (#220; 50.0.2 before), behind encrypted case exports (`.iris-case`), the signature
  on the data handed to modules and the token checks at OpenID Connect sign-in. An export made by an earlier release
  opens, and an earlier release opens one made by this release.
- **Chart.js 4.6.2 → 4.6.3 and vis-timeline 8.5.6 → 8.6.0** (Dependabot #218): the charts of Metrics, Inventory and the
  custom dashboards, and the visual timeline. Both draw as before.
- The UI's build: svelte 5.60.2, vite 8.4.1, vite-plugin-svelte 7.3.3; `deepmerge` is no longer installed.
- **The guest-portal tunnel agent: Alpine 3.24 → 3.25** (Dependabot #216) **and cloudflared 2026.11.2 → 2026.12.0**
  (#217). Alpine 3.25 carries the fixes of OpenSSL, BusyBox and zlib that 3.24 lacked. cloudflared fixes a crash from a
  WebSocket frame that declares a huge length (GO-2026-6940), which the portal was not exposed to; a named tunnel
  refused at its connection limit now ends cloudflared, and the agent starts it again and shows the reason in
  Settings → Guest Portal.

### Compatibility
- The API is unchanged.
- **Building the tunnel agent now downloads its packages from `cdn.alpinelinux.org`** (`dl-cdn.alpinelinux.org`
  before). A host whose outbound traffic is filtered needs the new name. Only an install that uses the guest portal's
  tunnel builds the agent.
- For a custom module: cryptography 51 deprecates DSA and refuses more malformed certificates.
- Packages that IRIS does not pin (msal, python-engineio and python-socketio among them) are taken at their newest when
  an image is built, so they can be newer than 2.44.3's too.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.44.4`, the 2.44.4 images, or chart 1.44.4. No migration. `scripts/update.sh`
  rebuilds the tunnel agent when the guest portal's tunnel is set up. An install on 2.43.x or earlier also takes
  2.44.0 - 2.44.3's changes (their entries below).

---

## [IRIS-NG-v2.44.3] — 2026-12-07

Small fixes: alert escalation (half-finished escalations, the case's tags and classification), the AI timeline
panel's refresh, the working-timeline panel's paging, the EZ Tools import's cap, the mail log's alert link, the
Pinecone index fields, the AI confidence threshold, the analyst suggestions and `.doc` report templates; unused pages
removed. **No migration** - the database head stays at `c3f8a1d6e9b2`. The app image changes; the nginx and database
images, the chart's templates and the guest-portal tunnel agent do not.

### Fixed
- **An escalation could stop half-way.** Escalating an alert without `case_tags`, `iocs_import_list` or
  `assets_import_list` saved the alert *Escalated* and made the case, then failed: the alert was linked to no case and
  the case had no access rows. A case template id that names no template made the case, then failed; one that is not a
  number answered with the database's error text. A batch escalation saved each alert *Merged* before checking the
  next alert's customer, so a refusal on a later alert left the earlier ones merged into no case. Every escalation (an
  alert, several, a cluster) now checks its inputs and its alerts first, and changes an alert's status only once the
  case exists; an absent tag or list reads as empty, and an unknown template answers *Invalid case template ID*.
- **An escalated case skipped case creation's tags.** A case made from the form takes the customer's sector tags when
  it has none, the CERT-XLM tag of its classification, and a warning in its activity when the customer has no sector;
  an escalated case did none of it. The three escalations do all three now.
- **An escalated case ignored its template's classification.** The case keeps the alert's classification; when the
  alert has none it now takes the case template's, as a case made from the form does.
- **The AI timeline panel re-analysed at the wrong moments.** It asked for a new analysis as an edit or a delete was
  started - before the server answered, and for a cancelled delete too - and never after an event was added. It now
  asks once the server has accepted the change: an event added, edited, duplicated, flagged or deleted, a verdict set
  or a delete on several events, a CSV import. The panel itself is unchanged.
- **The working timeline showed at most 500 events.** The panel loaded the 500 earliest events of the chosen status
  with no total, and *Newest first* re-sorted those 500. It now shows *Showing N of M* with a *Load 500 more* button,
  and the server sorts the whole list either way. A promote, reject, reset or delete in the panel reloads as many
  events as were shown, not the first 500 again.
- **The EZ Tools import's cap.** The import read the file's first 25,000 rows, then applied the date window, so a
  window past them imported nothing, and it never said it had stopped. The window is applied first now, the cap counts
  the events kept, and the result says when the cap stopped the import. Rows are read in the file's order, not by
  time, so it gives no time reached: narrow the window to import the rest.
- **The mail log's alert link** opened the alert queue unfiltered; it opens the queue filtered to that alert, as
  Home's links do.
- **Settings -> AI's confidence threshold changed nothing.** It now sets the lowest confidence at which an IOC a model
  found is added without review: mail triage's IOCs on an alert, and the IOCs extracted when a working-timeline event
  is promoted. Empty or outside 0 - 1 reads as 0.70, the fixed floor until now. IOCs extracted from notes keep their
  own 0.5 floor, since an analyst accepts each one.
- **The Pinecone ATT&CK and Atomic index fields** are marked *not used yet*: only the Sigma index is queried, as the
  section's text now says.
- **Analyst suggestions** on a case's team offered inactive accounts and service accounts. They offer active people
  only, and mark one who cannot open the case *no access* (assigning a case gives no access to it).
- **A `.doc` report template** uploaded, then could not generate a report (*Report error*). An upload accepts
  `.docx`, `.md` and `.html`; a `.doc` template uploaded before answers that it must be re-saved as `.docx` and
  uploaded again.

### Removed
- Pages and dialogs that nothing displayed: an old graph-asset dialog, the case page's former action strip, a case
  access audit dialog, an old add-customer dialog, an earlier copy of the timeline analysis panel, and the server
  updates dialog with its route `GET /manage/server/check-updates/modal` (the daily release check stays).

### Compatibility
- `POST /alerts/escalate/<id>`, `POST /alerts/batch/escalate` and `POST /api/v2/alert-clusters/<id>/escalate`:
  `case_tags`, `iocs_import_list` and `assets_import_list` may be left out (`case_tags` may also be a list); a case
  template id that names no template answers `400` *Invalid case template ID* before anything changes; the case gets
  the customer's sector tags, the CERT-XLM tag and the missing-sector warning, and the template's classification when
  the alert has none; a batch holding an alert the caller may not escalate changes nothing.
- `GET /api/v2/cases/<id>/working-timeline/events`: `offset` and `order` (`asc`, the default, or `desc`; by event
  date, then id) are read, and the reply adds `total`, `offset` and `order`; a `limit` below 1 reads as 500.
- `POST /api/v2/cases/<id>/working-timeline/import/eztools`: the date window is applied before the 25,000-event cap;
  the reply adds `truncated`, `cap` and `rows_read`.
- `GET /api/v2/cases/<id>/team/suggest`: inactive and service accounts are left out; each suggestion adds
  `has_access`; a `max` that is not a number reads as 5 (before: `500`), and `max` is kept from 1 to 20.
- `POST /manage/templates/add`: a `.doc` file is refused. `GET /case/report/generate-investigation/<id>` and
  `GET /case/report/generate-activities/<id>` answer `400` with the re-save message for a `.doc` template.
- `GET /manage/server/check-updates/modal` is gone (`404`).
- No other route or reply changes; the database is unchanged.

## [IRIS-NG-v2.44.2] — 2026-12-07

Small fixes: the STIX exports leave case and client names out as the MISP push does, the cluster narrative's case
details, the cluster cards' exportable count, what an export or a push held back, the timeline's `ioc_id:` filter, the
Assets CSV import's duplicates, a datastore file's evidence, a deleted group's case access, a customer's average case
duration, a user delete's message, and Poll now. **No migration** - the database head stays at `c3f8a1d6e9b2`. The
app image changes; the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Fixed
- **The STIX exports carried case and client names.** A correlation cluster's *Export STIX* wrote the cluster's saved
  AI narrative - its suggested campaign name and its text - into the bundle as it stood, while *Push to MISP* of the
  same cluster removes client and case names from it. The export now redacts as the push does: the IrisMISPCluster
  module's *Redact entity names* switch and its additional terms; indicator values are never changed. A war room's
  *Export STIX* does the same for the room's name and export description.
- **The cluster narrative's case details were empty.** *Analyze cluster* gave the model each case's name, customer
  and dates, but no classification, severity or tags. The server now reads each case's details itself.
- **A cluster card's count was not what leaves.** *N shared IOC(s)* counts every indicator two of the cluster's cases
  hold, while the STIX export and the MISP push carry only those seen in no case outside the cluster whose TLP permits
  sharing. When the two differ the card shows *N exportable* beside it.
- **What an export or a push held back was not shown.** *Export STIX* (the correlation page and a war room) fetches
  the bundle, then saves it: when nothing may be shared the page shows the server's reason (the correlation page gave
  a failed download with no reason; the war room's link opened the refusal as a JSON page). After a download or a push
  a warning says how many indicators were withheld on their TLP and which names may not be redacted (the push's reply
  carried both; the correlation page showed neither, the war room the count only).
- **The timeline filter `ioc_id:` chose no event.** It only narrowed the IOCs each card listed, as `asset_id:`
  narrowed a card's assets. It now keeps the events linked to any of its IOCs, as `ioc:` does by value, and every card
  lists all its links. An id that is not a number is refused instead of failing with a server error. The filter help
  lists `ioc_id`, and the completions `ioc`, `ioc_id`, `flag` and `event_id` carry their colon.
- **The Assets CSV import added duplicates.** A row naming an asset the case already holds (the same name, letter
  case aside, and type), or repeating an earlier row of the file, is skipped and reported (*... already exists in this
  case for row N*); a row missing columns no longer shifts the numbers of the rows after it.
- **A datastore file marked *is evidence* was not registered** when the same file was evidence in another case.
- **Deleting a group** left its members' case access as the group had given it until a *Refresh access*; it is
  recomputed at once.
- **A customer's average case duration** was the sum of the closed cases' durations when the customer had no open
  case. It is the average over the closed cases that carry both dates, to one decimal.
- **A user delete that failed** said *Cannot delete active user* whatever the reason - usually a deactivated account
  that cases or events still name. It now says so (*... still refer to it. Keep the account deactivated instead.*) or
  that the deletion failed.
- **Mail rules' *Poll now* showed nothing.** The result is shown beside the button: the queued task, the server's
  message, or that no answer came.

### Compatibility
- `GET /api/v2/correlation/clusters/<id>/stix` and `GET /api/v2/war-rooms/<id>/stix`: the campaign's name and
  description are redacted unless the IrisMISPCluster module's redaction is switched off (it is on by default). Both
  answer three more headers: `X-IRIS-Redaction` (`on` / `off`), `X-IRIS-Redactions` (how many texts changed) and
  `X-IRIS-Possible-Unredacted` (the names that look like an organisation's and were left, a percent-encoded JSON list,
  at most 20).
- `POST /api/v2/correlation/cluster-narrative`: `case_meta` is still required but no longer read; the case details
  come from the cases. A saved narrative is reused while its input is the same, and the input now carries each case's
  classification, severity and tags: a narrative made before this release, or before one of those changed (the
  campaign tag's *Apply* included), is made again at the next request (an edited one still answers `409` first).
- `GET /case/timeline/advanced-filter`: `ioc_id` filters the events; with `asset_id` or `ioc_id` each event lists all
  its assets and IOCs (before: only the named ones); an `asset_id` or `ioc_id` that is not a number answers `400`
  *Invalid asset id* / *Invalid IOC id* (before: `500`).
- `POST /case/assets/upload`: a row naming an asset the case already holds, or an earlier row's, creates nothing and
  is reported in the reply's message.
- `POST /datastore/file/add/<id>` and `POST /datastore/file/update/<id>` with *is evidence*: the evidence is looked up
  in the request's case only.
- `GET /manage/customers/<id>/cases`: `average_case_duration` as above, rounded to one decimal.
- `POST /manage/users/delete/<id>`: the refusal's message names the reason (still `400`).
- No other route or reply changes; the database is unchanged.

## [IRIS-NG-v2.44.1] — 2026-12-07

Small fixes: the Pinecone API key is write-only, Search finds IOCs with no TLP, a guest's polls and resource picker in
a war room, room tasks assigned within the room, a drive's case, a master-timeline CSV row's Source, Activities'
Export and Copy, and the case Summary's sync. **No migration** - the database head stays at `c3f8a1d6e9b2`. The app
image changes; the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Fixed
- **The Pinecone API key was sent back.** Settings -> AI's Pinecone API key was in the settings API's replies (the
  update's reply and the settings the app caches) and written into the Settings page's field, and a change of the
  key went into the activity log, the old key and the new one (*Server settings updated*). It is write-only now, like
  the mail passwords and the AI backend keys: the page shows a *stored* badge and an empty field, a blank or masked
  value keeps the stored key, and the API says only whether one is stored (`pinecone_api_key_set`). A key changed
  before this release may still be in the activity log; this release does not remove those lines.
- **Search left out IOCs with no TLP.** An IOC with no TLP (API clients write none) was in no search result. It is
  found now, and its TLP cell reads *-*.
- **A guest saw *Close poll* on every guest's poll** in a war room: the page compared the poll's creator with its own
  user id, which a guest does not have. A poll says whether it is the viewer's now (`mine`); closing one stays its
  creator's or a lead's.
- **A guest's resource picker offered IOCs and Assets** in a war room, which read case pages a guest never reaches
  (*Nothing found* every time). A guest is offered Events and Tasks, and a guest who reads no case has no picker
  button.
- **A room task could be assigned to anyone.** Any active user of the instance was accepted as a room task's
  assignee, and was then notified about a room they cannot open. Only a member of the room or an active guest of it
  is accepted now, through `/task` and `/assign` too (*@login is not a member or guest of this room*), and the task
  form lists the room's members and guests. An edit keeps the task's current assignee - an earlier assignment, a
  member who has left, a revoked guest -, shown in the form as *Name (not in this room)*.
- **A drive's case in Inventory.** In a drive's Edit dialog, choosing *none* never cleared its case, and picking a
  case never set the drive *In use* (the dialog always sends the status). A different case now sets *In use*, dated
  today, unless the same edit changes the status; *none* clears the case and its assigned date (the evidence keeps
  its drive); a case id that names no case is refused with *Invalid case ID* (the reply carried the database's text).
- **A master-timeline CSV row's Source.** Once promoted, a working-timeline row imported from a master-timeline CSV
  read Source *master-csv* and made a host asset named after the CSV's `event_source` (*Hayabusa*, *Analyst*). The
  promoted event takes the row's `event_source` as its Source, and no asset is made of it - rows staged before this
  release included.
- **Activities' Export and Copy buttons** were gone after the first search or page change.
- **The case Summary** emptied its editor when another user's edit conflicted with yours, instead of loading their
  text, and a failed save threw an error instead of showing *Error saving !*.
- **The Change password dialog's** *Password verification* label named the password field.

### Compatibility
- The settings replies carry `pinecone_api_key_set` instead of `pinecone_api_key`. `POST /manage/settings/update`
  with `pinecone_api_key` empty, null or `********` keeps the stored key (before: stored as sent); a key is replaced,
  not removed - turn RAG grounding off to stop using Pinecone.
- `POST /search` with `search_type` `ioc` also returns IOCs with no TLP, their `tlp_name` and `tlp_bscolor` null.
- A war-room poll carries `mine`.
- `POST /api/v2/war-rooms/<id>/room-tasks` and `PUT /api/v2/war-rooms/<id>/room-tasks/<task_id>` answer `400`
  *Invalid assignee (not a member of this room)* for an `assignee_id` who is not a member of the room (before: any
  active user); a task's current assignee is still accepted.
- `PUT /api/v2/dashboard/inventory/drives/<id>`: a `case_id` of null clears the drive's case (before: ignored); a
  different case sets the status `in_use` unless the request changes the status (before: only when it sent none); a
  `case_id` that names no case answers `400` *Invalid case ID*. A body without `case_id` keeps the drive's case.
- Promoting a working-timeline row imported from a master-timeline CSV: the event's `event_source` is the row's
  (before: `master-csv`), and no asset is made of it.
- No other route or reply changes; the database is unchanged.

## [IRIS-NG-v2.44.0] — 2026-12-07

Deleting a case or an alert deletes what it holds, in one transaction, and a read-only scan finds what deletes before
this release left behind. **No migration** - the database head stays at `c3f8a1d6e9b2`. The app image changes; the
nginx and database images, the chart's templates and the guest-portal tunnel agent do not. The scan is in no image: it
runs from the clone.

### Fixed
- **Deleting a case kept its assets.** Once any alert held an asset - anywhere in the database - deleting a case
  deleted none of the case's assets: each stayed, cleared of its case, reached by no page. An asset an alert holds
  now goes back to that alert, as the case's IOCs already did, and every other asset of the case is deleted with its
  IOC and event links, its comments and the alert-similarity rows naming it.
- **A case with a comment could not be deleted** (*Cannot delete the case*): no comment was deleted, and the database
  refuses to delete what a comment names. Every comment written in the case is deleted with it now - on its events,
  tasks, notes, evidence, IOCs and assets, and the case's own - and its IOCs take their event links (another case's
  too) and the alert-similarity rows naming them.
- **A case delete that failed left the case half deleted.** It committed twice on its way, so a failure after those
  points left the case without its IOCs, its datastore files (removed from the disk too) and its assets. It is one
  transaction now: a delete that fails leaves the case whole, and the case's datastore files leave the disk only once
  the delete has committed.
- **Deleting an alert left its IOCs and assets behind.** Deleting one alert (`POST /alerts/delete/<id>`) left its IOCs
  and assets in no case and no alert, and deleting several (`POST /alerts/batch/delete`) left their IOCs - and deleted
  an asset in no case that another alert still held. Both now delete, in one transaction, the alert's IOCs and assets
  that no case and no other alert holds, with their links, comments and MISP attribute links (the attributes in MISP
  are not touched); an IOC or an asset another alert or a case holds stays there. A delete that fails changes nothing
  (the single delete had already removed the alert's similar-alerts cache and similarity rows).

### Added
- **`scripts/scan_orphaned_rows.py`** lists the asset and IOC rows that no case and no alert holds - what the deletes
  above left before this release - with the tables that still name them. Nothing reaches such a row, but it keeps the
  deleted case's or alert's asset names, addresses, descriptions and IOC values, and an asset or IOC type cannot be
  deleted while one uses it. It prints counts, ids, types and dates, names and values only with `--show-values`; it
  only reads (its database transaction is read-only) and reads the same on any release. `--delete` (2.44.0 on) deletes
  the rows it found, with every row naming them, in one transaction - except a row a comment still names, reported as
  KEPT with the case the comment was written in. Take a database dump first (`scripts/update.sh` keeps one in
  `backups/`); `--only asset:ID,ioc:ID` narrows a run. Run it from the clone, inside the app container:
  `docker exec -i -w /iriswebapp -e PYTHONPATH=/iriswebapp iriswebapp_app python - < scripts/scan_orphaned_rows.py`

### Compatibility
- Deleting an alert deletes its IOCs and assets that no case and no other alert holds (before: kept, reached by
  nothing). An integration that read such a row by id after deleting its alert finds nothing now.
- A case with comments is deleted where the delete answered `400`. `POST /alerts/delete/<id>` answers `400` as before
  when the delete fails, and now changes nothing.
- No other route or reply changes; the database is unchanged.

## [IRIS-NG-v2.43.3] — 2026-12-06

Small fixes: a case id that names no case answers `404` instead of reaching the default case, the legacy timeline
lists and a module's removal, a datastore file whose store fails, error messages, what a refused OIDC sign-in logs,
marked checkboxes, and the chart's optional values. **No migration** - the database head stays at `c3f8a1d6e9b2`. The
app image and the chart's templates change; the nginx and database images and the guest-portal tunnel agent do not.

### Fixed
- **A case id that names no case reached the default case.** A route that takes a case - `?cid=`, or a JSON body's
  `cid` - given the id of a deleted case or of one never created answered as if it named the caller's default case:
  for an administrator's session it read that case and wrote into it, so a task added to a deleted case landed in the
  default case. It answers `404` with *Invalid case ID* now. A user without access to the id still gets `403`, and so
  does an administrator's API key; a request that names no case still uses the current case, then the default case;
  a page still redirects.
- **The legacy timeline lists answered `500`.** `GET /case/timeline/events/list` failed for the whole case when one
  event had no `event_date_wtz` or no `event_date`, and `GET /case/timeline/advanced-filter` (the timeline page's
  list) when one had no `event_date` or no `event_added`. Those dates read `null` now.
- **Removing a module that does not exist answered `200` *Deleted*.** `POST /manage/modules/remove/<id>` answers
  `400` *Invalid module ID* for an id that names no module, as enabling one does.
- **A datastore file whose store failed left its row.** Adding a file saved its row before storing the file, so a
  failed store - no file, a file without a name, an error writing it - left an entry in the case's datastore with no
  file behind it. The row is saved once the file is stored, and a failure leaves nothing (`400` for no file or no
  name). Updating a file saved its new details before storing new content; a failed store now leaves the file as it
  was.
- **Error messages showed an object's field names.** Where the interface reports an error it was given as an object
  (a failed request, an API reply), the message read as the object's field names run together. It shows the
  reply's message, else *Request failed (status N)*, or *Request failed (no answer from the server)*. The pipelines
  upload box showed an empty error for its own messages, such as a file too large; it shows them.
- **A refused OIDC sign-in logged too little to tell why.** A failed discovery logged only the error's class
  (*discovery failed: SSLError*), and a failed token exchange its first 160 characters, which cut off the reason a
  requests error gives last. Both log the class and the text on one line, at most 240 characters of it, keeping its
  start and its end - the reason a certificate was refused, for example.
- **Checkboxes, switches, radios and file fields marked by a form error.** Since 2.26.0 a marked checkbox's box
  stayed grey, and since 2.34.0 the box stood above the error message and darkened while pressed. They are drawn as
  before: the box beside its label under the message, light red or green with a red or green focus ring, a switch's
  border red or green, an inline radio's message not indented, a file field's button the browser's own; a checked
  switch stays blue while pressed.
- **The chart's optional values (chart 1.43.3).** `irisapp.IRIS_ANALYTICS_SCRIPT_URL` and
  `irisapp.IRIS_ANALYTICS_SITE_ID` never reached the app; they do when set. `irisworker.NUMBER_OF_CHILD` (the
  worker's process count; empty = one per CPU) is listed in `values.yaml` and rendered only when set, and
  `DOCKERIZED`, which nothing reads, is no longer rendered.

### Compatibility
- A request naming a case that does not exist answers `404` *Invalid case ID*; for an administrator's session it was
  answered from, and written into, the default case. A client that sends a stale case id gets an error now.
- `GET /case/timeline/events/list` and `GET /case/timeline/advanced-filter` carry `null` for a missing date where
  they answered `500`.
- `POST /manage/modules/remove/<id>`: `400` for an id that names no module (before: `200`).
- `POST /datastore/file/add/<node>` with a file without a name: `400` (before: `500`); with no file `400` as before.
  Neither leaves a row now.
- Chart 1.43.3: the analytics values reach the app when set (before: never - set them through `irisapp.extraEnv`); an
  empty `NUMBER_OF_CHILD` and `DOCKERIZED` are no longer rendered (the worker read an empty `NUMBER_OF_CHILD` as
  unset). No other route or reply changes; the database is unchanged.

## [IRIS-NG-v2.43.2] — 2026-12-06

Small fixes: requests that answered `500` give the reply of a missing object, the alert lists' `like` conditions work
on every column, dates such as `05 March 2026` are read, and four lists keep one order. **No migration** - the
database head stays at `c3f8a1d6e9b2`. Only the app image changes; the nginx and database images, the chart's
templates and the guest-portal tunnel agent do not.

### Fixed
- **A number too large for its column answered `500`.** PostgreSQL refuses a value past 2,147,483,647 on an integer
  column or past 9,223,372,036,854,775,807 on a bigint one - an id in the URL, in `?cid=` or in a request body - and
  the request failed with a server error. It answers `404` now, as an id that names nothing does: the `/api/v2/`
  routes an empty `404`, the other JSON routes `404` with the message *Resource not found*, pages the 404 page. A few
  routes caught the error and answered `400` with the database's own error message, the SQL statement included: a
  note's creation, update and revisions (list, read, delete), a saved filter's read, update and delete, a customer's
  update and a module's removal. They answer the same `404`.
- **Eight routes answered `500` for an id that names nothing.** Each gives the reply of the routes beside it, `400`
  with a message: `GET /case/details/<id>` and `/manage/cases/details/<id>` (*Unknown case*),
  `/global/tasks/update/<id>/modal` (*Invalid global task ID*),
  `/manage/access-control/recompute-effective-user-ac/<id>` and `/manage/access-control/reset-mfa/<id>` (*User with
  id N is not found*), `/manage/customers/<id>` (*Invalid Customer ID N*), `/manage/modules/export-config/<id>` and
  `/manage/modules/update/<id>/modal` (*Module ID N not found*). So do `POST /manage/modules/import-config/<id>`
  (*Module ID N not found*), and `GET /manage/modules/get-parameter/<name>` and `POST
  /manage/modules/set-parameter/<name>` for a module or a parameter that does not exist (*Invalid parameter*). A
  global task whose last editor is not recorded opens instead of failing, the editor shown as *unknown*.
- **The alert lists' `like` conditions failed on a column that does not hold text.** A custom condition `like` on an
  id, a date, a JSON field or a related id (`owner.id`) answered `400` - *Filtering error* on the Alerts page, *The
  custom conditions cannot be applied to these values.* in the alert queue. It compares the column's text now:
  `alert_id like 12` finds alerts 12, 112 and 120. The other operators still refuse a value the column cannot hold
  (`alert_id eq abc`).
- **Dates such as `05 March 2026`.** A 10- or 13-character date without `-`, `.` or `/` was read as a Unix timestamp
  and failed before any date format was tried: the alert filters answered `400` (*invalid literal for int()*), the
  timeline's advanced filter dropped the date and the event form's date conversion answered `500`. Only digits are
  read as a timestamp now; a text no format matches, such as `1 Jan 2026`, reads as no date instead of an error.
- **Four lists in one order.** Manage > Cases, and the case lists of the group and user access dialogs, are ordered
  by open date, then case id; a group's and a user's case access by case id; the users lists (`/manage/users/list`,
  `/manage/users/restricted/list`) by user id. They came back in the table's order, which changes as rows are updated.

### Compatibility
- A number past its column's range answers `404` where it answered `500`, and on the routes named above where it
  answered `400` with the database's message - a body's field that is not an id too. A route that answers such a
  value with a message of its own keeps it (the alert queue's custom conditions: `400`). Any other database error
  answers as before.
- The routes of *Eight routes answered `500`* answer `400` with the message named; the global task dialog opens.
- `custom_conditions` (`/alerts/filter`, `/api/v2/alerts`, the alert queue): `like` on a column that is not text
  matches its text (before: `400`).
- The orders above. No other route or reply changes; the database is unchanged. Chart 1.43.2.

## [IRIS-NG-v2.43.1] — 2026-12-06

Two read-only scans for an administrator, run from the clone. **No migration** - the database head stays at
`c3f8a1d6e9b2`. The app image changes only in the version it reports; the nginx and database images, the chart's
templates and the guest-portal tunnel agent do not. The scripts are in no image: they run from the clone.

### Added
- **`scripts/scan_report_links.py`** lists stored case content whose link text a .docx report printed wrongly before
  2.42.0, which fixed the report (a link's text could carry Word markup into the document, and an `&` in it could cost
  characters elsewhere in the report), so you can see whether anything relied on it and which cases' reports to look
  at again. It reads every text field the .docx reports draw on - a case's own fields, its protagonists, customer and
  tags, timeline events, IOCs, assets, tasks, notes, comments, evidence, the activity log, the executive summary and
  user names (login, name and email; never a secret-named field) - and every string inside a JSON field. FLAG lines
  (exit status 1) name the field, the row, its case and each link text holding a `<` (IRIS's own link icon aside);
  INFO lines and a count name link texts holding an `&` that is not a character reference. A link a report before
  2.42.0 could not print at all (formatting, code or an image in its text) is counted, never flagged. It reads the
  same on a release before 2.42.0 and after, and only reads (its database transaction is read-only). Run it from the
  clone, inside the app container:
  `docker exec -i -w /iriswebapp -e PYTHONPATH=/iriswebapp iriswebapp_app python - < scripts/scan_report_links.py`

### Fixed
- **`scripts/scan_markdown_images.py`** (2.37.1) now reads an image in a table's header row, which it skipped although
  the server's renderer drew such an image like any other; an image inside a JSON value is counted once (it printed
  two FLAG lines for it), each address once a row. The command 2.37.1's entry gives named `/iriswebapp/scripts/`, a
  mount only the development compose file has: the script now runs from standard input, which needs no mount:
  `docker exec -i -w /iriswebapp -e PYTHONPATH=/iriswebapp iriswebapp_app python - < scripts/scan_markdown_images.py`

### Compatibility
- The API and the database are unchanged.

## [IRIS-NG-v2.43.0] — 2026-12-05

More of the case graph - free nodes, saved views, a Table view, a time window, undo / redo and Insights (the gaps,
and relations suggested by AI for review). **One migration**, `c3f8a1d6e9b2` (on `e9c4b2a7d5f1`). Only the app image
changes; the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Added
- **Free nodes.** The Graph tab can hold objects of the case's own that are not assets or IOCs - a threat actor,
  attacker infrastructure, an account, a person, an organisation, a location, malware / a tool, or other - each with
  a label and an optional note. Relations to and from one are drawn, stored and reviewed like any other. A case keeps
  one label per kind (whatever its case), at most 1,000 free nodes; a label is at most 128 characters. A free node is
  listed off the canvas, found by `kind:node` and shown in the Table view; deleting one deletes its relations.
- **Saved views.** A view keeps the layers, the layout, the grouping, the overlays and display switches, the search,
  the time window, Canvas or Table, the objects added or hidden by hand and the pinned positions. Views are shared
  with the case: everyone who can read it lists, opens and saves them; a view's author, or anyone with full access to
  the case, renames, updates or deletes it. One view can be the case's default - choosing it needs full access - and
  a browser that remembers no view of the case opens it. At most 100 views a case, each name once.
- **The Table view.** A Canvas | Table switch shows the graph's objects and relations as two tables, filtered by the
  search and the time window and sorted by any column. A click on a row selects as on the canvas; the row boxes
  select several for the actions on a selection.
- **The time window.** A bar with a slider and From / To fields in UTC over the case's timeline: objects and relations
  whose dates all fall outside the window are hidden, undated ones stay unless *Hide undated* is ticked. Closing the
  bar ends the window.
- **Undo / redo:** Ctrl / Cmd + Z undoes, Ctrl / Cmd + Shift + Z or Ctrl / Cmd + Y redoes (not while typing or in a
  dialog), and two toolbar buttons. The history lives in the page - 50 steps, gone on reload - and covers the canvas
  (moving, pinning, hiding, expanding, the layout, the grouping, a reset, opening a view) and the graph's writes: a
  relation added, edited, reversed, accepted / rejected / reopened, deleted or materialised, a free node added,
  edited or deleted. A step whose relation or node someone else has changed since is dropped, never overwritten. A
  deleted relation or free node comes back, for 12 hours, as new rows with its type, ends, note, status, origin,
  confidence, review and events; an end, a type or an event deleted since is left out and named. New assets and
  IOCs, tasks, tags, flags and pasted indicators are not undone.
- **Insights**, a panel of the Graph tab:
  - **Gaps**, computed by IRIS: compromised assets with no relation; IOCs on no event and linked to no asset; *Seen
    together* pairs on 3 or more events with no typed relation (Show, or Relate... with the pair's shared events
    ticked); stored relations with no supporting event; the suggestions still to review, the most confident first.
  - **Suggest relations** (full access): the case's assets and IOCs (at most 400, those the newest events name first)
    and its newest timeline events (at most 300) go to the configured AI backend, which proposes relations of this
    server's types between them, each with a confidence, a reason (kept as the relation's note) and its supporting
    events. At most 25 a run are stored as *Pending review*, origin AI, for an analyst to accept or reject. A
    suggestion that repeats a stored relation (a rejected one included) or another of the same reply, or names an
    unknown object or type, is dropped and counted; a reply that is not the expected format is an error and stores
    nothing. Its system prompt, *Relation suggester (Graph tab)*, is editable in Settings -> AI Prompts, and the
    feature can be pinned to an AI backend like the others.
- Help: the glossary terms *Free nodes*, *Saved views*, *The Table view*, *Time window*, *Undo and redo* and
  *Insights*.

### Changed
- **STIX** stays IOCs only (TLP:GREEN / TLP:CLEAR) with the accepted relations between them: a relation with a free
  node at an end is withheld and counted (`X-IRIS-Relations-Withheld`), as one with an asset is.
- **A case export** carries the free nodes and a relation's free-node end (by its kind and label); the import gives
  them back. A node of an unknown kind, with no label or with one too long, is left out with a warning; a repeat is
  linked to the first.

### Compatibility
- **Migration `c3f8a1d6e9b2`** (additive): the tables `case_graph_node` and `case_graph_view`; `case_graph_relation`
  gains `source_node_id` and `target_node_id` (the relation is deleted with its node), and its end checks and the
  unique index over its ends now count three kinds of end. Existing relations are unchanged.
- **API:** every existing call answers as before. A relation end may be `{"kind": "node", "id": <id>}` besides an
  asset or an IOC. A stored relation and a free node carry a `stamp`; a `PUT` with `expect` in its body, or a
  `DELETE` with `?expect=`, answers 409 `changed` (with the current `stamp`) when it changed since, and a `DELETE`
  with `?restore=true` answers `{restore: <a signed snapshot>}`. In `GET /api/v2/cases/<cid>/graph` the objects
  include the free nodes (`kind: "node"`, `node_kind`) and the reply gains `node_kinds`, `views`, `default_view` and
  more `limits`; `GET /api/v2/manage/graph-relations/vocab` gains `node_kinds` and `node_label_max`. New:
  - `POST /api/v2/cases/<cid>/graph/nodes`, `GET` / `PUT` / `DELETE .../graph/nodes/<nid>` (read access to read,
    full access to change; 409 `duplicate_node`);
  - `GET` / `POST .../graph/views`, `GET` / `PUT` / `DELETE .../graph/views/<vid>` (read access; 403 `not_yours`,
    403 `default_needs_full_access`, 409 `duplicate_view`);
  - `POST .../graph/restore` `{restore}` (full access; 400 `bad_restore`, 409 `restore_expired`);
  - `GET .../graph/gaps` (read access);
  - `POST .../graph/ai/suggestions` (full access; 202 and a `task_id` to poll at `GET /api/v2/ai/jobs/<task_id>`,
    `?sync=true` inline).

  A case export gains `graph_nodes`; an older import ignores it.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.43.0`, the 2.43.0 images, or chart 1.43.0. The migration runs at the first start
  (`update.sh` dumps the database first); an install on an older release takes every migration since at that start.

---

## [IRIS-NG-v2.42.0] — 2026-12-05

Markdown on mistletoe 1.6.0 for the pages and the .docx reports, and the report's Markdown fixed - one of the fixes a
security fix - with dependency updates (Dependabot #212 - #215): Node.js 26.14.0 for the UI build, marked 18.4.0,
html2canvas-pro 2.6.6, azure-identity 1.27.1 and bcrypt 5.1.0. **No migration** - the database head stays at
`e9c4b2a7d5f1`. Only the app image changes; the nginx and database images, the chart's templates and the
guest-portal tunnel agent do not.

### Fixed
- **A link's text in case content is always text in a .docx report** (it could carry Word markup into the document).
  An `&` or a `<` in a link's text no longer breaks the document, which had cost characters elsewhere in the report.
  Every text a report prints from Markdown is now escaped, a link's text included.
- **"None" is no longer printed** before inline code and headings when the template has no style for them (the bundled
  investigation template printed it before each).
- **Formatting inside formatting** (bold inside italic) is one run, bold and italic; the inner run's Word markup was
  printed as text.
- **A link with bold or code in its text** no longer fails the whole report; its text is printed whole, formatting
  included.
- **Autolinks** (`<https://example.org>`) show and link their address, which was left out; an e-mail address links as
  `mailto:`.
- **Entities** (`&amp;`, `&copy;`) print their character; they were printed as typed.
- **Line ends:** text stored with Windows line ends (CRLF), or a lone CR, printed the carriage return into the report;
  it reads as a line end.
- **Quotes:** every paragraph of a quote is printed (only the first was), a list inside a quote too; an empty quote no
  longer fails the report.
- **A line break inside bold or italic** is a line break; its Word markup was printed as text.
- **A list numbered from 0** is an ordered list, and **an image inside a link** is added (it failed the whole report).
- **A link's address** keeps a percent-escape it already has (`%20` was written `%2520`).
- **Each template keeps its own styles:** the style sets shared one dictionary, so one template's styles could reach a
  report rendered from another.
- **The description and the notes reach the .docx report as stored.** Its export rewrote their image addresses to one
  the report has refused since 2.37.3, so a datastore image of the report's own case is now added. The Markdown report
  and the case export keep the rewrite.
- **A page and a report rendered at the same time:** a page's Markdown renderer added its HTML tokens to the token
  registry every renderer in the process shares, so a report rendered meanwhile could meet them and fail. The page
  renderer adds none now (nor does the report's).
- **Markdown on the pages** (marked 18.3.0 -> 18.4.0, Dependabot #214): a numbered item quoted inside a list item,
  followed by a continuation line, failed to render; it renders. A zero-padded numbered list right after a paragraph
  (`01. Isolate`) is a list, bold whose text holds italic is bold after a word too, the text of an indented `~~~`
  fence loses the fence's indentation, and text after a nested list stays in its list item.
- **Export page as PNG** (html2canvas-pro 2.6.5 -> 2.6.6, Dependabot #214) draws a centred field's text in its
  middle (it was drawn at the right edge) and a right-aligned field's text inside the field (it was drawn outside
  it).

### Changed
- **mistletoe 0.7.2 -> 1.6.0** (`requirements.txt`), the Markdown library of the pages and the .docx reports, which
  move together. Markdown is read as CommonMark reads it, so on a page and in a report:
  - a table whose delimiter row has fewer than three dashes per column (`|-|-|`, `--|--`, `:-:`) is a table, and an
    escaped pipe (`\|`) stays in its cell;
  - an address in angle brackets may hold a space;
  - emphasis that opens with a code span is emphasis (`` **`config.php` read** `` printed its asterisks);
  - an image's title reads its backslash escapes.

  Pages keep their rules: raw HTML stays text, and a link or an image keeps its address only for http, https, mailto
  or no scheme, judged after decoding the character references CommonMark reads. A raw HTML block shows as escaped text
  inside a paragraph, the Markdown in it read; an apostrophe is written `'` (it was `&#x27;`), which draws the same.
- **Images with a size suffix.** An image pasted into a note or the summary, and the datastore's copy link, were written
  `![name](address =100%x40%)`. Every renderer now reads such an image as an image drawn at its usual size: in the
  browser a datastore image fits the width of what shows it, and a .docx report, which printed the Markdown as text,
  adds a datastore image of its own case at its natural size, capped at the page width. Inside code the suffix stays
  text. Pasting and the copy link no longer write the suffix.
- **Node.js 26.13.1 -> 26.14.0** (Dependabot #212 + #213), an LTS minor release, builds the user interface in the app
  image's first stage (`node:26.14.0-alpine3.24`); on its own it builds the same interface, file for file, for amd64
  and arm64. The development compose's `new-ui` service follows.
- **bcrypt 5.0.0 -> 5.1.0** (Dependabot #215), which hashes and checks every password: a packaging release (no
  wheels for Python 3.8 or Intel macOS, a free-threaded build added). Hashes and checks are the same.
- **azure-identity 1.27.0 -> 1.27.1** (Dependabot #215), used only to read settings from Azure Key Vault when
  `AZURE_KEY_VAULT_NAME` is set: tokens of app-only credentials are cached as intended, the Azure Developer CLI
  token's expiry is no longer read as local time, and the async Azure Pipelines credential no longer blocks its
  event loop.
- globals 17.14.0 -> 17.15.0 (the UI's linter) and @playwright/test 1.65.1 -> 1.65.2 (the end-to-end tests) are
  development dependencies (Dependabot #214).

### Compatibility
- No route, reply shape or setting changes. An API client that writes the size suffix still can: it is read and
  ignored.
- Markdown and HTML report templates are not rendered by this engine.
- Dependabot now proposes mistletoe minor and patch releases; majors are held.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.42.0`, the 2.42.0 images, or chart 1.42.0. No migration and no setting. An
  install on 2.41.0 or earlier also takes 2.41.1's migration, `e9c4b2a7d5f1`, at the first start (`update.sh` dumps
  the database first). A build from source - `scripts/update.sh` builds on the host - pulls
  `node:26.14.0-alpine3.24`.
- A report template of your own: generate a report from it after the update and compare it with one from before (the
  changes above: formatting, links, autolinks, quotes, lists, entities, images).

---

## [IRIS-NG-v2.41.1] — 2026-12-04

More of the case graph - selection and the panels' actions, the timeline events behind a relation, Materialise, Paste
indicators - and a fix to Settings -> Graph relations. **One migration**, `e9c4b2a7d5f1` (on `a4d8e2f6c9b1`). Only the
app image changes; the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Added
- **Selection on the Graph tab.** A click on an object or a line selects it alone and opens its details; Shift (or
  Ctrl / Cmd) and a click adds it to the selection or takes it out, and Shift and a drag selects what a box holds; a
  click on the background clears it.
  - **An object's details:** Focus (everything but the object and what touches it dimmed, a bar to clear it), Expand
    (the related objects off the canvas come back, its folded IOCs unfold), Pin / Unpin, Hide, Paths, Connect,
    Relation; its first and last seen and the timeline events that name it, each linked, with one link opening them
    all in the timeline.
  - **A relation's card:** its two ends, its type, a review status (stored relations only), who added it and when,
    first and last seen, its events; Accept, Reject, Edit, Reverse and Delete on a stored relation, Materialise on a
    *Seen together* line. A line bundling several relations shows one card each.
  - **Several selected:** what they are, Zoom to, Pin / Unpin, Hide, Clear, the list of what is selected (one taken
    out, or one kept alone) and the events of them all with one link. At full access, **Act on them**: create a task
    about them (the objects listed in its description), add a tag to every asset and IOC, flag the assets (with a
    reason or an approved decision when the flag asks for one), delete the stored relations among them (*Seen
    together* lines and IOC-asset links are never touched).
- **The timeline events behind a relation.** A stored relation keeps the timeline events that support it, at most 100.
  Add relation and Edit list the events of the two objects to tick, and find any other event of the case by words of
  its title or by `#id`. First and last seen of a relation, of an object and of a *Seen together* line come from
  their events.
- **Materialise** turns a *Seen together* line - two objects on the same timeline events - into a stored *Seen
  together* relation, accepted, with those events, kept whatever the timeline does afterwards. Edit keeps its type; no
  other relation can become *Seen together*.
- **Paste indicators** (an asset's details): text pasted from a report, an e-mail or a log lists the IP addresses (v4
  and v6), domains, URLs, e-mail addresses and MD5 / SHA-1 / SHA-256 / SHA-512 hashes it holds, defanged forms
  (`hxxp`, `[.]`, `[at]`) read back, each once, file names such as `invoice.pdf` not taken for domains. The list shows
  the IOC type each would get, the case's own IOC it would reuse and whether it is linked already; uncheck or retype,
  then pick the TLP of the new IOCs (amber by default) and the relation: *Related to* (the default) links each IOC to
  the asset as the IOC page does, any other type stores a relation from the asset or, with *The IOC -> the asset*, to
  it. New IOCs are created as on the IOC page (validation, hooks, history); one refused is reported and the others
  still land, and pasting again creates and links nothing more. At most 200,000 characters and 200 indicators.
- Help: the glossary terms *Timeline events on the graph* and *Paste indicators linked to an asset*; the graph's
  other texts follow the new panels.

### Fixed
- **Settings -> Graph relations:** only the first relation type could be selected - a click or Enter on any other row
  left the first one open, so the other types could not be opened, edited, moved or deleted from the page. Each row
  now opens its own details.

### Changed
- A case export carries each relation's events (by their position in the export's timeline) and the import gives
  them back; a materialised *Seen together* relation is imported too. An IOC merge that drops a repeated relation gives
  its events to the relation it repeats.

### Compatibility
- **Migration `e9c4b2a7d5f1`:** the table `case_graph_relation_event` (one row per relation and event; both foreign
  keys delete the row with the relation or the event; an index on the event). Nothing existing changes.
- **API:** every existing call answers as before. `POST /api/v2/cases/<cid>/graph/relations` and
  `PUT .../graph/relations/<id>` take an optional `events` list (event ids of the case; on `PUT` it replaces them,
  `[]` clears them; an event of another case answers 404 `event_not_in_case`). In `GET .../graph` a stored relation
  gains `events` (a count), `event_ids`, `first_seen` and `last_seen`, an object `last_seen`, `events` and
  `event_ids`, a *Seen together* pair `first_seen` and `last_seen`, and the reply an `events` map of the events it
  names. New: `GET /api/v2/cases/<cid>/graph/events?q=` (read access; newest first, at most 25, `truncated`), and at
  full access `POST .../graph/relations/materialise`, `POST .../graph/tags` and `POST .../graph/paste-indicators`
  (`dry_run: true` answers the list without creating anything). A case export's `graph_relations` entries gain
  `events`; an older import ignores it.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.41.1`, the 2.41.1 images, or chart 1.41.1. The migration runs at the first start
  (`update.sh` dumps the database first).

---

## [IRIS-NG-v2.41.0] — 2026-12-04

A case graph with typed relations, and the Settings pages grouped in the sidebar. **One migration**, `a4d8e2f6c9b1`
(on `c7f2e9a4d1b3`). Only the app image changes; the nginx and database images, the chart's templates and the
guest-portal tunnel agent do not.

### Added
- **Relations on the case Graph tab.** Draw a typed relation between two of a case's objects - an asset or an IOC at
  each end: *Related to*, *Connected to*, *Authenticated to*, *Lateral movement*, *Executed on*, *Dropped*,
  *Downloaded from*, *Resolves to*, *Beacons to*, *Exfiltrated to*, *Owns account*, *Same as*, *Parent of*, *Involved
  in*, or a type of your own. A relation keeps who made it (an analyst; through the API also a module or an import),
  an optional note, and whether it is accepted, to review or rejected. Reading the graph needs read access to the
  case, changing a relation full access. An IOC merge moves the merged IOC's relations to the one kept, the case
  export and import carry them, and deleting the asset, the IOC or the case deletes them.
- **A new Graph tab.** Besides the stored relations it draws the IOC-asset links (as *Related to*) and the timeline:
  two objects on the same event included in the graph are *Seen together*, the line thicker with more events. An
  object is on the canvas when a line touches it or when you add it; the others wait in a list off the canvas. On the
  toolbar:
  - a **search** - words, and `kind:`, `type:`, `tag:`, `flag:`, `tlp:`, `status:`, `criticality:`, `analysis:`
    terms, a minus to exclude;
  - **Data** layers - timeline events, evidence, notes, alerts, other cases (those you can open), vulnerabilities;
  - **layouts** - force-directed, hierarchical, chronological, radial around the selection, grid, grouped by kind,
    type, compromise status, TLP or first tag; positions can be locked and objects pinned;
  - **View** - overlays for compromise, asset flags, the criticality of the Customer Assets registry, analysis status,
    TLP and the other cases an object is seen in; parallel relations bundled into one line (x2, x3...); relations to
    review and rejected ones shown or not; an IOC fan-out above a number folded into one node;
  - **Add** - an object from the list off the canvas, a new asset, a new IOC, a relation; a relation can also be drawn
    from one object to another;
  - a details panel (a relation is edited, accepted, rejected, turned around and deleted there), a path finder between
    two objects, a legend, a minimap, full screen, and **Export** as PNG, JSON, a CSV of the relations or a STIX 2.1
    bundle.
  What is drawn, the layers and the view are remembered per case in the browser; `?focus=asset:<id>` (or `ioc:<id>`)
  opens the tab on an object.
- **Settings -> Graph relations** (Cases group): the relation types - label, name (the identifier of the API and the
  exports), a direction or none, a colour, a line style and the STIX relationship type - added, edited, reordered and
  deleted. The fifteen built-ins keep their name and cannot be deleted; a type in use cannot be deleted. Its own
  permission, **`graph_relations_manage`** (Manage -> Groups), beside Server administrator.
- **The STIX export of a case graph** carries the IOCs whose TLP allows sharing (GREEN, CLEAR) as indicators and the
  accepted relations between two of them, each with its type's STIX relationship. Assets carry no TLP and stay out,
  with every relation that touches one; relations to review and rejected ones are never exported. The reply counts
  what was left out (`X-IRIS-TLP-Withheld`, `X-IRIS-Relations-Withheld`).

### Changed
- **The Settings pages are grouped in the sidebar.** The sidebar's Settings entry opens a menu of the administration
  pages by area - Access, Cases, Alerts, War rooms, Integrations, AI and Platform - open on a settings page with that
  page marked, folded elsewhere. It replaces the Manage IRIS rail beside each settings page, which gives the pages that
  width back. An entry shows to the users who can open its page. Server settings stays one page: *Mail server* and
  *AI backends* open its Mail and AI tabs (`?tab=`), and the address keeps the open tab. Labels are in sentence case;
  the help texts, two built-in tutorials and the MFA reset message name the pages by them.
- The Graph tab is drawn with **Cytoscape.js 3.35.0** (MIT), installed by the UI build from npm like the other
  libraries; the alert graph and the visual timeline stay on vis. The page needs no `'unsafe-eval'`.

### Compatibility
- **Migration `a4d8e2f6c9b1`:** the tables `graph_relation_type` (the fifteen built-in types seeded; one missing is
  added again at the next start) and `case_graph_relation`, with their CHECKs and unique indexes. Nothing existing
  changes.
- **Permission `graph_relations_manage` (0x4000000):** the Administrators group gets it at the next start; no migration
  grants it to another group.
- **API:** `GET /case/graph/getdata` is unchanged. New: `GET /api/v2/cases/<cid>/graph[?layers=...]`,
  `POST /api/v2/cases/<cid>/graph/relations`, `GET` / `PUT` / `DELETE /api/v2/cases/<cid>/graph/relations/<id>`,
  `GET /api/v2/cases/<cid>/graph/stix`, `GET /api/v2/manage/graph-relations` (and `/vocab`), and `POST` / `PUT` /
  `DELETE` / `reorder` on the relation types for `graph_relations_manage` or server administrators. A case export
  gains a `graph_relations` list; an older import ignores it.
- The Graph tab's old layer choice in the browser (`irisGraphLayers`) is no longer read.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.41.0`, the 2.41.0 images, or chart 1.41.0. The migration runs at the first start
  (`update.sh` dumps the database first). Grant `graph_relations_manage` in Manage -> Groups to the groups that should
  manage the relation types.

---

## [IRIS-NG-v2.40.1] — 2026-12-03

A dependency release. **No migration** - the database head stays at `c7f2e9a4d1b3`. Only the app image changes; the
nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Changed
- **flask-marshmallow 1.5.0 → 1.6.0** (Dependabot #210), the layer between Flask, SQLAlchemy and IRIS's API schemas.
  Its one code change is in the `FileSize` validator, which now measures an uploaded file by seeking to its end
  instead of reading it, and puts the stream back where it was. IRIS uses no flask-marshmallow validator, so nothing
  it does changes. The API schemas still load and dump the same way: a request that names an existing row's id still
  cannot load that row.

### Compatibility
- flask-marshmallow 1.6.0 needs Python 3.11 or later; the images run Python 3.14.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.40.1`, the 2.40.1 images, or chart 1.40.1. No migration. An install on 2.39.x
  or earlier also takes 2.40.0's changes (its entry below), with its migration.

---

## [IRIS-NG-v2.40.0] — 2026-12-03

Custom AI prompts: every AI feature's system prompt can be edited in Settings -> AI Prompts, with every version kept
and a revert to the shipped prompt, without building an image (GitHub #37). **One migration**, `c7f2e9a4d1b3` (on
`e6c2a9f4b8d3`). Only the app image changes; the nginx and database images, the chart's templates and the
guest-portal tunnel agent do not.

### Added
- **Settings -> AI Prompts** (the Manage IRIS menu): the AI features of the per-feature backend table and every system
  prompt each one sends, 35 in all - the executive summary's five specialists and its writer, the verifier's two
  passes and the review questions, Case Chat's prompt per tab and the follow-up questions added to each, and one
  prompt for each other feature. Pick a prompt to edit it; **Compare with the default** shows the shipped prompt
  beside it (**Copy into the editor** takes it over); **Revert to default** goes back to the shipped prompt. A saved
  prompt is used from the feature's next run, in the app and in the AI worker alike. Saving the shipped text again is
  a revert.
- **Versions:** every save, restore and revert is kept with who made it, when, and the start of the text's SHA-256;
  an earlier text can be viewed beside the editor or restored.
- **The reply format is checked on save.** Most prompts end with the exact format the feature reads back (JSON keys,
  the chat's follow-up marker), listed under the editor as *What the feature reads from the reply*. Saving a text that
  no longer mentions one of them names it and asks first; the version records what was missing. A key counts as
  mentioned when it is written in quotes or backticks.
- **Default updated:** when a later release changes the default of a customized prompt, the page says so; the
  customized text stays in use until it is changed or reverted.
- **A permission of its own, `ai_prompts_manage`** (Manage -> Groups), beside Server administrator: the Administrators
  group has it, no other group until granted.
- **Server settings -> AI -> Per-feature backend overrides** gains a **Prompts** column (Default, or how many of the
  feature's prompts are customized, linking to them) and a row for the IOC deduplication pass, which had none.

### Changed
- AI output made with a customized prompt records it in its prompt id: `<id>+custom.<the first 8 characters of the
  text's SHA-256>` (for example `TimelineNarrativeSystemPrompt-v5+custom.1a2b3c4d`), in the API's AI artifacts and in
  the executive summary's audit steps. AI answers are cached per prompt text: after a change the next run asks the
  model again, and after a revert the answers cached for the shipped prompt are found again.

### Compatibility
- **Migration `c7f2e9a4d1b3`:** the tables `ai_prompt` (one row per customized prompt) and `ai_prompt_version` (every
  save, restore and revert, with its CHECKs). Nothing existing changes: with no customization every feature sends
  exactly the prompt it sent before.
- **Permission `ai_prompts_manage` (0x2000000):** the Administrators group gets it at the next start; no migration
  grants it to another group.
- **API:** new `GET /manage/ai-prompts/list`, `GET /manage/ai-prompts/prompt/<key>`, `GET .../versions/<id>`,
  `POST .../save` `{content, accept_missing}`, `POST .../revert` and `POST .../versions/<id>/restore` (the legacy
  envelope; `ai_prompts_manage` or server administrator). A text that no longer mentions a reply key answers 409 with
  `code: missing_reply_format` and the `missing` keys, until it is sent again with `accept_missing: true`. A stored
  `prompt_id` may end in `+custom.<sha8>`.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.40.0` (it takes a database dump before the migration), the 2.40.0 images, or
  chart 1.40.0. Nothing changes for anyone until a prompt is customized; to let users other than administrators edit
  prompts, grant `ai_prompts_manage` in Manage -> Groups.

---

## [IRIS-NG-v2.39.1] — 2026-12-02

War-room guest access: a lead chooses which Stream topics each guest reads, and whether the guest reads the attached
cases or only the room's own content; a poll belongs to the topic it was started in. **One migration**,
`e6c2a9f4b8d3` (on `d8a3f5c1e7b2`). Only the app image changes; the nginx and database images, the chart's templates
and the guest-portal tunnel agent do not.

### Added
- **What a guest reads, per guest.** In a war room's Members tab a lead sets it with **Access** on the guest's row, or
  in the invitation (**+ Add member** -> Guest):
  - **Stream topics:** *All topics* (the default - what every guest read until now) or *Only these topics*, ticked
    from the room's topics, at least one. For a guest limited to some topics the others do not exist: their messages,
    polls, threads, pins, files, search results and activity lines are left out, and posting, replying, reacting,
    voting, following or archiving there is refused. Nothing about them is emailed to the guest, not even a mention
    or a reply in a thread the guest follows; whoever mentions a guest who does not read the topic is told so under
    the message box ("Not emailed: @handle ..."). A topic created later is not added; a topic the guest starts is
    theirs. A guest without # Main posts to its first topic.
  - **Attached cases:** *Shared, read-only* (the default, as until now) or *Room only (no case content)*: no case
    timeline, case task or linked case note, no Cases tab, no case card or case widget on the Board, no case activity
    in the Stream and no line naming an attached case. The room's own notes (the ICS forms included), tasks,
    timelines, SitReps and summary stay open.

  Members see each guest's access on its row ("topics: 1", "room only"); a guest never sees another guest's. A change
  reaches the guest at their next request.
- **A poll belongs to the topic it was started in:** it shows in that topic's view and is hidden with the topic. A poll
  from before this version has no topic and keeps showing in every topic, to every guest.

### Changed
- A vote on a poll of an archived topic is refused (an archived topic was already read-only for messages and
  reactions).
- A /decision posted in a topic a guest does not read stays in that guest's Decisions register, without its link to
  the message.

### Compatibility
- **Migration `e6c2a9f4b8d3`:** `war_room_guest.topic_scope` (`all` | `listed`, default `all`) and
  `war_room_guest.case_access` (`shared` | `room`, default `shared`) with their CHECKs, the table
  `war_room_guest_topic`, and `war_room_poll.topic` (nullable). Every existing guest keeps what it had; every existing
  poll keeps showing in every topic.
- **API:** new `PUT /api/v2/war-rooms/<id>/guests/<guest_id>/access` `{topic_scope: all | listed, topics: [names],
  case_access: shared | room}` (a lead; a part left out stays as it is; `listed` without a topic, an unknown topic or
  nothing to change is a 400), and `POST .../guests` takes the same three fields. Guests carry `topic_scope`, `topics`
  (null for all) and `case_access` in the members' view of the room, the lead's guest list and the guest's own
  `viewer_guest`, never in another guest's view. `POST .../polls` takes `topic` (`main` when left out) and a poll
  carries it; a member's `?topics=` view of the stream filters polls too. The reply to `POST .../messages` carries
  `not_notified` (the handles of mentioned guests who got no email). For a guest limited to some topics the stream,
  threads, Decisions & Pins, files, the plain message list, the datastore's Stream folder and a decision's
  `chat_message_id` leave the other topics out, and a direct request answers 404 or 400. For a room-only guest the
  cases, timeline, tasks, notes and board routes answer without case content, and the board carries
  `cases_shared: false`.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.39.1` (it takes a database dump before the migration), the 2.39.1 images, or
  chart 1.39.1. Nothing changes for anyone until a lead limits a guest.

---

## [IRIS-NG-v2.39.0] — 2026-12-02

Expanded role-based access control (GitHub issue #196): group permissions of their own for the features added since
the fork, and war-room roles carried by teams and guests. **One migration**, `d8a3f5c1e7b2` (on `b3f7d1a9c5e2`). Only
the app image changes; the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Added
- **Thirteen group permissions** (Manage -> Groups), each for something that was open to every signed-in user or to
  server administrators only. A server administrator still has everything they open, and a `*_write` permission also
  reads.
  - `war_rooms_create` - create a war room, and promote a correlation cluster into one. Without it the War Rooms page
    offers no New button and no Promote.
  - `war_rooms_read_all` - list every war room and read any of them without being a member: the room opens as for an
    observer, and nothing in it can be changed (no message, reaction or vote); a lead adds the user to take part.
  - `mail_rules_read` / `mail_rules_write`, `clustering_rules_read` / `clustering_rules_write`,
    `investigation_flows_read` / `investigation_flows_write` - the Settings page and its rules; with the read
    permission only, the page shows the rules without the buttons that change them. The IMAP / SMTP test stays a
    server administrator's (Server settings).
  - `vulnerabilities_delete` - merge and delete vulnerability catalogue entries (everyone signed in still reads and
    edits the catalogue).
  - `customer_assets_manage` - the Customer Assets registry's delete, CSV import and scan (the page shows Import and
    Scan only with it).
  - `asset_flags_manage` - Settings -> Asset Flags: define, edit, reorder and delete the flags, with how many assets
    carry each.
  - `tutorials_manage` - Settings -> Tutorials. `banners_manage` - Settings -> Banners.

  The Manage IRIS rail shows each page to the people who hold its permission, and the sidebar's Settings entry
  appears with any of them, opening the first of those pages the user can open (it opened Modules, a server
  administrator's page, before).
- **War-room roles for teams.** A lead can give a team a room role - lead, responder or observer - from the Teams
  tab. Its members act with the highest of their own role and the roles of their teams; the members list shows the
  role they act with and the team that gives it ("lead via @ops"). Only a lead changes a team that carries a role - who
  is in it, the team itself, its role - since joining it would raise anyone's role; a team without a role keeps the old
  rule (responders and guests manage it). A team's role never makes anyone a member.
- **War-room roles for guests.** A guest is a responder (as every guest was until now) or an observer, who reads the
  room and posts nothing. The lead chooses at the invitation (Role) and changes it with Make observer / Make
  responder; a team that carries a role can raise a guest to responder, never to lead.

### Compatibility
- **Migration `d8a3f5c1e7b2`:** `war_room_team.role` (nullable) and `war_room_guest.role` (default `responder`) with
  their CHECKs, and `war_rooms_create` added to every existing group. Whoever could create a war room still can; a
  user in no group holds no permission and no longer can; a group created after the update has it only when ticked.
  The built-in Administrators and Analysts groups get it at every start, as they get their other permissions.
- **API:** `POST /api/v2/war-rooms` and `POST /api/v2/war-rooms/promote-cluster` answer 403 without
  `war_rooms_create`. The routes above answer 403 without their permission instead of without server_administrator.
  A war room's members carry `effective_role`, `team_role` and `team_role_from` beside `role`; teams carry `role`;
  guests carry `role` and `effective_role`; the room carries `reads_only` (true for a reader through
  `war_rooms_read_all`, whose `my_role` is `observer`). New: `PUT /api/v2/war-rooms/<id>/teams/<team_id>/role`
  `{role: lead | responder | observer | null}` and `PUT /api/v2/war-rooms/<id>/guests/<guest_id>/role`
  `{role: observer | responder}` (a lead); `POST .../guests` takes `role` (responder when left out; `lead` is a 400). A
  responder or guest changing a team that carries a role gets 400; a reader's change of any kind gets 403.
- Holders of `asset_flags_manage` see each flag's in-use count, until now a server administrator's only.
- The vulnerability-crisis tutorial creates a war room: a user without `war_rooms_create` stops at that step.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.39.0` (it takes a database dump before the migration), the 2.39.0 images, or
  chart 1.39.0. Afterwards, in Manage -> Groups, give the new permissions to the groups that should have them: until
  you do, everything but war-room creation stays with server administrators, as before.
- A permission change reaches someone already signed in at their next sign-in, or when they press Refresh access in
  My settings.

---

## [IRIS-NG-v2.38.1] — 2026-12-02

Two war-room fixes (GitHub issue #208). **No migration** - the database head stays at `b3f7d1a9c5e2`. Only the app
image changes; the nginx and database images, the chart's templates and the guest-portal tunnel agent do not.

### Fixed
- **/decision did not add a decision to the Decisions tab.** `/decision <text>` posted a chat message that reached the
  decision register only when someone promoted it with the Decisions tab's **From chat**. A room member's /decision now
  also adds a pending decision, linked to its message: its first line becomes the title (cut on a word to 256
  characters) and the whole message the rationale when it says more. The message box names the D-number, an open
  Decisions tab shows it without a reload, and the message's chip reads "decision D-n" and opens it. A guest's
  /decision stays a chat message that a member adds with From chat; a poster the register refuses (an administrator who
  is not a member of the room) still posts the message and is told why.
- **The /command list did not complete from the keyboard.** The commands listed under the message box answered a
  mouse click only: Tab left the box and Enter sent the half-typed command. The arrows now move the highlight, Tab
  fills in the highlighted command and a space, and Escape closes the list; Enter still sends what is typed.

### Compatibility
- **API:** `POST /api/v2/war-rooms/<id>/messages` with `kind` `decision` from a room member also creates the decision;
  the reply gains `decision` (`decision_id`, `ref`, `status`), or `decision_note` when the register refused it. Stream
  items of /decision messages gain `decision` (null when the message is not in the register). An integration that
  posted a /decision message and then registered it with `POST .../decisions` and its `chat_message_id` now gets 409
  on that second call: the decision already exists.
- /decision messages posted before the update are not changed; From chat still adds them.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.38.1`, the 2.38.1 images, or chart 1.38.1. No migration and no setting.
- An install on 2.37.3 or earlier also takes 2.38.0's changes (its entry below: the report engine in the source tree -
  compare a report from a template of your own after the update).

---

## [IRIS-NG-v2.38.0] — 2026-12-02

The .docx report engine becomes part of IRIS's source, on python-docx 1.2.0 and docxtpl 0.20.2, and the Helm chart can
set extra environment variables. **No migration** - the database head stays at `b3f7d1a9c5e2`. The app image and the
chart change; the nginx and database images and the guest-portal tunnel agent do not.

### Changed
- **The .docx report engine is part of IRIS's source.** Reports were rendered by a vendored wheel,
  `source/dependencies/docx_generator-0.8.0-py3-none-any.whl`, which pinned its own python-docx, docxtpl and
  mistletoe. Its source is now `source/docx_generator/`, file for file (LGPL-3.0, with the MIT notice of the Sarna code
  two of its modules are adapted from), and `requirements.txt` pins what it needs: python-docx **1.1.2 -> 1.2.0**,
  docxtpl **0.19.0 -> 0.20.2**, docxcompose 2.2.0 and mistletoe 0.7.2 (both unchanged). Reports rendered from the same
  case data are identical, part for part: the bundled investigation and activities templates, two customised templates
  and two templates that embed a sub-document. Case content printed into a report still stays text (2.37.3).
- **A template's sub-document can call `addPicture`.** A sub-document a template merges with `addSubDocument` is
  rendered in a second pass, where `addPicture` could not create its images folder and the whole report failed. The
  folder is now created with its parents, so the picture is added (a fix from docx_generator 0.9.1).
- **An error a template function raises is reported as raised.** A template naming a sub-document that does not exist
  fails with `The path provided is not a correct file`, without the template's file name appended (also from 0.9.1).

### Added
- **Helm chart 1.38.0: extra environment variables.** `irisapp.extraEnv`, `irisworker.extraEnv` and
  `irisaiworker.extraEnv` take Kubernetes `env` entries (a `name` with a `value` or a `valueFrom`), appended after the
  chart's own; empty by default, and the chart renders as before without them. With `certificates.enabled`, the chart
  mounts `charts/certificates/rootCA/irisRootCACert.pem` at `/etc/irisRootCACert.pem`, and `SSL_CERT_FILE` naming it in
  the app's and the worker's lists makes **Test IMAP**, **Test SMTP**, the mail poller and the mail IRIS sends trust a
  mail server whose certificate comes from a private certificate authority (`deploy/kubernetes/README.md`, *Extra
  environment variables*). Tested on kind (Kubernetes 1.37).

### Compatibility
- No route, reply shape or setting changes. Markdown and HTML report templates are not rendered by this engine.
- The engine keeps its package name, `docx_generator`; it is no longer installed into the image's Python environment
  but read from the application folder (`/iriswebapp/docx_generator`).
- Building an image from a copy of the source: `source/dependencies/` no longer holds the docx_generator wheel.
- Dependabot now sees python-docx and docxtpl (minor and patch releases are proposed; majors are held) and holds
  mistletoe.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.38.0`, the 2.38.0 images, or chart 1.38.0. No migration and no setting.
- A report template of your own: generate a report from it after the update and compare it with one from before.
- Kubernetes with a mail server behind a private certificate authority: set `SSL_CERT_FILE` in `irisapp.extraEnv` and
  `irisworker.extraEnv` (above) instead of `kubectl set env`.
- An install on 2.37.2 or earlier also takes 2.37.3's changes (its entry below: a report adds only images stored in its
  own case's datastore - read its *Upgrading* section).

---

## [IRIS-NG-v2.37.3] — 2026-12-02

A security fix for .docx reports. **No migration** - the database head stays at `b3f7d1a9c5e2`. Only the app image
changes; the nginx and database images and the guest-portal tunnel agent do not.

### Fixed
- **Case content was run as template code in a .docx report.** A .docx report is rendered a second time while the
  result still holds anything that looks like a template tag, and that second pass read the case content the first one
  had printed: a `{{ 7*7 }}` in a case field printed 49, a `{{p addSubDocument('<path>') }}` merged a .docx file from
  the server's disk into the report, a `{% for %}` loop ran, and a placeholder such as `{{AI_PROMPT: ...}}` made the
  whole report fail. An alert's description becomes the case description when the alert is escalated, so such text
  could come from an email through a mail rule. Every value a report prints is now text: a zero-width space (U+200B)
  follows the `{` that opens anything looking like a tag (`{{`, `{%`, `{#`, also when Markdown formatting or two
  neighbouring values split it), so the report reads the same, and the template's own tags and sub-documents render as
  before.
- **A report fetched, read or copied the images its Markdown named.** An image in the case's Markdown was fetched by
  the server from any web address, read from any path on the server's disk, or copied from any case's datastore. A
  report now adds an image only when it is stored in the report's own case's datastore (the datastore's link, absolute
  or relative). Any other image - a web address (never fetched), a path on the server, another case's file, a file that
  is missing or is no image - is left out with a one-line note in its place (`[Image not included: ...]`), and the
  report still renders: an image that could not be read used to make the whole report fail.
- **Safe Mode never applied.** The case page's *Generate in Safe Mode* buttons sent a parameter the report routes do not
  read; they send `safe-mode=true` now, and Safe Mode generates the report without images. The report dialog and its
  help text say which images are added.

### Compatibility
- No route, reply shape or setting changes; the report routes read `safe-mode=true` as before.
- Markdown and HTML report templates are rendered once and are unchanged.
- The template functions (`addPicture`, `addSubDocument`, `addHyperlink`) are unchanged and remain the template
  author's; case content can no longer call them.
- Text copied out of a report keeps the zero-width space after the `{` of anything that looked like a tag.

### Upgrading
- A report whose case Markdown shows an image from the web, from a path on the server or from another case's datastore
  now shows a note instead: upload the image to the case's datastore and use its link.
- `scripts/update.sh --ref IRIS-NG-v2.37.3`, the 2.37.3 images, or chart 1.37.3. No migration and no setting. An
  install on 2.37.1 or earlier also takes 2.37.2's changes (its entry below: the IMAP poller checks the mail server's
  certificate - read its *Upgrading* section first).

---

## [IRIS-NG-v2.37.2] — 2026-12-02

A security fix for the mail poller. **No migration** - the database head stays at `b3f7d1a9c5e2`. Only the app image
changes; the nginx and database images and the guest-portal tunnel agent do not.

### Fixed
- **The IMAP mail poller did not verify its server.** The poller and **Test IMAP** (Server settings) connected to the
  IMAP server over SSL without checking its certificate or host name, so the mailbox user name and password went to
  whoever answered on the server's address: a server with an untrusted certificate, one issued for another name or one
  breaking RFC 5280 received the login, and the poller ingested its mail. The certificate and host name are now
  checked against the app image's trust store (and `SSL_CERT_FILE`), as outgoing mail (SMTP) already was, and a refused
  server never receives the password. Test IMAP and the poller's log say why a server was refused (`certificate verify
  failed: ...`).

### Added
- A help icon on the IMAP **SSL** checkbox (Server settings): what is checked, how to trust a certificate authority of
  your own, and what plain IMAP sends.

### Compatibility
- No route, reply shape or setting changes.
- Plain IMAP (SSL off) is unchanged: it has no STARTTLS, so the user name and password travel in clear.

### Upgrading
- **A mail server whose certificate is self-signed, issued by a certificate authority of your own, or issued for
  another name stops being polled** until its certificate is trusted, and Test IMAP shows `certificate verify failed`
  with the reason. Give the server a certificate from a public authority, or trust your authority: mount its
  certificate into the app and worker containers, set `SSL_CERT_FILE` to it for both (the poller runs on the worker)
  and recreate them. To check a server before updating, from the running app container (no output = trusted):
  `docker exec iriswebapp_app python -c "import socket, ssl; h = 'mail.example.org';
  ssl.create_default_context().wrap_socket(socket.create_connection((h, 993)), server_hostname=h)"`.
- `scripts/update.sh --ref IRIS-NG-v2.37.2`, the 2.37.2 images, or chart 1.37.2. No migration and no setting. An
  install on 2.37.0 or earlier also takes 2.37.1's changes (its entry below); on 2.36.x or earlier, read 2.36.0's
  *Compatibility* section first.

---

## [IRIS-NG-v2.37.1] — 2026-12-02

A security fix for server-rendered Markdown, and a dependency of the UI's build. **No migration** - the database head
stays at `b3f7d1a9c5e2`. Only the app image changes; the nginx and database images and the guest-portal tunnel agent
do not.

### Fixed
- **An image in Markdown could carry an HTML attribute.** The server renders Markdown for an alert's description and
  note, a case's description, closing note and executive summary, war-room notes, SitReps, decisions, Board notes and
  the room summary, the IOC correlation drawer's note excerpts and the update banner's release notes, and the pages
  insert it as HTML. Raw HTML was escaped and link targets were checked, but an image's address was written as typed:
  a double quote in it ended the `src` attribute and could start another one, such as an event handler, which ran in
  the browser of whoever opened the page. An alert's description can come from outside IRIS - a mail rule copies an
  email's body into it - and from any API client that creates alerts. The address is now escaped as one attribute
  value. In a browser, an image planted in an alert's description and note and in a case's description ran its
  handler on the alert detail pane and the Overview queue with 2.37.0's renderer, and runs none with 2.37.1's.
- Image addresses holding a non-ASCII letter, a backtick, `|` or `^` are now written percent-encoded, as the browser
  sends them anyway; a `data:` image and an address that is already percent-encoded keep their value. Alt text and
  titles are written as before.

### Added
- `scripts/scan_markdown_images.py` lists stored Markdown whose image address holds a double quote - what the fix
  stops - and the addresses now written percent-encoded. It only reads (its database transaction is read-only). Run it
  inside the app container: `docker exec -w /iriswebapp -e PYTHONPATH=/iriswebapp iriswebapp_app python
  /iriswebapp/scripts/scan_markdown_images.py` (exit status 1 when it finds one).

### Changed
- **ws 8.21.3 → 8.23.0** (Dependabot alert #176), through an npm `overrides` entry: the UI's socket.io-client pulls
  it in through engine.io-client 6.6.8, which still requires `~8.21.0`. ws answered every Ping with an automatic
  Pong, so a peer that flooded Pings while it stopped reading made the other side queue Pongs until memory ran out
  (GHSA-37g9-w4hg-h9qr); 8.23.0 ends such a connection. Nothing IRIS ships contains ws - the UI loads socket.io-client's
  prebuilt browser bundle, which uses the browser's own WebSocket - and the UI's built files are the same as 2.37.0's.

### Compatibility
- No route, reply shape or setting changes. Where a reply carries server-rendered HTML (`description_html`,
  `note_html`, `content_html` and the like), an image's address holding a quote, a non-ASCII letter, a backtick, `|` or
  `^` is now written percent-encoded.

### Upgrading
- Run the scan above, before or after updating, to see whether anything stored holds such an image.
- `scripts/update.sh --ref IRIS-NG-v2.37.1`, the 2.37.1 images, or chart 1.37.1. No migration and no setting. An
  install on 2.36.x or earlier also takes the entries below: read 2.36.0's *Compatibility* section first.

---

## [IRIS-NG-v2.37.0] — 2026-12-01

The user interface is built with Node.js 26 instead of Node.js 24. **No migration** - the database head stays at
`b3f7d1a9c5e2`. Node runs only while the app image is built - no image you run contains it - and the interface it
builds is the same, file for file. Nothing changes for users, administrators or API clients.

### Changed
- **Node.js 26.13.1** (was 24, the floating `node:24-alpine`) builds the user interface in the app image's first
  stage, named by its patch release on a named Alpine (`node:26.13.1-alpine3.24`), so a rebuild gets the same Node.
  Node 26 is the active LTS line (supported until 2029-04-30); Node 24 is in maintenance.
- The interface it builds is byte-identical to IRIS-NG-v2.36.0's: the same 689 files, compared on Node 24.22.3,
  24.23.0 and 26.13.1, and for arm64 on 24.23.0 and 26.13.1. The Python packages, the code and every other file in
  the image are unchanged.
- The end-to-end tests' `@types/node` follows the build to 26 (`e2e/`); the development compose's `new-ui` service
  and the end-to-end CI job (switched off) name Node 26 too.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.37.0`, the 2.37.0 images, or chart 1.37.0. No migration and no setting. A
  build from source - `scripts/update.sh` builds on the host - pulls `node:26.13.1-alpine3.24`. An install on
  2.35.1 or earlier also takes 2.36.0's changes (its entry below): read its *Compatibility* section first.

---

## [IRIS-NG-v2.36.0] — 2026-12-01

IRIS runs on Python 3.14 instead of Python 3.12. **No migration** - the database head stays at `b3f7d1a9c5e2`. Only
the app image changes (the app, the worker and the AI worker); the nginx and database images and the guest-portal
tunnel agent do not. Python 3.13 and later check server certificates more strictly: read *Compatibility* before
updating if IRIS reaches a mail server, MISP, an identity provider or an AI backend through a certificate authority
of your own.

### Changed
- **Python 3.14.10** (was 3.12) in both stages of the app image, each named by its patch release
  (`python:3.14.10-trixie` builds the Python environment, `python:3.14.10-slim-trixie` runs it), so a rebuild gets
  the same interpreter. Every Python package stays at its version.
- A date written without a year in the timeline and alert filters (`Mar 05 10:00:00`, the syslog form) is read as
  before, in the year 1900, whatever the Python version (3.13 and 3.14 warn about such a date, 3.15 refuses it).
  February 29 without a year is still no date.
- The development container (`.devcontainer/`) runs Python 3.14 too, and starts again: it named a compose file that
  is not in the repository, and is now built from its Dockerfile.
- Compared with the same code on Python 3.12: the installed packages, the database migrations (from a 1.4 database
  and from an empty one), the API's replies, the suites, the server-rendered pages, the `.docx` reports and the ICS
  PDFs, the datastore's password zips, the mail IRIS sends and reads, and OpenID Connect sign-in.

### Compatibility
- **Certificates are checked against more of RFC 5280.** A certificate authority without a key usage extension or a
  subject key identifier, one whose basic constraints are not marked critical, and a server certificate without an
  authority key identifier are refused. This applies to outgoing mail (SMTP with TLS or STARTTLS) and to every
  connection IRIS makes with certificate verification on: MISP, OpenID Connect, the AI backends, the CVE lookup and
  the update check. Certificates from public authorities such as Let's Encrypt carry these extensions, and a
  self-signed server certificate (one certificate, no authority) is accepted as before; an authority made by your own
  tools may need new certificates. LDAP sign-in is not affected. Settings → Mail → *Test SMTP* shows Python's reason
  (for example `CA cert does not include key usage extension`); a refused OpenID Connect sign-in is logged as
  `discovery failed: SSLError`.
- For a custom module: Python 3.13 removed old standard-library modules (PEP 594: `cgi`, `cgitb`, `crypt`, `imghdr`,
  `mailcap`, `nntplib`, `pipes`, `telnetlib`, `uu`, `xdrlib`, among others) and `lib2to3`; Python 3.14 removed, among
  others, `ast.Num` / `ast.Str`, `pkgutil.find_loader()` and `urllib.request.URLopener`. A module using them fails to
  load. Python's *What's New* for 3.13 and 3.14 list the rest.
- Settings → Mail → *Test IMAP* shows the mail server's text without the `b'...'` around it.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.36.0`, the 2.36.0 images, or chart 1.36.0. No migration. An install on 2.35.0
  or earlier also takes 2.35.1's changes (its entry below).

---

## [IRIS-NG-v2.35.1] — 2026-12-01

A dependency release for the UI's linter. **No migration** - the database head stays at `b3f7d1a9c5e2`. Only the app
image changes: no Python requirement changes, and the UI's built files are the same as 2.35.0's. The nginx and
database images and the guest-portal tunnel agent do not change.

### Changed
- **cross-spawn 7.0.6 → 7.1.2** (Dependabot alert #175), which the UI's linter, ESLint, uses to start npm and npx. On
  Windows, an argument passed to a batch file such as `npm.cmd` could break out of its quoting and run commands
  (GHSA-ghv9-86vm-4v8m, fixed in 7.1.0), so could one passed to a command that was not a plain name
  (GHSA-w3gc-668g-rf8f, fixed in 7.1.1), and backslashes before a double quote could split an argument
  (GHSA-m6qr-m48x-3xhh). Other platforms were never affected. ESLint calls it only for `--init`, `--mcp`,
  `--inspect-config` and `--env-info`, not for `npm run lint`.
- **ESLint 10.15.0 → 10.16.0** (Dependabot #209), with @eslint/config-array 0.23.7 and brace-expansion 5.1.0, and
  **minimatch 11.0.8 → 11.0.10**, past the 11.0.9 the PR proposed: an options object carrying a `__proto__` key could
  poison minimatch's shared pattern cache for later callers (GHSA-3924-r96c-gp9w); ESLint never passes one. The lint
  findings are the same.
- All four are development dependencies (npm); building the UI does not run the linter.

### Compatibility
- Nothing to change. The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.35.1`, the 2.35.1 images, or chart 1.35.1. No migration. An install on 2.34.x or
  earlier also takes 2.35.0's changes (its entry below).

---

## [IRIS-NG-v2.35.0] — 2026-12-01

jQuery is jQuery 4.1 instead of jQuery 3.8. Pages behave as before. **No migration** - the database head stays at
`b3f7d1a9c5e2`. Only the app image changes; the nginx and database images and the guest-portal tunnel agent do not.

### Changed
- **jQuery 4.1.0** (was 3.8.0), still `js/core/jquery.min.js`. IRIS's calls to the helpers jQuery 4 removed are
  rewritten (`$.trim()`, 19 calls), and the tables whose font size is set from script (the search's, Activities, DIM
  Tasks, and the case's assets, IOC, evidence and task tables) keep their 12 px: jQuery 4 adds `px` to a bare number
  only for sizes, margins, paddings, border widths and offsets.
- The tag fields (cases, notes, IOCs, assets, tasks, vulnerabilities, alert escalation) work as before: the tag
  widget called helpers jQuery 4 removed, sorting its suggestions among them, and is patched for jQuery 4.
- jQuery 4 runs focus events in the browser's order (blur, focusout, focus, focusin); the saves made when a field
  loses focus and the dialogs' focus handling behave as before.
- The tag fields, the blur saves, the pickers in dialogs, the search and the tables' font sizes were compared with
  2.34.1 with the requests each sends, IRIS's pages, their dialogs and those flows were run with jQuery Migrate to
  find any removed helper still called (none), and the earlier libraries' comparisons were run again; screenshots of
  the tag fields and the tables were reviewed side by side.
- No Python requirement changes. npm: `jquery` 4.1.0, and `@types/jquery` 4.0.1 (a development dependency;
  `@types/sizzle` is gone with it).

### Compatibility
- For a custom page, template or module: jQuery 4 removed `$.trim`, `$.isNumeric`, `$.isArray`, `$.parseJSON`,
  `$.type`, `$.isFunction`, `$.isWindow`, `$.camelCase`, `$.nodeName`, `$.now` and `$.unique`, and `.push()`,
  `.sort()` and `.splice()` on a jQuery object - a call throws (`String(x ?? '').trim()`, `Array.isArray()`,
  `JSON.parse()`, `typeof`, `Date.now()`; sort with `$($x.get().sort(...))`).
- `.css(property, number)` adds `px` only to widths and heights (with their min / max), margins, paddings, border
  widths and `top` / `right` / `bottom` / `left`; give any other property its unit (`'12px'`).
- `.attr(name, false)` removes the attribute (jQuery 3 wrote "false"): write the string to keep it.
- Focus handlers run in the browser's order: blur, focusout, focus, focusin (jQuery 3 ran focusout before blur and
  focusin before focus).
- Deprecated in jQuery 4 but present, and still used by IRIS: the event shorthands (`.click(fn)`, `.submit()`, ...),
  `.hover()`, `.bind()` and `$.proxy()`. jQuery's 4.0 upgrade guide lists the rest of its changes.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.35.0`, the 2.35.0 images, or chart 1.35.0. No migration. An install on an
  earlier release also takes the changes of the entries below.

---

## [IRIS-NG-v2.34.1] — 2026-11-30

A dependency release. **No migration** - the database head stays at `b3f7d1a9c5e2`. Only the app image changes; the
nginx and database images and the guest-portal tunnel agent do not.

### Changed
- **pyotp 2.12.1 → 2.12.2**, the library behind MFA's one-time codes. It accepts the account name of
  `provisioning_uri()` as a positional argument again, makes the counter of `HOTP.verify()` keyword-only, and lets
  `parse_uri()` be given the factories it builds its objects with. MFA setup and verification behave as before: the
  address in the setup page's QR code, the codes accepted and the stored secrets refused are the same.

### Compatibility
- For a custom module using pyotp: `HOTP.verify(otp, counter=...)` takes the counter by name only;
  `provisioning_uri()` takes the name positionally again.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.34.1`, the 2.34.1 images, or chart 1.34.1. No migration. An install on 2.33.x or
  earlier also takes 2.34.0's changes (its entry below).

---

## [IRIS-NG-v2.34.0] — 2026-11-30

Bootstrap's stylesheet is Bootstrap 5.3 instead of Bootstrap 4.6, and IRIS's pages use Bootstrap 5's class names.
Pages look and behave as before. **No migration** - the database head stays at `b3f7d1a9c5e2`. Only the app image
changes; the nginx and database images and the guest-portal tunnel agent do not.

### Changed
- **Bootstrap's stylesheet is 5.3.9**, the version of Bootstrap's script since 2.33.0. `css/bootstrap.min.css` keeps
  its name; `css/bootstrap_compat.css`, linked right after it, is rewritten for 5.3 and keeps Bootstrap 4.1.3's look:
  5.3's variables set to 4.x's values, then the rules no variable reaches (the 30 px grid gutter, tables, fields,
  checkboxes, buttons, menus, tooltips, and the dialog, popover and tooltip layers). IRIS's pages, dialogs, menus,
  tooltips and popovers were compared with 2.33.1 element by element, with screenshots of each.
- Templates, scripts and IRIS's stylesheets use Bootstrap 5's class names (`ms-2` for `ml-2`, `float-end`,
  `text-bg-danger` for `badge-danger`, `form-select`, ...); an input group holds its buttons and texts directly (no
  `.input-group-prepend` / `-append`).
- DataTables' Bootstrap integration is its Bootstrap 5 one; tables, their pager and their export buttons look as
  before.
- No Python requirement changes. npm: the stylesheet comes from `bootstrap` 5.3.9 (the `bootstrap4` alias and its
  `popper.js` are gone); `datatables.net-bs5` 3.1.6 and `datatables.net-buttons-bs5` 4.1.4 replace their `-bs4`
  packages.

### Compatibility
- For a custom page, template or module: Bootstrap 4's class names that Bootstrap 5 dropped no longer exist, and no
  aliases bring them back - `ml-*` / `mr-*` / `pl-*` / `pr-*` (now `ms-*` / `me-*` / `ps-*` / `pe-*`), `float-left` /
  `-right` and `text-left` / `-right` (`-start` / `-end`), `badge-<colour>` (`text-bg-<colour>`), `badge-pill`
  (`rounded-pill`), `custom-select` (`form-select`), `custom-control` / `-checkbox` / `-switch` (IRIS's look: a
  `.iris-check` around a `form-check-input` and its `form-check-label`, with `form-switch` for a switch),
  `font-weight-*` (`fw-*`), `text-monospace` (`font-monospace`), `sr-only` (`visually-hidden`), `btn-block`
  (`d-block w-100`), `form-row` (`row gx-2`), `form-inline`, `form-control-file`, `dropdown-menu-right`
  (`dropdown-menu-end`), and the `input-group-prepend` / `-append` wrappers (put the button or text in the
  `.input-group` itself).
- `.fw-bold` is Bootstrap's 700 (IRIS's theme drew it at 600; IRIS's own uses are now `fw-semibold`).
- Kept as IRIS's classes: `.close` (Bootstrap 5's `.btn-close` exists beside it), `.form-group`, and `.placeholder`
  (Bootstrap 5's loading placeholder of that name is undone). A `.form-check-input` keeps the browser's own checkbox;
  Bootstrap 5's gutter classes have no effect (rows keep the 30 px gutter; `gx-2` is IRIS's 10 px form row). Other
  Bootstrap 5 classes IRIS does not use draw as Bootstrap 5.3 draws them.
- A `.nav-link` takes the nav colours, a `<button class="nav-link">` too, even inside a block a page colours with its
  own link rule (Bootstrap 5 colours `.nav-link` itself; Bootstrap 4 left it to the link rules).
- `js/plugin/datatables/dataTables.bootstrap4.min.js` and `css/buttons.bootstrap4.min.css` are gone (a 404): IRIS's
  layouts load `dataTables.bootstrap5.min.js` and `buttons.bootstrap5.min.css`, and DataTables' container class is
  `dt-bootstrap5`.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.34.0`, the 2.34.0 images, or chart 1.34.0. No migration.

---

## [IRIS-NG-v2.33.1] — 2026-11-30

A dependency and code scanning release. **No migration** - the database head stays at `b3f7d1a9c5e2`. Only the app
image changes (three Python packages and six browser files); the nginx and database images and the guest-portal
tunnel agent do not.

### Security
- **The pickers' tooltip and search text no longer look like an HTML filter** (code scanning alerts #57 and #58,
  "Incomplete multi-character sanitization"). `js/iris/picker_compat.js` builds a picker's tooltip, and the text a
  search is matched against, the way bootstrap-select did - with tags removed - and did so with patterns that remove
  each `<...>` once, which is not enough to make HTML safe. Neither text reached the page as markup: the tooltip is the
  control's title and the search text is only compared, so nothing could be injected. Both are now built directly,
  with the same result for every value; pickers show, search and title their options as before.
- **pypdf 7.1.1 → 7.2.0** fixes GHSA-q8xc-gmv4-62h9, GHSA-8228-3pmm-p2wh and GHSA-vxwm-8m4v-3m2w (memory use while
  reading crafted PDFs: indexed colour lookup tables, embedded files, cmaps). IRIS uses pypdf only to fill its own
  bundled FEMA ICS forms, so none of them was reachable; every form exports exactly as before.
- **Svelte 5.59.1 → 5.59.2** fixes GHSA-p965-6jxv-r66x and GHSA-6mgr-mcq2-29qx (spread attributes, and array
  destructuring of array-like values). The sign-in and demo pages use neither, and their scripts are unchanged.

### Fixed
- **Some notes rendered slowly** (Markdown renderer marked 18.2.1 → 18.3.0). Three shapes were parsed in quadratic
  time - many links written next to each other, a long run of characters before an `@`, and lines alternating between
  indented code and quoted indented code: 40 000 adjacent links took about 3 seconds to render, a 50 000-character run
  before an `@` about 4. Each now takes milliseconds.
- **A code block whose closing fence was followed by a tab took the rest of the note with it** (marked 18.3.0): the
  fence now ends the block.

### Changed
- **Markdown rendering** (marked 18.3.0): notes render as before except where a fix applies - HTML entities in an
  image's alt text stay as written, an indented code block after a list item's paragraph stays a code block, and a
  quote line whose text starts with a tab (`>`, a space, then a tab) is a quoted paragraph instead of quoted code.
- **select2 4.1.0 → 4.2.0**, the pickers that link IOCs, evidence and assets in the case dialogs (Add asset /
  Asset #n, Add assets, Add event / Event ID #n) and Add Evidence's Created by: closing a picker no longer scrolls the
  page back to it, and its search fields carry ids. The pickers otherwise behave and look as before.
- **html2canvas-pro 2.6.4 → 2.6.5** (the quick sidebar's Take screenshot of content): a fix for a copied page with an
  empty body, which IRIS's pages do not produce; screenshots come out as before.
- **packaging 26.3 → 26.4**: the update check and the modules' interface check compare versions as before.
- No other requirement changes; the release build also picked up lxml 6.2.1 (from 6.2.0), published hours before it,
  which the `.docx` report libraries require - case reports render the same with either version. 6.2.1 also covers
  more cases of GHSA-59qx-3jjv-x996 (`iterparse()` and `XMLPullParser`, which neither IRIS nor those libraries call).
- The build tools Vite 8.4.0 (rolldown 1.3.4) and `@sveltejs/vite-plugin-svelte` 7.3.2 build the same files;
  `case.summary.js` writes two numbers differently, with the same values.

### Compatibility
- For a custom page using select2: its search fields now have ids, a `templateSelection` may return DOM nodes, and an
  Ajax transport's failure reports its reason. For a custom module using pypdf: 7.2.0 deprecates the `encryption_key`
  argument of `ContentStream.write_to_stream` and `parse_filename_page_ranges`.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.33.1`, the 2.33.1 images, or chart 1.33.1. No migration. An install on 2.32.x or
  earlier also takes 2.33.0's changes (its entry below).

---

## [IRIS-NG-v2.33.0] — 2026-11-29

Bootstrap's script is Bootstrap 5.3 instead of Bootstrap 4.6; its stylesheet stays 4.6.2 for now. Pages look and
behave as before, apart from three of Bootstrap 5.3's own behaviours (below). **No migration** - the database head
stays at `b3f7d1a9c5e2`. Only the app image changes; the nginx and database images and the guest-portal tunnel agent
do not.

### Changed
- **Bootstrap's script is 5.3.9.** Every page loads Bootstrap 5.3.9's bundle (Popper 2 inside) instead of Bootstrap
  4.6.2's script and popper.js 1.16.1, then `js/iris/bootstrap_defaults.js`, which places tooltips, popovers and
  dropdown menus where Bootstrap 4 placed them and keeps the focus in a dialog as Bootstrap 4 did. IRIS's dialogs,
  menus, tabs, collapsible panels, tooltips and popovers were compared with 2.32.0 page by page and step by step,
  with screenshots of each.
- With Bootstrap 5.3: the arrow keys move between the tabs of a tab list, which carries the ARIA tab roles; Escape in
  an open menu inside a dialog closes the menu only (before, it closed the dialog too); closing a dialog opened over
  another no longer lets the page behind them scroll while the lower one is still open.
- No Python requirement changes. npm: `bootstrap` 5.3.9 (with `@popperjs/core` 2.11.8); Bootstrap 4.6.2's stylesheet
  now comes from the npm alias `bootstrap4`; `popper.js` is no longer copied into the build.

### Compatibility
- For a custom page, template or module: `js/core/bootstrap.min.js` and `js/core/popper.min.js` are gone (a 404) and
  `window.Popper` is no longer defined; IRIS's layouts load `js/core/bootstrap.bundle.min.js` and
  `js/iris/bootstrap_defaults.js` in their place.
- Bootstrap 5 reads `data-bs-*` attributes only: a `data-toggle`, `data-target`, `data-dismiss`, `data-backdrop`,
  `data-content`, `data-placement`, `data-trigger`, `data-html` or `data-keyboard` of your own does nothing until it
  is renamed (`data-bs-toggle`, ...).
- `.modal({show: true})` and `.modal()` no longer open a dialog: call `.modal('show')`. An options object passed to a
  Bootstrap plugin configures it only when it creates the instance.
- Bootstrap's jQuery plugins (`$.fn.modal`, `$.fn.tab`, `$.fn.tooltip`, ...) are defined at DOMContentLoaded: a call
  made while the page is still parsing throws `... is not a function`. Bootstrap's own API (`bootstrap.Modal`,
  `bootstrap.Tab`, ...) is there as soon as the bundle has run. `$.fn.tooltip.Constructor.VERSION` reads `5.3.9`.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.33.0`, the 2.33.0 images, or chart 1.33.0. No migration.

---

## [IRIS-NG-v2.32.0] — 2026-11-29

The select pickers are drawn by Tom Select instead of bootstrap-select, ajax-bootstrap-select and bootstrap-multiselect.
They look and behave as before. **No migration** - the database head stays at `b3f7d1a9c5e2`. Only the app image
changes; the nginx and database images and the guest-portal tunnel agent do not.

### Changed
- **The pickers are drawn by Tom Select.** bootstrap-select 1.13.18, ajax-bootstrap-select 1.4.5 and
  bootstrap-multiselect 1.1.1 (a vendored copy) are replaced by Tom Select 2.7.0 behind `js/iris/picker_compat.js`,
  which keeps the three plugins' calls and markup. A picker looks and behaves as before - its menu, search box,
  keys, size and place - compared picker by picker with 2.31.0, the case searches of *Switch case* and *Merge into
  existing case* included.
- No Python requirement changes. npm: `tom-select` 2.7.0 added (Apache-2.0; its dependency `@orchidjs/sifter` held
  at 1.1.0), `bootstrap-select` and `ajax-bootstrap-select` removed.

### Fixed
- After a search in *Switch case* or in an alert's *Merge into existing case* list, a case name containing `<` or
  `>` showed them as `&lt;` and `&gt;`; it shows as written.

### Compatibility
- For a custom page, template or module: `js/plugin/select/bootstrap-select.min.js`,
  `js/plugin/select/ajax-bootstrap-picker.js`, `css/bootstrap-select.min.css`,
  `js/plugin/select/bootstrap-multiselect.min.js` and `css/bootstrap-multiselect.min.css` are gone (a 404). IRIS's
  layouts load `js/plugin/tom-select/tom-select.complete.min.js`, `js/iris/picker_compat.js` and
  `css/picker_compat.css` (bootstrap-select's stylesheet, then a few rules of IRIS's for the control) in their place;
  `css/multiselect_compat.css` is bootstrap-multiselect's stylesheet. `$.fn.selectpicker`, `$.fn.ajaxSelectPicker`
  and `$.fn.multiselect` keep their calls, but only the options and methods IRIS uses were compared, and a picker
  without a search box was not.
- A picker's control is a `<div>` where the plugins drew a `<button>`: a rule or script of your own on
  `.bootstrap-select button.dropdown-toggle` or `button.multiselect` no longer reaches it
  (`.bootstrap-select > .dropdown-toggle` and `.multiselect.dropdown-toggle` do).
  `$.fn.selectpicker.Constructor.VERSION` reads `1.13.18-iris`.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.32.0`, the 2.32.0 images, or chart 1.32.0. No migration.

---

## [IRIS-NG-v2.31.0] — 2026-11-28

IRIS's own toasts: the notices at a corner of the page are drawn by IRIS instead of bootstrap-notify. They look, move
and stay as before, and now wait while the mouse or keyboard focus is on them. **No migration** - the database head
stays at `b3f7d1a9c5e2`. Only the app image changes; the nginx and database images and the guest-portal tunnel agent
do not.

### Changed
- **Toasts are IRIS's own.** bootstrap-notify (a vendored copy of no published version) is replaced by
  `js/iris/toast.js`. A toast looks as before - the 270 px card at the bottom left, green for a success and red for
  an error - stacks and moves as before, and stays as long: 16 s for an error, 7.5 s for a success (compared toast by
  toast with 2.30.0).
- **A toast waits while you read it.** Its countdown stops while the mouse is over it or keyboard focus is inside it,
  and goes on when they leave.
- **Toasts for screen readers.** An error or a warning is announced at once, any other toast politely, each by its
  title and message. The Close button has a name instead of being hidden from assistive technology, and the empty
  link each toast added to the Tab order is gone.
- No Python requirement changes.

### Fixed
- The toast the Processing pipelines dialog (on a case's Summary page, Case actions → Pipelines) shows when a pipeline
  refuses the request inserted the server's message and details as HTML; they are shown as text.
- A message containing `$&` or `$$` is shown as written; bootstrap-notify's template replaced them.
- `notify_error()` given a list shows its items instead of their indexes.

### Compatibility
- For a custom page, template or module: `js/plugin/bootstrap-notify/bootstrap-notify.min.js` is gone (a 404); IRIS's
  layouts load `js/iris/toast.js` in its place, which keeps `$.notify`, `$.notifyDefaults`, `$.notifyClose` and
  `$.notifyCloseExcept`. `$.notify` takes bootstrap-notify's options and closes a toast when the plugin did, but
  shows markup in a title or message as its text; `url`, `target`, an image icon (`icon_type: 'image'`), the progress
  bar and `newest_on_top` are not supported. A toast is no longer `.alert` + `data-notify` markup: a rule of your own
  on `.alert[data-notify]` no longer reaches it.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.31.0`, the 2.31.0 images, or chart 1.31.0. No migration.

---

## [IRIS-NG-v2.30.0] — 2026-11-28

IRIS's own theme: the Atlantis theme's stylesheet and script are cut to what IRIS uses, the sidebar scrolls natively,
and keyboard focus is visible again. Pages look as before. **No migration** - the database head stays at
`b3f7d1a9c5e2`. Only the app image changes; the nginx and database images and the guest-portal tunnel agent do not.

### Changed
- **The theme's stylesheet is IRIS's own.** `css/atlantis.css` (the Atlantis theme, 384 KB) is replaced by
  `css/iris-theme.css` (166 KB): the same rules in the same order, minus the ones that cannot style anything IRIS
  renders - the theme's demo widgets, colour variants and animations IRIS never used, and jquery.scrollbar's styles.
  `css/dark-theme.css` is trimmed the same way. Pages look as they did (compared element by element on 55 pages and
  68 dialogs).
- **The theme's script is IRIS's own.** `js/atlantis.min.js` is replaced by `js/iris/theme.js`, which keeps the
  handlers that act on IRIS's pages: the navigation, top bar and quick sidebar togglers, the minimized sidebar
  opening under the mouse, and the submenu marker.
- **The sidebar scrolls natively.** jquery.scrollbar 0.2.11 is removed. The sidebar's own scrollbar sits where
  jquery.scrollbar's bar sat, in its colours, and on a desktop shows while the mouse is over the sidebar; the
  sidebar keeps its width. The quick sidebar's actions list scrolls natively where a short window limits its height.
- **Keyboard focus is visible.** The theme hid every focus indicator; a control reached with the keyboard (Tab) now
  shows a violet ring. Mouse use looks as before: a text field or a select clicked keeps its own focus border.
- No Python requirement changes.

### Compatibility
- For a custom page, template or module: `css/atlantis.css`, `js/atlantis.min.js` and
  `js/plugin/jquery-scrollbar/jquery.scrollbar.min.js` are gone (a 404) - link `css/iris-theme.css` and
  `js/iris/theme.js` instead; `$.fn.scrollbar` no longer exists; an Atlantis class IRIS itself never used (its
  pricing cards, mail and kanban widgets, colour variants and animate.css effects, for instance) no longer has a
  style.
- The API is unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.30.0`, the 2.30.0 images, or chart 1.30.0. No migration.

---

## [IRIS-NG-v2.29.0] — 2026-11-28

The PostgreSQL driver moves from psycopg2 to psycopg 3. **No migration** - the database head stays at
`b3f7d1a9c5e2`. Only the app image changes; the nginx and database images and the guest-portal tunnel agent do not.

### Changed
- **psycopg2-binary 2.9.13 → psycopg 3.3.9** (`psycopg[binary]`, which installs psycopg-binary 3.3.9), the driver of
  the app, both workers, the database migrations and celery's result backend; the database URLs name
  `postgresql+psycopg`. No other requirement changes.
- **Statements are not prepared on the server**, as with psycopg2: psycopg 3 would prepare one after its fifth run on
  a connection, and IRIS turns that off on every database engine it opens (`prepare_threshold=None`).
- **A value sent as text keeps working against a number or date column.** The case pages' legacy dialogs (Add asset,
  Add IOC, Add task, and the other forms sent field by field) send every id as text, such as `"3"`. psycopg 3 sends a
  query's values with their types, and PostgreSQL does not compare an integer column with text, so on psycopg 3 alone
  these requests would answer with an Internal Server Error. IRIS gives text compared with an integer, numeric or
  date / time column that column's type, and the request validators and the alert filters convert such ids themselves.
- Found and fixed with the move (no effect on psycopg2, where the values were stored correctly): a new case held its
  name, SOC id, customer and state as one-element tuples until it was saved, and a case template's title prefix read
  the title from that tuple; the default server settings of a new install gave the minimum password length as text.

### Compatibility
- The API is unchanged: replies are the same, and an id sent as text is accepted when it is a whole number and
  refused otherwise, as before.
- For a custom module or script using IRIS's database session: `psycopg2` is no longer installed (`import psycopg`);
  a raw SQL query (`text()`) returns `bytea` as `bytes` (it was a `memoryview`) and `inet` as an `ipaddress` address
  (it was a `str`); a text value compared with a **boolean** column is refused (`operator does not exist: boolean =
  character varying`) - pass `True` / `False`.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.29.0`, the 2.29.0 images, or chart 1.29.0. No migration.

---

## [IRIS-NG-v2.28.0] — 2026-11-27

The datastore's password-protected archives are written with AES-256 instead of ZipCrypto. **No migration** - the
database head stays at `b3f7d1a9c5e2`. Only the app image changes; the nginx and database images and the guest-portal
tunnel agent do not.

### Changed
- **pyminizip 0.2.6 → pyzipper 0.4.0**, with pycryptodomex 3.24.2, its AES library. A datastore file marked as an IOC
  (password `infected` when none is given) or given a password is stored, and downloaded, as a zip. pyminizip -
  unmaintained since 2021, published as source only and compiled into every image - wrote it with ZipCrypto; pyzipper
  writes it with AES-256 (WinZip AES). The archive still holds one entry named by the file's SHA-256, with nothing
  compressed. No other requirement changes.
- When writing the archive fails, the upload's temporary copy no longer stays in the app container's temp directory.

### Compatibility
- **A new archive opens in 7-Zip, not in Info-ZIP `unzip`** (`unsupported compression method 99`) nor with Python's
  `zipfile`. By their documentation WinRAR and PeaZip read WinZip AES, and Windows Explorer's built-in zip folders and
  macOS Archive Utility do not. Open files downloaded from the datastore with 7-Zip or another tool that reads WinZip
  AES.
- Archives stored before the update keep ZipCrypto and download and open exactly as before; nothing is re-encrypted.
- The passwords, the download names (`<name>.zip`) and the routes are unchanged.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.28.0`, the 2.28.0 images, or chart 1.28.0. No migration.

---

## [IRIS-NG-v2.27.1] — 2026-11-27

A fix for 2.27.0's OpenID Connect sign-in with the local fallback off. **No migration** - the database head stays at
`b3f7d1a9c5e2` - and no requirement changes. Only the app image changes: the published nginx image is built from
`nginx.conf`, which does not change, and the database image and the guest-portal tunnel agent do not change either.
Nothing changes for an install that signs in with local accounts or LDAP, or with OIDC and the fallback on (the
default).

### Fixed
- **With `IRIS_AUTHENTICATION_LOCAL_FALLBACK=False`, a refused OIDC sign-in no longer redirects in a loop.** Since
  2.27.0 a refused sign-in - the provider answered with an error, an ID token failed a check, a callback was not this
  browser's sign-in, or the provider's discovery document could not be read yet - returns to the sign-in page with a
  message. With the fallback off, `/login` then sent the browser straight back to the provider, round and round until
  the browser gave up, and the message never showed. The sign-in page is now shown once, with the *OIDC Sign In*
  button and the message; the next visit to `/login` goes to the provider as before.
- **With the fallback off, a logout stays logged out.** A logout that does not go through the provider's end-session
  endpoint (a provider without one, or a session from before 2.27.0), and `/logout` without a session, landed on
  `/login` and signed straight back in through a provider that still had a session; this was so before 2.27.0 too.
  The sign-in page is now shown once after it.
- `nginx-newui.conf` (the configuration for the new UI, chosen with `NGINX_CONF_FILE`) passes the app the browser's
  `Host`, `X-Real-IP` and `X-Forwarded-For` on `/api/v2/`, as `nginx.conf` has since 2.27.0.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.27.1`, the 2.27.1 images, or chart 1.27.1. No migration. An install on 2.26.x
  or earlier also takes 2.27.0's changes (its entry below): with OIDC, the provider's discovery document is required.

---

## [IRIS-NG-v2.27.0] — 2026-11-27

OpenID Connect sign-in moves to Authlib (from oic, which is unmaintained), checks every ID token in full, and works
again on a Compose install. **No migration** - the database head stays at `b3f7d1a9c5e2`. The app and nginx images
change; the database image and the guest-portal tunnel agent do not. An install that signs in with local accounts or
LDAP sees no change but the logout fix below.

### Security
- **An OIDC ID token is checked in full:** its signature against the keys the provider publishes, its issuer, its
  audience (it must include `OIDC_CLIENT_ID`), its expiry (two minutes of clock skew allowed) and the nonce of the
  sign-in it answers. Until now an ID token without a signature (`alg: none`) was accepted, and its nonce was not
  compared with the one IRIS sent. IRIS takes the ID token from the provider's token endpoint over TLS, so making use
  of either needed control of that reply.
- **The authorization request carries PKCE** (`S256`): an authorization code can be redeemed only with the verifier
  kept in the session that asked for it.

### Changed
- **oic 1.7.0 → Authlib 1.9.10**, with joserfc 1.8.0, its JOSE library. oic leaves the image with the ten packages
  only it needed: pyjwkest, pycryptodomex, defusedxml, future, pydantic, pydantic-core, pydantic-settings,
  python-dotenv, annotated-types and typing-inspection. No other requirement changes; the release build also picked
  up lxml 6.2.0 (from 6.1.3), published hours before it, which the `.docx` report libraries require - case reports
  render the same with either version.
- **The provider's discovery document is required:** `<OIDC_ISSUER_URL>/.well-known/openid-configuration`, whose
  `issuer` must be `OIDC_ISSUER_URL` (a trailing `/` aside). IRIS reads it at the first sign-in and again at each
  sign-in until it answers, so a provider that is down while IRIS starts no longer stops OIDC sign-in until the next
  restart. While it cannot be read, or names another issuer, the sign-in page says "The identity provider is not
  available. Try again later." `OIDC_AUTH_ENDPOINT` and `OIDC_TOKEN_ENDPOINT` are no longer read, and a warning is
  logged when they are set: without discovery there was no key to check a signed ID token against, so a sign-in
  through them failed. `OIDC_END_SESSION_ENDPOINT` is still read, for a provider whose discovery document names no
  `end_session_endpoint`.
- **A refused OIDC sign-in goes back to the sign-in page with a message** instead of an error page: "The identity
  provider did not sign you in." when the provider answered with an error, "Sign-in with the identity provider
  failed." for a callback that is not this browser's sign-in (replayed, stale or without its state) or an ID token
  that fails a check. The reason is in the app's log.
- **Logout ends the provider's session after a restart too:** the ID token is kept in the session and sent as
  `id_token_hint`. Before, once IRIS had restarted, logout signed out of IRIS only.
- A user created at its first OIDC sign-in gets the email claim (`OIDC_MAPPING_EMAIL`, `email` by default) as its
  email address; it got the login. Users created before keep theirs.

### Fixed
- **OIDC sign-in works again on a Compose install** (broken since IRIS-NG-v2.4.0). nginx passed the app the address
  it reaches the app at as the Host, so a sign-in sent the provider `redirect_uri=https://app:8000/oidc-authorize` - an
  address no browser reaches and no provider has registered - and the app took nginx's address for every client's.
  nginx passes the browser's Host, `X-Real-IP` and `X-Forwarded-For` again. A Helm install runs without this nginx,
  and the guest portal's links were not affected.
- `/logout` without a signed-in session (an expired one) goes to the sign-in page; it answered 500, whatever the
  authentication type.

### Compatibility
- A provider must publish its discovery document at its issuer URL, naming that issuer. Microsoft Entra ID's
  multi-tenant `common` and `organizations` addresses name a template issuer (`{tenantid}`) and are refused: use the
  tenant's own issuer, `https://login.microsoftonline.com/<tenant id>/v2.0`.
- The provider receives `code_challenge` and `code_challenge_method=S256` on the authorization request and
  `code_verifier` on the token request; a provider that refuses PKCE refuses the sign-in.
- Unchanged: the redirect URL `https://<IRIS_SERVER_NAME>/oidc-authorize`, the client's authentication at the token
  endpoint (`client_secret_basic`), the scopes (`OIDC_SCOPES`), the claim mapping and the replies for an inactive
  user or one that may not be created.
- A session signed in through OIDC before the update stays signed in; its logout signs out of IRIS only (it holds no
  ID token).

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.27.0`, the 2.27.0 images, or chart 1.27.0. No migration. `scripts/update.sh`
  rebuilds nginx with the app; with the published images, pull nginx too.
- With OIDC: remove `OIDC_AUTH_ENDPOINT` and `OIDC_TOKEN_ENDPOINT` from `.env` if they are set (they are ignored, with
  a warning in the log), and check that the app container reaches
  `<OIDC_ISSUER_URL>/.well-known/openid-configuration`.

---

## [IRIS-NG-v2.26.1] — 2026-11-27

A fix for 2.26.0: form fields marked invalid or valid look as they did before it. **No migration** - the database
head stays at `b3f7d1a9c5e2`. Only the app image changes (one stylesheet and one script); the nginx and database
images, and the guest-portal tunnel agent, do not change.

### Fixed
- **A field a form marks invalid looks as before 2.26.0: only its border turns red.** When the server rejects a save,
  the fields its reply names are marked invalid; so is My settings → Change password's password field when the
  two passwords differ. Since 2.26.0 (Bootstrap 4.6.2's validation styles) the text in such a field ended 17 to 40 px
  sooner, and a text area showed a red circle in its corner. `css/bootstrap_compat.css` keeps each field's own
  padding and draws no icon - for a field marked valid (`.is-valid`) and inside a `.was-validated` form too.
- A `.custom-select` (IRIS draws one for a custom attribute of type `input_select`) takes the text size around it
  again, as before 2.26.0 (4.6.2 sets 16 px).
- My settings → Change password no longer raises a script error in the browser when the two passwords differ.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.26.1`, the 2.26.1 images, or chart 1.26.1. No migration. An install on 2.25.x
  or earlier also takes 2.26.0's changes (its entry below). Static files are served with `no-cache`, so a browser
  picks up the stylesheet on its next page load.

---

## [IRIS-NG-v2.26.0] — 2026-11-27

Bootstrap's stylesheet moves to 4.6.2, the release its script already came from, installed from npm, and pages look
as before. **No migration.** The app image changes (the page layouts, seven page templates, two stylesheets, a script
comment and the copied stylesheet); the database and nginx images and the guest-portal tunnel agent do not.

### Changed
- **Bootstrap's CSS 4.1.3 → 4.6.2** (`css/bootstrap.min.css`, the same file name), copied from the npm package
  `bootstrap` that `js/core/bootstrap.min.js` already came from (the stylesheet was copied in by hand). A new
  `css/bootstrap_compat.css`, linked right after it wherever it loads, keeps 4.1.3's look: tables take the text colour
  around them (4.6.2 makes table text dark, unreadable on the dark theme), buttons stay on one line, text fields and
  selects stay 38 px high, inline code still breaks inside long words, date and time fields keep their look, and the
  dialogs' slide, header and footer, checkboxes, tabs, dropdown items and list groups are drawn as before.
- What 4.1.3 did not draw, 4.6.2 now does: the loading spinners of *Analyzing cluster with AI* (the correlation page)
  and *Loading cross-case context* (an empty space before), the *Requires a reason* and *Requires a
  decision* switches of Settings → Asset Flags (a grey square before), and Manage → Modules' module and parameter
  dialogs, which now fit the window and scroll inside.
- Buttons and other clickable controls show the hand cursor under the pointer (Bootstrap 4.6's own rule); the help
  icons keep their help cursor, also inside the war room's toolbars, and the alert query bar's chips their text
  cursor. A link-styled button keeps its own text colour while it has the focus (4.1.3 turned it to the link colour).
- The login, MFA and 404 pages load Bootstrap's stylesheet once (they loaded it twice).

### Compatibility
- A template or module of your own that uses Bootstrap's classes gets 4.6.2 with 4.1.3's look kept for what IRIS
  uses; a class IRIS does not use draws as 4.6.2 draws it, and classes new in 4.6 (`spinner-border`, `spinner-grow`,
  `custom-switch`, `modal-dialog-scrollable`, `text-wrap`, ...) now work.
- A rule of your own that sets a cursor on a `<button>` with a single class loses to Bootstrap 4.6's
  `button:not(:disabled)` and `[type="button"]:not(:disabled)` (`cursor: pointer`): write it as
  `button.my-class, [type="button"].my-class`.
- No API change.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.26.0`, the 2.26.0 images, or chart 1.26.0. No migration. Static files are
  served with `no-cache`, so a browser picks up the new stylesheets on its next page load.

---

## [IRIS-NG-v2.25.0] — 2026-11-26

The select widgets, jQuery UI and the PNG export move to current releases installed from npm, and look and behave
as before; a search in the alerts page's *Merge into existing case* dialog no longer opens the *Switch case* dialog
over it. **No migration.** The app image changes (the page layouts, four page templates, three scripts and the copied
libraries); the database and nginx images and the guest-portal tunnel agent do not.

### Changed
- **select2 4.1.0-beta.1 → 4.1.0** (the linked IOCs, assets and evidence of the asset and event dialogs, the evidence
  dialog's *Created by*), **bootstrap-select 1.13.9 → 1.13.18** (the dropdowns of the case switcher, the case and
  asset dialogs and the alerts merge dialog) and **ajax-bootstrap-select 1.4.5**, now installed from npm (they were
  copied in by hand), under the same file names. select2 4.1 changes two things you may notice: a multiple select
  searches in a text area and its box is 1 px shorter, and Tab picks the highlighted option instead of only closing
  the list (its release notes).
- **jQuery UI 1.12.1 → 1.14.2**: only draggable and resizable - moving a dialog by its header, resizing the comments
  panel and the notes list - and the modules they need, joined into `js/plugin/jquery-ui/jquery-ui.js` when the image is
  built. jQuery UI's full build would also replace Bootstrap's tooltips and buttons.
- **html2canvas 1.4.1 → html2canvas-pro 2.6.4** for *Export page as PNG* (the quick sidebar): the image is the same
  size; text can sit a pixel or two higher.
- The socket.io browser client (4.8.4) comes from its own package (the same file), and jQuery (3.8.0) is served as
  `js/core/jquery.min.js`.
- bootstrap-select is loaded once on the case summary, Graph, visual timeline and Manage Cases pages (it was loaded a
  second time there).
- The case switcher's and the alerts merge dialogs' case searches only return the cases to show; the switcher's list
  is no longer rebuilt during a search (with bootstrap-select 1.13.18 that raised an error in the browser on a case
  page).

### Fixed
- **A search for a case in the alerts page's merge dialog** (several alerts selected, *Merge into existing case*)
  opened the *Switch case* dialog over it.
- **Five dropdowns had no button style** - the report template dialog's *Language* and *Report type*, the global task
  dialog's *Assigned to* and *Status*, and *Add asset to graph*: they look like the other dropdowns now.

### Removed
- No longer served (under `/static/assets/`): `js/core/jquery.3.2.1.min.js` (now `js/core/jquery.min.js`),
  `js/plugin/jquery-ui-1.12.1.custom/jquery-ui.min.js` (now `js/plugin/jquery-ui/jquery-ui.js`) and
  `js/plugin/html2canvas/html2canvas.min.js` (now `js/plugin/html2canvas-pro/html2canvas-pro.min.js`). jQuery UI's
  sortable, droppable, selectable and slider, which nothing in IRIS used, are no longer on the page.

### Compatibility
- A template or module of your own that loads one of the removed files gets a 404: load the new name. One that calls
  jQuery UI's `sortable`, `droppable`, `selectable` or `slider` finds them gone: add the module to the list in
  `ui/vite.config.js` (`jqueryUiJoinPlugin`'s `entries`) and rebuild the app image. `html2canvas(...)` works as before.
- select2's options removed in the 4.1 line (`containerCss`, `dropdownCss`, `initSelection`, `query`;
  `containerCssClass` renamed to `selectionCssClass`) went in 4.1.0-beta.0, before the copy IRIS had (4.1.0-beta.1): a
  page of your own that works with 2.24.1 needs no change for them.
- No API change.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.25.0`, the 2.25.0 images, or chart 1.25.0. No migration. Static files are
  served with `no-cache`, so a browser picks up the new scripts on its next page load.

---

## [IRIS-NG-v2.24.1] — 2026-11-26

A code scanning fix in the tables' compatibility layer; no table looks or behaves differently. **No migration** -
the database head stays at `b3f7d1a9c5e2`. Only the app image changes (one browser script); the nginx and database
images, and the guest-portal tunnel agent, do not change.

### Security
- **The tables' column-width measure no longer looks like an HTML filter** (code scanning alert #56, "Incomplete
  multi-character sanitization"). `js/iris/datatables_compat.js` picks the longest cell of each column the way
  DataTables 1.10.16 did, by the length of its display text with tags removed, and built that text with a pattern
  that removes each `<...>` once - not enough to make HTML safe. The text was only measured: the cell that is sized
  is the one DataTables drew, and the text never reached the page, so nothing could be injected. The length is now
  counted directly, the same for every value, and the column widths do not change.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.24.1`, the 2.24.1 images, or chart 1.24.1. No migration. An install on 2.23.x
  or earlier also takes 2.24.0's changes (its entry below), the guest-portal tunnel agent's cloudflared 2026.11.2
  included.

---

## [IRIS-NG-v2.24.0] — 2026-11-26

Every table moves from DataTables 1.10.16 (2017) to DataTables 3.1.6, with its Buttons, Responsive, Select and RowGroup
extensions, and looks and behaves as it did; the Tasks page's status editor no longer needs the CellEdit plug-in. **No
migration.** The app image changes (the page layouts, the templates of the pages with tables, their scripts and
stylesheets); the guest-portal tunnel agent gets a newer cloudflared; the database and nginx images do not change.

### Changed
- **DataTables 1.10.16 → 3.1.6** with its Bootstrap 4 integration, **Buttons 1.6.1 → 4.1.4**, **Responsive 2.2.9 →
  4.1.1**, **Select 1.3.4 → 4.1.1** and **RowGroup 1.1.4 → 2.1.1**, installed from npm (they were copied in by hand). A
  compatibility layer, `js/iris/datatables_compat.js`, keeps every table as it was: the layout, the texts ("Show …
  entries", "Showing 1 to 10 of 57 entries", Previous / Next), the paging, the striped rows, the ordering (a header
  click toggles ascending and descending; DataTables 3 adds a third, unordered, step), the column widths, Responsive's
  details row, RowGroup's group rows, and the copy and CSV output (no footer row, no trailing line break, one header
  row where a table has a filter row). Select's, Responsive's and RowGroup's stylesheets of 1.10.16's time are served
  as `css/datatables_compat.select.css`, `.responsive.css` and `.rowgroup.css`; Buttons uses its Bootstrap 4
  stylesheet, as before.
- **CellEdit 1.0.19 → `js/iris/dt_cell_edit.js`** for the Tasks page's status column, the only place it was used: the
  same list with Confirm and Cancel, built without inline handlers, the statuses written as text.
- **The CSV exports of Activities, DIM Tasks and Search** put a `'` before a value that is not a number and starts with
  `=`, `+`, `-`, `@`, a tab or a carriage return, so a spreadsheet does not run it as a formula (Buttons 4's default).
  The case pages' exports set their own options and are unchanged.
- **Rows with equal values** keep the order they were loaded in when a table is sorted again; 1.10.16 kept the
  previous sort's order between them.
- On the Manage Cases page's legacy table (**Show legacy table**), when a narrow window hides a column, the other
  columns fill the table instead of leaving the hidden column's space empty.
- DataTables' own warning when a list cannot be loaded may read "Invalid JSON response" where it read "Ajax error".
- **cloudflared 2026.11.1 → 2026.11.2** in the guest-portal tunnel agent. cloudflared now reads the protocol version
  at the start of each QUIC tunnel stream in full: when a stream's first bytes arrived apart, the request or response
  it carried could fail to decode. A quick tunnel uses QUIC wherever UDP reaches Cloudflare's edge. cloudflared also
  updates its `golang.org/x/net` and `golang.org/x/crypto` libraries; the findings that update closes are in
  packages the cloudflared binary does not contain. The agent starts, and restarts cloudflared after a crash, as
  before.

### Fixed
- **The users list on the Access tab of a case's information dialog never sorted:** 1.10.16 put its sorting on the
  list's per-column filter row, whose inputs take the click. A click on a column header now sorts it.

### Removed
- No longer served (under `/static/assets/`): `js/plugin/datatables/datatables.min.js` (DataTables 1.10.16 and its
  Bootstrap 4 integration), `buttons.html5.min.js` and `buttons.colVis.min.js` (part of `dataTables.buttons.min.js`
  now), `dataTables.group.min.js` (RowGroup, now `dataTables.rowGroup.min.js`) and `dataTables.cellEdit.js`;
  `css/dataTables.buttons.min.css`, `css/dataTables.select.min.css`, `css/dataTables.responsive.css` and
  `css/dataTables.group.min.css`. `dataTables.buttons.min.js`, `dataTables.responsive.min.js` and
  `dataTables.select.min.js` keep their names; `dataTables.contextualActions.min.js` is unchanged.

### Compatibility
- A template or module of your own that loads one of the removed files gets a 404. Every page layout but the guest
  portal's loads `js/plugin/datatables/dataTables.min.js`, `dataTables.bootstrap4.min.js` and
  `js/iris/datatables_compat.js`; a page that uses an extension loads `dataTables.buttons.min.js` (copy, CSV and
  column visibility included), `dataTables.responsive.min.js`, `dataTables.select.min.js` or
  `dataTables.rowGroup.min.js`, with `css/buttons.bootstrap4.min.css` or the matching `css/datatables_compat.*.css`.
- A table of your own runs on DataTables 3: `.DataTable({...})` and `.dataTable()` work as before, with 1.10.16's
  defaults. The `error` event is now `dt-error` (`on('dt-error.dt', ...)`); for the rest, see DataTables' upgrade
  notes for 2.0 and 3.0. CellEdit's `MakeCellsEditable()` no longer exists.
- No API change.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.24.0`, the 2.24.0 images, or chart 1.24.0. No migration. Static files are
  served with `no-cache`, so a browser picks up the new scripts on its next page load.
- **With the guest portal enabled, `scripts/update.sh` rebuilds the tunnel agent** and so picks up cloudflared
  2026.11.2 (Settings → Guest Portal shows the version it reports). To rebuild the agent alone, from the clone:
  `docker compose -f docker-compose.dev.yml -f docker-compose.portal.yml build --pull tunnel`, then the same with
  `up -d tunnel`. A quick tunnel gets a new hostname whenever it restarts.

---

## [IRIS-NG-v2.23.0] — 2026-11-25

The Process button of the Add Evidence and Edit evidence dialogs hashes the selected file with spark-md5 instead of
CryptoJS, about 2.5 times faster, and fills in a hash only for the file it read: a large file's hash could be saved with
another file's name and size, and a file removed after it was selected was recorded as an empty file. **No
migration.** The app image changes (the Evidence page, its script, the help text); the database and nginx images and
the guest-portal tunnel agent do not.

### Changed
- **CryptoJS 3.1.2 → spark-md5 3.0.2** for the MD5 the Process button computes in the browser (the file is still not
  uploaded). The file is read in 4 MiB pieces; a 600 MiB file hashes in about 6.5 s instead of 16 s, a 4 GiB file in
  about 46 s instead of 110 s (measured in Chrome).
- The Process button's help text says what **Could not read the file** means.

### Fixed
- **A hash saved with another file's name and size.** The dialog took the name and size when the hash finished, from
  whichever file was selected then: selecting another file while a large one was hashing, with or without pressing
  Process again, filled in the first file's hash with the second file's name and size; pressing Process twice ran two
  hashes, the slower one winning; and a hash still running when the dialog was closed filled in the next dialog
  opened. A hash now fills in the hash, name and size of the file it read, and only while it is the latest one:
  pressing Process again, selecting another file or closing the dialog stops it, and it fills in nothing.
- **A file removed after it was selected was recorded as an empty file**, with size 0 and the empty file's MD5
  (`d41d8cd98f00b204e9800998ecf8427e`), and no error: the browser reports a vanished file as 0 bytes. A file removed
  or changed between selecting it and Process now shows **Could not read the file** on the button and fills in
  nothing; select it again. A changed file failed before too, but only in the browser console.
- An empty file's progress read "Processing NaN%".

### Removed
- `js/core/crypto.core.js` and `js/core/crypto.md5.js` (CryptoJS 3.1.2) are no longer served (under
  `/static/assets/`). The Evidence page loads `js/plugin/spark-md5/spark-md5.min.js` instead.

### Compatibility
- A template or module of your own that loads `crypto.core.js` or `crypto.md5.js` gets a 404, and `CryptoJS` is no
  longer defined on the Evidence page (since 2.20.0 it was defined there only). The page's `getMD5(blob[, progress])`
  works as before and resolves with the same lower-case hex.
- No API change; an evidence record's hash is the same MD5 as before.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.23.0`, the 2.23.0 images, or chart 1.23.0. No migration. Static files are
  served with `no-cache`, so a browser picks up the new script on its next page load.

---

## [IRIS-NG-v2.22.0] — 2026-11-25

Every confirmation, alert and "please wait" dialog moves from sweetalert 2.1.2 (unmaintained since 2018) to sweetalert2
11.26.26, and looks and behaves as it did; 22 confirmations now name their action on the button, and the "please wait"
dialogs and three notes prompts no longer close on a click outside. **No migration.** The app image changes (the five
page layouts, the dialog scripts and stylesheets); the database and nginx images and the guest-portal tunnel agent do
not.

### Changed
- **sweetalert 2.1.2 → sweetalert2 11.26.26** for every dialog on every page, the guest portal, the sign-in pages and
  the error pages included. A compatibility layer, `js/iris/swal_compat.js`, keeps `swal()` as it was: the same
  arguments and errors, the buttons in the same order, the same value from each button, from Escape, a click outside,
  the timer and `swal.close()`, the same focus. The dialogs keep their look and motion (`css/swal_compat.css`: the
  colours, sizes and spacing; the pop-in, the fades); titles, text and button labels are shown as text, as before. The
  icons are sweetalert2's.
- **Confirmations name their action:** the confirm button reads "Yes, delete it!", "Yes, delete them", "Yes, close
  it!", "Yes, remove it!", "Yes, remove them!" or "Go for it" where it read OK - on deleting a case object type
  (Case Objects), a user, a group, a customer, a report template, a case template, a datastore file or folder, selected
  timeline events or a case; on closing a case; on removing a module, a group member or case access; and on renewing an
  API key. These labels were in the calls all along; 2.1.2 ignored them. The destructive button stays red.
- **No longer closed by a click outside:** the "please wait" dialogs (alerts being updated or deleted, a datastore
  upload, custom attributes being updated, case templates being added or updated, access being updated) and the notes
  page's conflict, folder rename and folder delete prompts - the calls asked for this, and 2.1.2 ignored it. Escape
  closes what it closed before.

### Removed
- `js/plugin/sweetalert/sweetalert.min.js` is no longer served (under `/static/assets/`). The pages load
  `js/plugin/sweetalert2/sweetalert2.min.js`, `css/sweetalert2.min.css`, `js/iris/swal_compat.js` and
  `css/swal_compat.css` instead.

### Compatibility
- A template or module of your own that calls `swal()` keeps working (new code may call `Swal.fire()`); one that
  loads `js/plugin/sweetalert/sweetalert.min.js` itself gets a 404 (`swal` is already on the page). Its dialogs keep
  2.1.2's class names (`.swal-modal`, `.swal-title`, `.swal-text`, `.swal-footer`, `.swal-button`,
  `.swal-button--confirm` / `--cancel` / `--danger`, `.swal-content__input`), but not `.swal-overlay` (the backdrop is
  sweetalert2's `.swal2-container`) or 2.1.2's icon classes. A dialog shows at most three buttons (2.1.2 had no limit;
  the first and the last two show, with a console warning), and a call's `confirmButtonText`, `cancelButtonText` and
  `allowOutsideClick` now apply.
- No API change.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.22.0`, the 2.22.0 images, or chart 1.22.0. No migration. The app serves static
  files with `Cache-Control: no-cache`, so a browser picks up the new dialogs on its next page load.

---

## [IRIS-NG-v2.21.0] — 2026-11-25

The case graph, the alert graph and the visual timeline move from vis 4.21 (unmaintained, its npm package deprecated)
to vis-network 10.1.5 and vis-timeline 8.5.6, and look as they did; graph tooltips are plain text again, and the
Content-Security-Policy no longer allows `'unsafe-eval'`. **No migration.** The app image changes (three page
templates, three Python files, the two vis scripts, 10 static files fewer) and so does the nginx image (its policy);
the database image and the guest-portal tunnel agent do not.

### Changed
- **vis 4.21 → vis-network 10.1.5 + vis-timeline 8.5.6** on a case's Graph tab, an alert's Graph tab (its
  relationships) and the visual timeline (the case Timeline's **Visualize**, **Visualize by asset** and **Visualize by
  category**). The pages load the two libraries' standalone builds under the names they loaded before,
  `js/plugin/vis/vis-network.min.js` and `js/plugin/vis/vis.graph.js`; these builds carry their own styles, the alert
  graph's navigation-button images and, for the timeline, its own moment (2.30.1). Tooltips, labels, icons, colours,
  the timeline's items, groups, axis and time window are drawn as before; a graph's layout (where each node settles)
  can differ, as it is worked out by a newer version of the same physics.
- **Graph tooltips are plain text.** vis-network 10 shows a node's or a link's tooltip as text, where vis 4.21 read it
  as HTML, so the case graph and the alert graph now send each tooltip as the stored text, line breaks as `\n` - the
  form they had before IRIS-NG-v2.16.2, which escaped them for vis 4.21. A vulnerability node's tooltip lines are
  separated by `\n`. The visual timeline is unchanged: vis-timeline 8 still reads an item's text and tooltip and a
  group's label as HTML (after its own XSS filter), and IRIS still escapes them.
- **The alert graph's icon nodes** no longer set `icon.weight` (`"bold"`): vis 4.21 ignored it, vis-network 10 would
  draw the icons bold.
- **Content-Security-Policy:** `script-src` no longer allows `'unsafe-eval'`, so the browser refuses `eval` and
  `new Function` on every page. Nothing IRIS serves needs them: the only such call any page made was a fallback in
  vis 4.21, inside a `try`.

### Removed
- **Static paths no longer served** (under `/static/assets/`): `css/vis.min.css` and `css/vis.graph.css` (vis 4.21's
  stylesheets), the seven navigation images in `css/img/network/` (`upArrow.png`, `downArrow.png`, `leftArrow.png`,
  `rightArrow.png`, `plus.png`, `minus.png`, `zoomExtends.png`), and `js/core/moments.min.js` - the visual timeline
  was the last page that loaded it, for vis 4.21.
- The UI build drops the `vis` and `moment` packages and adds `vis-network` and `vis-timeline` (npm also records the
  peer packages they name - moment among them - none of which is served).

### Compatibility
- **API change:** in `GET /case/graph/getdata` and `GET /alerts/similarities/<alert_id>`, a node's or a link's
  `title` is the stored text with `\n` line breaks instead of escaped HTML with `<br>`, and an alert graph's icon
  object has no `weight`. The visual timeline's `GET /case/timeline/visualize/data/by-asset` and `/by-category` are
  unchanged.
- A template or module of your own that loads one of the paths above gets a 404, and `window.moment` is no longer
  defined on any page (on the visual timeline, vis-timeline's own is `vis.moment`). One that draws with `vis` gets the
  new libraries: vis-network shows a string tooltip as text (pass an element for markup) and honours `icon.weight`;
  vis-timeline uses its bundled moment rather than the page's. Code that calls `eval` or `new Function` is refused by
  the browser.
- The Kubernetes chart runs no nginx and sets no Content-Security-Policy, so the policy change does not reach it.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.21.0`, the 2.21.0 images, or chart 1.21.0. No migration. `update.sh` rebuilds
  the nginx image with the app; with the published images, a deployment that sets `NGINX_IMAGE_TAG` moves it to
  `IRIS-NG-v2.21.0` too. The app serves static files with `Cache-Control: no-cache`, so a browser picks up the changed
  pages on its next load.

---

## [IRIS-NG-v2.20.0] — 2026-11-24

Static files and script loads nothing used are gone - webfontloader and the vendored `flask_dropzone` module with them -
and the alert graph gets two fixes. **No migration.** The app image changes (page templates, `alerts.js`, the static
files it serves: 46 fewer, 4.45 MiB); the nginx and database images and the guest-portal tunnel agent do not.

### Removed
- **Script loads nothing called:** webfontloader and its `WebFont.load()` on every page (`fonts.css` is linked in each
  page's head, so this is one render-blocking script fewer; two of the font families it waited for were declared
  nowhere), TimelineJS3 on the case timeline, the bootstrap datepicker on the files page (and its stylesheet on the two
  timeline pages), SortableJS on the assets and notes pages, DataTables' print-button plugin (no table has a print
  button), the full vis bundle on Alerts and the case graph (the network build loaded after it was the one in use, and
  stays), and moment on the files page (it stays on the visual timeline, which uses it).
- **CryptoJS** now loads only on the files page, where evidence hashing uses it, instead of on every page.
- **Static paths no longer served** (under `/static/assets/`): `js/plugin/webfont/webfont.min.js`, `js/timeline.js`,
  `css/timeline.css` and `css/icons/tl-icons.*`, `js/core/bootstrap-datetimepicker.min.js`,
  `css/bootstrap-datetime.css`, `js/plugin/sortable/sortable.js`, `js/plugin/bootstrap-slider/bootstrap-slider.min.js`,
  `css/bootstrap-slider.min.css`, `js/plugin/vis/vis.min.js` (`vis-network.min.js` and `vis.graph.js` stay),
  `js/plugin/dropzone/dropzone.min.js` (`dropzone.js`, the same file, stays), `js/plugin/datatables/` -
  `buttons.print.min.js`, `dataTables.dateTime.min.js`, `dataTables.searchBuilder.js`,
  `dataTables.searchBuilder.bs4.js`, `pdfmake.min.js` and `pdfmake.vfs.fonts.min.js` - with
  `css/dataTables.searchBuilder.css`,
  `js/plugin/jquery.sparkline/jquery.sparkline.min.js`, `js/plugin/tagsinput/bootstrap-tagsinput.js` and
  `typeahead.bundle.js` (`suggesttag.js` stays) with `css/bootstrap-tagsinput.css`, `css/atlantis.min.css`
  (`atlantis.css`, the one the pages load, stays), `css/fa.css`, `css/latos.css`, `css/tags.css`,
  `css/bootstrap-select.css.map`, `fonts/flaticon/flaticon.css`, `flaticon.html` and `_flaticon.scss` (the Flaticon
  font stays), the Lato italic and Thin fonts (`fonts.css` uses Light, Regular, Bold and Black), `fonts/summernote/`,
  and `img/iris_logo-black.png`, `logo-alone-2.png`, `logo-alone-2-black.png`, `logo-alone-2-blue.png` and
  `logo-white-2.png`.
- **`flask_dropzone`**, a vendored module no page used (its loaders were never called, and its blueprint has no static
  folder to serve them from), with its two settings `DROPZONE_MAX_FILE_SIZE` and `DROPZONE_TIMEOUT`. The pipelines
  upload form keeps Dropzone itself (`dropzone.js`).
- The UI build drops the `bootstrap-slider`, `sortablejs` and `webfontloader` packages; no other package moves.

### Fixed
- **The alert graph's navigation buttons** (arrows, zoom, fit) show their icons: the seven images they use were never
  served, and each answered 404.
- **The alert graph's icons** (alerts, IOCs, cases) are drawn once their icon font has loaded. Before, the first icon
  was drawn while the font was still loading, and came out right only when the font file was already cached.

### Compatibility
- A template or module of your own that loads one of the paths above gets a 404, and `window.WebFont`, `window.TL`,
  `window.Sortable`, the bootstrap datepicker's `$.fn.datepicker` and DataTables' `print` button type are no longer
  defined; `CryptoJS` is defined on the files page only. The `wf-*` classes webfontloader set on `<html>` are
  gone.
- No route or reply changes.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.20.0`, the 2.20.0 images, or chart 1.20.0. No migration. The app serves static
  files with `Cache-Control: no-cache`, so a browser picks up the changed pages on its next load.

---

## [IRIS-NG-v2.19.0] — 2026-11-24

The charts move to Chart.js 4.6.2 (from 2.9.4, whose line has had no release since 2020) and look as they did. **No
migration.** The app image changes - four page templates, two chart scripts updated, one added and one removed; the
nginx and database images and the guest-portal tunnel agent do not.

### Changed
- **Chart.js 2.9.4 → 4.6.2** on Metrics, Inventory and the custom dashboards (their view and their editor). Chart.js 4
  changed most of its defaults, so a new script, `chart_defaults.js`, loaded right after `charts.js`, puts back what
  2.9.4 did by default: the axis layout (slanted labels included), the darker grid line at zero, numbers without a
  thousands separator in tooltips and axis labels, doughnut and pie tooltips without a title, a hover that highlights
  every bar or point at that position, and the legend box of a line drawn without fill in its line colour. Each chart
  was compared with 2.9.4 on the same data - what it draws, its legend, axes and plot area, and the tooltip a hover
  shows - and they match; bar borders and the edges of doughnut slices differ by up to one pixel (Chart.js 4 draws a
  bar's border inside the bar).
- The UI build gains one package, `@kurkle/color` (Chart.js 4's colour library; the pages load Chart.js's own bundle,
  which includes it), and loses Chart.js 2's `chartjs-color` packages.

### Removed
- `/static/assets/js/core/Chart.PieceLabel.min.js`, a Chart.js 2 plugin no chart used. Chart.js 4 has no
  `Chart.pluginService`, so it would fail as soon as it loaded.

### Compatibility
- `/static/assets/js/core/charts.js` keeps its name and is now Chart.js 4; it still sets `window.Chart`. A template or
  module of your own that draws with it needs Chart.js 4's options: `scales.x` / `scales.y` instead of `xAxes` /
  `yAxes`, `plugins.legend` and `plugins.tooltip` instead of `legend` and `tooltips`, `cutout` instead of
  `cutoutPercentage`, and `type: 'bar'` with `indexAxis: 'y'` instead of `horizontalBar` - Chart.js's 3.x and 4.x
  migration guides list the rest.
- No route or reply changes.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.19.0`, the 2.19.0 images, or chart 1.19.0. No migration. The app serves static
  files with `Cache-Control: no-cache`, so a browser loads the new chart scripts on its next page load.

---

## [IRIS-NG-v2.18.0] — 2026-11-24

The background task library moves to celery 5.7 (from 5.6). **No migration of IRIS's own**: celery adds two empty
columns to its own results table at the first start (see Upgrading). The app image changes; the nginx and database
images and the guest-portal tunnel agent do not.

### Security
- **Stored task results are never unpickled.** Until now every task result was stored as a pickle, and opening a
  task's details in DIM Tasks unpickled it in the web process; celery 5.7 still unpickles any stored result that looks
  like one. IRIS's result backend no longer does, so write access to the results database no longer leads to code
  running in the web process.

### Changed
- **celery 5.6.3 → 5.7.0.** Since 5.7 celery stores each task's result as JSON. Module hooks, import pipelines, AI
  jobs and the update check return an IRIS status that JSON could not encode - on celery 5.7 alone each of them would
  have been recorded as failed although it ran. IRIS now stores that status as JSON: its code, message and logs, and
  the data a module hands back only when it is plain JSON (modules return the records they were given, and nothing
  reads them back). DIM Tasks shows the module's verdict and logs as before.
- **Unpinned package in the released image:** babel 2.18.0 → 2.19.0, published hours before this release and resolved
  by its build (no requirement of IRIS names it; docxcompose, the `.docx` report library, requires it). docxcompose
  formats the date of a Word document-property field with it, which IRIS's reports never update; the bundled report
  templates render identically with either version.

### Compatibility
- **DIM Tasks, for tasks that ran before the update:** their stored result is a pickle IRIS no longer opens. The task
  list still shows their state; their details say the task ran before IRIS-NG-v2.18.0 instead of showing the module's
  verdict and logs. celery's clean-up removes results more than a day old every day at 04:00 UTC, so these are gone
  within two days.
- No route or reply changes.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.18.0`, the 2.18.0 images, or chart 1.18.0. Take a database dump first as usual
  (`scripts/update.sh` does).
- At its first start celery 5.7 adds the columns `children` and `stamps` to its table `celery_taskmeta` (database
  `iris_tasks`). As the app and both workers start together, a process may log `Failed to add missing column ...
  already exists` for a column another one added first; that is harmless and happens only at that first start.
- **Rolling back to 2.17.x** afterwards: the workers keep working and the DIM Tasks list still loads, but opening the
  details of a task that ran on 2.18.0 shows an error until the daily clean-up has removed those results.

---

## [IRIS-NG-v2.17.1] — 2026-11-24

A dependency release. **No migration.** The app image changes (SQLAlchemy, and of the built browser files the bundled
jQuery, the Markdown renderer and the sign-in page's script); the guest-portal tunnel agent gets a newer cloudflared;
the nginx and database images do not change.

### Fixed
- **A guest-portal quick tunnel could not connect where UDP to Cloudflare's edge is dropped** (cloudflared 2026.11.0 →
  2026.11.1 in the guest-portal tunnel agent). Since 2.16.0 the agent's cloudflared used QUIC only for a quick tunnel,
  so on such a network the portal stayed unreachable; it now falls back to HTTP/2 over TCP after about two and a half
  minutes. cloudflared also updates its OpenTelemetry library and reconnects when the account's region changes. The
  agent starts, and restarts cloudflared after a crash, as before.
- **Notes with a long run of `**` rendered slowly** (Markdown renderer marked 18.2.0 → 18.2.1). A run of emphasis
  delimiters was matched in quadratic time: 10 000 of them kept the browser busy for about 2 seconds; it now takes
  milliseconds.

### Changed
- **Markdown rendering** (marked 18.2.1) fixes fifteen parsing corner cases. Notes render as before except where a fix
  applies: trailing blank lines in a fenced code block are kept, backslashes in a code span inside link text are kept, a
  tab in a code block inside a quote is kept, and a link whose `<...>` destination holds an unescaped `<` or `>` is no
  longer a link (its text still goes through the HTML filter).
- **jQuery 3.7.1 → 3.8.0**, the copy every page loads: a selector with a long crafted identifier no longer takes
  excessive time to match, `.html()` runs a script that removes itself, `jQuery.cleanData` no longer skips elements,
  and `<col>` dimensions are read correctly. 3.8.0 deprecates `push`, `sort`, `splice` and `jQuery.expr[":"]`, which
  IRIS's own code does not use.
- **SQLAlchemy 2.1.8 → 2.1.9**: fixes for relationships to an aliased class over a correlated LATERAL subquery, for
  flushing mapped dataclasses with certain column defaults, and for SQL Server primary-key reflection. IRIS uses none of
  these, and its replies are unchanged.
- **Svelte 5.57.3 → 5.59.1** rebuilds the sign-in and demo pages' scripts (runtime fixes); sign-in works as before.

### Upgrading
- `scripts/update.sh --ref IRIS-NG-v2.17.1`, the 2.17.1 images, or chart 1.17.1; nothing else changes. **With the
  guest portal enabled, `scripts/update.sh` rebuilds the tunnel agent** and so picks up cloudflared 2026.11.1 (Settings →
  Guest Portal shows the version it reports). To rebuild the agent alone, from the clone: `docker compose -f
  docker-compose.dev.yml -f docker-compose.portal.yml build --pull tunnel`, then the same with `up -d tunnel`. A quick
  tunnel gets a new hostname whenever it restarts.

---

## [IRIS-NG-v2.17.0] — 2026-11-24

The schema layer moves to marshmallow 4 (marshmallow 3 is end of life), with flask-marshmallow 1.5 and
marshmallow-sqlalchemy 1.6. **No migration.** The app image changes; the nginx and database images and the
guest-portal tunnel agent do not.

### Changed
- **marshmallow 3.26.2 → 4.4.0, flask-marshmallow 1.4.0 → 1.5.0, marshmallow-sqlalchemy 1.5.0 → 1.6.0.** No other
  package moves. Replies and refusals are unchanged: a contract probe compared every IRIS schema (53) between the two -
  real records dumped, each field's output and parsing over inputs of its type, whole-request refusals - and the full
  test suite answered the same.
- **Kept as it was:** IRIS's schemas keep the placeholder database session they have always had. flask-marshmallow 1.5
  hands auto schemas the real session, and with it a create request naming an existing record's id would load that
  record and overwrite it; with the placeholder such a request still fails before any record is read. Boolean and
  date-time fields write their values as before (marshmallow 4 would pass a non-boolean value through a Boolean field
  and fail on a plain date in a date-time field).

### Compatibility
- **More date input is accepted.** marshmallow 4 reads dates with Python's own parser. A date-time field - an alert's
  times, an evidence's acquisition, start and end dates, a task's or a note's dates, among 33 - now takes a date alone
  (`2026-11-24`, read as midnight), a date and an hour (`2026-11-24T10`), the basic format (`20261124T100000`) and an
  ISO week date (`2026-W48-2`); a case's open and close dates take `20261124` and `2026-W48-2`. Each was refused before
  with "Not a valid datetime." / "Not a valid date.". Input accepted before is read as before, and a timeline event's
  date (`event_date`, `event_date_wtz`), which has a format of its own, is unchanged.
- No route or reply changes otherwise. Chart 1.17.0.

---

## [IRIS-NG-v2.16.10] — 2026-11-24

A security release: in war rooms, custom dashboards, asset flags and tutorials, a reply carries only what its caller
may see and a request changes only what its caller may change. **No migration.** The app image changes; the nginx and
database images and the guest-portal tunnel agent do not.

### Security
- **The war-room Scope's staging push told a responder whether a case they cannot open holds an IOC or asset.**
  `POST /api/v2/war-rooms/<id>/scope/staging/<sid>/push` removed the staged row, and answered `removed: true`, once
  every target case held the item, whether or not the caller could open those cases. Presence is now asked only of
  cases the caller can read: a row with a target they cannot read stays, for a member who can push it there.
- **Custom dashboards drew alerts for a user without the alerts-read permission.** A widget over the alerts source
  showed alert rows and counts in the viewer's customers to any user. It now shows *Needs the alerts-read
  permission.* (the other widgets still draw), and the editor no longer offers the alerts source to that user.
- **A guest's war-room Board showed each attached case's customer, owner and task counts**, which the guest view of
  the Cases tab never shows. A guest's case cards no longer carry them; the room's own tasks stay in the figures.
- **A deleted Stream message could still be read.** Deleting hides a message and keeps it for the record, but
  `GET /api/v2/war-rooms/<id>/messages` still returned it to every member and guest, a file that only deleted
  messages carried was still served, a deleted `/decision` message was still offered for the register and promoted,
  and the AI room summary and SitRep drafts still read it. None of them do now. An activity line quoting a deleted
  message (a pin) shows *Pinned a message* without the message's first words, and a search no longer matches it; the
  stored rows are left as they are.
- **Asset-flag in-use counts counted every case**, those the caller cannot open included. `GET
  /api/v2/manage/asset-flags?counts=true` gives them to administrators only, whose Settings page shows them.
- **The tutorial clean-up deleted a case for a user without the `standard_user` permission** the case delete routes
  require; it now requires it too.
- Each is in every release since its feature: the Scope, the Board, the Stream and asset flags since 2.10.0, custom
  dashboards since 2.11.0, tutorials since 2.13.0.

### Fixed
- An archived Stream topic refuses reactions and thread renames, as it refused new messages and edits; deleting a
  message there is still allowed.
- The Stream's *Show in activity* links (`#activity-...` in a message) are made from the message's text only: before,
  `#activity-...` inside a resource chip's text got a link built inside the chip's link.

### Hardening
- The links of the help tips, the tutorial runner's *Take me there* link and the asset-type icons of the Case Objects
  page accept a path only when the browser resolves it to this site: `/`, then a tab or a line break, then `/host`
  passed the old check and led to another site. Each value comes from IRIS-NG's own glossary or from what an
  administrator sets (a tutorial, an asset type's icon).

### Compatibility
- `GET /api/v2/war-rooms/<id>/messages` leaves out deleted messages.
- `GET /api/v2/war-rooms/<id>/files/<file_id>`: a file that only deleted messages carry answers `404`, and a message
  posted or edited with it answers `400` *An attachment is not a file of this room*. A file no message carries yet (an
  upload waiting to be sent) is unchanged.
- `GET /api/v2/war-rooms/<id>/decisions/chat-candidates` leaves out deleted messages; `POST
  /api/v2/war-rooms/<id>/decisions` naming a deleted one as `chat_message_id` answers `400`.
- `GET /api/v2/war-rooms/<id>/stream`: an activity line quoting a deleted message has *Pinned a message* or *Unpinned
  a message* as its `content`, and a search leaves it out.
- `POST /api/v2/war-rooms/<id>/messages/<message_id>/reactions` and `PUT
  /api/v2/war-rooms/<id>/messages/<message_id>/thread-title` in an archived topic answer `400` *Topic #... is archived -
  it is read-only*.
- `POST /api/v2/war-rooms/<id>/scope/staging/<sid>/push`: `removed` is `false`, and the row stays, while a target
  case is one the caller cannot read.
- `GET /api/v2/war-rooms/<id>/board` for a guest: each case card's `customer_name`, `owner_name`, `tasks_open` and
  `tasks_in_progress` are `null`.
- `GET /api/v2/manage/asset-flags?counts=true`: a non-administrator's rows carry no `in_use_count`.
- `GET /api/v2/custom-dashboards/<key>/data` and `POST /api/v2/custom-dashboards/preview`: for a user without
  alerts-read an alerts widget answers `ok: false` with the error *Needs the alerts-read permission.*; `GET
  /api/v2/custom-dashboards/schema` gains `unavailable_sources` (`["alerts"]` for that user, else `[]`).
- `POST /api/v2/tutorials/run/cleanup` refuses a case for a user without `standard_user` (*You cannot delete case
  #N.*).
- No other route or reply changes. Chart 1.16.10.

---

## [IRIS-NG-v2.16.9] — 2026-11-24

A security release: an alert request sets only the alert's own fields, in customers the caller can access, and the
alert list's custom conditions answer nothing about cases or users the caller cannot see. **No migration.** The app
image changes; the nginx and database images and the guest-portal tunnel agent do not.

### Security
- **A user with `alerts_write` could move an alert into a customer they cannot access.** `POST /alerts/update/<id>`
  and `POST /alerts/batch/update` checked the alert's current customer, then took `alert_customer_id` from the request.
  The customer must now exist and be one the caller can access.
- **An alert request could create customers, severities and alert statuses.** The alert routes load a request with
  every relationship of the alert, so a nested object in an update or in `POST /alerts/add` created its row: a
  `customer` object a new customer, with the alert placed in it (past the create's customer check), `severity` /
  `status` new entries in those lists, `iocs` / `assets` new IOCs and assets. These keys are now refused on create and
  update, and an update can no longer change the alert's id.
- **The alert list's custom conditions answered questions about cases and users the caller cannot see.** A condition
  on an alert's linked case (`cases.<column>`) told whether a case the caller cannot open matches - one guess per
  request - and a condition on the alert's owner reached any user column outside a short list, such as the hourly
  rate or the MFA counters. A case condition now matches only cases the caller can read, and an owner condition takes
  only the owner's id, login, name and email, which the alert shows; any other owner field is skipped, as the listed
  ones were.
- Smaller: the alert queue's detail lists and counts only the cluster members the caller can see - an alert moved to
  another customer stays in its cluster.
- The update and create routes and the custom conditions are inherited and present in every earlier IRIS-NG release;
  the user columns a condition reached grew with IRIS-NG (the MFA counters since 2.16.0). The alert queue's cluster
  summary is in every release since 2.11.0.

### Compatibility
- `POST /alerts/update/<id>` and `POST /alerts/batch/update`: an `alert_customer_id` naming a customer that does not
  exist answers `400` *Customer #N not found* (before: a database error, also `400`); one the caller cannot access
  answers `403`, as the alert's own customer always did. A body naming a related record - `customer`, `owner`,
  `severity`, `status`, `classification`, `resolution_status`, `iocs`, `assets`, `cases`, `comments` - answers `400`:
  send the `*_id` fields. An `alert_id` other than the URL's answers `400`, and a batch's `updates` take none.
- `POST /alerts/add` refuses the same related-record keys with `400`; IOCs and assets still come as `alert_iocs` /
  `alert_assets`.
- `custom_conditions` (`/alerts/filter`, `/api/v2/alerts`, the alert queue): a `cases.<column>` condition matches only
  cases the caller can read; an `owner.<column>` condition other than `id`, `user`, `name` or `email` is skipped.
- No other route or reply changes. Chart 1.16.9.

---

## [IRIS-NG-v2.16.8] — 2026-11-24

A security release: setting a task's status from Home needs full access to the task's case, custom attribute fields
drawn as HTML take no value from a request, and the last stored names and links of the 2026-10-23 review are shown as
text or kept on this site. **No migration.** The app image changes; the nginx and database images and the guest-portal
tunnel agent do not.

### Security
- **Any signed-in user could set the status of any case's task.** `POST /user/tasks/status/update` - the status menu
  of Home's task list - checked no case access. It now checks the case named in the request at full access, as the
  case page's own status route does.
- **Custom attribute fields of type `html` and `raw` took their value from requests.** An `html` field is drawn as
  HTML in every object's attribute tabs, and the IOC page's intel panel drew `raw` fields as HTML too; both are meant
  for module output. The API copied a request's value for them on create, and for a `raw` field on update, so once an
  administrator defined such a field, any user who could edit the object could store markup in it. A request's value
  for these fields is now ignored; modules keep writing them. The intel panel shows a `raw` value as text.
- **An asset's name could break out of the legacy assets table's alerts popover.** The name sat raw inside a
  single-quoted attribute of a focusable icon, so a quote in it ended the attribute and the rest of the name became
  attributes of the icon.
- **The Notes page's *Move item* dialog drew folder names as HTML.**
- Smaller: the alert cluster page puts its `?cid=` into links only as a number; Home's notification and following
  links are kept only when they are an http(s) address on this site; the access-control modals write case, group and
  access names into their scripts as JSON strings - a case name ending in a backslash broke the modal's script.
- The task status route, the attribute API, the assets popover, the *Move item* dialog and the access-control modals are
  inherited and present in every earlier IRIS-NG release; the IOC intel panel, the cluster page and Home's links in
  every 2.x release.

### Compatibility
- `POST /user/tasks/status/update` refuses a task in a case the caller cannot change with the same `400` as an
  unknown task; before, a user who could only read a case - or had no access to it - could set its tasks' status.
- A request's value for an `html` or `raw` custom attribute field is ignored on create and update; modules are not
  affected.
- No other route or reply changes. Chart 1.16.8.

---

## [IRIS-NG-v2.16.7] — 2026-11-24

The timeline highlights a case's IOCs in the text of each event, never inside its markup. **No migration.** The app
image changes; the nginx and database images and the guest-portal tunnel agent do not.

### Fixed
- **IOC highlighting wrote into links, images and entities.** The timeline highlighted IOCs by running a pattern per
  IOC over the rendered HTML of each event's title and content, so the highlight landed wherever the value appeared:
  inside a link's address or an image's alt text and title (the link or image broke, and the rest of its tag showed
  as text), inside an entity such as `&lt;`, and as an attribute's name - an IOC `href` took the address off every
  link on the timeline. It could not run script: what it inserted was fixed markup with the value sanitized and the
  description escaped, and the popovers show text. Highlighting now walks the rendered text and builds each highlight as an
  element; links, images and entities stay as written.
- **Matching.** The patterns' word boundaries matched anywhere, so `10.0.0.1` lit up inside `10.0.0.15` and
  `evil.com` inside `notevil.com`. A match is now a whole token - no letter, digit or underscore on either side - so
  `evil.com` still lights up in `sub.evil.com` and in `https://evil.com/x`. Matching ignores letter case (the text
  keeps the case it was written in), and IOCs longer than 64 characters - long URLs, every SHA-512 - are highlighted
  too. A value holding `&`, `<` or `>` is now highlighted where the text has it (it never was).
- Of two overlapping IOCs the longer is the highlight; before, the one the database returned first won.
- An IOC with no value no longer stops the timeline from drawing.

### Compatibility
- No route, reply or setting changes. Code and link text are highlighted as before; the compact view still highlights
  titles only.
- Chart 1.16.7.

---

## [IRIS-NG-v2.16.6] — 2026-11-23

A small change to the war room's guest invitation form. **No migration.** The app image changes; the nginx and
database images and the guest-portal tunnel agent do not.

### Changed
- The guest invitation form (a war room's Members > Add member > Guest) shows "Example Organisation" as the
  Organisation field's example text, in the style of the form's other examples ("Jane Doe", jane@example.org).

### Compatibility
- No route, reply or setting changes.
- Chart 1.16.6.

---

## [IRIS-NG-v2.16.5] — 2026-11-23

A security release: table cells show stored text as text, and a user can change only their own password through
`POST /user/update`. **No migration.** The app image changes; the nginx and database images and the guest-portal tunnel
agent do not.

### Security
- **A display name, an asset's fields and other stored text ran in tables.** The tables write a cell's value into the
  page as HTML unless the column escapes it, and several did not: on a customer's page the users list (display name,
  login), the assets list (name, description, type, IP) and the cases list (open date, state, the owner's display
  name); the case templates list (description, added by, created, updated); and the attributes list (description). A
  display name holding an `<img onerror=...>` ran for whoever opened that customer's users or cases list, and an
  asset's name or description - written by an analyst, an import or an alert - in its assets list. Each of these
  cells shows its value as text now.
- **Any user could change their own display name, login and email, and mark themselves a service account.**
  `POST /user/update` loaded every field of the user schema, although the profile page sends only a new password and
  shows the rest read-only. It now accepts only the password; an administrator changes the rest from Manage > Users.
  Marking oneself a service account did not bypass MFA: a service account cannot sign in with a password.
- Both are present in every earlier IRIS-NG release, 1.x included.

### Removed
- The modal note editor template (`modal_note_edit.html`), which no page has rendered since at least IRIS-NG-v1.2.2.

### Compatibility
- `POST /user/update` refuses a request naming any field other than `user_password` (and the `csrf_token` a browser
  sends) with `400` "Only your password can be changed here...". A client that changed its own name, login, email or
  service-account flag through it gets that error now; an administrator's `POST /manage/users/update/<id>` is
  unchanged. No other route or reply changes.
- Chart 1.16.5.

---

## [IRIS-NG-v2.16.4] — 2026-11-23

A security release: no stored or supplied value sits inside an inline click handler any more, and the alert owner list
shows each user's display name as text. With it, Markdown tables keep their column alignment wherever the case pages
draw Markdown. **No migration.** The app image changes; the nginx and database images and the guest-portal tunnel
agent do not.

### Security
- **A user's display name ran in the alert owner list.** Opening *Assign to...* on an alert, or the queue's batch
  *Assign...*, put every user's display name into the list as markup, and Chrome builds an element written inside a
  list option: a name holding an `<img onerror=...>` ran in the page of whoever opened the list. Any user can change
  their own display name from their profile. The names are text now.
- **A quote in an asset name ran when the asset editor was minimized.** The editor's Minimize button carried the
  asset name inside its inline click handler. The page escaped the quote, but the browser decodes it again before the
  handler runs, so a name such as `x'); ...; //` ran its code for whoever minimized that asset's editor. An asset name
  can also arrive from an alert, by mail or through the API.
- **The same pattern in four more places:** the DIM task feed and the DIM tasks page carried the task id, a module's
  manual-hook menu the hook and module names (and showed the hook name as markup), and the module page's parameter
  link the parameter name. Only Celery or a module's own code writes those values.
- Every such control now carries its value in a `data-` attribute that one shared listener reads, and the hook menu
  shows the name as text. All of these are present in every earlier IRIS-NG release, 1.x included.

### Changed
- Markdown tables keep their column alignment (`:--`, `:-:`, `--:` under the header row) wherever the case pages draw
  Markdown: the Notes page, the case summary, descriptions, comments, the IOC page's Notes tab and both timeline
  views. A cell's alignment can only be left, center or right. 2.16.3 had removed it from the IOC Notes tab and the
  timeline; the Notes page and the descriptions had never shown it.

### Compatibility
- No route or reply changes. The DIM task id is URL-encoded in `GET /dim/tasks/status/<task_id>` (a Celery task id
  is unchanged by it).
- Chart 1.16.4.

---

## [IRIS-NG-v2.16.3] — 2026-11-23

A security release: Markdown drawn in the browser is always filtered, so a note read on the IOC page's Notes tab and
a link in an event's content in the timeline's compact view can no longer run script. **No migration.** The app image
changes; the nginx and database images and the guest-portal tunnel agent do not.

### Security
- **A note read on the IOC page's Notes tab ran its markup.** The tab reads in place the notes an IOC is linked to,
  and drew the note's Markdown as HTML without filtering it, so markup in the note - an element that runs script as
  soon as it is shown, such as `<details open ontoggle=...>` or `<input autofocus onfocus=...>` - ran in the page of
  whoever opened the note there, with nothing else to click. A note is written by anyone with write access to the
  case, through the API or by a case import. Present since IRIS-NG-v2.0.0.
- **A Markdown link to a `javascript:` URL in an event's content could be clicked in the timeline's compact view.**
  The view filtered the event's Markdown before converting it, which removes raw markup but leaves a Markdown link's
  address as written; clicking the link ran the script. Present in every earlier IRIS-NG release, 1.x included.
- Both are closed in one place: the browser's shared Markdown converter now filters the HTML it returns with the
  list of elements and attributes the Notes page uses, so no page can show its output unfiltered. Pages that already
  filtered show the same as before, except for the table alignment below.

### Changed
- A Markdown link to a `javascript:` URL shows with an empty address on the IOC page's Notes tab and in the
  timeline's compact view, as it already did on the Notes page.
- Raw HTML in a note shows on the IOC page's Notes tab as it does on the Notes page: an element the list does not
  allow is shown as text.
- Tables in the timeline's expanded view no longer keep their columns' alignment (`:--`, `--:`): the Notes page's
  list allows no `align` attribute.

### Compatibility
- No route or reply changes. A script calling the page's `get_showdown_convert().makeHtml()` gets filtered HTML.
- Chart 1.16.3.

---

## [IRIS-NG-v2.16.2] — 2026-11-21

A security release: stored text in the alert Relationships graph, the case Graph tab and the visual timeline is shown
as text, and the Relationships graph shows only the cases the viewer can open. With it, the two helper scripts run
Compose from the clone root, which keeps a Windows build from being refused. **No migration.** The app image changes;
the nginx and database images and the guest-portal tunnel agent do not.

### Security
- **Stored text in the graphs and the visual timeline ran as HTML.** The library behind the alert Relationships
  graph, the case Graph tab and the visual timeline (by category and by asset) puts a node's or an edge's tooltip, a
  timeline item's text and tooltip, and a timeline group's name into the page as HTML. They were built from stored
  text as it was, so markup in an alert's or a case's description, an asset's or an IOC's description, an event's
  title or content, or an asset, note, evidence file or event category name ran in the page of whoever hovered it or
  opened the view - an alert's description can arrive by mail or through the API, an event's title through an
  import. That text is now escaped, its line breaks kept; node labels, which the graph draws on its canvas as text,
  are unchanged. A timeline item's colour is written into its style only when it is a hex colour.
- **The alert Relationships graph showed cases the viewer cannot open.** It drew every case of the alert's customer
  that shared an asset or an IOC with the alert, each with the case's description in its tooltip, whatever the
  viewer's access to that case. It now draws only the cases the viewer can open (read-only access is enough), by the
  same check as opening the case.
- Both are present in every earlier IRIS-NG release, 1.x included.

### Fixed
- **Pivot on an asset or an IOC in the alert Relationships graph** used the value up to its first `_` and put it into
  the alerts link unencoded, so `srv_db01` opened the alerts of `srv`, and a value holding `&`, `#` or `+` broke the
  link. It now takes the whole value and encodes it.
- **`scripts/iris_helper.sh` and the import of `scripts/import_vanilla_db.sh` run Compose from the clone root,**
  wherever they are started. On Windows a Compose build started from a folder whose drive letter is lower case
  (`c:\...`) is refused by Docker Buildx Bake ("additional privileges requested: pass --allow=fs.read=..."; seen with
  Docker Compose v5.6.1 and Buildx v0.38.1), and both scripts ran Compose from wherever they were started; the `cd`
  hands Compose the letter in upper case, and the scripts now also run from any other folder. A relative path given
  to `-e`, typed at the `.env` prompt or given to `--from` is read from the folder the script was started in; started
  from the clone root, the scripts pass Compose the same arguments as before. The export mode of
  `import_vanilla_db.sh` stays in the folder it is started in. `scripts/update.sh` already changed into the clone
  root, and Linux is not affected. The scripts are not part of the images: a clone gets them at this tag.

### Changed
- A graph or timeline tooltip whose text holds several lines (an asset's or an IOC's description, an event's
  content) shows them on several lines, and markup typed into a description is shown as typed.

### Compatibility
- `GET /alerts/similarities/<alert_id>` no longer lists the cases (nodes and their edges) the caller cannot open. Its
  `title` fields, those of `GET /case/graph/getdata` and the `title`, `content` and `group` fields of
  `GET /case/timeline/visualize/data/by-asset` and `/by-category` are escaped HTML with `<br>` for line breaks: a
  client reading them gets `&lt;`, `&amp;` and so on where it got the characters. A timeline item whose colour is not
  a hex colour comes without `style`. No other route or reply changes.
- Chart 1.16.2.

---

## [IRIS-NG-v2.16.1] — 2026-11-19

A security release: values written into page attributes are escaped, quotes included, and a case import keeps only
the event colours and time zones the event form accepts. With it, a fix for workers that stopped for good when they
started before the database. **No migration.** The app image changes; the nginx and database images and the
guest-portal tunnel agent do not.

### Security
- **Stored values could break out of the attribute they were written into.** Several pages put stored text into an
  HTML attribute through `sanitizeHTML` / `filterXSS`, which escapes neither quote, so a value holding one could close
  the attribute and add attributes of its own - an event handler included, which the content security policy lets
  run. Every such value now goes through one escaper (`iris_escape`, which escapes `& < > " '`):
  - the IOC table's link to another case sharing an IOC (that case's name and customer);
  - the timeline: the "Added by" tooltip (the creator's display name, which every user sets for themselves), an IOC's
    popover (its description), and a card's colour and local-time tooltip (both settable through a case import);
  - the avatar beside a comment and in a note's viewer list, whose tooltip carried the display name with no escaping
    at all.
- **Hardening of the same kind**, where only seeded or system values reach the attribute today: the task-status and
  TLP badge colours on the task, IOC and search pages, the module-task state tooltip, and the module-task feed, whose
  task name, user and date were written into the page without escaping. Twenty page helpers that escaped `& < >` but
  neither quote (the alert-cluster pages, Home, the Settings pages for attributes, case templates, clustering rules,
  customer assets, customers, investigation flows, mail rules, modules, objects, report templates and server settings,
  the condition builder, the flow checklist, the correlation workspace and its IOC cards, the metrics page and the
  notifications bell) now use the same escaper.
- **A case import wrote any event colour and time zone.** An imported `.iris-case` file's `color` and `tz` were stored
  as they came, so a crafted file could put any text into a timeline card's style attribute or the local-time tooltip.
  An import now keeps a colour of the timeline's palette or one of the verdict colours, and a time zone that parses the
  way the event form's does; anything else imports as no colour or `+00:00`, with a warning naming the event.
- All of these are present in every earlier IRIS-NG release, 1.x included.

### Fixed
- **A worker that started before the database stopped for good, and its container stayed Up.** At start each worker
  tried the database three times within the same second (the 0.5 s `DB_RETRY_DELAY` default was read as a whole
  number, 0) and exited; the start-up script ran each process in the background behind a `sleep` loop, so the
  container stayed Up and its restart policy never fired. After a host or Docker restart that started the workers
  first, nothing consumed the task queues - AI jobs, module hooks, MISP sync and the scheduled tasks - until someone
  restarted the workers by hand. Now the workers and the app wait for the database for at least a minute (30 tries,
  2 s apart; a connection that gets no answer gives up after 5 s; while the database container is stopped, each try
  also waits for its name not to resolve, about two minutes in all), and each process is its container's main
  process: one that exits stops the container, and Docker or Kubernetes start it again. The app's gunicorn runs the
  same way.
- The AI panel's "Queued — position #N" counted every job ever left queued, including ones whose queue message was
  lost (a worker down, a broker recreated with messages on it); it now counts the jobs ahead submitted in the last 24
  hours.
- Escalating or merging an alert whose title holds `<` or `>` filled the new case's title with `&lt;` / `&gt;`; the
  dialog now takes the title as it is. Assignee names in the task dialog and the timeline's asset popover show their
  values as stored instead of filtered.
- A note viewer whose name holds `<` or `>` was not removed from the note's viewer list on leaving: the list stored the
  filtered name and the leave message carries the real one.
- The message shown when a stored MFA secret can no longer be used names the real settings path (Settings → Access
  Control → Users → your account → Reset MFA); 2.16.0's named one that does not exist.

### Removed
- The search page's "Seen on MISP" marker beside comment results: it read fields a comment result never carries, so
  it was never shown.

### Compatibility
- A case file whose events carry a colour outside the timeline's palette and the verdict colours (which no IRIS export
  writes) imports those events without a colour, with a warning; one whose time zone does not parse imports them at
  `+00:00`. The import reply's `warnings` list names each such event. No route or API reply changes otherwise.
- `DB_RETRY_COUNT` / `DB_RETRY_DELAY` default to 30 / 2 (were 3 / 0.5, in effect 0 s); a fraction set by hand works
  (`DB_RETRY_DELAY=0.5` stopped the boot with a `ValueError` before). The chart still sets 5 / 5 for the app; its
  workers now use the defaults.
- A container whose process exits is started again by its restart policy instead of staying Up with nothing running,
  so `docker ps` (or the pod's restart count) shows it. A stop now reaches celery and gunicorn themselves, which shut
  down cleanly (celery's warm shutdown, gunicorn's graceful one) within the stop timeout; before, the shell in front
  of them ignored it and Docker killed everything once the timeout ran out (compose's default: 10 seconds).

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.16.1`. From a release before 2.16.0 it also runs 2.16.0's migration `b3f7d1a9c5e2` (the script takes the
  database dump first); from a release before 2.14.0, take the new script first, as the 2.14.0 notes describe.
- **The image-based `docker-compose.yml`:** `git checkout IRIS-NG-v2.16.1 && docker compose pull && docker compose up
  -d`.
- **Kubernetes:** chart 1.16.1; `helm upgrade` needs nothing else.
- **AI jobs left at "Queued" by workers that were down:** once both workers consume again (`docker exec
  iriswebapp_rabbitmq rabbitmqctl list_queues name messages_ready consumers` shows a consumer on `celery` and
  `ai_queue`) and `ai_queue` holds no messages, a job still `queued` can never run; cancel such jobs with
  `docker exec iriswebapp_db psql -U postgres -d iris_db -c "update ai_job set state='cancelled', finished_at=now()
  where state='queued' and submitted_at < now() - interval '1 hour';"` (a cancelled job's message, if one turns up,
  is skipped).

---

## [IRIS-NG-v2.16.0] — 2026-11-19

A security release: multi-factor sign-in can no longer be bypassed or guessed at, the user routes stop returning MFA
secrets and password hashes, and a round of dependency updates. **One migration**, `b3f7d1a9c5e2`, adds three columns
to `user` at the first start - take a database dump first (`scripts/update.sh` does). The app image changes; the
guest-portal tunnel agent gets a newer cloudflared; the nginx and database images do not change.

### Security
- **A password alone could replace an account's authenticator.** The MFA setup page was reachable right after the
  password step, before the second factor was checked. It asked for the password again but not for the current second
  factor, so anyone with the password could enrol an authenticator of their own over the user's and finish signing in
  with it. An account whose MFA is set up now replaces its secret only from a session that is fully signed in (My
  settings → Reset MFA); a first setup is still offered right after the password, as before.
- **Second-factor codes could be guessed without limit, and reused.** Every code entered on the setup and verification
  pages now counts against the account: after 10 failures the second factor is locked for 15 minutes. A correct code
  clears the count, signing in again does not, and an administrator's Reset MFA clears the count and the lock. A code
  that has been accepted once - the setup code included - is refused afterwards.
- **The user routes returned MFA secrets, and accepted them.** The administrator's user list and user details, the
  API-key renewal, `/user/whoami` and the profile update all carried the account's TOTP secret (`mfa_secrets`) and
  `webauthn_credentials`; an administrator's user update could also write another user's MFA secret, and a profile
  update the caller's own, without the setup page's checks. Neither field is read or written through them any more.
- **The user routes returned the password hash.** The replies to an administrator's user update, deactivate and
  activate, and to a user's own profile update, carried the account's bcrypt hash as `user_password`. The field is now
  write-only: a password is still set through it, and the hash is never returned.
- All four are present in every earlier IRIS-NG release, 1.x included.
- **pypdf 7.0.1 → 7.1.1** fixes GHSA-5chg-c4f3-fw2p, GHSA-7f8r-xhw3-553h, GHSA-cqpq-3wwr-f5p2, GHSA-j9r2-rv26-5qv2 and
  GHSA-p3v2-r3fx-qpm6 (memory use, and an entry limit that was not applied, while reading crafted PDFs). Dependabot
  proposed 7.1.0, which still has all five. IRIS uses pypdf only to fill its own bundled FEMA ICS forms, so none of them
  was reachable; every form exports exactly as before.
- **cloudflared 2026.10.7 → 2026.11.0 in the guest-portal tunnel agent.** A request whose path carried `;` parameters
  could be matched to a tunnel rule other than the one Cloudflare Access protects. Only a named tunnel whose hostname
  enforces Access token validation in Zero Trust has such a rule; the quick tunnel's single rule behaves as before. It
  is built with Go 1.27.4 (security fixes to `net/http` among others), and 2026.10.2's distrust of the compromised
  eMudhra intermediates stays in. The agent starts, connects, serves the portal and restarts cloudflared after a crash
  as before.
- **The UI's lint tooling** (eslint 10.14.0 → 10.15.0) moves minimatch to 11.0.8 and brace-expansion to 5.0.13, which
  fix GHSA-cf2h-pxjq-68xw, GHSA-hqmv-qgp3-jx75, GHSA-c859-jr93-m5j4 and GHSA-6jwq-xf8q-xcwh. They run only when the UI
  is linted, on the repository's own patterns, and are in no image. The override that forced minimatch 11 since 2.9.4
  is removed: eslint now requires it itself.

### Changed
- **pyotp 2.10.0 → 2.12.1.** pyotp now refuses an MFA secret shorter than 112 bits, or one that is not valid Base32.
  IRIS has always generated 160-bit secrets; an account holding a shorter one can no longer pass the second factor, and
  its verification page now says that an administrator must reset its MFA (Settings → Access Control → Users → the user →
  Reset MFA) instead of reporting wrong codes. The user then sets up a new authenticator at the next sign-in.
- **email-validator 2.3.0 → 2.4.0** (the email check of the add-user, customer-contact and registration forms): an
  address whose domain mixes a right-to-left label with a label that starts with a digit (`user@1.xn--4dbc.com`) is now
  refused, as the IDNA rules require; every other address gets the same answer as before. Addresses already stored are
  not re-checked.
- **gunicorn 27.0.0 → 27.0.1**: a worker that is stopping keeps its kept-alive connections open for up to 2 seconds and
  answers a request that arrives on one with `Connection: close`, instead of dropping it.
- The MFA setup and verification pages show their messages (wrong code, lock, reset needed); before, no message
  reached the page.
- End-to-end harness: @playwright/test 1.65.1.

### Compatibility
- **API change:** the user routes (`/manage/users/...`, `/user/whoami`, `/user/update`) no longer return
  `mfa_secrets`, `webauthn_credentials` or `user_password`, nor the three new columns, and ignore the MFA fields when
  they are sent. A password is set through `user_password` as before; MFA is set up only through the setup page and
  cleared with Reset MFA.
- **MFA:** each code works once, so the verification right after a setup asks for the next code; a user who enters
  ten wrong codes waits 15 minutes or asks an administrator for Reset MFA; replacing an authenticator needs a signed-in
  session (My settings → Reset MFA). Accounts that do not sign in with MFA, and the exempt ones, are unaffected.

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.16.0` - it takes the database dump before migration `b3f7d1a9c5e2` runs. From a release before 2.14.0,
  take the new script first, as the 2.14.0 notes describe. **With the guest portal enabled, `scripts/update.sh` rebuilds
  the tunnel agent** and so picks up cloudflared 2026.11.0; Settings → Guest Portal shows the version it reports. To
  rebuild the agent alone, from the clone: `docker compose -f docker-compose.dev.yml -f docker-compose.portal.yml build
  --pull tunnel`, then the same with `up -d tunnel`. A quick tunnel gets a new hostname whenever it restarts; a named
  tunnel keeps its own.
- **The image-based `docker-compose.yml`:** take a database dump, then `git checkout IRIS-NG-v2.16.0 && docker compose
  pull && docker compose up -d`.
- **Kubernetes:** chart 1.16.0; `helm upgrade` needs nothing else (the migration runs when the app starts).
- Migration `b3f7d1a9c5e2` chains from 2.13.0's `e4b9c2a7f5d1`; an install still on 2.12.x applies `e4b9c2a7f5d1` first,
  and one on 2.11.x 2.12.0's `b7e2c9f4a1d6` before that. A downgrade to an earlier release afterwards fails at boot
  (`Can't locate revision`) - restore the dump instead. An install on a release before 2.15.5 also takes 2.15.5's
  sign-in check before a request body is read and its 32 MB body limit, and one before 2.15.4 the earlier fixes listed
  in 2.15.5's notes.

## [IRIS-NG-v2.15.5] — 2026-11-19

A security fix release: a request is checked for sign-in before its body is read, request bodies have a size limit,
and a page opened with a case id shows that case only to a user who can open it. **No schema change** — the database
head stays at `e4b9c2a7f5d1`. Only the app image changes, in four source files (the version number is in one of
them); the nginx and database images, and the guest-portal tunnel agent, do not. The release build also resolved two
newer unpinned transitive packages: pydantic 2.14.3 → 2.14.4 and pydantic-core 2.50.4 → 2.50.5 (under `oic`'s
pydantic-settings, unchanged at 2.16.3); the released image imports them, boots, and passes the fix's checks.

### Security
- **A request that was not signed in could make the server read and parse its body.** The API routes checked the
  CSRF token before sign-in, and that check parses the body (a form or JSON) whenever a POST carries a session cookie
  of any value; the war-room routes did the same; and on most case routes the check that finds the case, which runs
  first, read a JSON body for its case id before anything looked at sign-in. A caller with no account and a made-up
  cookie could so make the server read and parse up to 100 MB per request (nginx's limit) - and bodies of any size on
  the template, case-file, datastore and working-timeline upload paths, where nginx sets no limit. All three now check
  sign-in first: a request that is not signed in gets `401 Authentication required` before its body is touched, and a
  war-room guest's CSRF token is checked once the guest is known.
- **The application set no limit on a request body.** A body larger than **32 MB** is now refused with a `413` whose
  message names the limit; `IRIS_MAX_REQUEST_MB` in `.env` changes it (nginx's own 100 MB limit still applies in front
  of it). The routes that take files or whole imports keep nginx's limits: templates, case files, asset-type icons,
  the datastore, war-room datastore and stream files, case and customer-asset imports, the working-timeline imports
  and the IOC, asset and timeline CSV imports.
- **A page opened with `?cid=<id>` showed that case's name and customer to any signed-in user.** Home and the other
  pages outside the case tabs made the case in their URL the session's current case without checking access to it:
  its name went into the page title and header, and its name and customer into the session cookie, which the browser
  can read. A user without access to the case now sees `Access denied to #<id>`, as on the case pages.
- The first and the last are present in every earlier IRIS-NG release, 1.x included; the war-room routes had the
  first since they were added.

### Compatibility
- A request that is not signed in gets `401` before anything else is checked. An anonymous POST carrying a session
  cookie used to get `400 Invalid CSRF token`, and an anonymous request to most legacy `/case/...` and `/datastore/...`
  routes `403 Permission denied`; both now get `401`. Signed-in requests and API keys are answered as before (a
  signed-in browser POST without its CSRF token still gets `400 Invalid CSRF token`).
- An API client sending more than 32 MB to an ordinary route - an alert with very large content, say - gets a `413`;
  raise `IRIS_MAX_REQUEST_MB` for it. The Helm chart does not set the variable, so the 32 MB default applies there.
- A user without access to a case who opens a page with that case's id sees `Access denied to #<id>` in the header
  instead of the case. Users with access, and an id that does not exist, are unchanged.

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.15.5`. From a release before 2.14.0, take the new script first, as the 2.14.0 notes describe.
- **The image-based `docker-compose.yml`:** take a database dump, then `git checkout IRIS-NG-v2.15.5 && docker compose
  pull && docker compose up -d`.
- **Kubernetes:** chart 1.15.5; `helm upgrade` needs nothing else.
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does). An install on a
  release before 2.15.4 also takes 2.15.4's link fixes, one before 2.15.3 2.15.3's cluster-narrative fix, one before
  2.15.2 2.15.2's case-route fix, and one before 2.15.1 the fix of case deletion, which deleted every IOC-asset link
  (see their notes).

## [IRIS-NG-v2.15.4] — 2026-11-16

A security fix release: links in the case pages' AI replies and in server-rendered Markdown keep their address only
when it is a safe one. **No schema change** — the database head stays at `e4b9c2a7f5d1`. Only the app image changes:
the fix's five files and the version number; the nginx and database images, and the guest-portal tunnel agent, do not.

### Security
- **A link in an AI reply could carry markup or run script.** The case pages' AI panels (the case summary panel, case
  chat and the timeline's per-event analysis) wrote a Markdown link's address into the link with only `&`, `<` and `>`
  escaped, and kept any scheme: a `"` in the address ended the attribute, so the rest of it became attributes of the
  link (an event handler such as `onmouseover` among them), and a `javascript:` or `data:` link was kept. The text
  is the model's reply, and the model reads the case's content (alerts and notes included), so text that reached a
  case could steer such a link into a reply. A link now keeps its address only for an `http` or `https` URL or a path
  on the same site (one leading `/`), escaped for the attribute; any other link shows as its text.
- **Server-rendered Markdown let a script link through when its scheme was spelled with HTML entities.** The renderer
  behind alert descriptions and notes in the Alerts queue, case descriptions, executive summaries and closing notes in
  the Overview queue and the case preview, war-room notes and the linked case notes a room shows, SitReps and their
  preview, decision rationales, Board notes, the room's operational summary, the note excerpts in the correlation
  workspace and the update banner's release notes refused only `javascript:`, `data:` and `vbscript:` links, judged on
  the text as typed - while the renderer decodes HTML entities when it writes the link. `&#106;avascript:` passed the
  check and reached the page as a working `javascript:` link, and a link with any other scheme (`file:` among them)
  was kept. The address is now decoded first, and only `http`, `https` and `mailto` links, or links with no scheme (a
  relative path, a query or a fragment), keep their link.
- Both are present in every IRIS-NG-v2 release and in 1.4.x.

### Compatibility
- In the AI panels, a link to anything other than an `http` / `https` URL or a same-site path - a `mailto:` address, a
  relative path without a leading `/`, a `//host` address - now shows as its text. A bare URL in an AI reply was never
  a link and is still not one.
- In server-rendered Markdown, a link with a scheme other than `http`, `https` or `mailto` (`ftp:`, `file:`, `tel:`,
  an application's own scheme) now shows as its text; links with no scheme are unchanged.

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.15.4`. From a release before 2.14.0, take the new script first, as the 2.14.0 notes describe.
- **The image-based `docker-compose.yml`:** take a database dump, then `git checkout IRIS-NG-v2.15.4 && docker compose
  pull && docker compose up -d`.
- **Kubernetes:** chart 1.15.4; `helm upgrade` needs nothing else.
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does). An install on a
  release before 2.15.3 also takes 2.15.3's cluster-narrative fix, one before 2.15.2 2.15.2's case-route fix, and one
  before 2.15.1 the fix of case deletion, which deleted every IOC-asset link (see their notes).

## [IRIS-NG-v2.15.3] — 2026-11-15

A security fix release: a cluster narrative in the correlation workspace is reachable only by a user who can open every
case of the cluster. **No schema change** — the database head stays at `e4b9c2a7f5d1`. Only the app image changes, in
one file; the nginx and database images, and the guest-portal tunnel agent, do not.

### Security
- **Any signed-in user could read, overwrite or revert the narrative of any correlation cluster.** `POST
  /api/v2/correlation/cluster-narrative` and `PUT` / `DELETE /api/v2/correlation/cluster-narrative/edit` took the
  cluster's id and case ids from the request body and checked neither, and a cluster id is derived from its case ids
  alone. A user with access to no case at all could read a cluster's stored narrative (the cached reply, the edit and
  revert replies, and the editor named by the manual-edit conflict), replace it with their own text or discard an
  analyst's correction - and the STIX export and the MISP push publish the newest narrative of a cluster. Every case a
  request lists must now be one the user can open (read-only access is enough, as for the correlation report itself),
  and the cluster id must be the one those exact cases give. Present in every earlier IRIS-NG release, 1.x included.

### Compatibility
- The correlation page's requests are answered as before. A request that lists a case the user cannot open, or a
  cluster id that does not match its case ids, gets a 404 with the message `Cluster not found among the cases you can
  access`, whether or not the cases or a narrative exist; a malformed body keeps its 400 reply.

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.15.3`. From a release before 2.14.0, take the new script first, as the 2.14.0 notes describe.
- **The image-based `docker-compose.yml`:** take a database dump, then `git checkout IRIS-NG-v2.15.3 && docker compose
  pull && docker compose up -d`.
- **Kubernetes:** chart 1.15.3; `helm upgrade` needs nothing else.
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does). An install on a
  release before 2.15.2 also takes 2.15.2's case-route fix, and one before 2.15.1 the fix of case deletion, which
  deleted every IOC-asset link (see their notes).

## [IRIS-NG-v2.15.2] — 2026-11-15

A security fix release: the case pages and the legacy case API no longer reach the IOCs, assets, tasks, evidence, notes
and timeline events of a case the user cannot open, and an update no longer moves an asset or a task into another case.
**No schema change** — the database head stays at `e4b9c2a7f5d1`. Only the app image changes; the nginx and database
images, and the guest-portal tunnel agent, do not.

### Security
- **A user with access to one case could reach the objects of other cases.** The legacy case routes check the user's
  access to the case named in `?cid=`, but then took the IOC, asset, task, evidence item, note or timeline event by its
  id alone. With their own case in `?cid=` and another case's object id in the path, a user could read another case's
  IOCs, assets and tasks (the view routes and dialogs) and the comments of all six kinds of object, comment on an IOC,
  asset or task, delete comments they had written on any of them, update an IOC, asset or task, change a task's status
  (`POST /case/tasks/status/update/<id>`) and delete a task (`POST /case/tasks/delete/<id>`). Each route now looks the
  object up in the `?cid=` case only, and another case's object answers as an unknown id does. The defect was inherited
  and is present in every earlier release.
- **An asset or task update could move it into another case.** `POST /case/assets/update/<id>`, `POST
  /case/tasks/update/<id>`, `PUT /api/v2/cases/<cid>/assets/<id>` and `PUT /api/v2/cases/<cid>/tasks/<id>` read
  `case_id` / `task_case_id` from the request body, so an update could move the asset or task into any case, one the
  user cannot open included. An update now keeps the object's own case, as an IOC update already did. Inherited, like
  the item above.
- **The GraphQL `iocUpdate` mutation** checked full access to the `?cid=` case only, then updated the IOC of any case.
  It now also requires full access to the IOC's own case, as `iocDelete` does.

### Compatibility
- A request that names an object of its own `?cid=` case is answered as before. One that names another case's object
  gets the reply an unknown id gets, and a `case_id` / `task_case_id` in an update's body is ignored. An API client that
  relied on either was reaching across cases.

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.15.2`. From a release before 2.14.0, take the new script first, as the 2.14.0 notes describe.
- **The image-based `docker-compose.yml`:** take a database dump, then `git checkout IRIS-NG-v2.15.2 && docker compose
  pull && docker compose up -d`.
- **Kubernetes:** chart 1.15.2; `helm upgrade` needs nothing else.
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does). An install on a
  release before 2.15.1 also takes 2.15.1's fix of case deletion, which deleted every IOC-asset link (see its notes).

## [IRIS-NG-v2.15.1] — 2026-11-14

A fix release: deleting a case no longer deletes the links between the IOCs and assets of every other case. **No schema
change** — the database head stays at `e4b9c2a7f5d1`. Only the app image changes, in one file; the nginx and database
images, and the guest-portal tunnel agent, do not.

### Fixed
- **Deleting a case deleted every IOC-asset link in the database.** When a case with at least one asset was deleted -
  from the web interface or through `DELETE /api/v2/cases/<id>` or the legacy `POST /manage/cases/delete/<id>` - the
  step meant to remove the links of that case's assets removed every link between an IOC and an asset, in every case:
  its filter compared each asset's id with itself, which is always true. The other cases kept their IOCs and assets,
  but each IOC lost its linked assets and each asset its linked IOCs. A deletion now removes only the links of the
  deleted case's own IOCs and assets, including their links to IOCs and assets of other cases. The defect was
  inherited and is present in every earlier release.

### Changed
- Dependabot no longer proposes Bootstrap 5 (Dependabot #189). Bootstrap 5 reads only `data-bs-*` attributes and needs
  Popper 2 and its own stylesheet, so the update would leave every dialog, toggle and dropdown without its behaviour
  while the build still passes; it moves with a migration of its own. 4.6.x updates still come through.

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.15.1`. From a release before 2.14.0, take the new script first, as the 2.14.0 notes describe.
- **The image-based `docker-compose.yml`:** take a database dump, then `git checkout IRIS-NG-v2.15.1 && docker compose
  pull && docker compose up -d`.
- **Kubernetes:** chart 1.15.1; `helm upgrade` needs nothing else.
- **Links lost to an earlier case deletion are not restored by updating:** they were deleted from the database at the
  time. A database dump taken before that deletion still holds them (`scripts/update.sh` keeps its dumps in
  `backups/`).
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.15.0] — 2026-11-14

A dependency release: the database toolkit moves to the SQLAlchemy 2.1 series. Nothing changes for users or API
clients. **No schema change** — the database head stays at `e4b9c2a7f5d1`. Only the app image changes; the nginx and
database images, and the guest-portal tunnel agent, do not.

### Changed
- **SQLAlchemy 2.0.57 → 2.1.8**, the database toolkit under every page, API and background task. The parts of 2.1 that
  could affect IRIS were checked against its code: the database driver is named explicitly, so 2.1's new default
  PostgreSQL driver does not apply; and raw SQL now writes pending changes to the database first, which the places that
  take locks already allow for. A 1.4.1 database upgraded through every migration ends with the same schema and data as
  on SQLAlchemy 2.0, and the GraphQL API, the reports and every test suite answer as before. The pin takes the `asyncio`
  extra so that `greenlet`, which 2.1 no longer installs by default and the GraphQL layer needs, stays installed.
- Dependabot now proposes SQLAlchemy 2.1 updates; the hold on the 2.1 series is lifted.

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.15.0`. From a release before 2.14.0, take the new script first, as the 2.14.0 notes describe.
- **The image-based `docker-compose.yml`:** take a database dump, then `git checkout IRIS-NG-v2.15.0 && docker compose
  pull && docker compose up -d`.
- **Kubernetes:** chart 1.15.0; `helm upgrade` needs nothing else.
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.14.2] — 2026-11-14

A fix release: AI jobs run on the AI worker only, and the image-based compose file runs one. **No schema change** —
the database head stays at `e4b9c2a7f5d1`. The app image changes only in its start script; the nginx and database
images, and the guest-portal tunnel agent, do not. The Helm chart changes the worker's queue setting.

### Fixed
- **AI jobs could run on the main background worker.** The main worker also took jobs from the AI queue, so about half
  of them - the executive case summary, case chat, SitRep and ICS drafts, the war-room summary, alert-cluster triage,
  the IOC deduplication pass and the task suggester - ran there instead of on the AI worker. A model call can take up
  to ten minutes, and there it held the worker slots that module hooks, imports, MISP sync and the mail poller need;
  AI jobs also did not run one at a time as the AI worker intends. The main worker now takes only the default queue.
  `IRIS_WORKER_QUEUES=celery,ai_queue` lets it take AI jobs as well, for an installation without an AI worker.
- **The image-based `docker-compose.yml` had no AI worker**, and its images defaulted to `iris-next/*:latest`, which
  names no published image. It now runs an `ai_worker` as `docker-compose.dev.yml` does, and each image defaults to
  this release on `ghcr.io/zach115th`, so the compose files and the images always match.

### Changed
- `.env.model` no longer sets the image names and tags (`NGINX_IMAGE_*`, `DB_IMAGE_*`, `APP_IMAGE_*`; they are
  commented examples), so a `.env` made from it follows the checkout instead of pinning images.
- Helm: with `irisaiworker.enabled: false` the main worker now takes the AI jobs too (the chart sets
  `IRIS_WORKER_QUEUES`); the values file's comment, which said they would never run, is corrected.

### Upgrading
- **Docker Compose with `docker-compose.dev.yml` or `scripts/update.sh`:** `bash scripts/update.sh --ref
  IRIS-NG-v2.14.2`. The AI worker was already running; only the main worker stops taking AI jobs. From a release before
  2.14.0, take the new script first, as the 2.14.0 notes describe.
- **The image-based `docker-compose.yml`:** remove the `NGINX_IMAGE_*`, `DB_IMAGE_*` and `APP_IMAGE_*` lines from your
  `.env` unless you mean to run other images - an old `.env` names `iris-next/*:latest`, and a tag pinned there stays
  behind when the checkout moves on - then `docker compose pull && docker compose up -d`.
- **A deployment of your own** that runs the worker without an AI worker: set `IRIS_WORKER_QUEUES=celery,ai_queue` on
  the worker, or AI jobs stay queued.
- **Kubernetes:** chart 1.14.2; `helm upgrade` needs nothing else.
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.14.1] — 2026-11-14

A maintenance release: the GraphQL endpoint and the report generator leave a pre-release and an old pin, the app server
moves to gunicorn 27, and the image build no longer patches installed packages. Nothing changes for API clients or in
the reports; gunicorn answers some malformed requests differently. **No schema change** —
the database head stays at `e4b9c2a7f5d1`. Only the app image changes; the nginx and database images, and the
guest-portal tunnel agent, do not.

### Changed
- **`/graphql` is served by IRIS's own view** instead of graphql-server 3.0.0b7, a pre-release. The final graphql-server
  3.0.0 rewrote that view and changed what clients see (an invalid query answered 200 instead of 400, request errors
  came back as plain text, and only JSON bodies were accepted), so IRIS now answers from a small view over graphql-core
  that keeps the existing behaviour: the same status codes and error bodies, the same accepted bodies (JSON,
  `application/graphql`, form posts), the query-string parameters and `?pretty`. Authentication and CSRF checks are
  unchanged. graphql-server is no longer installed.
- **graphene-sqlalchemy 3.0.0rc1 → 3.0.0rc2**, the newest release. rc2 would rename the input type of the `cases` date
  filter (`DefaultDateTimeScalarFilter`) and add comparison operators to it; IRIS keeps the existing type, so the GraphQL
  schema is unchanged.
- **docxcompose 1.1.2 → 2.2.0**, used when a report template embeds another document. The bundled report generator
  required exactly 1.1.2; that requirement is relaxed and 2.2.0 is installed, with Babel 2.18.0. Reports render the same:
  the bundled templates, a customised one and templates that embed documents with their own styles, numbering, tables,
  pictures and sections were compared part by part.
- **gunicorn 26.2.0 → 27.0.0** (Dependabot #188), the app server. It parses HTTP/1.1 more strictly, which changes two
  answers to malformed requests: a request line over 4094 bytes now answers `414 URI Too Long` instead of `400`, and a
  path with raw (not percent-encoded) non-ASCII bytes answers `400` instead of `404`. Browsers always percent-encode, and
  valid requests are answered as before. Where gunicorn receives requests without nginx in front (the Helm chart, behind
  an Ingress controller), it also refuses a `Transfer-Encoding` other than `chunked` with `400`, answers a request
  whose lines end in a bare LF at once instead of waiting for the timeout, and now answers a request sent on the same
  connection behind one whose body the application did not read.
- The image build no longer rewrites two installed packages: nothing in the image uses `pkg_resources` any more.
- The UI is built with vite 8.3.8 (Dependabot #187); the built files are identical.
- Dependabot proposes docxcompose updates again, and holds graphql-core below 3.3, which graphene 3.4.3 does not accept.

### Upgrading
- **Docker Compose:** `bash scripts/update.sh --ref IRIS-NG-v2.14.1`. From a release before 2.14.0, take the new script
  first (`git fetch origin && git show origin/main:scripts/update.sh > scripts/update.sh && bash scripts/update.sh --ref
  IRIS-NG-v2.14.1`) and update while the instance is idle: 2.14.0's move to RabbitMQ 4.4 replaces the broker.
- **Kubernetes:** chart 1.14.1 changes only the image version.
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.14.0] — 2026-11-13

A platform release: the message broker moves to RabbitMQ 4.4, the Kubernetes chart works with any Ingress controller,
and the update script protects queued work. **No schema change** — the database head stays at `e4b9c2a7f5d1`. The app
image changes (its Celery settings); the nginx and database images, and the guest-portal tunnel agent, do not.

### Changed
- **RabbitMQ 3.13 → 4.4** (`rabbitmq:4.4-management-alpine`, in the compose files and the Helm chart). RabbitMQ 3.13's
  community support ended in September 2024 and its image is no longer updated. RabbitMQ 4 refuses the kind of
  temporary queue each Celery worker declared for remote control and for events, so the app now declares them
  exclusive (`control_queue_exclusive`, `event_queue_exclusive` in its Celery settings). Without that the workers do not
  start on 4.4, and no module hook, import, AI job or mail poll would run.
- **`scripts/update.sh` protects queued tasks when the broker changes.** The broker keeps no data volume, so replacing
  it empties its queues, and until now an update that changed the broker's image replaced it straight away. The script
  now builds first, waits up to `IRIS_BROKER_DRAIN_TIMEOUT` seconds (default 120) for the task queues to empty, and
  says how many tasks would be lost if some remain: it asks, `--yes` continues, and answering no restores the checkout
  and stops before anything restarts. An update that changes neither the broker nor the database leaves both running,
  as before.
- **The Helm chart works with any Ingress controller** (ingress-nginx was retired in March 2026). The Ingress uses the
  path `/` (`pathType: Prefix`), sets no controller-specific annotations, and leaves `ingress.className` empty by
  default so the cluster's default IngressClass applies; `ingress.enabled: false` now removes it. The previous Ingress
  used an ingress-nginx regex path that other controllers read literally - on Traefik it served nothing. `Chart.yaml`
  declares Kubernetes 1.19 or later, and the chart's README is rewritten for Helm 4, maintained controllers and the
  settings that depend on the controller (upload size, long requests).
- CI: node24 versions of the artifact actions and ubuntu-24.04 runners; Dependabot also reads the compose files now.

### Fixed
- **`scripts/update.sh` could not take a newer copy of itself.** The documented first step (`git show
  origin/main:scripts/update.sh > scripts/update.sh`) leaves a change to a tracked file, which the script's own check
  refused - this never showed because the script had not changed until this release. It now ignores its own file, and
  it runs from a temporary copy so the checkout's reset cannot change the script while it runs.

### Upgrading
- **Docker Compose:** take the new script first, then update: `git fetch origin && git show
  origin/main:scripts/update.sh > scripts/update.sh && bash scripts/update.sh --ref IRIS-NG-v2.14.0`. The broker is
  replaced during this update, so background tasks still queued when it is (after up to two minutes of waiting) are
  lost: update while the instance is idle. The previous script replaces the broker too, without waiting.
- **This release's app image is required** by its compose files and chart: older images' workers cannot start on
  RabbitMQ 4.4. Do not pin an older `APP_IMAGE_TAG` or `irisapp.tag` with them. Going back to 2.13.3 also moves the
  broker back to 3.13 (its compose files name it).
- **Kubernetes:** set `ingress.className` to your controller's class, or leave it empty for the cluster's default, and
  put any controller-specific setting (the request-body limit, timeouts) in `ingress.annotations` - the chart no longer
  sets ingress-nginx's. `helm upgrade` replaces the broker pod; upgrade while no task is queued.
- No migration of its own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on
  2.11.x 2.12.0's `b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.13.3] — 2026-11-13

A maintenance release: a login fix, and the removal of dependencies the application no longer uses or that no longer
worked. **No schema change** — the database head stays at `e4b9c2a7f5d1`. Only the app image changes; the nginx and
database images, and the guest-portal tunnel agent, do not change.

### Fixed
- **Passwords longer than 72 bytes could not be set, and a user with one could not log in** (since IRIS-NG-v2.0.0).
  The password-hashing library, bcrypt 5, refuses a password over 72 bytes where earlier versions used only its first
  72 bytes, and IRIS passed passwords to it unchanged. Creating or updating a user, or setting a war-room guest
  password, with a longer one failed with an error, and a user whose long password had been set earlier could no
  longer log in (the login page answered with a server error). IRIS now uses the first 72 bytes itself, which is what
  bcrypt always did before, so every stored password keeps working and nobody needs to reset one. A character outside
  plain ASCII takes more than one byte (an accented letter takes two).

### Removed
- **The EVTX import module** (`iris_evtx`, with the bundled `evtx2splunk`, its EVTX dump binaries and the Splunk HEC
  client). It could not run in any released image: a library it needs was never installed. Importing Hayabusa and
  EvtxECmd output into the working timeline is not affected.
- **The IntelOwl module** (`iris_intelowl_module`, with `pyintelowl` and the libraries only it used). See Upgrading.
- **What was left of installing an update from the web interface:** the update page, the "Update server" button and
  the code behind them. Nothing could reach them any more, and the restart step needed a component that is not
  installed. Updates go through `scripts/update.sh`; the update banner and the daily update check are unchanged.
- **Unused packages:** SQLAlchemy-ImageAttach, flask-cors, python-gnupg, Flask-Bcrypt and pyunpack, and the `7z`,
  `gpg` and `rsync` tools of the app image, which only the removed code used. pyunpack was called only by an unused
  helper; the bundled Seika module declared it without ever importing it, so its wheel now leaves that requirement
  out (nothing else in the wheel changes). With the two modules, 24 Python packages leave the image and two arrive
  (below), and 15.5 MB of binaries go.

### Changed
- **bcrypt** is now a direct requirement (5.0.0, the version already installed).
- **email-validator 2.3.0** (with dnspython 2.9.2) is installed: WTForms needs it to validate a form's e-mail field.
  The forms that declare one only draw the user and contact dialogs, whose data the API validates, so nothing failed
  in use.
- **Markdown rendering** (marked 18.1.3 → 18.2.0) follows the CommonMark / GFM rules in four more cases. A line that
  is not indented, after a code block or a heading inside a nested list item, now starts a paragraph after the list
  instead of joining the outer item - the one change an existing note can show. An image's alternative text keeps its
  line breaks; emphasis can open right after the other delimiter character (`*_text_`); and emphasis inside angle
  brackets that are not HTML is rendered (`<3 *note*>`).

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.13.3`, or the 2.13.3 images / chart 1.13.3). No migration of its
own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on 2.11.x 2.12.0's
`b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does).
- **If the IntelOwl module was enabled,** it is switched off at the first start (the log says so) and its
  configuration is kept; nothing in the image replaces it. A registered EVTX import module is switched off the same
  way; it never ran.
- **Going back to 2.13.2** is safe: every stored password works there too, except passwords over 72 bytes, which fail
  there as before.
- **The app image no longer contains `7z`, `gpg` or `rsync`.** This matters only if you ran them by hand inside the
  container.

## [IRIS-NG-v2.13.2] — 2026-11-12

A dependency release. **No schema change** — the database head stays at `e4b9c2a7f5d1`. Only the app image changes
(three Python packages, and of the built browser files only the Markdown renderer); the nginx and database images, and
the guest-portal tunnel agent, do not change.

### Security
- **pypdf 6.21.4 → 7.0.1** fixes GHSA-fhff-j4m8-439h, GHSA-rfv5-695j-j993, GHSA-59jv-x5x2-gg4c and GHSA-cmpx-464x-82c3
  (memory use while reading crafted PDFs) and GHSA-mwj3-fpmc-hjcv (low). IRIS uses pypdf only to fill its own bundled
  FEMA ICS forms, so none of these was reachable; the exported forms are unchanged.
- **The UI build tool Vite moves to 8.3.7** (GHSA-p4f5-76q4-ffq7, critical). Only a Vite development server exposed to
  the network was affected; IRIS images build the UI with `vite build` and never run a development server, so
  installations were not exposed. Running `npm run dev` in `ui/` was the only way to start one.

### Fixed
- **Notes with many unmatched `*`, `_` or `~` characters rendered slowly** (Markdown renderer marked 18.1.2 → 18.1.3).
  The unmatched markers were scanned quadratically: a note of a few thousand of them could keep the browser busy for
  several seconds while it rendered; it now takes milliseconds.

### Changed
- **Markdown rendering** (marked 18.1.3) follows the CommonMark / GFM rules more closely in a few corner cases: a
  `www.` link starts only at a word boundary (`xwww.example.org` is no longer a link), a setext heading underline or a
  task-list checkbox followed by a tab is recognised, an escaped `)` no longer closes a link, and a lazy line after a
  table in a quote or after an HTML block in a list item ends that block.
- **SQLAlchemy 2.0.55 → 2.0.57.** 2.0.56 fixes the parameters generated for an `IN` list taking the name of another
  parameter of the same query and silently replacing its value; no IRIS query is known to have been affected.
- **Flask-SocketIO 5.7.1 → 5.7.2** (only the routing of an event named `*` to a catch-all handler changes; IRIS has
  none).
- UI build tooling: Vite 8.3.7 (rolldown 1.2.19), eslint-plugin-svelte 3.24.1, postcss 8.5.32. End-to-end harness:
  dotenv 18.0.10, @playwright/test 1.65.0. The built UI files are byte-identical apart from the Markdown renderer.

### Removed
- **The unused Tailwind CSS / shadcn-svelte scaffolding in `ui/`** (Tailwind, autoprefixer, their configuration, an
  unused `App.svelte` and component folder). No shipped page used it: the built UI is byte-identical without it.
  Tailwind 4, which Dependabot proposed, would have stopped the UI from building.

### Held back
- **celery stays on 5.6.x.** celery 5.7 stores task results as JSON, and the module hooks, import pipelines and AI
  jobs return a status JSON cannot encode: DIM Tasks would show each of them as failed. Lifted once that status is
  JSON-safe.
- **pymisp stays on 2.5.x.** pymisp 3 needs python-dateutil 3, which graphene (behind `/graphql`) does not accept yet.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.13.2`, or the 2.13.2 images / chart 1.13.2). No migration of its
own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on 2.11.x 2.12.0's
`b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.13.1] — 2026-11-11

A security hardening fix for the tutorial panel. **No schema change** — the database head stays at `e4b9c2a7f5d1`.
Only the app image changes (one browser script); the nginx and database images, and the guest-portal tunnel agent,
do not change.

### Security
- **The tutorial panel no longer uses its saved progress as stored** (code scanning alerts #54 and #55,
  "Client-side cross-site scripting"). The panel keeps a copy of each completed step in the browser's session
  storage, so a step finished just before a page change is not lost, and a step can pick up a value from the page
  address; the copy's step number was written into the panel's markup (the "Title · 3/9" label and the progress
  bar). The step had to be a number, so nothing could be injected. The copy is now rebuilt before it is used: the
  step is read as a whole number, and each saved value must follow the rules of a captured value (text up to 200
  characters, or a number). The step counts are also escaped wherever the panel draws them.

### Fixed
- A saved step that was a number but not a whole one stopped the tutorial panel from drawing on the next page; it is
  ignored now, like a step of another tutorial.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.13.1`, or the 2.13.1 images / chart 1.13.1). No migration of its
own; an install still on 2.12.x applies 2.13.0's `e4b9c2a7f5d1` at the first start, and one on 2.11.x 2.12.0's
`b7e2c9f4a1d6` before it, so take a database dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.13.0] — 2026-11-11

Tutorials: step-by-step walkthroughs that run on the real pages, five built in and as many as your team writes.
**One schema migration** (`e4b9c2a7f5d1`), additive: two new tables — take a database dump before upgrading
(migrations are one-way; `scripts/update.sh` does the dump). Only the app image changes (application code, page
templates, scripts and styles; no requirement changes); the nginx and database images, and the guest-portal tunnel
agent, do not.

### Added
- **Tutorials**, under the user menu. A panel at the bottom right says what to do, outlines where on the page, offers
  **Fill** buttons for the values to type and a **Take me there** link to the right page, and moves on by itself once
  the step is done. The tutorial follows you from page to page; it can be minimized, or stopped and later picked up
  where it was with **Continue**. Completed tutorials stay marked, and **Start again** runs one from the beginning.
  Guests of the guest portal never see tutorials.
- **Five built-in tutorials**: *Run your first investigation* (a case, several IOCs at once, a raw log date on the
  timeline, a task for a colleague), *Triage alerts from the keyboard*, *Hand over: report and close a case*, *Track a
  vulnerability across a crisis* (the catalogue, a finding on an asset, a war room and its Scope), and *Write a
  tutorial for your team* (administrators). Those that create data use the IrisInitialClient test customer, and their
  last step offers to delete what they created: the case, the war room and, for an administrator, the catalogue
  entry - only what you created during that tutorial, and only with the right to delete it you already have.
- **Settings → Tutorials** (server administrators; no new permission). Edit a built-in tutorial: your version replaces
  it for everyone, unpublishing it hides it, and **Restore** brings back the version shipped with IRIS. Write your
  own: steps with what to do, what to outline, the values to fill in, and when the step is done (the learner clicks
  Next, something appears on the page, a page opens, or IRIS saves something - a value of its reply, such as the id of
  the case just opened, can be used by the later steps). **Who sees it**: everyone, or administrators only. **Try it**
  runs what the editor holds without counting as completed. **Export** and **Import** move a tutorial between IRIS-NG
  servers as a file (format `iris-ng-tutorial/1`; an import arrives as a draft).
- The controls the built-in tutorials point at carry a `data-tour` name a team's tutorials can use too: `case-new`,
  `case-form`, `case-create`, `case-quick-add`, `case-menu`, `case-state`, `case-report`, `case-edit`,
  `case-request-review`, the case tabs `case-tab-summary` … `case-tab-evidence`, `event-date-parse`.
- REST: `/api/v2/tutorials…` (the list, start, continue and the running tutorial's progress) and
  `/api/v2/manage/tutorials…` (server administrators: the tutorials, save, delete or restore, try, import, export).

### Fixed
- Alerts: switching to the Split view after an alert had been opened in the List view hid the queue, leaving only
  the alert; Split shows both again.

## [IRIS-NG-v2.12.1] — 2026-11-10

Vulnerability tags entered like every other tag field, and dashboards that leave out the test customer. **No schema
migration.** Only the app image changes (application code and one page script; no requirement changes); the nginx and
database images, and the guest-portal tunnel agent, do not.

### Changed
- **Vulnerability tags.** The Tags field of the vulnerability form is now the tag widget the other tag fields use:
  Enter adds a tag, typing suggests the tags already used on this server and those of the bundled MISP catalog, and a
  tag still being typed when the form is saved is kept. When a vulnerability is saved, its tags join the server's tag
  list, so they are suggested on every tag field. Through the API (`POST` / `PUT /api/v2/manage/vulnerabilities…`), a
  tag may now be up to 512 characters (it was 64) and a `|` belongs to the tag instead of separating two; commas and
  line breaks still separate tags, and at most 30 are kept.

### Fixed
- Dashboards - the built-in Statistics and every dashboard someone builds - counted the cases of IrisInitialClient,
  the bootstrap customer kept for testing, what those cases hold and its alerts, and offered it in the Customer filter
  and the editor's customer and case lists. They now leave it out entirely, as the Metrics page always has.

## [IRIS-NG-v2.12.0] — 2026-11-10

War-room categories, archive and datastore, a Vulnerabilities layer on the case graph, and three code-scanning
findings closed. **One schema migration** (`b7e2c9f4a1d6`), additive: three new tables and three new columns on
`war_room` — take a database dump before upgrading (migrations are one-way; `scripts/update.sh` does the dump). Only
the app image changes (application code, page templates and scripts; no requirement changes); the nginx and database
images, and the guest-portal tunnel agent, do not.

### Added
- **War-room categories.** One shared list in a sidebar of the War Rooms page: All, Uncategorised and each category
  with its count, the choice remembered per browser. Anyone adds or renames a category; deleting one is for its
  creator or a server administrator, and only takes its rooms out of it. A room's leads file it by dragging its card
  onto a category, through the card's Move menu, or when they create it.
- **Archiving a war room.** A lead (or a server administrator) archives a room from its card or its header. An
  archived room keeps its state and everything in it, and still works; it waits in the Archived section at the bottom
  of the War Rooms page, with a banner in the room, until it is restored. Archived is neither closed nor deleted.
- **A datastore for each war room**, opened from the room header: folders, and files with a description and tags.
  Observers browse and download; responders, leads and portal guests upload (100 MB a file, 20 at once, or drop files
  on the list), rename, replace and move; deleting is for whoever created the file or folder, or a lead, and deleting
  a folder moves what it held up one level. A closed room's datastore is read-only. Stream attachments lists the files
  posted in the Stream. Any file can be copied as a Markdown link, or copied into the datastore of a case attached to
  the room (folder "War rooms"; full access to that case is needed, and guests cannot).
- **A Vulnerabilities layer on the case graph.** Every catalogue entry with an open finding (under analysis, affected
  or mitigated) on a case asset is an ellipse coloured by its severity, linked to each asset it affects. An affected
  asset that is on no timeline event joins the map while the layer is on.
- REST: `/api/v2/war-rooms/categories`, `/api/v2/war-rooms/<id>/archive` (POST archives, DELETE restores),
  `/api/v2/war-rooms/<id>/category` and `/api/v2/war-rooms/<id>/datastore/…`.

### Changed
- A war room's `archived_at` now reports when it was archived; the time it was closed is `closed_at` (until now
  `archived_at` carried the close time). The room list also returns `archived`, `category_id` and `can_manage`, and
  takes `?archived=0` or `?archived=1`.

### Fixed
- `GET /api/v2/case-queue` answered 500 when `per_page` or `page` carried one of the control characters
  U+001C–U+001F around the number, and a dashboard's `f_<key>=` filter failed the same way; they now read the number.
  The same change closes code scanning alerts #51–#53 (number patterns that opened with `\s*`).

## [IRIS-NG-v2.11.0] — 2026-11-09

A new Alerts page, a case queue on Overview, dashboards you build yourself, and the old Dashboard page retired.
**Two schema migrations** (`b2d7f4a9c1e6` → `d4c8e1f7a3b9`), both additive: one index and one new table — take a
database dump before upgrading (migrations are one-way; `scripts/update.sh` does the dump). Only the app image
changes (application code, page templates, scripts and stylesheets; no requirement changes); the nginx and database
images, and the guest-portal tunnel agent, do not.

### Added
- **Alerts is now a triage queue.** Three views, remembered per browser: Split (the queue beside the selected alert),
  List (one line per alert) and Board (open alerts in columns, unassigned by severity or assigned by status; drag a
  card to change it, or Take it). The page opens on the open queue; quick tabs My queue, Unassigned, Escalated and
  All open carry their counts, and the address reproduces the view.
- **A search language for alerts**, read on the server: `field:value`, `*` and `?` wildcards, `>=` `<=` `>` `<` on
  severity and dates, ranges `[a TO b]`, `AND` / `OR` / `NOT` / `-` and brackets, or plain words over the title,
  description, source, source reference and tags. Conditions appear as chips, suggestions come from your own
  statuses, customers and users, and a mistake is reported at its position instead of returning an empty list.
- Alerts in a cluster collapse into one expandable row. The detail pane has Overview, Investigation, Assets, Cluster,
  IOCs, Raw event, Timeline, Notes, Comments and Graph tabs. Also: batch actions, keyboard triage (`j` `k` `e` `m` `x`
  `/` Enter Esc) and a New alert form for anything that did not come in through a feed.
- **Overview is now a case queue**, filtered, sorted and paged on the server: search, Show closed, four quick-filter
  chips, a filter builder with saved filters, a seven-step stage bar and an idle time per case, and a side panel with
  the stage track, the details, task counts and the executive summary. Cases with no owner now appear.
- **Dashboards you build yourself** (`/dashboards`). Sections of widgets over cases, alerts, IOCs, assets, tasks,
  timeline events, evidence, notes and time entries: counts, sums, averages, medians, percentages and lists, as
  numbers, donuts, pies, bars, lines and tables, with a filter bar and a date range. A shared dashboard is read-only
  to everyone but its owner and server administrators, and shows each viewer only what they can open. A built-in
  Statistics dashboard is included, and Metrics is unchanged.
- **Global tasks on Home**, beside My pending tasks: add, edit and delete, with a status menu on each row and finished
  tasks hidden until you show them. My pending tasks gets the same status menu.
- REST: `/api/v2/alert-queue` (read-only), `/api/v2/case-queue` and `/api/v2/custom-dashboards`.

### Changed
- The sidebar's Dashboard entry opens the new Dashboards page and keeps its icon.
- The logo and the site root now go to Home. Sign-in already did.

### Removed
- **The old Dashboard page.** Its address forwards to Home, so links and bookmarks keep working. What it showed is on
  Home (your cases, tasks and reviews), Overview (Import, New case) and Metrics (case counts, opened vs closed). The
  Global tasks table's Export and Copy buttons and its right-click module actions did not move with it.

### Fixed
- Global tasks could not be added or edited: their dialog had been left on the Inventory page since 2.0.0.
- Changing only a case's state wiped its reviewer and reset its review status (the state menu in the case header, and
  any API client sending just `state_id`).
- Saving a filter always failed with "user: Missing data".
- `GET /overview/filter` returned a 500 when a visible case had no open date.
- Cancelling a batch delete of alerts left a permanent "being deleted" overlay.
- Times in Home's Case activities were read as local time instead of UTC.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.11.0`, or the 2.11.0 images / chart 1.11.0). Two migrations run
at the first start, ending at `d4c8e1f7a3b9`. No permission bit is added. Scripts that read the old page's HTML at
`/dashboard` now get a redirect to Home; the API routes it used are unchanged.

## [IRIS-NG-v2.10.1] — 2026-11-08

A security hardening fix for the war-room Stream. **No schema change** — the database head stays at
`f3b8d6a1c9e4`. Only the app image changes (one browser script); the nginx and database images, and
the guest-portal tunnel agent, do not change.

### Security
- **The Stream's attachment chips no longer reuse a value read from the page** (code scanning alert
  #50, "DOM text reinterpreted as HTML"). When a file was attached or removed, the composer it
  belonged to - named by the page's own `data-where` attribute - was written back into the chips'
  markup. The page only ever writes "main" or "thread" there, and any other value stopped the code
  before it drew anything, so nothing could be injected; the value is now re-derived, so only
  "thread" or "main" ever reaches the markup. An unexpected value attaches to, or removes from, the
  main composer instead of failing. Attachments look and behave as before.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.10.1`, or the 2.10.1 images / chart 1.10.1). No
migration of its own; an install still on 2.9.x applies 2.10.0's five migrations at the first start
(ending at `f3b8d6a1c9e4`), and one on 2.8.x 2.9.0's `e7a3f9c2d6b1` before them, so take a database
dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.10.0] — 2026-11-08

Vulnerability management, asset flags and war-room decisions, and war rooms rebuilt around a Board, a
three-column Stream and a Scope workspace. **Five schema migrations** (`58207f87c9e2` → `b6d1e4f8a2c7` →
`c5e9a2f7d4b8` → `e1d7b4a9c3f6` → `f3b8d6a1c9e4`), all additive: new tables, two new columns and a backfill of
each war room's activity history — take a database dump before upgrading (migrations are one-way;
`scripts/update.sh` does the dump). Only the app image changes (application code, page templates, scripts,
stylesheets, and one new Python requirement, `cvss==3.6`); the nginx and database images, and the guest-portal
tunnel agent, do not.

### Added
- **Intel → Vulnerabilities**, a vulnerability catalogue: public entries (CVE, GHSA, vendor advisories) and
  private ones numbered `IRIS-VULN-<year>-<NNNN>`, with CVSS 2.0 / 3.x / 4.0 vectors scored automatically (the
  severity follows the score unless set by hand), EPSS, CISA KEV, exploit maturity, patch availability, CWEs,
  affected products, references, aliases, TLP and tags. A CVE can be filled from cve.org and synced later (only
  the CVE id leaves the instance, through the configured proxy; Settings → System turns the lookups off).
  Administrators merge duplicates and delete entries.
- **Vulnerability findings** on case assets and on customer-registry assets: CISA VEX remediation status,
  exploitation status, due date, owner, detection, versions, verification, linked events and IOCs, a change
  history, and an optional approved war-room decision cited as the reason. On the case Assets page each asset has
  a Vulnerabilities tab and the list a shield coloured by its most severe open finding; the catalogue's Case
  filter lists one case's vulnerabilities across its assets. IOCs of type vulnerability link to their entry.
- **Asset flags**: status facts on case assets (isolated, credentials reset, restored…) from a list an
  administrator manages in Settings → Asset flags — each a status, a "done" or an exception, optionally requiring
  a written reason or an approved war-room decision. The Assets page shows them as chips, filters on them and
  keeps their history.
- **War-room Decisions**: a register numbered D-1, D-2… per room, with a rationale, an owner, a target date,
  optional approvers who vote, what it applies to (the room, cases, assets), and its trail; implemented, reopened
  and superseded states; status chips with counts; promotion of `/decision` chat messages; a new notification
  when a decision awaits your approval. A decision already taken can be recorded as approved.
- **War-room Board**, the tab a room opens on: a row of indicator tiles (compromised assets, open decisions,
  exceptions, open tasks, flags, open / exploited / overdue / KEV vulnerabilities), case cards, open decisions,
  open tasks, notes, and Needs attention — only what nobody has acted on yet. Every tile opens the matching tab,
  filtered. A lead lays the board out for everyone; anyone can customise their own view.
- **War-room Stream in three columns**: Conversation (topics, threads, decisions and pins, slash commands), the
  chat, and an Activity panel with lanes, filters, folded bursts and per-case / per-kind mutes, routed per person
  (Activity settings, saved to the profile). Messages can be edited, deleted and reacted to; replies live in
  threads that notify their followers (new notification event); topics can be archived; files and pictures can be
  attached (25 MB each); an emoji picker. Every change in a room — members, guests, teams, notes, tasks,
  timelines, SitReps, attached cases, tracked vulnerabilities — now writes an activity line with who made it, and
  existing rooms get their history back-filled.
- **War-room Scope**, a workspace over the attached cases you can open, in sub-tabs: **Assets** (type, IP,
  customer, compromise and analysis status, flags, IOCs, open findings, last update; grouped by case or
  vulnerability; a flag board where a card dropped on a flag sets it; select assets to set or remove flags, set a
  status, record a vulnerability or push them into other cases; copy a group as a table or CSV), **IOCs** (one row
  per indicator, one column per case, pushed into the cases missing it), **Customers** (the scope summed per
  customer), **Vulnerabilities** (moved here from its own room tab) and **Staging** (assets and IOCs kept in the
  room with the cases they are meant for, pushed later). **Add asset / Add IOC** create one object in several
  cases at once (or stage it), **Export** writes the IOCs as a blocklist, CSV or STIX 2.1, and **Attach from
  Assets Manager** puts customer-registry assets in the room's scope. A copy that would mix customers' data asks
  for confirmation first, naming the customers.

### Changed
- War rooms open on their Board; the tabs run Board, Stream, Scope, Decisions, Summary, Timelines, Tasks, Notes,
  SitReps, Cases, Members, Teams, Correlation. Notifications link to the tab they are about (`?pane=`); the old
  `?pane=vulnerabilities` opens the Scope's Vulnerabilities sub-tab.
- Every change made from a war room's Scope goes through the case's own paths (history, case activity, module
  hooks) and needs full access to that case; observers, guests and closed rooms change nothing, and guests never
  get the Scope or the vulnerability views.
- About 50 new help entries (470 in all).

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.10.0`, or the 2.10.0 images / chart 1.10.0). Five
migrations run at the first start, ending at `f3b8d6a1c9e4`; the activity back-fill reads each room's existing
rows once. No permission bit is added: the vulnerability catalogue is open to every user (merge and delete need
server administrator), and everything case-bound follows case access.

## [IRIS-NG-v2.9.4] — 2026-11-05

A maintenance release for the tools that build the browser bundle. **No schema change** — the
database head stays at `e7a3f9c2d6b1`. The app image is 2.9.3's apart from the version it reports:
the release build resolved the same Python packages, and the application code and the browser
bundle are identical. The nginx and database images and the guest-portal tunnel agent do not
change.

### Security
- **minimatch 10.2.6 → 11.0.4 in the build tools, pinned through `ui/package.json`'s `overrides`
  (Dependabot alert #174).** Closes GHSA-g3hv-75wg-m249: with `optimizationLevel` 2, a crafted
  glob pattern made minimatch generate an exponential number of pattern variants and then compare
  every pair. minimatch is used only by the linter (eslint), which never sets that option and only
  reads the repository's own patterns, and the image build does not run the linter; nothing of it
  ships in an image. The fix exists only in minimatch 11, which eslint does not declare yet, hence
  the override: eslint lints the same files with the same findings, and the browser bundle is
  byte-identical.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.9.4`, or the 2.9.4 images / chart 1.9.4). No
migration runs; an install still on 2.8.x applies 2.9.0's single migration (`e7a3f9c2d6b1`) at the
first start, so take a database dump first (`scripts/update.sh` does). An install already on 2.9.3
gains nothing it would notice.

## [IRIS-NG-v2.9.3] — 2026-11-05

A maintenance release for the end-to-end test harness. **No schema change** — the database head
stays at `e7a3f9c2d6b1`. The app image is 2.9.2's apart from the version it reports: a fresh build
resolves the same Python packages, and the application code and the browser bundle are identical.
The nginx and database images and the guest-portal tunnel agent (cloudflared 2026.10.7) do not
change.

### Security
- **follow-redirects 1.16.1 → 1.16.2 in the end-to-end test harness (Dependabot #172).** Closes
  GHSA-mrwp-f3q8-3g9p: a `sensitiveHeaders` list created in another JavaScript realm (a `vm`
  context) was discarded, so the custom credential headers it named were kept on a redirect to
  another host. It reproduces on 1.16.1 and not on 1.16.2. The package belongs to the test
  harness's readiness poll only, which sets no such list (and axios, which the poll goes through,
  copies one into a new array anyway); nothing of it ships in an image.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.9.3`, or the 2.9.3 images / chart 1.9.3). No
migration runs; an install still on 2.8.x applies 2.9.0's single migration (`e7a3f9c2d6b1`) at the
first start, so take a database dump first (`scripts/update.sh` does). An install already on 2.9.2
gains nothing but the new version number.

## [IRIS-NG-v2.9.2] — 2026-11-05

A dependency release. **No schema change** — the database head stays at `e7a3f9c2d6b1`. The app
image changes in Python packages only (the application code and the browser bundle are identical
to 2.9.1), and the guest-portal tunnel agent gets a newer cloudflared; the nginx and database
images do not change.

### Changed
- **pypdf 6.21.2 → 6.21.4 (Dependabot #167, also part of #170)**, which fills the bundled FEMA
  forms for the war-room ICS PDF export. Fixes seven denial-of-service advisories on crafted PDF
  files (GHSA-42gh-23hr-vphw, GHSA-4vqv-7265-gm2w, GHSA-62m5-6wh8-28x7, GHSA-x3rh-gjgm-fmqc,
  GHSA-5849-834g-hvw5, GHSA-cggf-277g-3q54, GHSA-mfr5-77xh-9j7h). None is reachable: IRIS-NG only
  opens its own bundled forms, and all seven export identically on both versions.
- **cloudflared 2026.10.4 → 2026.10.7 in the guest-portal tunnel agent (Dependabot #168).** Fixes
  a regression in the maximum number of concurrent HTTP/2 streams in the builds made with Go 1.27
  (a tunnel falls back to HTTP/2 where QUIC is blocked) and updates two of its own dependencies
  (go-chi 5.5.0, go-jose 4.1.6). The agent starts, connects, serves the portal and restarts
  cloudflared after a crash as before. It is still built with Go 1.27.3, so 2026.10.2's distrust
  of the compromised eMudhra intermediates stays in.
- **azure-keyvault-secrets 4.11.3 → 4.12.0, WTForms 3.3.1 → 3.3.2, Flask-SocketIO 5.7.0 → 5.7.1
  (Dependabot #170).** Azure Key Vault, used only when `AZURE_KEY_VAULT_NAME` is set: hardened
  handling of cached authentication challenges, a backslash in the vault URL's host is refused,
  and the default service API version is now 2026-04-01. WTForms: a numbering fix for nested
  `FieldList`s, which IRIS-NG's forms do not use; every form renders and validates identically.
  Flask-SocketIO now requires python-socketio 5.18 or newer (below).
- **Unpinned packages in the rebuilt image:** python-socketio 5.17.0 → 5.18.1, which refuses an
  event that arrives while a Socket.IO connect handler is still running instead of dispatching it
  (IRIS-NG has no connect handler that authenticates); kombu 5.6.2 → 5.7.0, which no longer
  installs `tzdata` (time zones still resolve, from the image's system database); amqp 5.4.2,
  billiard 4.3.2, Deprecated 3.0.1, pydantic 2.14.3, pydantic-core 2.50.4 and typing-inspection
  0.4.5. Checked on the rebuilt image: every module imports, app and both workers start cleanly,
  and GraphQL, a `.docx` report, case create and delete, the ICS PDF export and every test suite
  give the same results as before.
- Build-time only: eslint 10.13.0 → 10.14.0 and globals 17.13.0 → 17.14.0 (Dependabot #169); the
  built browser bundle is byte-identical.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.9.2`, or the 2.9.2 images / chart 1.9.2). No
migration runs; an install still on 2.8.x applies 2.9.0's single migration (`e7a3f9c2d6b1`) at the
first start, so take a database dump first (`scripts/update.sh` does). **With the guest portal
enabled, `scripts/update.sh` rebuilds the tunnel agent** and so picks up cloudflared 2026.10.7;
Settings → Guest Portal shows the version it reports. To rebuild the agent alone, from the clone:
`docker compose -f docker-compose.dev.yml -f docker-compose.portal.yml build --pull tunnel`, then
the same with `up -d tunnel`. A quick tunnel gets a new hostname whenever it restarts; a named
tunnel keeps its own.

## [IRIS-NG-v2.9.1] — 2026-10-30

A security hardening fix for the help icons. **No schema change** — the database head stays at
`e7a3f9c2d6b1`. Only the app image changes (one application module and one script); the nginx and
database images, and the guest-portal tunnel agent, do not change.

### Security
- **A help tip's links are built only from the glossary itself** (code scanning alert #49, "DOM
  text reinterpreted as HTML"). The "All terms" link in a pinned tip was assembled from the
  icon's own page attribute. That attribute could only ever name an existing glossary term and
  sat after the `#` of the link, so it could not change where the link went, but the link now
  takes the term's key from the glossary data, URL-encoded, and a tip writes a link only for an
  `http(s)` address or a path on this server — anything else, such as a `javascript:` address,
  gives no link at all. Tips look and behave as before.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.9.1`, or the 2.9.1 images / chart 1.9.1). No
migration runs; an install still on 2.8.x applies 2.9.0's single migration (`e7a3f9c2d6b1`) at the
first start, so take a database dump first (`scripts/update.sh` does).

## [IRIS-NG-v2.9.0] — 2026-10-30

Help icons across the interface, and four fixes. **One schema migration (`e7a3f9c2d6b1`)**, a
single nullable column on `user` — take a database dump before upgrading (migrations are one-way;
`scripts/update.sh` does the dump). Only the app image changes (application code, page templates,
scripts and stylesheets); the nginx and database images, and the guest-portal tunnel agent, do not.

### Added
- **(i) help icons.** Every page with a navigation bar, Manage included, carries an (i) beside the
  fields, columns, settings and sections that need explaining — about 420 definitions. Hover to
  read one; click it (or press Enter) to keep it open and use its links; Esc or a click elsewhere
  closes it. Where a field takes its value from a list (severity, case state, classification, IOC,
  asset and evidence type, task and alert status, resolution), the tip also shows what the chosen
  value means on this server: the descriptions administrators edit under Manage.
- **A Glossary page** (`/help/glossary`, in the user menu and behind "All terms" in every tip)
  lists every definition on one searchable page, with this server's values. "Learn more" in a tip
  opens the matching wiki section.
- **My settings → "Show help icons"** hides the icons for you; the Glossary stays.
- **War-room guests** see, on the guest portal, the definitions of what they can use in the room.

### Fixed
- **Selecting several alerts reassigned their owners.** Setting a status, closing with a note or
  assigning on several alerts at once made you the owner of every alert after the first unowned
  one — alerts someone else owned included — and "Assign to <someone>" gave the unowned alerts to
  you instead. Owned alerts now keep their owner, unowned ones become yours only when no owner is
  chosen, and Assign gives every selected alert to the person picked.
- **A timeline CSV moved events entered with an offset.** "Download as CSV" wrote each event's UTC
  time next to the offset it was typed in, and the import reads the time in that offset, so
  importing a downloaded file (into another case, say) moved those events by their offset: an
  event typed 00:02 at −07:00 came back at 14:02 UTC, and anyone reading the file got the wrong
  time too. The file now holds each time as it was entered, next to its offset, and both imports
  (master and working timeline) read it the same way. Files downloaded before this release still
  carry the old pairing.
- **"File is IOC" in the datastore never reached the case.** The file's SHA-256 was created as an
  IOC that belonged to no case (and only when the hash existed nowhere on the server), so it never
  appeared on the IOC tab. It is now added to the case's IOCs (type sha256, TLP:AMBER, tag
  `datastore`) unless the case already holds it.
- **Editing a seeded value's description duplicated it.** At start-up IRIS-NG re-creates missing
  seeded lookup values, and it compared the description as well as the name, so an evidence type,
  IOC type, case state or classification whose description an administrator had edited was added
  a second time at the next restart. Seeded values are now matched by name. Duplicates created
  before this release are left in place.
- **The HTTPS proxy setting was overwritten with the HTTP proxy** each time Settings was saved: the
  field showed the HTTP proxy's value.
- **Interface text that contradicted the software**: the IOC CSV format hint (tags come before
  TLP), the evidence form's note that the file never leaves the browser (the evidence-type
  suggestion sends its first 4 KB to the AI backend), the inventory wipe and overdue notes, the
  summary-verification note in Settings, and several war-room, mail-rule and timeline-filter
  descriptions.

### Changed
- The seeded severity, alert-status and task-status descriptions that only repeated the value's
  name (or were empty) now describe the value. A description an administrator has changed is kept.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.9.0`, or the 2.9.0 images / chart 1.9.0). One
migration runs at the first start (`e7a3f9c2d6b1`, the nullable `user.has_help_tips` column); every
existing user sees the icons until they turn them off.

## [IRIS-NG-v2.8.10] — 2026-10-30

Page-load and accessibility fixes. **No schema change** — the database head stays at
`c4d9a2e7f1b3`. Only the app image changes (page templates, application code and one stylesheet);
the nginx and database images, and the guest-portal tunnel agent, do not change.

### Fixed
- **The case Summary page jumped while it loaded.** The Executive Case Summary panel first showed
  "No AI summary yet" and replaced it with the cached summary a moment later, which pushed the case
  summary card off the screen whenever the two cards sit one above the other. The page now arrives
  with the cached summary already drawn. "No AI summary yet" appears only when there is no summary;
  if the summary cannot be read, the panel says it is loading and fetches it as before. Generate,
  Refresh and the Review / Audit tabs are unchanged.
- **Every page moved down when a strip appeared.** The "a newer release is available" strip and the
  Settings → Banners announcements were added to the top of the page after it had been drawn,
  moving everything below them. They now arrive with the page. The release strip arrives this way
  while the server's last check is under six hours old; just after a restart, or once that answer
  is older, it is fetched as before.
- **Smaller movements while a page loads.** The page font is fetched before the first draw
  (headings changed width a moment later and could re-wrap the summary panel's header), the summary
  panel's Refresh icon keeps its size while the icon font loads, and the two summary cards hold
  their final widths from the start.
- **Screen-reader names and landmarks.** The icon-only buttons in the top bar and the quick
  sidebar's close link have names, the quick sidebar's tabs are announced as tabs, every page marks
  its main content area, and the minimized sidebar's links keep their names (their labels are now
  hidden from view instead of removed).

Measured with Chrome Lighthouse on a case page: layout shift 0.596 → 0.018, performance 75 → 99,
accessibility 66 → 89.

### Changed
- **Links inside written text are underlined** — case descriptions, notes, comments, task
  descriptions and the asset, IOC, event and evidence descriptions — so they no longer rely on
  colour alone. Other links (menus, buttons, the case and object lists) keep their look.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.8.10`, or the 2.8.10 images / chart 1.8.10).
No migration runs.

## [IRIS-NG-v2.8.9] — 2026-10-29

Two interface fixes and three dependency updates. **No schema change** — the database head stays
at `c4d9a2e7f1b3`. Only the app image changes (page templates, one vendored browser library and
one Python package); the nginx and database images, and the guest-portal tunnel agent, do not
change.

### Fixed
- **Announcement banners were hidden under the top bar.** A banner set under Settings → Banners,
  and the "a newer release is available" strip, were drawn behind the fixed top bar (fully hidden
  on some screens, a sliver on others, nothing at all on Home) and left an empty band above the
  page. Both strips now sit directly under the top bar on every page, with the page starting right
  below them; the release strip stays above the announcements. Showing, dismissing or expanding a
  strip also moves the Timeline page's analysis and working-timeline panels with it straight away.
  The 403 page, which centres its content, shows no strip.
- **Add / Edit windows for Evidence, Assets, IOCs and Tasks closed on a click outside them (#156),**
  discarding whatever had been typed. They now stay open, as the Add Event window already did; Esc,
  the close button and Cancel still close them. Other windows keep closing on a click outside.

### Changed
- **marked 18.1.1 → 18.1.2 (Dependabot #160)**, the Markdown renderer behind notes and every other
  Markdown view. A parser fix release; three of its fixes change how some notes render:
  - a line starting with `#` and no space (such as a ticket number, `#4521`) written directly under
    a list item now stays part of that item instead of starting a new paragraph;
  - a tab after the `>` of a quote is kept as indentation;
  - an HTML block whose tag name is followed by a tab is recognised as HTML.

  Everything else in note-shaped Markdown (section tables, defanged IOC links, datastore images and
  file links, task lists, quotes, code) renders identically, and parsing is about 20% faster.
  autoprefixer 10.6.2 and svelte 5.57.3 rode along in the same update; neither changes any built
  file.
- **azure-identity 1.26.0 → 1.27.0 (Dependabot #161)**, used only when the configuration is read
  from Azure Key Vault. It adds an AKS identity-binding option and fixes three credential types
  IRIS-NG does not use; Key Vault configuration behaves identically.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.8.9`, or the 2.8.9 images / chart 1.8.9).
No migration runs.

## [IRIS-NG-v2.8.8] — 2026-10-29

A dependency release. **No schema change** — the database head stays at `c4d9a2e7f1b3`. Only the
app image changes (one Python package and one vendored browser library); the application code is
identical to 2.8.7, and the nginx and database images, and the guest-portal tunnel agent, do not
change.

### Changed
- **xss 1.0.16 → 1.0.17 (Dependabot #158)**, the HTML filter behind note rendering and the
  escaping of alert, IOC and asset fields. It now falls back to its default handling when an
  option such as `escapeHtml` or `onTag` is null or not a function, treats a null allowlist as
  unset, and makes `filterXSSWithResult()` copy only the caller's own options. IRIS-NG calls the
  filter with no options or with an explicit allowlist, so its output is unchanged: the default
  filter and the note filter give identical results on 1.0.16 and 1.0.17 over note-shaped
  Markdown and hostile HTML, including with a polluted `Object.prototype`. The built
  `assets/js/plugin/xss/xss.js` is the only file of the browser bundle that changes.
- **WTForms 3.3.0 → 3.3.1 (Dependabot #159).** Keeps the form prefix when a `FieldList` renumbers
  its entries, and the `URL` validator no longer slows down exponentially on hostnames with long
  runs of dashes (a label with 36 dashes took over a second on 3.3.0). IRIS-NG's forms use
  neither, and every form renders and validates identically on both versions.

### Not taken
- **The devcontainer's Python 3.12 → 3.15 (Dependabot #157).** The devcontainer runs the same
  interpreter as the app image (`python:3.12-slim`), so it moves only together with it; Dependabot
  now leaves `devcontainers/python` minor and major versions alone.

### Upgrading
Update as usual (`scripts/update.sh --ref IRIS-NG-v2.8.8`, or the 2.8.8 images / chart 1.8.8).
No migration runs.

## [IRIS-NG-v2.8.7] — 2026-10-27

A bug-fix release for the MISP sync module. **No schema change** — the database head stays at
`c4d9a2e7f1b3`. Only the app image changes (the MISP sync module and
`scripts/misp_sync_repair.py`); the nginx and database images, and the guest-portal tunnel agent,
do not change.

### Fixed
- **MISP sync: IOCs whose value MISP's validation refuses never reached the case's event.** MISP
  checks each attribute's value against its type and rejects an attribute that does not fit, so
  these IOCs were never added and the MISP application log recorded a validation error for each.
  The module now sends them in a form MISP accepts:
  - a hostname without a domain part (a workstation name such as `DESKTOP-1A2B3C`; MISP's
    hostname type needs a dot and a top-level part of at least two characters) goes as type
    `other`, in the Network activity category where the MISP allows it, and still takes part in
    correlation;
  - a bare hash typed `filename|sha256` (or another `filename|<hash>` type) goes as the hash
    type;
  - a port written with its protocol (`tcp/8070`, `8070/udp`) goes as the number;
  - a line break inside a value becomes one space, and surrounding whitespace is trimmed.

  When the type changes, the attribute's comment records the IRIS type (`iris_type=hostname`), and
  when the value changes beyond whitespace it records the value as typed (`iris_value=tcp/8070`).
  An IOC whose value does not fit its type at all, such as a URL typed `ip-dst` or a bare filename
  typed `filename|sha256`, is still refused: change its type in IRIS and it syncs.

### Changed
- `scripts/misp_sync_repair.py` compares an attribute's value with its IOCs' values as the sync
  sends them, so an attribute holding `8070` for an IOC typed `tcp/8070` is not reported as
  damaged.

### Upgrading
Update, then run `scripts/misp_sync_repair.py` (the command is in the 2.8.6 notes below): the IOCs
MISP refused are listed as IOCs without an attribute, and `--apply --sync-missing` adds them.

Checked against a stand-in MISP that applies MISP 2.5.32's validation to these types: each shape
above is accepted and its comment carries the note, a hostname with a domain part and a complete
`filename|sha256` value go unchanged, a recreated port IOC finds the attribute holding the number,
and a URL typed `ip-dst` and a bare filename typed `filename|sha256` are still refused with nothing
added.

## [IRIS-NG-v2.8.6] — 2026-10-27

A bug-fix release for the MISP sync module. **No schema change** — the database head stays at
`c4d9a2e7f1b3`. Only the app image changes (the MISP sync module and one new script); the nginx
and database images, and the guest-portal tunnel agent, do not change.

### Fixed
- **MISP sync: each new IOC overwrote the case's first MISP attribute instead of adding its own
  (MISP 2.5.32 and earlier).** Before adding an attribute for an IOC it has not synced yet, the
  module looks in the case's MISP event for an attribute that already carries that IOC's marker
  (`dfir_ioc_uuid=…` in the comment). Up to MISP 2.5.32, MISP's attribute search does not support
  the full-text filter that lookup used and ignores it without an error, so the search returned
  every attribute of the event and the module took the first one as the IOC's own. Every IOC after
  the first was linked to that attribute and updated it in place: its value and comment were
  replaced and the IOC's tags were added to it, so a case's event ended up with a single attribute
  holding the latest IOC's value and every IOC's tags, while the module's task log reported
  success. On MISP 2.5.33 and later the filter is honoured, but it replaces the event filter and
  matches a whole field, so the lookup never found anything there: IOCs were added correctly, but
  an IOC whose link was lost could not be matched to its attribute again.
  The lookup now behaves the same on both: it checks every attribute MISP returns and reuses one
  only when it belongs to the case's event and carries the IOC's marker, or the IOC's type and
  value. Anything else gets a new attribute. Several IOCs with the same type and value still share
  one attribute, since MISP keeps one per event.

### Added
- **`scripts/misp_sync_repair.py`** finds what the bug left behind and repairs it. Run it in the
  app container (the container name of a Docker Compose install):
  ```
  docker exec -w /iriswebapp -e PYTHONPATH=/iriswebapp iriswebapp_app \
      python /iriswebapp/scripts/misp_sync_repair.py
  ```
  On its own it only reports: each MISP attribute linked to IOCs of different types or values, or
  holding a value none of its IOCs has, and each IOC with no MISP attribute; `--case <id>` limits
  it to one case. `--apply` soft-deletes each damaged attribute (MISP keeps it under the event's
  Deleted view) and syncs its IOCs again, so each gets its own attribute and tags;
  `--sync-missing` also syncs the IOCs that have none.

### Upgrading
If the MISP sync module runs against MISP 2.5.32 or earlier, turn off its "Trigger on IOC create"
and "Trigger on IOC update" settings (Manage → Modules) until you have updated, so no more
attributes are overwritten. Update, run the repair report, then run it again with `--apply` (and
`--sync-missing` if it lists IOCs without an attribute), and turn the two settings back on.

Checked against a stand-in MISP answering as 2.5.32 and as 2.5.33 and later: new IOCs each get
their own attribute and tags, an edit changes only its own attribute, a lost link is found again
by the marker, a recreated IOC reuses its predecessor's attribute, an attribute in another case's
event is never reused, and the repair script gives each damaged IOC its own attribute again while
leaving legitimately shared ones alone.

## [IRIS-NG-v2.8.5] — 2026-10-26

A security and dependency release. **No schema change** — the database head stays at
`c4d9a2e7f1b3`. The app image changes (Python packages and two vendored browser libraries), and
so does the guest-portal tunnel agent, which every install builds locally; the application code
is identical to 2.8.4, and the nginx and database images do not change.

### Security
- **Guest-portal tunnel agent: cloudflared pinned to 2026.10.4.** cloudflared before 2026.10.2
  trusts eight eMudhra (emSign) intermediate certificates whose private keys are weak, so anyone
  holding them can issue a certificate for any site (Cloudflare's notice of 2026-10-20; Go's
  `crypto/x509` now refuses chains through them, CVE-2026-111943). The agent was built from
  `cloudflare/cloudflared:latest`, and `docker compose up --build` (which `scripts/update.sh`
  runs) never re-downloads a `latest` image it already has, so every install kept the cloudflared
  it first built with; an agent first built in September runs 2026.9.x. The tag is now pinned and
  Dependabot tracks it. 2026.10.4 also restricts the debug endpoints on cloudflared's metrics
  server. **Updating to 2.8.5 with `scripts/update.sh` rebuilds the agent** when the guest portal
  is enabled; Settings → Guest Portal shows the version it reports. To rebuild the agent alone,
  from the clone: `docker compose -f docker-compose.dev.yml -f docker-compose.portal.yml build
  --pull tunnel`, then the same with `up -d tunnel`. A quick tunnel gets a new hostname whenever
  it restarts; a named tunnel keeps its own.
- **Tunnel agent base image Alpine 3.20 → 3.24 (Dependabot #150).** Alpine 3.20 has been end of
  life since 2026-04-01 and no longer receives fixes. Checked against Alpine's maintained security
  data, its package versions (curl, OpenSSL, jq, BusyBox, musl and others) matched about 130
  advisories; the 3.24 image matches none. The agent behaves exactly as before.
- **xss (js-xss) 1.0.15 → 1.0.16 (Dependabot #151)**, the HTML sanitiser every page loads. It now
  ignores inherited object properties when reading its options and allowlists: if another script
  on a page had polluted `Object.prototype`, 1.0.15 let a `<script>` tag through the filter that
  renders notes, and 1.0.16 escapes it. It also refuses non-HTTP(S) schemes in form `action` /
  `formaction` under a custom allowlist (IRIS-NG's allowlist has no form elements). Notes and other
  content render exactly as before.
- **certifi 2026.10.23** (picked up by the rebuild): removes two eMudhra roots (emSign Root CA -
  C1, emSign ECC Root CA - C3) from the certificate bundle IRIS-NG uses for outbound HTTPS (MISP,
  AI backends, the update check).
- **setuptools floor raised to 84.2.1 (Dependabot #154).** Rules out the releases with
  GHSA-xmj3-9gf7-h52w (Windows only; not reachable here). The image already installed 84.2.1.

### Changed
- WTForms 3.2.2 → 3.3.0 and alembic 1.20.0 → 1.20.1 (Dependabot #153). Every form renders and
  validates as before, including the CSRF check; the boot migration runs unchanged.
- ace-builds 1.45.2 (the notes editor; a soft-keyboard deletion fix), vite 8.3.5 with rolldown
  1.2.15 (the built bundles differ only in comments) and, in the end-to-end harness, dotenv 18.0.9
  (Dependabot #151).
- Dependabot now also watches the tunnel agent's Dockerfile, and holds three updates that cannot
  apply as proposed: Chart.js 3 and later (a rewrite — the dashboard, Inventory and Metrics charts
  need porting first; #152), marshmallow-sqlalchemy 1.6 and later (requires marshmallow 4; part
  of #153) and python-dateutil 3 (graphene, behind `/graphql`, requires an earlier version; #155).

Checked on the rebuilt images: the app image differs from 2.8.4 in exactly the packages above
(plus wcwidth, a command-line helper) and the two vendored libraries; no broken requirements;
every module imports; app and both workers start cleanly; GraphQL, a `.docx` report, case create
and delete, login and every test suite give the same results as before. The tunnel agent
connects, reports cloudflared 2026.10.4, serves the guest portal and restarts cloudflared when it
stops.

## [IRIS-NG-v2.8.4] — 2026-10-23

A security release for two Python packages in the app image. **No schema change** — the database
head stays at `c4d9a2e7f1b3`. Only the app image changes; the application code is identical to
2.8.3, and the nginx and database images do not change.

### Security
- **idna 3.3 → 3.20.** The image was held on idna 3.3 by the bundled `evtx2splunk` wheel (used by
  the EVTX import module), which pinned it exactly although it never uses idna itself. Because
  that pin sat inside the wheel rather than in `requirements.txt`, dependency scanners could not
  see it. idna 3.3 carries two denial-of-service advisories (GHSA-jjg7-2v4v-x38h /
  CVE-2024-3651 and GHSA-65pc-fj4g-8rjx / CVE-2026-45409): a crafted hostname makes
  `idna.encode()` take quadratic time. The `requests` library encodes non-ASCII hostnames with
  it, including the target of a redirect, so a server IRIS-NG contacts (MISP, an AI backend, a
  webhook target) could tie up a worker; a 16,000-character label took 17 seconds of CPU on
  3.3 and is rejected immediately on 3.20. The bundled wheel now leaves idna unpinned (that one
  line of its metadata changed, nothing else), and `requirements.txt` pins idna 3.20 directly
  so it is tracked from now on. Ordinary internationalised hostnames encode exactly as before.
- **pypdf 6.21.1 → 6.21.2.** Closes three further pypdf advisories (GHSA-gmh7-3g9r-mjh5,
  GHSA-jr96-gvgh-j3r4, GHSA-6c7f-9265-g8fw: long runtimes on malformed cross-reference data
  and repeated references to a missing object). Not reachable: the ICS form export, the only
  user of pypdf, opens only the bundled FEMA forms. The seven forms export identically.

Checked on the rebuilt image: it differs from 2.8.3 in exactly these packages and the bundled
wheel; no broken requirements; every module imports; app and both workers start cleanly; and
GraphQL, a `.docx` report, case create and delete, the ICS PDF export and every test suite give
the same results as before.

## [IRIS-NG-v2.8.3] — 2026-10-22

A dependency and security release. **No schema change** — the database head stays at
`c4d9a2e7f1b3`. Only the app image changes (Python packages and two vendored browser libraries);
the application code is identical to 2.8.2, and the nginx and database images do not change.

### Security
- **pypdf 6.20.0 → 6.21.1 (Dependabot #147; #149 proposed the same change).** Closes six pypdf
  advisories: unvalidated JPEG image data loading (GHSA-5hx5-vpf9-5wcv), long runtimes / large
  memory when retrieving form fields (GHSA-6vvc-x485-93v7), large memory when parsing arrays and
  dictionaries (GHSA-f54x-cmq8-qg57), large memory when parsing content streams
  (GHSA-cgf9-327m-v77c), and infinite loops when removing tree items (GHSA-9mx8-4j7g-633p) and in
  `PdfWriter.find_outline_item` (GHSA-qfv9-64jg-mh7p). None was reachable: pypdf is used only by
  the ICS form export, which parses the bundled, checksum-pinned FEMA forms and nothing a user
  uploads. The seven ICS forms export identically. Three further advisories fixed only in pypdf
  6.21.2 (published 2026-10-21; long runtimes on malformed cross-reference data) are not part of
  this release and are equally unreachable.
- **follow-redirects 1.16.0 → 1.16.1 in the end-to-end test harness (Dependabot #148).** Closes
  GHSA-q3jh-wrc6-jgq8 (credential headers passed in array form were kept on a redirect to another
  host) and GHSA-8r9p-f939-6h3c (`sensitiveHeaders` names containing `^` or `|` were never
  stripped). Both reproduce on 1.16.0 and not on 1.16.1. The package belongs to the test harness's
  readiness poll only, which sends no credentials; nothing of it ships in an image.

### Changed
- **SQLAlchemy 2.0.54 → 2.0.55 (Dependabot #147).** Fixes a regression since 2.0.36 where a bulk
  ORM `update()` refreshed an `onupdate` column on only one of the matched objects already loaded
  in the session. In IRIS-NG only the case template's `updated_at` has such a column, and no bulk
  update touches it.
- **Code editor and Markdown renderer (Dependabot #146).** ace-builds 1.44.0 → 1.45.0 (variable-
  width font support, faster search highlighting, three new Godot language modes; its changelog
  entry "V-001 security vulnerability" changes only ace's own build tooling, not the published
  editor). marked 18.1.0 → 18.1.1, which renders note bodies: CommonMark conformance fixes for
  blockquotes after headings, backslashes in code spans, character references, HTML blocks and
  tab-indented lists. Twenty note-shaped samples (indicator links, pasted images, datastore links,
  defanged URLs, tables, nested task lists) render identically, and the notes and alert-filter
  editors behave the same. Also eslint 10.13.0 (build-time only) and, in the test harness,
  @playwright/test 1.64.1 and dotenv 18.0.8.
- **Unpinned packages in the rebuilt image:** Pillow 12.3.0 → 13.0.0 (pulled in by the QR-code
  library for MFA setup; the MFA QR code is byte-identical), certifi, pycparser, pydantic-settings,
  setuptools 84.2.1, tzlocal and wcwidth. Checked on the rebuilt image: every module imports, app
  and both workers start cleanly, and GraphQL, a `.docx` report, case create and delete, the ICS
  PDF export and every test suite give the same results as before.

## [IRIS-NG-v2.8.2] — 2026-10-16

Faster working-timeline imports for large files. **No schema change** — the database head stays
at `c4d9a2e7f1b3`. The app image changes (Python and one template); the nginx and database
images do not.

### Changed
- **Large imports upload compressed.** The working-timeline import modal (Hayabusa and EZ Tools)
  gzips a file over 1 MB in the browser before sending it, and the server decompresses it as it
  parses. A 963 MB full-host Hayabusa run goes over the network as 24 MB; compressing it takes a
  few seconds in the browser. The server reads the whole upload before it starts parsing, so on a
  remote instance the upload was most of the wait. A `.csv.gz` you pick yourself is sent as is,
  and a browser without `CompressionStream` sends the raw file as before.
- **The modal says which phase it is in:** Compressing N MB (%), then Uploading N / M MB (%),
  then Parsing on the server… N s, instead of one "Uploading + parsing…" line for the whole
  import.
- **Hayabusa parsing is faster, with the same output.** Timestamps are read without `strptime`,
  and rows outside the date window or the selected levels are no longer cleaned up before being
  skipped. On the 963 MB file the parse drops from 24 s to 13.5 s on the development machine.
- **EZ Tools imports stream the upload** instead of reading it into memory first.

### Added
- **Time of day on the import window.** From and To each take an optional time (UTC) beside the
  date; To includes its whole minute. A day that holds more than the 25,000-event cap can be
  imported in several windows. API: `begin_time` / `end_time` (`HH:MM` or `HH:MM:SS`) on all
  three import endpoints; a time without its date is a 400; an ISO datetime sent in `begin_date`
  / `end_date` still reads as its date only.
- **gzip on the import API.** `POST …/working-timeline/import/{hayabusa,eztools,master-csv}`
  accept a gzip-compressed `file`, detected by its magic bytes rather than the file name or
  content type. A damaged or truncated gzip is a 400 that says so. The master-timeline CSV
  import, which holds the file in memory, refuses more than 512 MB once decompressed.
- **`truncated_at` in the Hayabusa import response:** when the cap stops an import, the newest
  imported event (UTC, `Z`-suffixed); `null` otherwise. The modal shows it ("reached 2026-10-14
  08:41:07 UTC") and stays open instead of closing after the import.

## [IRIS-NG-v2.8.1] — 2026-10-15

A dependency-only release. **No schema change** — the database head stays at `c4d9a2e7f1b3`.
The application code is identical to 2.8.0. The browser bundle differs in one vendored file,
`marked.min.js`; every bundle Vite builds is byte-for-byte the 2.8.0 output.

### Changed
- **Markdown renderer (Dependabot #144).** marked 18.0.14 → 18.1.0, the library vendored as
  `assets/js/plugin/marked/marked.min.js` that renders note bodies and other Markdown in the
  browser. 18.1.0 fixes cubic backtracking on unicode whitespace in a link destination: marked's
  own regression input (`[](` followed by non-breaking spaces) takes 2.3 s at 2 000 characters
  and 36 s at 5 000 on 18.0.14, under a millisecond on 18.1.0, so a crafted note could freeze the
  browser tab of anyone who opened it. It also stops treating a link destination with unbalanced
  parentheses as a link. Fifteen note-shaped samples (indicator mention links, sized pasted
  images, datastore file links, defanged URLs, tables, balanced parentheses) render identically;
  the only differences are the unbalanced-parenthesis cases. The same group moves vite 8.3.4,
  svelte 5.57.2, eslint-plugin-svelte 3.23.1 and the transitive nanoid 3.3.20 and postcss
  8.5.29 (build-time only, output unchanged), and in the end-to-end test harness
  @playwright/test 1.64.0, dotenv 18.0.7 and @types/node. The UI `npm audit` is unchanged (the
  six findings under Tailwind CSS 3).
- **Python dependencies (Dependabot #145).** SQLAlchemy-Utils 0.42.1 → 0.43.0 (IRIS uses only
  its database-creation helpers at boot, whose behaviour on SQLAlchemy 2.0 is unchanged; the
  release also adds SQLAlchemy 2.1 support, which this release does not adopt); Flask-SocketIO
  5.6.1 → 5.7.0 (two error-handling changes in the event dispatcher; the Socket.IO handshake and
  the `/alerts` namespace behave as before); pypdf 6.19.0 → 6.20.0 (per-stream work limits,
  BrotliDecode, robustness fixes; the seven ICS forms export byte-identically). The rebuilt image
  also resolves newer unpinned transitive packages: pycparser 3.11, pycryptodomex 3.24.1,
  pydantic 2.14.1, pydantic-core 2.50.1, pydantic-settings 2.16.0 and wrapt 2.5.1. Checked on the
  rebuilt image: every module imports, app and both workers start cleanly, and GraphQL, a
  `.docx` report, case create and delete, the ICS PDF export and every test suite give the same
  results as before.

## [IRIS-NG-v2.8.0] — 2026-10-09

The Executive Case Summary becomes a verified summary with review questions. **One schema
migration (`c4d9a2e7f1b3`)** — take a database dump before upgrading (migrations are one-way;
`scripts/update.sh` does the dump). Python and two templates; the browser bundle is unchanged.
A clone install needs a reset and an app + worker restart; the release images are rebuilt as
always.

### Added
- **Writer, checks, verifier.** The summary is no longer one prose pass. The five domain
  specialists cite the notes, events, indicators, assets and evidence items they draw on; a
  writer role turns them into sourced claims (section, text, confidence tier, cited objects)
  that the server renders into the familiar ten-section briefing, with every count, the assets
  table and the fixed lines computed server-side. Deterministic checks compare each claim with
  its cited sources: the objects exist in the case; numbers, dates, addresses, host names and
  accounts appear in them; task wording matches the task's status; evidence claims match the
  register; no "yesterday" or "in the past few hours". A verifier role judges every claim
  against only its cited sources and reads the whole briefing once for contradictions and the
  known failure patterns (a download described as a file, one address as one actor, a
  third-party figure stated as confirmed, an unsourced impact number, relative time, a status
  the claims do not support). When a high-severity flag remains, one automatic revise pass
  runs; never a second.
- **Review questions instead of a blank box.** Every flag becomes a question in the new
  Review tab of the summary panel, with concrete options proposed from the context (a
  rewritten sentence, a lower confidence tier, drop) plus "keep as written" and "other". Once
  every question is answered, **Apply answers** builds the next pass: the answers are applied
  exactly as chosen, the text is re-rendered and re-checked, a kept flag is not asked again,
  and anything new comes back as a question. Free-text "other" answers are the only ones that
  go back to the writer, and it may change only those claims. The Audit tab shows which
  backend (provider, label, model, prompt) produced each step, every pass, and the superseded
  questions. The status pill reads Draft while a question is open and Verified otherwise;
  `summary_status` and `summary_questions_open` travel with the case payload (module hooks,
  `/case/meta`) for report templates and webhooks.
- **Roles map to backends.** The writer uses the existing *Case Summary* override; the
  verifier and the question builder use the new *Case Summary verifier* override row, so a
  different backend can check the writer's work. Settings → AI also gains **Verify executive
  summaries** (on by default): off means the deterministic checks only, which still ask their
  questions.
- API: `GET /api/v2/cases/<id>/ai/summary` carries `summary_status`, `summary_questions_open`
  and a `verification` block; `GET …/summary/verification` (claims, questions with options,
  steps, passes); `POST …/summary/flags/<id>/answer`; `POST …/summary/apply-answers` (an
  async job, `?sync=true` inline). Indicator values, host names and accounts may now appear in
  the briefing when a cited source contains them; `unverified` and `third-party reported`
  claims carry an italic marker.

### Changed
- **Upgrade path.** Summaries generated before this release read as *Draft · not reviewed*
  and get questions on their next generation; the text itself is untouched. The specialist
  caches re-run once per case (the prompts changed), as do the case chat and task-suggester
  caches that share the case payload. A reasoning model on the writer role needs the
  12 000-token budget this release sets; the verifier and the question builder use 6 000.
  Answering a question no longer invalidates the summary cache (the activity-log timestamp
  left the cache key).

## [IRIS-NG-v2.7.0] — 2026-10-09

Any number of AI backends. **One schema migration (`b8e3f1a7c2d5`)** — take a database dump
before upgrading (migrations are one-way; `scripts/update.sh` does the dump). Python, one
template and one settings script; the browser bundle rebuilds for the settings script. A clone
install needs a reset and an app + worker restart; the release images are rebuilt as always.

### Added
- **As many AI backends as you want.** Settings → AI shows one card per backend and a
  **+ Add backend** button; each card saves and deletes on its own, and the "Use this backend"
  radio (saved with the tab) picks the active one. Backends live in a new `ai_backend` table
  (label, provider, URL, model, write-only API key, Bedrock catalog); labels are unique, the
  active backend cannot be deleted, a backend added while none is active becomes active, and
  deleting a backend that features were pinned to resets those pins to the active backend.
  "Load models" (Bedrock) works per card once the card is saved. The per-feature override
  table lists every backend by label.
- Admin routes `GET /manage/settings/ai/backends/list`, `POST …/add`, `POST …/update/<id>`,
  `POST …/delete/<id>` and `POST …/<id>/catalog` (the per-backend Bedrock listing). The
  settings form keeps only the pointers: `ai_backend_active_id` and `ai_feature_overrides`
  (values are now backend ids); an id that does not exist is a *Data error* naming the field.

### Changed
- **Upgrade path.** The migration imports the two existing slots once: every slot that had a
  URL or model becomes a backend (its label kept, a duplicate label suffixed), the active slot
  becomes the active backend and every per-feature pin is remapped, so nothing needs to be
  retyped. The old slot columns stay in the database but are no longer read, and the retired
  settings keys (`ai_backend_url`, `ai_backend_alt_*`, `ai_backend_active_slot`, the slot
  providers, labels and catalogs) are gone from the settings payload; a submission naming them
  is ignored. `POST /manage/settings/ai/bedrock/catalog` (added in 2.5.0) is replaced by the
  per-backend route. `AI_BACKEND_*` environment variables seed the first backend only while no
  backend exists.

## [IRIS-NG-v2.6.0] — 2026-10-09

OpenAI's own API as a first-class AI backend, and a chat-completions client that adapts its
request shape to whatever is on the other end. **No schema change** — the database head stays
at `a7c2d9e4f1b6`. Python and one template: a clone install needs a reset and an app + worker
restart; the release images are rebuilt as always.

### Added
- **"OpenAI (api.openai.com)" as a Provider choice on each AI slot** (Settings → AI). OpenAI's
  current models reject `max_tokens` ("Use `max_completion_tokens` instead") and its reasoning
  models reject any explicit temperature, so the executive case summary failed on every domain
  specialist against gpt-6.1-sol. The new provider sends `max_completion_tokens` from the
  first call. The existing entry keeps its stored value and is now labelled "OpenAI-compatible
  (LM Studio, OpenRouter, vLLM, Ollama)"; nothing changes for configured slots. Per-feature
  overrides keep picking a slot, so the provider follows the slot.
- **Self-healing request shape on both OpenAI-style providers.** A 400 that rejects
  `max_tokens` is resent once with `max_completion_tokens`; a 400 that rejects `temperature` is
  resent once without it. Each lesson is remembered per backend URL and model for the life of
  the worker process, so the next request for that backend sends the right shape first. A
  gateway that fronts OpenAI therefore works on the "OpenAI-compatible" setting too; choosing
  "OpenAI" only saves the first rejected call per worker. Only an explicit instruction naming
  `max_completion_tokens` is followed, only a 400 counts, and every other error is raised as
  before. Reasoning tokens count against `max_completion_tokens` exactly as they do on Bedrock,
  which the per-surface budgets and the compact retry already cover.

## [IRIS-NG-v2.5.4] — 2026-10-08

A dependency-only release. **No schema change** — the database head stays at `a7c2d9e4f1b6`.
The application code is identical to 2.5.3; the only change is a build-stage npm lockfile
entry, so the browser bundle is byte-for-byte the 2.5.3 bundle and the image-level delta is the
version string.

### Changed
- **Dependencies (Dependabot #142).** source-map-js 1.2.1 → 1.2.2 in the UI build closes
  **GHSA-68fv-2mgg-jv7q** (CVE-2026-93749, high): an indexed source map carrying an arbitrarily
  large per-section line offset made the library emit one separator per claimed line and block
  the event loop; 1.2.2 caps the offset at ten million (nested offsets summed), rejects
  non-integer offsets and builds line gaps as a single string. The package is a devDependency
  reached only through postcss (vite, tailwindcss, eslint-plugin-svelte) while the Docker node
  stage compiles the tree's own CSS, and the shipped images run no Node, so nothing in a running
  IRIS was reachable. Applied verbatim from the PR; baseline and candidate builds produce the
  same 716 dist files md5-for-md5, lint is identical, and the UI `npm audit` goes 9 → 8 (the
  remaining findings are the Tailwind 3 chain, pending that major upgrade). A behaviour probe on
  the library's own indexed fixture resolves the same positions on both versions while 1.2.2
  refuses the out-of-range and malformed offsets 1.2.1 accepted.
- **Dependencies (Dependabot alert #154, no PR).** postcss-selector-parser is pinned to 7.1.6
  through an npm `overrides` entry in the UI manifest, closing **GHSA-rj75-hqrm-r3gf**
  (CVE-2026-104844, medium): a flat selector such as `.a.a.a…` with many class or id indexes
  parsed in quadratic time, and the fix exists only on the 7.x line. The build held two copies,
  6.1.4 (what tailwindcss 3.4.x and postcss-nested declare — no 6.x release carries the fix) and
  7.1.4 (under svelte-eslint-parser); the override resolves both to 7.1.6. Tailwind only runs at
  build time over the tree's own CSS, and its stylesheet is not reached by any build entry, so
  nothing in a running IRIS was exposed. Validation: the 716 dist files are md5-identical with the
  override, compiling the Tailwind stylesheet directly with the forced parser produces a
  byte-identical result, and a timing probe shows 6.1.4 and 7.1.4 growing about fourfold per
  doubling of the index count while 7.1.6 grows linearly; the UI `npm audit` goes 8 → 6 (both
  moderate findings close; the remaining six are the `braces` chain under Tailwind 3).

## [IRIS-NG-v2.5.3] — 2026-10-08

The output-limit retry reaches every JSON-contract AI surface. **No schema change** — the
database head stays at `a7c2d9e4f1b6`. Python only: a clone install needs a reset and an app +
worker restart; the release images are rebuilt as always.

### Fixed
- **"AI backend did not return JSON" on IOC extraction from notes, the ATT&CK suggester, the
  evidence-type and case-template suggesters, the IOC deduplication pass and mail triage when
  the backend is a reasoning model.** 2.5.2 covered five surfaces; the IOC extractor failed the
  same way on the next click (its reply quoted the opening of the indicator list) at a
  1 500-token cap, and five more surfaces budgeted 600 to 3 000 tokens. All six now run the
  shared retry: a reply cut by the output limit before its JSON parses is retried once with a
  compact instruction, same budget; twice truncated names the limit, the retry and the
  per-feature Settings override. Budgets: IOC extractor and dedup pass 8 000, ATT&CK suggester
  and mail triage 6 000, evidence-type and case-template suggesters 4 000, with client timeouts
  moved to match. The executive case summary's specialists budget 6 000 and its synthesis 8 000
  (budget only). Nothing is cached on either failure.

### Changed
- **Dependencies (Dependabot #139, npm minor/patch group).** UI: marked 18.0.14 (six parser
  fixes in the vendored renderer — numeric character references in text are now decoded,
  `mailto:` autolinks keep the scheme in their text, tabs inside list items are preserved,
  reference-link labels tolerate surrounding spaces, indented setext headings and empty nested
  blockquotes), dropzone 6.3.5 (two upload fixes on paths the pipelines modal does not use;
  the modal's behavioural probe is 18/18 on both builds), socket.io 4.8.4 (server-side fixes;
  the vendored browser client is the rebuilt 4.8.4 file), vite 8.3.2, rolldown 1.2.12,
  @sveltejs/vite-plugin-svelte 7.3.1, eslint 10.12.0, globals 17.13.0. The bundled
  application JavaScript is byte-identical; only the three vendored files differ, each
  matching its npm tarball. e2e: wait-on 9.5.1, dotenv 18.0.5, @types/node 24.19.1, and
  **joi 18.2.9 closes GHSA-wr44-6hxh-3jwq** (CVE-2026-90771, moderate: prototype pollution
  through `__proto__` error codes in custom messages) — joi is a transitive of the e2e
  readiness poll and the e2e job is disabled, so it was unreachable in a running IRIS; the e2e
  `npm audit` goes 1 → 0, the UI audit stays at its pre-existing Tailwind 3 chain.
- **Dependencies (Dependabot #140, python minor/patch group).** PyJWT 2.15.1 (one change: a
  JWS segment carrying trailing Base64URL `=` padding, as AWS ALB issues, now decodes instead of
  raising `Invalid crypto padding`; non-alphabet junk is still rejected — probed per version;
  reached only by the OIDC `signature` mode), azure-identity 1.26.0 (Arc user-assigned managed
  identities, a cached-token fix for `AuthorizationCodeCredential`, `x-ms-client-request-id` on
  every request; msal floor 1.39.0 already met) and azure-keyvault-secrets 4.11.3 (authentication
  challenge cache verified before token use, backslashes in the authority rejected) — both
  reached only when `AZURE_KEY_VAULT_NAME` is set — and python-gnupg 0.5.7 (new helper
  functions; imported only by the retired updater module). Seven unpinned riders re-resolved
  at patch level (MarkupSafe 3.0.4, amqp 5.4.1, billiard 4.3.1, click-repl 0.4.1, pycryptodomex
  3.24.0, tzdata 2026.5, wcwidth 0.9.2). Validated by importing every top-level module of the
  built image before the recreate, then the scripted before/after stack snapshots. Dependabot
  #141 raises the `cryptography` floor to `>=50.0.2` (OpenSSL 4.0.3 wheels): the image already
  resolved 50.0.2 under the old floor, so the installed set is unchanged; 50.0.0's PKCS#7
  decryption-oracle fix (CVE-2026-69247) was already in place.

## [IRIS-NG-v2.5.2] — 2026-10-07

Every JSON-contract AI surface now survives a reasoning model on AWS Bedrock. **No schema
change** — the database head stays at `a7c2d9e4f1b6`. Python only: a clone install needs a
reset and an app + worker restart; the release images are rebuilt as always.

### Fixed
- **"AI backend returned no JSON object" on the war-room operational summary, the SitRep AI
  draft, the correlation cluster narrative, the alert-cluster triage and the ICS AI pass when the
  backend is a reasoning model.** 2.5.1 fixed the task suggester alone; the same cause — the
  model's thinking counts against the same output budget as its answer, so the JSON was cut
  mid-string at caps written for non-thinking models — sat in five more surfaces, three of them
  budgeting under 2 500 tokens (the cluster narrative 800). The output-limit retry is now one
  shared routine: a reply that `finish_reason=length` cuts before its JSON parses (empty or
  truncated) is retried once with a compact instruction on the user turn (answer first, fewer
  and shorter items), same budget; a `length` stop whose JSON still closes is an answer; non-JSON
  at a normal stop is still an immediate error. Budgets: operational summary and ICS pass 12 000,
  SitRep draft 8 000, alert-cluster triage 6 000, cluster narrative 4 000 (the model stops when
  the object closes, so a model that needs less is unaffected); client timeouts moved with
  them. A reply that truncates twice says so and points at the per-feature Settings override to
  a non-reasoning model. Nothing is cached on either failure.

## [IRIS-NG-v2.5.1] — 2026-10-07

One fix for the AI task suggester on reasoning models. **No schema change** — the database
head stays at `a7c2d9e4f1b6`. Python only: a clone install needs a reset and an app + worker
restart; the release images are rebuilt as always.

### Fixed
- **Task suggestions failed with "AI backend did not return JSON (the reply hit the output
  limit)" on a reasoning model.** The suggester capped replies at 6 000 tokens; a model that
  reasons before it writes (Kimi K3 on AWS Bedrock, for one) spent most of that thinking, and on
  a case with several tasks the JSON was cut mid-string. The budget is now 12 000 (the model
  stops when the object closes, so a model that needs less is unaffected), and a reply that the
  output limit cuts before its JSON closes is retried once with a compact instruction — answer
  first, at most 5 suggestions, descriptions at most 2 sentences — before it is reported. A
  reply that still truncates twice says so and points at the per-feature Settings override to a
  non-reasoning model. Nothing is cached on either failure.

## [IRIS-NG-v2.5.0] — 2026-10-07

A new AI backend provider and a war-room usability fix. **One schema change** — migration
`a7c2d9e4f1b6` adds four nullable columns to `server_settings` (the database head moves from
`f4b8d2e6a913`); take a `pg_dump` before updating a production install. The app image is
rebuilt (Settings template, war-room script); a clone install needs a reset, a rebuild and an
app + worker restart.

### Added
- **AWS Bedrock as an AI backend provider.** Each AI backend slot in Settings > AI now names its
  provider: *OpenAI-compatible* (the existing `/v1/chat/completions` client — LM Studio,
  OpenRouter, OpenAI) or *AWS Bedrock*, which talks to the Converse API with a Bedrock API key.
  For a Bedrock slot the URL field takes a region (`us-west-2`; a full endpoint URL still works
  for private endpoints) and the server builds the hosts; the Model field takes an inference
  profile ARN (pasted plain or URL-encoded, as the console copies it), a profile id or a model
  id. **Load models** lists the inference profiles the key can see (your named application
  profiles first, then the system-defined cross-region ones) and turns the Model field into a
  dropdown of friendly names; the chosen entry's ARN is what gets stored, and *Other* still takes
  a pasted value. The listing needs `bedrock:ListInferenceProfiles` on the key's IAM user — a
  console-generated long-term key does not have it, and the error says what to attach. Every
  AI surface runs unchanged: the adapter returns the same reply shape the other client does.
  Reasoning content from thinking models is dropped structurally; a stop caused by a guardrail
  or the provider's content filter is an error, never cached as an artifact; IRIS applies no
  Bedrock Guardrail of its own. A model that rejects the `temperature` field (Kimi K3 on
  Bedrock) is retried once without it and the rejection remembered for the rest of that job.
- **Right-click menus on the war-room Notes rail** (#137). Folders offer Add note / Rename /
  Delete; notes offer Open / Rename / Move to… / Copy link / Delete; the empty rail offers Add
  note / Add folder. Mutating items follow the same rule as the hover icons (responder or above,
  room not closed). *Copy link* yields the room URL with `?note=<id>`, which opens that note on
  the Notes tab. `/note <text>` in the stream now creates a note on the Notes tab (first line =
  title) instead of a stream message; `/pin` keeps the stream note. The command parser accepts
  multi-line arguments. `POST /war-rooms/<id>/notes/room` accepts an optional `content`.

### Changed
- **AI backend API keys are write-only.** The two stored keys are no longer returned by the
  settings API or prefilled into the Settings page; a *stored* badge shows one is set, and
  leaving the field blank on Save keeps the stored value (the same contract as the mail
  passwords). The settings payload gains `ai_backend_api_key_set` / `ai_backend_alt_api_key_set`
  booleans, `ai_backend_provider` / `ai_backend_alt_provider`, and the two read-only
  `*_model_catalog` lists.
- **Bedrock usage reporting** folds prompt tokens served from the prompt cache into
  `prompt_tokens` (Bedrock reports them separately) and details the cached share.

## [IRIS-NG-v2.4.6] — 2026-10-05

One fix for module hooks and webhook consumers. **No schema change** — the database head stays
at `f4b8d2e6a913`. Python only: a clone install needs a reset and an app restart; the release
images are rebuilt as always.

### Fixed
- **Changes to the Executive Case Summary now fire `on_postload_case_update`** (#138). The
  Summary tab's AI card is a stored artifact with its own save path, and nothing on that path
  reached the module layer — a webhook consumer (for example n8n syncing a case to Jira) saw
  an edited executive summary only when a later rename, close or reopen happened to fire the
  hook. The hook now fires after an analyst saves a correction, after a revert to the AI
  original, and after a generation completes with a new summary. It fires after the commit,
  only when the displayed text actually changed (saving identical text, or a generation served
  from cache, stays silent), and a failing module can never undo a saved summary or fail the
  AI job that produced it. The right-hand Case Summary card was covered by #128 in 2.4.1.
- **The case payload carries `executive_summary`.** Case details — what the webhooks module
  sends on every case hook, and `GET /case/meta` — gain an additive, read-only key with the
  executive summary as the card displays it (an analyst's correction over the model text,
  `null` when none was generated). A consumer reads the text from the hook body without a
  second call. Lists of cases fetch the summaries for the whole page in one statement.
- **Hooks fired from a background worker no longer fail silently.** The module dispatcher read
  the signed-in user's name unconditionally; inside a worker there is no signed-in user, so any
  hook fired from worker context (such as the AI worker finishing a summary) raised before it
  reached the module. Such tasks are now attributed to `system`.

## [IRIS-NG-v2.4.5] — 2026-10-02

Two dependency updates in the UI build toolchain, both closing published advisories.
**No schema change** — the database head stays at `f4b8d2e6a913`. **The shipped browser
bundle is byte-identical to 2.4.4**: neither package reaches the browser or the running
server, so this release exists to put the patched lockfile into a tagged image. Nothing to
do on an existing install beyond the normal update.

### Changed
- **brace-expansion 5.0.9 → 5.0.12** (Dependabot alert #152). Closes GHSA-q2hr-2g5m-vwhr
  (quadratic-time `{a},b}` rewrite, CVE-2026-102277) and the two sibling advisories on the
  same version (GHSA-qhr7-859c-m2p7, GHSA-6j4f-fj2g-mc7p — uncontrolled recursion).
  Reached only through `minimatch` under ESLint's config loader: a lint-time
  devDependency. A timing probe of the affected path grew ~3.8× per doubling of the input
  on 5.0.9 and under 2× on 5.0.12.
- **engine.io 6.6.9 → 6.6.11** (Dependabot #136, alert #149). Closes GHSA-2gc4-cqfq-p2gv /
  CVE-2026-102599: an Engine.IO server accepted a transport upgrade carrying a different
  protocol revision than the session had negotiated, and a crafted heartbeat on that
  transport could end the Node process. engine.io is the socket.io *server* half; IRIS
  only vendors the prebuilt browser client out of the socket.io tarball and never runs a
  Node socket server. Verified with a real server per version: 6.6.11 refuses the
  mismatched upgrade with 400 where 6.6.9 accepted it.

Both validated by rebuilding the UI from scratch in `node:24-alpine` with a strict
`npm ci`: 716 output files md5-identical to the previous build, ESLint output identical,
`npm audit` down from 8 high to 6 (the remaining six are the `braces` chain under
Tailwind CSS 3, which needs a major upgrade rather than a bump).

## [IRIS-NG-v2.4.4] — 2026-10-02

War-room timeline entries follow the case timeline's time rule. **One schema change**
(migration `f4b8d2e6a913`, a guarded nullable column) — back the database up before
upgrading, migrations are one-way. **An app image rebuild is required** (the war-room page
script is baked); the nginx and database images are unchanged.

### Added
- **Room timeline entries take a UTC offset and display in UTC.** The entry modal mirrors
  the case event modal: date, time and a `+HH:MM` offset (default `+00:00`). The server
  stores the instant in UTC and remembers the offset you entered; every entry on the room's
  Timelines tab — the room's own and the linked cases' — shows `HH:MM:SS UTC` under UTC day
  separators, with an info hint carrying the local time and offset it was entered in, and
  the editor reopens with exactly what you typed. Before this, the modal had no offset, the
  typed wall-clock was stored and declared UTC, and the card then shifted it to the browser's
  zone, so an entry typed at 14:59 showed as 07:59. The API accepts an aware value (`Z` or
  `+HH:MM`), a plain value plus `event_tz`, or a plain value alone (read as UTC, so existing
  clients are unchanged); changing only the offset of an entry keeps the typed wall-clock and
  moves the instant. Entries saved before this release keep their stored value as UTC.

## [IRIS-NG-v2.4.3] — 2026-10-02

One fix on the Customers page. **No schema change** — the database head stays at
`e3a7c5d9f261`. The fix is Python only: a clone install needs a reset and an app restart;
the release images are rebuilt as always.

### Fixed
- **Customers page: the Details pane showed Sectors "—" for every customer**, even when
  the edit modal showed one. The pane reads the customer's sectors from the per-customer
  detail endpoint (`GET /manage/customers/<id>`), whose column list never included them,
  while the list endpoint and the modal did. The detail payload now carries
  `customer_dhs_sectors` (null when the customer has none) — an additive key, so API clients
  are unaffected. Present since the two-pane Customers page shipped in `IRIS-NG-v2.0.0`.

## [IRIS-NG-v2.4.2] — 2026-10-01

One fix on the Assets page. **No schema change** — the database head stays at
`e3a7c5d9f261`. **An app image rebuild is required**: the fix is a baked page script,
so a clone install that only pulls the source keeps serving the old file until it rebuilds.

### Fixed
- **Assets page: *Save Changes* silently dropped a changed Compromise Status** on any asset
  that already had one. The save helper merged the edit form's values into the update and
  then wrote the asset's existing status back over them — a default meant for the IOC and
  evidence link paths, which send no status. The request succeeded, the list re-read from
  the server and the old value came back, while description, analysis status, IP, domain
  and tags saved normally. Present in every v2 release since `IRIS-NG-v2.0.0`. The existing
  status is now a default only; linking an IOC or evidence item still carries it unchanged.

## [IRIS-NG-v2.4.1] — 2026-10-01

A fix for case summaries that never reached webhooks, guests who can be mentioned, placed in
teams and assigned room tasks, and two security dependency updates. **One schema change**
(migration `e3a7c5d9f261`, guarded add-column / add-table) — back the database up before
upgrading, migrations are one-way. **An image rebuild is required** (Python dependencies and
page scripts moved); the nginx and database images are unchanged.

### Fixed
- **Editing a case Summary now fires `on_postload_case_update`** (#128). The summary route
  committed the new text and returned without calling the module layer, so a webhook — for
  example n8n syncing the case to Jira — only saw a summary change when a later rename, close
  or reopen happened to fire the hook. The hook now fires after the commit, like the
  case-edit, close and reopen paths, and only when the stored text actually changed: the
  Summary editor autosaves and an API client may write the same text back, and an unchanged
  summary has nothing to sync.

### Added
- **Guests can be @-mentioned, placed in teams and assigned room tasks.** Every war-room
  guest carries a per-room `@handle` (minted from the name, unique in the room, editable by a
  lead); the composer's palette offers guests beside members and teams; guests join @-mention
  teams; a room task can be assigned to a guest. Every reach to a guest is an email — a
  mention, a team mention, a task assignment, a leadership SitRep — since a guest has no
  in-app notification feed.

### Dependencies
- **Werkzeug 3.1.9** (security release: `safe_join` device-name guard, stricter Basic-auth
  parsing, the invalid `Range: bytes=-0` suffix rejected with 416, an over-long `int` URL
  value answers 404) and **PyJWT 2.15.0** (security release: a deeply nested token payload
  raises `DecodeError` instead of escaping as a `RecursionError` on the JWKS pre-verification
  path the `oidc_proxy` signature mode uses; OKP key consistency check).
- **axios 1.20.0** in the end-to-end test tooling (a transitive dependency of `wait-on`;
  closes twelve advisories, none reachable outside the test runner).
- **SQLAlchemy stays at 2.0.x.** SQLAlchemy 2.1 installs but the app cannot boot under it:
  SQLAlchemy-Utils has no release that imports against 2.1, and graphene-sqlalchemy's
  unconditional asyncio import needs the `greenlet` package 2.1 no longer installs by default.
  Dependabot now ignores `sqlalchemy >= 2.1.0` until a SQLAlchemy-Utils release supports it.

## [IRIS-NG-v2.4.0] — 2026-09-30

War rooms open to outside participants: guests who are not IRIS-NG users take part in one
room through a guest portal exposed by a Cloudflare tunnel; an ongoing, analyst-editable
operational summary on every room; a one-command update script for clone-based installs;
and a fix for the correlation STIX export. **Four schema changes** (migrations
`a8c3d5e7f912`, `b9d4e6f0a123`, `c1e5f7a2b348`, `d2f6a8c4e957`, all guarded add-table /
add-column) — back the database up before upgrading, migrations are one-way.
**A full image rebuild is required:** the nginx image gains the portal-only server block
and the app image carries new templates, page scripts and resources. The guest portal
stays off until `PORTAL_TUNNEL_AGENT_KEY` is set in `.env` and the tunnel overlay runs;
nothing else changes for an instance that does not use it.

### Added
- **Guests in war rooms, and a guest portal.** A room lead invites an outside participant
  — the affected organisation's incident lead, a partner agency's liaison — by name,
  organisation and email. The guest is never a user account: no login page, no
  permissions, no case access of their own, nothing outside the one room. The credential is
  email + password (a random 16-character one by default, or one the lead sets under the
  instance's password policy; ten failures lock the guest for fifteen minutes; lead-only
  reset); the invitation link opens the sign-in with the email pre-filled, and both are
  shown to the lead once and emailed when SMTP is configured. Expiry (14 days by default),
  extend, new link, revoke and remove; closing the room ends every guest's access. Inside
  the room a guest takes part at responder level on the room's own content — stream,
  polls, room tasks, room notes and folders, SitRep drafts and edits, room timelines and
  events, teams, ICS forms and their PDF export — and **sees every case attached to the
  room read-only** (its timeline events, tasks, note titles and content, activity):
  attaching a case to a room with guests is the sharing decision. Membership, room
  settings, publishing, correlation, exports and every AI feature stay with the analysts.
  Guest-authored content is attributed as "Name (Organisation)" with a `guest` badge.
- **Exposure through a Cloudflare tunnel, and nothing else.** nginx serves a second,
  portal-only server block on `PORTAL_PORT` (default 8081, Docker network only): the
  portal pages, the war-rooms API the portal uses and static assets; everything else,
  including `/login`, answers 404; sign-in and invitation paths are rate-limited; a user
  session or API key arriving through the portal is refused. A tunnel agent container
  (`docker-compose.portal.yml`, `docker/tunnel`) runs `cloudflared` against that port and
  follows **Settings → Guest Portal**: a quick tunnel (testing, no account) or a named
  tunnel from your own Cloudflare account with a write-only token, a public URL, and a live
  status card. Rooms carry a lead-editable slug, so a named tunnel serves
  `rooms.example.com/<slug>`; invitation links are built from the Settings URL, else the
  running tunnel's hostname, else the instance's own address.
- **Operational summary on the war room's Summary tab.** An ongoing AI summary of the
  room's cases at ICS/ESF operational level, in the fixed sections of an ICS 209, with the
  Emergency Support Functions derived on the server from the attached cases' sector tags
  (California's ESF list; ESF 18 Cybersecurity on every room). It refreshes on room events
  (attach, detach, status, SitRep publish, ICS note save) while nobody has edited it, is
  frozen once an analyst edits it, shows a *stale* badge when the room moved on, and can
  be reverted to the AI text. It never reads the SitReps and the SitRep drafter never reads
  it. The room's short export description stays a separate field.
- **`scripts/update.sh`: one-command update for clone-based installs.** Prints the plan
  (commits, migrations, changed images, versions), backs the database up with `pg_dump`
  into `backups/`, resets the checkout (`--ref` for a tag), rebuilds and recreates every
  changed image including nginx, starts the tunnel agent when the key is set
  (`--enable-portal` generates it), and waits for the app's ready line. On an older
  checkout: `git fetch origin && git show origin/main:scripts/update.sh > scripts/update.sh`.

### Fixed
- **Correlation STIX export failed with a 500** on any cluster holding a shared IOC whose
  TLP does not permit redistribution (the withheld-count branch referenced a name it never
  imported). Present since v2.0.0; the export now completes and reports the withheld count
  in `X-IRIS-TLP-Withheld` as documented.
- A guest calling the member-removal route crashed the request; a guest assigning a room
  task hit a comparison against a missing actor id.

## [IRIS-NG-v2.3.0] — 2026-09-27

Two additions to case notes: tags on notes, manual and AI-suggested, and IOC mentions that
become links to the IOC. **One schema change:** the `notes.note_tags` column (migration
`f1c4e7a92b38`, guarded add-column) — back the database up before upgrading, migrations are
one-way. **An image rebuild is required:** three page scripts changed and one is new. Also
in this release: the tag suggester's budget for reasoning models, which was silently empty
for every object type on such a backend.

### Added
- **IOC mentions in notes become links to the IOC**
  ([#130](https://github.com/zach115th/iris-ng/issues/130)). When an IOC extracted from a
  note is added to the case, every mention of it in the note text is rewritten as the
  "Copy MD link" shape with the value as the link text — a tag glyph followed by the value,
  pointing at that IOC on the IOC tab — and the note is saved. Extracted IOCs the case
  already holds get a **link** action instead of "in case" (Accept all links them too), and
  a **Link known IOCs** button beside Extract IOCs does the same for every IOC already on
  the case without calling the model. Defanged spellings in the note (`hxxp`, `[.]`, `(.)`,
  `[dot]`, `[at]`, `[:]`) are recognised and kept as the link text, so the note stays
  defanged; matching is case-insensitive and bounded, so a value inside a longer hostname or
  hash is not a mention; a mention already inside a link, a code span, a fenced block or an
  HTML tag is left alone; longer values win, so a URL links as the URL and the domain inside
  it is not linked again; running it twice changes nothing. Each linked IOC records the note
  as a source (provenance `note_link`, or `ai_extractor` when the link came with the add).
  On the IOC tab a `?shared=<id>` link now selects that indicator and opens its side panel,
  as a row click does, and the legacy edit modal no longer pops on top of it.

- **Tags on case notes, manual and AI-suggested** ([#129](https://github.com/zach115th/iris-ng/issues/129)).
  Every note now carries tags the same way IOCs, assets, tasks and timeline events do: a tag
  input under the note title with the usual autocomplete, saved with the note and on every
  add or remove; each note's tags show as chips in the directory tree, clicking a chip
  filters the tree to notes carrying it, and the notes search box matches tags as well as
  titles and content. The **Suggest tags** pill beside the input asks the AI tag suggester
  with the note's title, folder and text; besides the MISP taxonomy and galaxy catalog it
  may propose any tag already in use elsewhere in the case (its own notes, IOCs, assets,
  tasks, events and the case itself), so a case's labels stay consistent — an invented tag
  is still refused, and nothing is written until a chip is accepted. Tags travel with the
  note into the AI summary and chat payloads, the report (`note.note_tags`) and the case
  export/import. **One additive schema change:** `notes.note_tags` (migration
  `f1c4e7a92b38`). Also fixed on the way: the tag suggester's case-level suggestions never
  excluded the case's existing tags (it read an attribute that does not exist).

## [IRIS-NG-v2.2.1] — 2026-09-26

An AI task suggester on the Tasks page, follow-up question chips in every case chat,
SitRep drafts that describe only what changed, a leadership channel for published SitReps,
and two security dependency updates (moment, urllib3). **No schema change** — the database
head stays at `d6a2f8c47b19` from 2.2.0. **An image rebuild is required:** Python
dependencies moved and the task-suggester panel ships as a static asset in the app image.

### Added
- **AI task suggester.** A sparkle button on the Tasks toolbar opens a review panel of
  tasks the assistant proposes from the case material — existing tasks and their links,
  the notes, timeline, IOCs, assets and evidence, and the skill catalog. The AI only
  proposes: every card is editable, and a task exists only after Accept or Accept all.
  Each accepted task is created through the normal path (activity log, hooks, the
  task-assigned notification), tagged `ai-suggested`, with its dependencies recorded as
  task links. The model never sees an analyst's name: it tags the skills a task needs and
  the server picks the assignee among active users with full access to the case by skill
  overlap, then by fewest open tasks, at the moment the panel is read — so a cached run
  never carries a stale name; with no overlap the task goes to whoever accepts it.
  Duplicates of existing tasks, unknown skills and circular dependencies are dropped
  server-side; a reply that is not the contract (prose, a refusal, the wrong shape) is
  reported as an error and never stored, so it cannot read as "nothing to do". Suggestions
  that have since become tasks are withheld from cached reads, which also report whether
  the case changed since the run. `GET/POST /api/v2/cases/<id>/ai/task-suggestions` and
  `POST .../task-suggestions/accept`; read needs read access, generate and accept need
  full access; no new permission bit.
- **Follow-up question chips in case chat.** Every case-tab assistant (notes, timeline,
  IOC, assets, tasks, evidence and the default) now offers up to three follow-up questions
  under its newest answer, as the same pills as the starter suggestions; one click asks.
  Questions already asked in the conversation are never offered back.
- **Published SitReps reach leadership in full.** Publishing a SitRep now sends the
  members of the room's `@leadership` team (or, without one, the room leads) a new
  notification event, `sitrep_published_leadership`, carrying the full text, with an
  organisation default of in-app plus email; the rest of the room keeps the ordinary
  event with the short teaser. Nobody is told twice, the publisher is not told, and only
  the draft-to-published transition fires it. The notification catalog now lists 13
  events.

### Changed
- **SitRep drafts are deltas.** After a room's first published SitRep, the AI draft
  receives the previous report in full and is asked to write only what changed: no
  re-narration, decisions the material does not show as made carried forward as
  "(still open)", next steps shown as done dropped. The "Delta since SitRep … (vN,
  published …)" reference line is written by the server from the stored report, and the
  server counts draft lines that repeat the previous SitRep verbatim and shows the count
  in the editor's status line so the reviewer knows what to cut. Bullet sections a
  smaller model returns as JSON arrays are rendered one bullet per item instead of as a
  Python list.
- **Case chat answers are no longer cut off by reasoning models.** The chat budget rose
  from 2,000 to 6,000 tokens (a reasoning model spent almost all of 2,000 thinking and
  the visible answer stopped mid-sentence). A reply that still hits the limit is flagged:
  the bubble says so and offers a Continue chip.
- **War-room Notes and SitRep bodies fill the window.** The Notes view and editor and the
  SitRep editor, preview and read view now reach the bottom edge of the window and scroll
  inside, instead of a fixed 16-row box or a card that ended wherever the text did.

### Dependencies
- UI build: moment 2.31.0 — a security release (CVE-2026-17495: a crafted non-string
  value passed to `moment.locale()` could bypass the locale-name validation and load a
  file from an arbitrary path). That code path exists only in the Node build of moment;
  IRIS ships the browser bundle and none of its own code calls moment at all — the global
  is consumed by the vis timeline, the date-time picker and the DataTables date filters,
  whose parse/format calls were verified identical between 2.30.1 and 2.31.0. 2.31.0 also
  stops a prototype-property name such as `constructor` from being honoured as a format
  token and `locale("__proto__")` from blanking the global locale. dropzone 6.3.4 (the
  pipelines upload modal behaves identically — same options, queue, preview and multipart
  fields; the 6.3.2–6.3.4 fixes concern `destroy()` evicting the wrong instance, `cancelUpload`
  on parallel chunks, `emit` skipping a listener that removes itself, and the form
  `enctype` — none of which the modal exercises), autoprefixer 10.6.1, eslint 10.11.0,
  svelte 5.57.1 (with its compiler-side dependencies devalue 5.9.4 — closing an npm audit
  finding, GHSA-9rgm-9g3h-6x36, on a build-time package — esrap, acorn, acorn-typescript,
  sourcemap-codec, @types/node, undici-types; the compiled bundle is byte-identical);
  e2e: @types/node 24.13.6. The built static tree differs from the previous one in exactly
  the vendored moment and dropzone files.
- e2e: dotenv 18.0.1 (major: preloading, `.env.vault` support and the tips are removed and
  a CLI is added). The end-to-end tests only call `dotenv.parse()` on the stack's `.env`,
  which parses identically on 17.4.2 and 18.0.1 — same keys, same values, including quoted,
  `#`-bearing, `export`-prefixed and multi-line entries. The e2e job is disabled in CI, so
  nothing installable changes.
- Python: urllib3 2.8.0 — a security release closing three advisories against 2.7.0: the
  TLS settings meant for an HTTPS forwarding proxy could be ignored or replaced by the
  target server's (GHSA-8988-9cw3-xx77), the streaming reader buffered an unbounded
  chunk-size line from a malicious server (GHSA-vxq7-64xx-v4gw), and a chunked Deflate
  body with trailing bytes could loop forever (GHSA-gh4c-6fx4-qh6g). IRIS reaches urllib3
  through `requests` for the MISP modules, the AI backends, the update check and the
  sponsor tab; the first needs an HTTPS proxy configured in Server settings, the other two
  need a hostile server at one of those configured endpoints. Buffered and streamed
  responses (gzip and deflate, chunked) read back identically before and after. Also
  SQLAlchemy 2.0.54 (2.0.53 fixes for `aliased()` on an existing alias, chained
  `CTE.alias()`, a mapped-class memory leak, unclosed connections when a pool connect
  event raises, and the PostgreSQL schema-exclusion query treating `_` as a wildcard;
  2.0.54 is packaging only) — boot, migrations, the ORM read paths, a create-and-delete
  case round and the RETURNING-backed bulk update all behave identically; and pypdf 6.19.0
  (four more crafted-PDF resource-exhaustion advisories, unreachable because IRIS only
  opens its own bundled FEMA forms; all seven ICS exports read back field-for-field
  identical and slightly smaller).
- Python: pymisp 2.5.34.4 — one line in the optional `FileObject` helper (a new argument
  to the `pure-magic-rs` buffer scan) and raised floors on three optional extras; the API
  client module is byte-identical to 2.5.34.3 and the bundled MISP module only constructs
  the client and searches attributes. Core dependency floors unchanged.

## [IRIS-NG-v2.2.0] — 2026-09-18

The full ICS packet with official FEMA PDF export, IOC deduplication, @mention
completion on every comment box, default war-room teams, and pypdf. **One schema
change:** the `war_room_team_template` table (migration `d6a2f8c47b19`, guarded create —
back the database up before upgrading, migrations are one-way). **An image rebuild is
required:** pypdf is a new dependency and the mention palette ships as a static asset in
the built app image.

### Added
- **The full ICS packet for a cyber incident, exported as the official FEMA forms.** War
  rooms now seed seven Incident Command System forms on the first case attach instead of
  three — ICS 201 Incident Briefing, 202 Incident Objectives, 203 Organization Assignment
  List, and new **204 Assignment List**, **205A Communications List**, **209 Incident Status
  Summary** and **214 Activity Log** — the set an emergency-management reporting chain
  expects from an incident. The new forms are prefilled from what the room knows: 204
  from the responders (one resource per person, account e-mail as contact) and the open
  room and case tasks as work assignments; 205A as an alphabetized contact list of the
  members with their ICS position; 209 with the incident number, start date, a
  server-computed scope line (cases, assets, IOCs, evidence, timeline events), the case
  classifications as the incident definition, the customers as the affected area, and
  the team headcount; 214 with the members as resources and the room stream (messages,
  decisions, cases attached, members added, tasks, SitReps) as the activity log up to
  seed time. A room seeded before a form existed gets the missing ones on its next seed;
  existing notes are never touched. **Every ICS note now downloads as the filled official
  FEMA PDF** (a download button on the note; read access) — the bundled forms are FEMA's
  own fillable files, so the output is the real form, not a look-alike. The note's block
  numbers were aligned to FEMA's (the 201 gained "2. Incident Number" and its remaining
  blocks moved down by one) so each section maps onto the block with that number; notes
  seeded under the old numbering still export by their headings. The export fills what
  fits, prints no placeholder dashes, drops FEMA's instruction pages, leaves signatures
  for a pen, transliterates the few symbols the forms' font lacks, and tells you what it
  could not carry: rows that did not fit, AI-drafted fields nobody has reviewed yet, and
  any section you added that has no block on the form. Two ICS 209 blocks (38, 39) share
  a single field in FEMA's file and are carried in block 47 Remarks instead.
  `GET /api/v2/war-rooms/<id>/notes/room/<note_id>/ics-pdf` (`?format=json` for the field
  values and the report). New dependency: pypdf.
- **AI pass extended to the 204 and 209.** Work assignments and special instructions on
  the 204; incident definition, significant events, projected activity and threat
  summary per horizon, strategic objectives, critical resource needs, strategic
  discussion and planned actions on the 209 — same rules as before: only empty fields,
  every fill marked. The 205A contact list and the 214 activity log are records and are
  never drafted.
- **@mention autocomplete on every comment box (#120).** Typing `@` in a comment on an
  asset, IOC, evidence item, task, note, timeline event, alert or alert cluster now opens
  the same completion palette the war-room composer has: users who can see the object
  (case access for case objects, deny-all rows excluded), by login with the display name
  beside it; arrows to move, Tab or Enter to complete, Escape to dismiss, and while it is
  open Enter completes instead of posting. It works in the side-panel inputs and in the
  legacy comment modal's editor. Mentions resolve against the **login** (a typed display
  name notifies nobody), which is exactly the gap the palette closes. Rendered comments
  and war-room messages now highlight the mentions that resolved, so a plain `@name`
  visibly means nobody was notified.
- **Default war-room teams (#115).** Settings → War Room Teams lets administrators define
  the @-mention teams every room should start with — `@leadership`, `@dfir`, `@cti` — with
  a description, a colour, an order and an enabled switch. Every **new** war room (created
  or promoted from a correlation cluster) is seeded with one empty team per enabled
  template; the room's lead adds the people. Existing rooms are not changed, and a seeded
  team is an ordinary room team afterwards. New table `war_room_team_template` (migration
  `d6a2f8c47b19`).
- **IOC deduplication (#83).** *Find duplicates* in the IOC page's ⋮ menu scans the case:
  **exact** duplicates (same type and the same value after trimming, refanging `hxxp`,
  `[.]`, `[at]` and the like, and case-folding) are grouped with the first entry as the
  survivor and can be collapsed in one click; **near** candidates (a URL whose host is
  another indicator, `host:port` beside `host`, the same value under two types, close
  spellings within a type) are listed for review with Keep left / Merge / Keep right /
  Keep both; and **Run AI pass** asks the configured model to judge the whole list and
  appends its proposals with a confidence and a one-line reason, advisory only. A keep and
  a merge both carry the removed row's links — assets, timeline events, note provenance,
  alert association, comments, and the MISP attribute link when the survivor has none —
  onto the survivor, so nothing is orphaned; a merge also unions the tags and appends a
  differing description; the survivor's history records what was folded in. The same
  rule now holds at ingestion: a CSV import reports and skips a row the case already holds,
  and escalating an alert links the case's existing indicator instead of minting a second
  one. `POST /api/v2/cases/<id>/iocs/dedup/{scan,auto-exact,resolve,ai-scan}`.

### Changed
- **Mentions reach the mailbox by default.** The organisation default for the *You are
  mentioned* event is now in-app **and** email; an existing install gains it on its next
  boot unless an administrator has already saved the Notifications matrix (an explicit
  choice is never overwritten). Email still needs *Email notifications* enabled and SMTP
  configured on the Mail tab, and a personal override on the profile page still wins.

### Dependencies

- Python: pypdf 6.10.2 → 6.16.1. Twelve pypdf security advisories close along the
  way, all of the crafted-PDF denial-of-service class (unbounded loops or memory on
  malformed outlines, inline images, cross-reference tables, font tables and XForm
  objects). IRIS opens pypdf only on its own bundled FEMA forms, never on an uploaded
  file, so none of them was reachable here. What does change for the ICS export: the
  filled forms are smaller (the 214 by up to 14%) because appending pages no longer
  clones whole field hierarchies, and the em-dashes in the 202's attachment list no
  longer trigger the library's "characters not supported by font encoding" warning.
  Field values, page counts and every field read back were verified identical across
  all seven forms.

## [IRIS-NG-v2.1.1] — 2026-09-17

Incident Command System forms in war rooms, and a PyJWT security update. No
schema change: the database head is unchanged from v2.0.0 and no migration
runs on upgrade. An image rebuild is required — the dependency updates and
the ICS notes rail live in the built image.

### Added
- **ICS forms seeded into war rooms.** When the first case is attached to a room, three
  room notes are created in an "ICS" folder from bundled Incident Command System
  templates — ICS 201 Incident Briefing, ICS 202 Incident Objectives and ICS 203
  Organization Assignment List — prefilled with what the room already knows: incident
  name, date/time, the attached cases (customer, severity, state, opened, owner), the
  lead as Incident Commander, and the members with their room roles. One set per room;
  a later attach adds nothing and never edits a seeded note. A "Seed ICS forms" button
  on the Notes tab adds any form that is missing (deleted, or a room that predates this)
  and leaves existing ones alone. `GET/POST /api/v2/war-rooms/<id>/notes/ics[/seed]`.
- **AI pass over the ICS forms.** After the seed, a second pass proposes text for the
  fields still marked `—` from the attached cases' material (descriptions, cached
  executive summaries, tasks, recent activity): the ICS 201 situation summary, objectives,
  actions and resources; the ICS 202 objectives, command emphasis and site-safety answer;
  and ICS 203 positions, which may only name room members or case owners (the lead is
  already Incident Commander; one person, one position). It fills only empty fields, never
  rewrites anything the seed or an analyst wrote, and marks every fill — a header line on
  the note lists what the AI filled and each filled field carries an "AI draft" line to
  delete once reviewed. Runs automatically after the seed when an AI backend is
  configured and on demand from the Notes rail; a failed call changes nothing.
  `POST /api/v2/war-rooms/<id>/notes/ics/ai-draft` (202 + job id, `?sync=true` inline).

### Fixed
- **Hayabusa CSV import of a full-host run (#119).** A Hayabusa 4.x `dfir-timeline`
  export over a whole host is a multi-hundred-megabyte CSV, and the upload died at the
  reverse proxy's 100 MB body limit with a bare `413` before the app read a single row —
  which read like a format problem. The column layout is unchanged between 3.x and 4.x,
  and both parse identically. Fixed on three fronts: the working-timeline import routes
  now accept any body size with the same ten-minute timeouts as the other upload paths
  (nginx image rebuild required); the parser streams the upload instead of decoding it
  into one string, grouping fan-out rows as they arrive; and the import modal gained a
  **severity filter** — critical / high / medium / low / info checkboxes, info off by
  default because it is over 99% of a full-host run — applied per event (a card keeps
  every rule that fired on it and is dropped only when its highest level is unticked),
  together with the date window, ahead of a 25,000-event cap matching the EZ Tools
  import. The result message names what was skipped by level, by date, and whether the
  cap stopped the import. Also: the channel table now mirrors Hayabusa's own
  abbreviations (`RDS-LSM`, `BitsCli`, `MS-Win-…/Op` and kin) while still accepting the
  older spellings, so the Event Source of a promoted event reads as the Windows log name;
  and the modal names the 4.x command (`dfir-timeline -t csv`, `--utc`) beside the 3.x one.
  API: `POST …/working-timeline/import/hayabusa` accepts `levels` (comma-separated) and
  returns `skipped_by_level`, `truncated`, `cap`, `levels` and `rows_read`.

### Dependencies

- UI build: dropzone 6.3.1 (the pipelines upload modal behaves identically —
  same options, queue, preview and multipart fields), marked 18.0.13 (CommonMark
  conformance fixes: empty fenced code blocks, leading whitespace after a hard line
  break, a tab before a closing `#`, character references in autolink destinations,
  and email autolinks no longer truncate an address whose domain ends in `_` or `-`;
  the structured-note format renders unchanged), vite 8.3.0, autoprefixer 10.6.0,
  postcss 8.5.28; e2e: @types/node 24.13.4.
- Python: PyJWT 2.14.0 — a security release closing thirteen advisories against 2.13.0
  (HMAC-key validation against public-key material in every encoding, JWKS fetches no
  longer follow redirects, JWKS refreshes throttled on unknown key ids, malformed or
  deeply nested JWS/JWK input handled without aborting, compact-encoding rules enforced).
  IRIS reaches this code only in the `oidc_proxy` authentication mode with signature
  verification, where the incoming token is parsed before the user is authenticated;
  local, LDAP and OIDC sessions never touch it. Also alembic 1.20.0 (SQLAlchemy 2.0 now
  the minimum, which this tree already pins; its other changes concern batch mode and
  autogenerate, neither used at boot) and psycopg2-binary 2.9.13 (malformed bytea and
  int64-array input parsing, Python 3.15 wheels).
- Python: pymisp 2.5.34.3 — several feed-cache and server-sync client calls switched from
  GET to POST to match MISP; the bundled MISP module only searches attributes, so its
  behaviour is unchanged. Dependency floors identical to 2.5.34.2.

## [IRIS-NG-v2.1.0] — 2026-09-15

A release-availability banner, customer search on the drive inventory, two
access-control repairs that together retire the "give everyone case #1"
workaround, and the removal of light mode. No schema change: the database
head is unchanged from v2.0.0 and no migration runs on upgrade. An image
rebuild is required — the banner, the switcher fix and the theme removal
ship in baked static JS.

### Removed
- **Light mode (#92).** Dark is now the only theme. The IRIS Theme toggle is gone from the
  profile page, every layout loads the dark stylesheet unconditionally (including the
  access-denied and other centered pages, which previously rendered light for anonymous
  sessions), editors and graph labels no longer switch on the per-user flag, and the
  theme endpoint refuses `light`. Also removed on the way: a script tag for a
  `dark-mode.js` that never existed, and a stray debug print of the theme flag in the
  note editor modal.

### Fixed
- **New users landed on an access-denied page for a case they were never given.** The
  session's starting case was the lowest id in the database (usually #1), chosen with no
  access check, so anyone without that case hit the access-denied page on their first
  case-scoped click. The context is now seeded with the lowest case the user can actually
  access; a user with no case access lands on Home instead. This removes the need to grant
  everyone access to case #1.
- **Case switcher failed with a CSRF error on pages that render no form.** A user
  whose context was a case they cannot read (most often the default #1) landed on the
  access-denied page, where the case switcher — the only way out — returned "Invalid
  CSRF token". The switch modal now carries its own session token, so switching works
  on the access-denied page, `/manage/cases` and `/manage/metrics` as well as everywhere
  else. The CSRF guard and case-access check are unchanged (a bad token still 400s,
  switching into an inaccessible case still 404s).

### Added
- **Update banner (#111).** When a newer release exists on GitHub, a strip at the top of
  every page except Home says so (Home's strip stays reserved for admin announcements).
  Everyone sees the notice and can hide it for their browser until the next release;
  server administrators also get the release link and a "How to upgrade" panel with the
  clone-based commands and the release notes. The sidebar version line gains a small
  update icon. Backed by `GET /api/v2/updates/latest` (cached in-process for 6 hours,
  honours the configured proxies, never raises).
- **Settings → System → Updates:** "Check for new releases" toggle (on by default; turn
  it off for air-gapped deployments) and a "Check now" button.
- **Inventory search by customer (#106).** The scan bar's search mode also matches the
  case's customer name, over the same two relations as the case search (the drive's
  assigned case, and cases whose evidence is stored on the drive), so a customer search
  lists every drive holding anything of that customer. Matches, the result card, the
  drive-inventory cards and the drive detail now name the customer beside the case, and
  the drive list's own search box matches it too. Additive `case.client_name` /
  `case.client_id` on lookup matches and `client_name` on `GET /inventory/drives`.

### Changed
- `RELEASE_URL` now defaults to this project's releases feed; the inherited default
  compared the running version against another project's releases.

## [IRIS-NG-v2.0.2] — 2026-09-10

Three analyst-facing improvements, a repair to a modal that had never worked,
and a dependency refresh. No schema change: the database head is unchanged
from v2.0.0 and no migration runs on upgrade. An image rebuild is required —
the UI work ships in baked static JS and three Python packages moved.

### Added

- **Drive inventory searches by case, not just bar code.** The scan bar's
  lookup now also matches a case name, case number (`19` or `#19`) or SOC id,
  covering both the drive's assigned case and any case whose evidence items
  are stored on the drive. A term that is both a bar code and a case number
  returns both results, labelled apart, rather than one silently shadowing the
  other; a capped case list says so. The historical `barcode=` lookup is
  untouched for its existing consumers. (#97)
- **Collapsible days on both timelines.** Every date pill on the master
  timeline and the working panel toggles its day's events, with an explicit
  "N hidden" count, Collapse all / Expand all in the header menu, and the
  folded state remembered per case. A deep link into a folded day still opens
  it on first sight. (#105)
- **Shared IOCs on the correlation workspace are cards.** The `/correlation`
  Shared IOCs table became a two-pane master/detail view matching the rest of
  the platform, and the war-room Correlation tab renders the same cards from
  one shared renderer; the legacy table stays reachable behind a toggle.

### Fixed

- **The Processing pipelines modal's upload zone now loads.** The modal has
  always referenced `plugin/dropzone/dropzone.js` while the build only ever
  emitted `dropzone.min.js`, so its script tag returned 404 and the upload
  zone never initialised. The build now ships the file under both names.
- Timeline day folding survived three layout traps found after the first
  cut: a page-level `!important` rule that defeated the inline hide, a stale
  deep-link hash that pinned a day open, and a framework badge rule that
  pushed the folded pill to the right edge of the page.

### Dependencies

- UI build: dropzone 6.2.0 (major — its browser build moved, and the copy
  target moved with it), vite 8.2.2, eslint 10.10.0, globals 17.12.0,
  autoprefixer 10.5.5; e2e: @playwright/test 1.63.0, joi 18.2.8.
- Python: Flask-Caching 2.5.1, alembic 1.19.2, pymisp 2.5.34.2 (drops its
  `jsonschema` and `publicsuffixlist` dependencies; the bundled MISP module's
  call surface is unchanged).

## [IRIS-NG-v2.0.1] — 2026-09-04

A security-hardening release: the full triage of the CodeQL scan that ran against
the v2.0.0 promotion — thirteen alerts assessed, fixed and verified, none of them
exploitable as shipped but every flagged flow now closed by construction. No
schema change; the database head is unchanged from v2.0.0 and no migration runs
on upgrade. An image rebuild is required (several fixes are in baked static JS).

### Security

- **Rule condition regexes are gated against catastrophic backtracking.** The
  512-character pattern cap bounded size, not the engine: a short compilable
  pattern like `(a+)+b` could still stall the synchronous alert-ingest pipeline
  or the mail poller. A shared `is_safe_regex()` gate now rejects the classic
  ReDoS primitives (backreferences, lookarounds, and repeated groups whose body
  carries alternation or a quantifier) while passing every legitimate rule
  shape, enforced at save time (named validation errors for clustering rules,
  investigation flows and mail rules), at evaluation time (fail closed), and on
  the mail-rules dry-run endpoint, whose ad-hoc conditions previously skipped
  validation entirely.
- **The war-room Discovery panel builds its cluster cards as DOM, not an
  innerHTML template.** Values from the correlation report (shared-IOC counts,
  room ids, case ids in links) were interpolated with only partial escaping;
  the cards are now constructed with `createElement`/`textContent` and every id
  that lands in a link is validated.
- **The notification bell allowlists row URLs before navigating.** The stored
  notification URL rides a free-form column into `location.href`; only
  same-origin http(s) URLs are followed now, so a poisoned row can never become
  `javascript:` navigation.
- **Every id read from the DOM or a fetched payload is validated and re-derived
  before reaching a URL or HTML sink** across the war-room pages, alert
  clusters, the case shell header, the report-templates view, the customer-asset
  registry (list, sightings, filters and CSV export) and the case
  asset/IOC/evidence detail pages.

### Fixed

- The mail-rules dry-run endpoint now rejects an invalid or dangerous regex
  with a named error instead of silently reporting "no match" — a test that
  passes can no longer behave differently once the rule is saved.

## [IRIS-NG-v2.0.0] — 2026-09-04

The first release of the v2 line, and the largest since the fork. Six feature
areas land together — mail ingestion, alert clustering, investigation flows, a
customer-asset registry, notifications, and war rooms — alongside a redesigned
analyst UI across every case tab and the whole settings family, and a set of
long-standing inherited defects fixed along the way. This is the preview that
ran on the `dev` branch through September, now the mainline.

### Upgrading — read this before you pull

- **The migration is one-way.** 24 schema migrations apply on first boot (new
  Alembic head `f8b3c62d94a7`); once they have run, the database can no longer
  boot a 1.4.x image. Take a `pg_dump` first — it is the only road back. The
  jump from v1.4.1 was rehearsed against a copy of a production database:
  everything applies in one boot and every pre-existing row survives.
- **An image rebuild is mandatory** (`up -d --build --force-recreate`). Python
  and UI dependencies changed (gunicorn 26.2.0, Flask-Caching 2.5.0, marked
  18.0.11, eslint 10.9.1, svelte 5.57.0, cryptography ≥ 50.0.1) and the static
  assets baked into the image changed substantially.
- The API remains compatible with v2.5.0-beta.1 clients; every schema change is
  additive.

### Added

- **Mail rules with AI triage.** IMAP polling (standard library only, a fixed
  60-second self-gating tick), a regex/field rule engine that fails closed, a
  full ingest log, and advisory AI triage that refines severity and
  classification against the live catalogs. Mail passwords are write-only end
  to end — the API never returns them.
- **Alert clusters and clustering rules.** Rule-driven fingerprinting groups
  related alerts into clusters (one open cluster per fingerprint, enforced in
  the database), with an AI-drafted narrative, derived severity with an analyst
  override, and a full triage workspace: summary doc, member management,
  assets, IOCs, correlation graph, timeline and an activity feed. Escalation
  drives the existing case-creation and merge paths.
- **Investigation flows.** Condition-matched checklists attach to alerts and
  clusters at ingest; step states are analyst-owned, required steps are
  computed server-side, and flow edits merge by step so completed work
  survives a rename or reorder.
- **Customer-asset registry.** An org-wide, automatically-maintained registry
  of every asset seen per customer — synced from case work and alert ingest,
  never blocking either — with sightings, compromise curation that sync can
  never overwrite, CSV import, and per-asset detail live-derived from the
  newest case observation.
- **Notifications, home and following.** In-app + optional email notifications
  across a 12-event catalog with per-user and org-default channel matrices, a
  notification bell in both navs, @-mentions in every comment surface, follow
  buttons on cases and alerts, and a new `/home` landing page with your open
  work at a glance.
- **War rooms.** Cross-case coordination spaces: a chat stream with threads,
  topics, pins, polls, slash commands and @-mention autocomplete; a task board
  with subtasks; room-level timelines beside read-only case timelines; notes
  with folders; SitReps with revisions, publishing, exports and AI-drafted
  skeletons; attached-case peeks bounded by each viewer's case access; members
  and mention-teams. Room membership never grants case access, and outbound
  STIX/MISP publishing applies the same TLP gates as everywhere else.
- **The correlation workspace moved to `/correlation`** (sidebar: Intel), with
  the per-IOC context drawer shared into war rooms. The correlation engine and
  every `/api/v2/correlation/*` endpoint are unchanged.
- **A settings shell.** The Advanced submenu became a Manage IRIS rail;
  Modules, Custom Attributes, Case Templates, Report Templates, Case Objects
  and Customers were rebuilt as two-pane pages over their existing endpoints;
  a sector catalog now drives the sector pickers and metrics; and admins can
  post dismissible announcement banners.
- **A redesigned case UI.** An in-page case header on all eight tabs with
  interactive state/severity chips and quick actions; master/detail views on
  the Assets, IOCs, Tasks and Evidence tabs with inline editing, linked-object
  tabs, comments and CSV round-trips; four task views including a kanban
  board; cached AI profiles for assets and IOCs; and the datastore reshaped
  into a compact drawer. Every rebuild overlays the existing endpoints and
  modals — the legacy views stay reachable behind a toggle.
- **In-tree VirusTotal and MISP modules** (VirusTotal API v3; lean report
  defaults), so a fresh install carries working enrichment without hunting for
  module wheels.

### Fixed

All of these were present in released 1.4.x images; several are worth an
upgrade on their own:

- **A zero-access account could read the whole organisation's correlation data**
  — an empty case-access list was treated as "no restriction" on the
  correlation endpoints, and the same hole allowed tagging arbitrary cases.
  Empty now means nothing is visible.
- **A crafted `cid` URL parameter executed script** (DOM XSS) on two pages
  that interpolated it into markup unvalidated. It is now validated
  digits-only at the single place each page reads it.
- **No customer created through the UI was ever deletable** — creation granted
  the creator an access row, and deletion misread the resulting foreign-key
  violation as "customer is referenced". Access rows are now cleared in the
  same transaction; genuine references still block deletion.
- **Escalating alerts without a case template crashed**; escalating an
  untagged alert minted an empty tag row; and **a case escalated from an alert
  with imported IOCs could not be deleted** while the alert existed.
- **The Backup database button did nothing** — a form control's id shadowed
  the global function its inline handler named. Its error path was also broken
  since the original import.
- **Object-valued table columns (IOC Type/TLP/linked cases, asset analysis
  status) were unfilterable and unsortable.**
- **The timeline's analysis and working-timeline panels now reclaim the space
  the case banner frees as you scroll**, instead of floating at a fixed offset.
- Page loads got faster: HTTP/2 + gzip at nginx, a minimal ACE build, lazy
  html2canvas, and de-duplicated fetches on the case pages.

---

## [IRIS-NG-v1.4.1] — 2026-08-25

Makes multi-factor authentication usable in practice: the enrolment control was
findable only by scrolling past the whole skills catalogue, it was labelled
*Reset* for people who had never enrolled, and the accounts that cannot use MFA
at all were still being offered it.

No schema migration. Confined to `source/app/`, so an upgrade needs a restart
rather than a rebuild.

### Added

- **The built-in administrator (user #1) and service accounts are exempt from
  MFA enforcement.** Service accounts were already exempt in behaviour rather
  than by policy — `_authenticate_password` refuses them before the password is
  even checked, so they never reach the MFA step and authenticate by API key,
  which has none. Naming them makes the interface honest about what was already
  true.

  The administrator exemption is a deliberate break-glass decision, and it is a
  security trade-off worth stating plainly: **whoever holds that password
  bypasses MFA entirely on the most privileged account in the system.** Give it
  a strong unique value, and consider keeping a second administrator account —
  which *is* subject to enforcement — for day-to-day work.

  The exemption is keyed to user #1 specifically, **not** to the
  `server_administrator` permission, so every administrator created later must
  enrol like anyone else.

  One helper, `is_mfa_exempt()`, is the only place the rule lives. Login
  enforcement, the profile page and the admin user modal all call it, so the
  greyed-out control and the actual behaviour cannot drift apart.
  `/auth/mfa-setup` refuses exempt accounts as well — otherwise one could enrol
  a secret that nothing ever checks, which looks like protection and is not.

### Fixed

- **The MFA and password controls were effectively hidden.** The self-service
  skills catalogue had been inserted between the account fields and the account
  action buttons, pushing *Change password* and the MFA control below roughly
  34 checkboxes and a screen out of view — they read as missing rather than as
  further down. The actions now sit with the account fields.

- **The enrolment button said "Reset MFA" to people who had never enrolled.**
  It now reads *Set up MFA* until enrolment is complete. The profile page shows
  a button rather than the QR code itself; the QR is on the page it links to.

- **Exempt accounts are shown a disabled control with the reason in its
  tooltip, rather than no control at all.** An absent control is ambiguous — it
  reads as broken. A disabled one is information.

---

## [IRIS-NG-v1.4.0] — 2026-08-25

Adds a lifecycle record to two more object types, fixes a field that had been
quietly discarding who created an IOC, and requires a reviewer before a case can
be closed. Carries everything staged under `IRIS-NG-v1.3.1`, which was never
tagged.

### Added

- **Asset history** ([#82](https://github.com/zach115th/iris-ng/issues/82)).
  Assets already carried a `modification_history` column and nothing had ever
  written to it, so the database could not tell you whether an asset had been
  edited. Creation, edits, comments, promotion from the working timeline and
  case import are now all recorded, and the asset modal gained the same
  collapsible **History** panel that timeline events and IOCs already had.

  The creation entry is written in the one function every creation path already
  funnels through, so it covers the single- and multi-asset modals, the API and
  alert escalation and merge alike.

  **Nothing is backfilled** — assets created before this show an empty panel,
  which is stated explicitly rather than left as a blank that could equally mean
  the panel is broken.

- **"Added by" on assets, IOCs and timeline events.** The creator is shown
  beneath the object's UUID, so the most common question about an object can be
  answered without opening its history. Hovering the name shows the login.

- **A reviewer is required before a case can be closed**
  ([#84](https://github.com/zach115th/iris-ng/issues/84)). Both routes that
  close a case are blocked — the *Close case* button and setting *State →
  Closed* then saving — because guarding only the button would have left the
  dropdown as a one-click bypass. Assigning a reviewer and closing in the same
  save works, and editing an already-closed case that has no reviewer is still
  allowed, so cases closed before this are not frozen.

  **Enforced in the interface only, deliberately.** `POST
  /manage/cases/close/<id>` and `PUT /api/v2/cases/<id>` with a Closed state
  still close a case with no reviewer, so existing automation keeps working.
  Treat the rule as a guard against analyst error rather than an invariant of
  the data: a case closed by a script or an n8n workflow may have no reviewer,
  so **do not read "closed" as "reviewed"**.

### Fixed

- **An IOC's creator was overwritten every time the IOC was edited.**
  `Ioc.user_id` was reassigned to whoever saved the IOC last, so on any IOC a
  second analyst had touched, the record of who added it was permanently gone.
  That contradicted the column's own use — the IOC list has always sorted it as
  *opened by*, and assets and timeline events both treat the equivalent column
  as the creator. Editing no longer touches it.

  **This is visible to API clients.** A client reading that field as *last
  modified by* will see it stop changing on edit; use the `created` and
  `ioc updated` entries in `modification_history` for that instead. Rows written
  before this release still hold whoever last edited them, so the value is not
  retroactively correct.

  Because the fix only helps going forward, the new *Added by* line does not
  read that column at all. It resolves an actual creation record — the `created`
  history entry, else the activity-log row written when the IOC was added, which
  is also the only creation *time* an IOC has, since `Ioc` has no date-added
  column. Where neither exists it reports **unknown** and names the last saver
  separately, rather than presenting them as the creator.

- **Editing a time-tracking entry created a duplicate instead of updating it**
  ([#41](https://github.com/zach115th/iris-ng/issues/41)) — first staged under
  the never-tagged `IRIS-NG-v1.3.1`; full detail below. **Duplicates already
  recorded are not corrected automatically.**

---

## [IRIS-NG-v1.3.1] — 2026-08-24 (never released)

> This version was staged on `main` but no tag, release or container images were ever
> produced for it, so nothing shipped under this number. The changes below are included
> in `IRIS-NG-v1.4.0`.

A single-defect patch release over `IRIS-NG-v1.3.0`.

### Fixed

- **Editing a time-tracking entry created a duplicate instead of updating it**
  ([#41](https://github.com/zach115th/iris-ng/issues/41)). Correcting the note on a
  logged entry left the original updated *and* added a second identical row, so the
  case total grew every time an entry was edited.

  The Log button carries the double duty of creating a new entry and saving an edited
  one, and the swap between the two was done with jQuery's `.off('click')`. The button
  also had an inline `onclick` in the template, and **jQuery cannot remove an inline
  handler** — it is a DOM attribute, not a jQuery binding. So *Save* fired both: the
  surviving inline handler POSTed a new entry while the rebound handler PUT the edit.

  The consequence went further than editing. Once the button had been swapped and
  reset — which also happens simply by closing the modal — it carried the inline
  handler *and* a bound one, both of which create. From that point every ordinary
  **Log** click added two entries until the page was reloaded.

  The inline handler is gone and the button is bound once in JavaScript. Both files
  carry a note explaining why that button must never regain an `onclick`.

  **No data is corrected automatically.** Duplicates already recorded remain, because
  a duplicate is indistinguishable from two genuine entries logged with the same
  duration, date and note. Review the Time tab on affected cases and delete the extra
  rows; the case total on the modal is the quickest way to spot one.

---

## [IRIS-NG-v1.3.0] — 2026-08-24

Introduces a per-event triage verdict on the master timeline, makes *Add to
summary* actually govern what the AI surfaces and the generated report take
into account, and carries everything staged under `IRIS-NG-v1.2.3`, which was
never tagged.

### Added

- **Event triage verdict** (Alembic `b8f4e2a71c93`). A single *Verdict*
  dropdown on the event modal replaces the *Add to summary* and *Display in
  graph* checkboxes and the seven-swatch colour picker: **To be determined**
  (default, purple), **True positive** (green), and **False positive** (red,
  excluded from both the AI surfaces and the case graph).

  The verdict needed its own column rather than being derived from the two
  flags, because *to be determined* and *true positive* carry the same boolean
  state and so are indistinguishable from them. `apply_verdict()` is the only
  place the verdict → (colour, summary, graph) mapping lives, and every write
  path goes through it.

  Existing events are migrated on first boot: an event with **both** flags off
  becomes a *false positive*, since that was the only way to express the same
  intent before; everything else, including rows predating the flags, becomes
  *to be determined*. Mixed states are normalised, which is a real change to
  stored data. `event_verdict` is optional for API clients — an absent or
  unrecognised value falls back to the default rather than failing the request,
  so workflows written before the field existed keep working.

  The timeline toolbar's *Toggle Summary*, *Toggle Graph* and colour swatches
  are now three verdict actions.

- **Who added an event, shown without opening the history panel.** The event
  modal carries an *Added by \<name\> on \<date\> UTC* line beneath the event
  UUID, and each timeline card shows the creator at the end of its footer row.
  This is the creator, not the last editor: the edit path never reassigns
  `user_id`/`event_added`, so it stays accurate however often an event is
  changed.

### Changed

- **"Add to summary" now decides what the AI and the report consider.** It was
  previously a marker that nothing acted on. It gates the executive case
  summary, the running timeline-analysis panel, the case chat, the surrounding
  context of the per-event analysis drawer, and the generated `.docx` report.

  Deliberately **not** gated: the per-event drawer's *target* event, since you
  opened the drawer on that card; and `/case/export` plus the encrypted
  `.iris-case` export, which must stay complete records.

  Made opt-out rather than opt-in. Promotion from the working timeline, CSV
  import and manual creation all previously stored the flag as false, so an
  opt-in reading would have silently emptied the analysis for any case built
  from a Hayabusa or KAPE import — and an empty payload reads as a quiet case
  rather than a missing one. All three now default it on.

  Both prompts receive a server-computed count of how many events were held
  back, and are explicit that a curated timeline must not be reported as an
  inactive one.

- **Dependency updates.** SQLAlchemy 2.0.51 → 2.0.52, azure-keyvault-secrets
  4.11.0 → 4.11.1, svelte 5.56.8 → 5.56.10, eslint-plugin-svelte 3.22.0 →
  3.23.0, globals 17.9.0 → 17.11.0, and `@types/node` 26.1.2 → 26.2.0.

### Fixed

- **The notification panel's header was invisible on the Timeline page**,
  taking the *Mark as read* button with it. The topbar is `position: fixed`
  with `z-index: 1001`, which makes it a stacking context — so every dropdown
  inside it paints at 1001 regardless of its own `z-index`. The Timeline
  page's filter bar carried `z-index: 1030` and therefore painted over the top
  of any open topbar dropdown. The bar only ever needed to clear the AI and
  working-timeline panels (910 and 920), so it now sits at 1000, below the
  topbar. Affected every topbar dropdown on that page, not only the bell.

- **A colour chosen for an event never appeared on its timeline card.** Two
  independent causes, so fixing either alone would not have shown anything.
  The renderer emitted the colour as a normal inline `style` attribute, while
  `dark-theme.css` sets the card border with `!important` — and importance
  is resolved before specificity, so the stylesheet won regardless of the
  inline declaration. The border was also drawn as `groove`, which renders as
  a darkened shade of the colour and is invisible against the card background.

- **Every task in the DIM Tasks list showed the red failure icon**, including
  tasks that had plainly succeeded. The list endpoint overwrote celery's own
  task status with `"success" if success else str(row.result)`, where `success`
  was hardcoded to `None` — so the truthy branch could never fire and each row
  rendered its raw result blob as its state. The frontend compares that against
  the literal string `'success'`, which it never equals. The list now uses
  celery's `status` column, and distinguishes pending or revoked tasks from
  failed ones instead of lumping them together.

  The icon reflects the **task**, not the module inside it: a task can complete
  while the module it ran reports a failure. Open the task to see that verdict —
  it is the modal's separate *Success* row.

  Corrects a claim made during the security review, which held that celery
  results are not pickles because `result_serializer` is `json`. That setting
  does not apply to the **database** result backend, which stores the column as
  a pickle. The `pickle.loads` call removed from this endpoint was therefore a
  live deserialisation sink rather than the inert one it was assessed as — the
  removal stands and matters more than recorded. It is not being reintroduced to
  read the module verdict; the modal already does that safely.

---

## [IRIS-NG-v1.2.3] — 2026-08-20 (never released)

> This version was staged on `main` but no tag, release or container images were ever
> produced for it, so nothing shipped under this number. The changes below are included
> in `IRIS-NG-v1.3.0`.

Four fixes that had accumulated on `main` since `IRIS-NG-v1.2.2`, two of
them reported from a production instance.

### Fixed

- **MISP sync failed on any IOC whose MISP attribute was already claimed**
  (Alembic `d1a7c93f5e64`). `misp_attribute_link` marked both
  `misp_attribute_id` and `misp_attribute_uuid` UNIQUE, which asserts that a
  MISP attribute belongs to exactly one IRIS IOC. MISP does not work that way:
  it deduplicates attributes within an event by (type, value, category), so it
  returns the *same* attribute for two IOCs sharing a value and type in one
  case, and for an IOC deleted and recreated in IRIS — that mints a new
  `ioc_id` **and** a new `ioc_uuid` while MISP still holds the original
  attribute. The insert then died on a `UniqueViolation`.

  `ioc_id` remains UNIQUE — one IRIS IOC still has at most one MISP attribute.
  Only the reverse direction is relaxed, so the table now models
  many-IOCs-to-one-attribute, which is what MISP expresses. Both columns keep a
  plain index.

  The attribute lookup also gained a second pass. It searched only for the
  provenance marker `dfir_ioc_uuid=<ioc_uuid>`, which a recreated IOC can never
  match; it now falls back to MISP's own identity (type + value within the
  event), so such an IOC takes the *update* path instead of trying to create a
  duplicate link.

- **One failing IOC took down the entire hook task.** The module caught sync
  errors and logged them but never rolled back, leaving the shared SQLAlchemy
  session in a failed-flush state. IRIS core commits that same session
  immediately after the hook returns, so it raised `PendingRollbackError` and
  the whole task was reported as failed — with a traceback naming
  `task_hook_wrapper` rather than the module, sending readers to the wrong
  place. Failures are now rolled back per item, so one unsyncable IOC no longer
  affects the others.

  This is a third distinct hook-failure shape, alongside the `NotImplementedError`
  of app/worker code skew and the `PGRES_TUPLES_OK` of celery fork-safety.

- **The case chat assistant could not see evidence.** The Evidence tab shipped
  with its own specialised prompt — telling the model to reason about hashes,
  asset linkage and collection gaps — over a payload that contained no evidence
  at all. Asked "which evidence records are missing a hash?", it correctly
  answered that it had no inventory to look at. Evidence was the only one of the
  six chat variants missing its data.

  `physical_location` is resolved from the linked drive rather than the column of
  the same name on the evidence row: that column is deprecated and is NULL for
  anything registered since the Inventory tab shipped, so reading it directly
  would report "no location" for evidence that plainly has one.

- **The correlation drawer showed nothing where linked notes go when an
  indicator had none.** No heading, no message — just a gap, which is
  indistinguishable from a broken lookup, and was reported as one. The section
  now always renders, with an explicit line when no note in that case references
  the indicator and none is linked as its source. That absence is a signal in
  its own right: an indicator nobody has written about is one nobody has
  explained.

  Note matching itself was working correctly, including defanged forms — a note
  containing `203.0.113[.]47` does match the indicator `203.0.113.47`.

### Added

- **Evidence preservation in the executive case summary.** A fifth domain
  specialist joins notes, timeline, IOCs and assets, and the briefing gains an
  **Evidence Preservation** section: how much was preserved, in what categories,
  and how defensible it is. This answers a leadership question — whether the
  organisation can stand behind its evidence for legal hold, insurance or a
  regulator — rather than an investigative one.

  Two constraints make it trustworthy. **The counts are computed server-side**
  and passed to the synthesizer directly, not relayed by a model; where the
  specialist's prose and those counts disagree, the counts win. And **no artifact
  is ever named** — filenames, hashes, barcodes and storage locations stay out of
  an executive briefing, so the specialist emits categories and counts instead of
  values the synthesizer would only have to strip.

  Evidence is deliberately excluded from the sparse-case test that decides
  whether a case is briefable at all: collecting artifacts is not the same as
  having analysed them.

  Synthesis prompt `CaseSummarizationSystemPrompt-v4` → `-v5`. Existing cached
  summaries invalidate on their own, since the input hash covers the prompt and
  the sub-summaries.

---

## [IRIS-NG-v1.2.2] — 2026-08-13

Carries everything staged under `IRIS-NG-v1.2.1`, which was never tagged — see
below.

### Changed

- **Dependency updates.** Applied from Dependabot rather than merged, since
  `main` is republished as a fresh snapshot and a merged pull request is
  discarded by the next publish.

  - `marked` 18.0.7 → 18.0.9, `vite` 8.2.0 → 8.2.1,
    `@sveltejs/vite-plugin-svelte` 7.2.0 → 7.3.0, plus a lockfile-only
    `postcss` 8.5.23 → 8.5.26.

    Only `marked` reaches the browser — it is copied verbatim into the bundle
    rather than compiled through it — so the usual "every built file is
    byte-identical" check cannot apply here. The control instead is that
    *exactly one* file differs, and it did: 688 built files, `marked.min.js`
    alone. Rendering is byte-identical across nine representative note bodies,
    including tables and defanged indicators.

  - `packaging` 26.2 → 26.3 and `alembic` 1.18.5 → 1.19.1. Alembic runs a
    migration upgrade on every container start, so this was verified by boot:
    the stored revision and the 96-table schema are unchanged.

  - `setuptools` floor `>=83.0.0` → `>=84.0.0`. Declarative only — the pin is
    an open floor, so 84.0.0 was already being installed.

- **Corrected a misleading comment** above the `pkg_resources` build-time patch:
  it disappeared in `setuptools>=81`, not `>=83`. As written it invited lowering
  the pin to 82, which would still land without `pkg_resources` and fail at app
  boot rather than at build time.

---

## [IRIS-NG-v1.2.1] — 2026-08-11

> Staged on `main` but never tagged, so no release or container images were
> produced under this number. Everything below ships in `IRIS-NG-v1.2.2`.

### Changed

- **Cross-case correlation now shows indicators at every TLP.** It previously
  restricted to TLP:GREEN and TLP:CLEAR. That was over-cautious in one direction
  and did nothing in the other.

  Over-cautious, because every correlation query is already scoped to the
  caller's granted cases (`_accessible_case_ids`) — an analyst was being denied a
  link between two cases they could both open anyway. And because the IOC modal
  defaults new indicators to **AMBER**, the default path produced indicators that
  silently never correlated. On the demo dataset shipped with the project, a
  SHA-256 shared between two cases was invisible for exactly this reason.

  What TLP actually governs is **redistribution**, so the restriction moved to
  the two paths where indicators leave the instance:

  - `GET /api/v2/correlation/clusters/<id>/stix`
  - `POST /api/v2/correlation/clusters/<id>/misp-push`

  Both now filter explicitly rather than inheriting the restriction from the
  query that feeds them, and both report what they held back — a partial export
  is no longer indistinguishable from a complete one. The MISP push returns
  `tlp_withheld_count`; the STIX download carries `X-IRIS-TLP-Withheld`, since a
  file response has no body to put a warning in.

  **The rule on both paths is most-restrictive-wins.** An indicator marked
  TLP:RED in any one of its cases is not published, even where another case
  labels the same value green — a value restricted in the case where it was
  discovered stays restricted, and a second analyst's label does not override
  that. An indicator with **no TLP set** is also not published: `ioc_tlp_id` has
  no column default, so any API client or n8n workflow that omits the field
  writes NULL, and an unlabelled indicator has not been cleared by anyone.

### Added

- **TLP badge on the Correlation tab.** New column in the Shared IOCs table and
  a badge on each per-case card in the click-through drawer. The table shows the
  most restrictive TLP across the indicator's appearances; the drawer shows each
  case's own, because the same indicator is routinely labelled differently in
  each. A padlock marks indicators that will not be included in an export or
  push, so the handling rule is visible where the analyst is acting rather than
  only on the IOC itself.

---

## [IRIS-NG-v1.2.0] — 2026-08-10

The first release to carry the security review. `IRIS-NG-v1.1.1` tagged a commit
that predates it, so no previously published image contains any of the fixes
below — upgrading is strongly recommended over rebuilding from an older tag.

### Security

- **First security review of the tree — all ten findings fixed.** Full write-up in
  `docs/23-security-review.md`. The two that mattered:

  - **Stored XSS in the correlation drawer.** Analyst note markdown was rendered
    into the DOM raw. `mistletoe` follows CommonMark, which passes HTML through
    verbatim, so note content became script. Rendering now goes through
    `app/iris_engine/safe_markdown.py`. `mistletoe` itself cannot be upgraded —
    the vendored `docx_generator 0.8.0` pins it at `==0.7.2` for the reporter.

  - **A publicly known default `IRIS_SECRET_KEY`.** Shipped in the sample config
    and therefore identical across every deployment that never changed it, which
    makes session cookies forgeable. A placeholder key is now replaced at boot by
    a generated one persisted in the new `runtime_secret` table (Alembic
    `c9f1e4b28a37`); an explicitly configured key always wins.

  Also fixed: `/context/set` was missing its authorization decorator, an
  unauthenticated 500 on `/auth/mfa-setup`, an unescaped login banner, PBKDF2
  iterations raised 260k → 600k with envelope versioning so existing hashes stay
  valid, two inert `pickle` sinks, default credentials in the EKS manifests, and
  upstream's hardcoded analytics origin replaced with an opt-in placeholder.

- **`Access-Control-Allow-Origin: *` with `Access-Control-Allow-Credentials: true`
  on every response.** Inherited from upstream. Browsers reject that pair, so it
  never granted credentialed cross-origin reads, but the wildcard alone let any
  site read unauthenticated responses and use a visiting analyst's browser to
  confirm an internal-only host was reachable. CORS is now opt-in via
  `IRIS_CORS_ALLOWED_ORIGINS` and off by default; when set, the matching origin is
  echoed verbatim rather than `*`. The websocket previously accepted any origin
  and is now same-origin unless the same allowlist says otherwise.

- **Security headers were absent from error responses.** nginx applies
  `add_header` only to 2xx/3xx unless marked `always`, and only HSTS was. Every
  error page — the Flask 404 in particular — therefore shipped with no CSP, no
  `X-Frame-Options` and no `nosniff`, leaving it frameable. All four security
  headers are now `always`.

- **The login form's CSRF token was never validated.** The guard read
  `not form.is_submitted() and not form.validate()`; on a POST `is_submitted()` is
  true, so the `and` short-circuited and `validate()` never ran. A POST carrying a
  valid token and one carrying none produced byte-identical responses. Now
  `not form.validate_on_submit()`. Also inherited from upstream. Impact was login
  CSRF — forcing a victim into an attacker's session — not authentication bypass,
  and `SameSite=Lax` on the session cookie already blunted it.

- **`npm audit` 2 high → 0.** `eslint` 9.39.5 → 10.8.1 with `@eslint/js` 10.0.1
  (version-locked, so neither moves alone), `globals` 15.9.0 → 17.9.0, plus a
  lockfile-only `nanoid` 3.3.18 (GHSA-2v37-7h3g-55p8) and the removal of
  `js-yaml` (GHSA-5p4m-2wfm-xmqj). All development tooling: 688/688 built files
  byte-identical, lint output unchanged line for line.

### Added

- **Bring your own TLS certificate** (#71). `CERT_DIR` in `.env` points at any host
  directory holding the certificate and key; the default stays the self-signed pair
  from `scripts/generate_dev_certs.sh`, so existing deployments are unaffected. No
  image rebuild is needed to switch.

  nginx now validates the certificate and key before starting and names both the
  resolved path and the variable that produced it. That covers the two failure modes
  that are otherwise near-undiagnosable: a Let's Encrypt `live/<domain>` mount whose
  symlinks dangle because `archive/` was left outside it, and a private key the
  container's `www-data` cannot read. See the wiki's TLS Certificates page.

---

## [IRIS-NG-v1.1.1] — 2026-08-05

### Security

- **Two high-severity advisories cleared in the UI dependency tree**, both
  transitive and both resolved by a lockfile update — `ui/package.json` is
  unchanged and the built bundle is byte-identical.

  - `brace-expansion` 1.1.16 → **1.1.18** — GHSA-mh99-v99m-4gvg (denial of
    service via unbounded expansion) and GHSA-rgw5-rvv9-x895, which bypasses the
    mitigation for the first. Reached through `eslint` → `minimatch`, so exposure
    was limited to development tooling. Previously recorded as requiring an
    `eslint` major upgrade; upstream has since backported the fix to the 1.x
    line, and `minimatch` accepts it without change.

  - `socket.io-parser` 4.2.6 → **4.2.7** — GHSA-2m8v-j782-fhvr (memory
    exhaustion). Not reachable in practice: this project's websocket server is
    Flask-SocketIO, and the Node `socket.io` package is present only as the
    source of the browser client file copied into static assets. That file ships
    prebuilt upstream, so it is unchanged by this update.

---

## [IRIS-NG-v1.1.0] — 2026-08-05

> Staged on `main` but never tagged, so no release or container images were
> produced under this number. Everything below ships in `IRIS-NG-v1.1.1`.

Dependency modernisation across Python, npm, Docker base images and GitHub
Actions, plus fixes to two version-comparison and diagnosability defects the
upgrades exposed.

### Fixed

- **The update check crashed on the current version scheme.** `updater.py` parsed
  `IRIS_VERSION` with `packaging.version.parse()`, and `IRIS-NG-v1.1.0` is not valid
  PEP 440. `packaging` 21.3 tolerated this by returning a `LegacyVersion`; version
  22.0 removed that class, so the comparison raises `InvalidVersion` instead. A new
  `parse_iris_version()` strips the product prefix before parsing, making the
  comparison genuine PEP 440 ordering rather than legacy string handling. It also
  now tolerates an empty or absent release name, which previously raised.

- **AI suggesters timed out against slower backends.** The per-feature timeouts were
  sized for a local model returning in seconds. A backend that shells out to a CLI
  takes an order of magnitude longer — a measured 28–34s against a 60s ceiling — so
  requests failed on latency alone. Raised to 180s for the tag, ATT&CK, evidence-type
  and case-template suggesters, and the IOC extractor. This is a ceiling rather than a
  wait, so fast backends are unaffected.

- **AI failures all reported the same unhelpful parse error.** Five orchestrators
  logged what the backend actually said and then discarded it, raising only the JSON
  decode exception. A model declining a request, an unrecognised model name and an
  empty response were indistinguishable in the interface — every one displayed
  `Expecting value: line 1 column 1`. The backend's message is now included in the
  error surfaced to the analyst.

- **The sidebar printed the product name twice.** `IRIS {{ iris_version }}` read
  correctly under the previous scheme but became `IRIS IRIS-NG-v1.0.3` once the name
  moved into the version string.

### Changed

- **Python dependencies** — 22 packages updated, including SQLAlchemy 2.0.51,
  alembic 1.18.5, celery 5.6.3, Flask-WTF 1.3.0, Werkzeug 3.1.8, graphene 3.4.3,
  psycopg2-binary 2.9.12 and requests 2.34.2. Also `cryptography>=50`,
  `qrcode[pil]==8.2`, `pyintelowl>=5.1.0` and `packaging==26.2`.

  `flask-marshmallow` is held at **1.4.0**: 1.5.0 requires `marshmallow>=4.0.0`,
  while this release pins marshmallow 3.26.2. Moving to marshmallow 4 is a schema-wide
  migration, not a dependency bump.

- **UI dependencies** — 11 packages including `ace-builds` 1.44.0 (six years and 137
  releases on from 1.4.9), Vite 8.2.0, Svelte 5.56.8, `socket.io` 4.8.3, `marked`
  18.0.7 and `sortablejs` 1.15.7.

- **Base images and CI** — nginx 1.31, `actions/checkout` v7, `actions/setup-node` v7,
  `softprops/action-gh-release` v3, and the devcontainer aligned to
  `python:3.12-trixie` to match the runtime it had drifted three minor versions behind.

- **End-to-end harness** — `wait-on` 9.1.0, `dotenv` 17.4.2, `@playwright/test` 1.62.1
  and `@types/node` 24.13.3 (matching the Node in use rather than the newest published).
  The `start` script waited on a port the application does not publish, with no
  timeout, so a failed startup hung indefinitely rather than reporting.

### Not taken

- **PostgreSQL 18** — a major Postgres version is a data migration, not a dependency
  bump: an 18 server will not start on a 17 data directory, so every existing
  installation would fail to come up. PostgreSQL 17 is supported until 2029.
- **jQuery 4** — removes APIs used in 86 places here, and Bootstrap 4 declares a peer
  range of `jquery 1.9.1 - 3`. Migrating requires moving to Bootstrap 5 first.
- **Node 25** — an odd-numbered release that never receives an LTS phase and reached
  end of life on 2026-06-01. Node 24 is supported until 2028.

---

## [IRIS-NG-v1.0.3] — 2026-08-04 (never released)

> This version was staged on `main` but no tag, release or container images were ever
> produced for it, so nothing shipped under this number. The changes below are included
> in `IRIS-NG-v1.1.0`.

### Fixed

- **A cluster's shared-IOC count contradicted the threshold that created it.** The
  count included only IOCs found *exclusively* within the cluster, so an indicator
  shared by two of its cases but also present elsewhere was discarded. At a threshold
  of 3, two cases linked *because they share three distinct IOCs* reported "1 shared
  IOC(s)". An IOC now counts for a cluster when at least two of that cluster's cases
  carry it, applied to both the displayed set and the scored set — their divergence is
  what produced the contradiction. Cluster confidence is corrected as a result, having
  been computed over the undercounted set.

### Changed

- **The Shared IOCs table now follows the clustering threshold**, listing the IOCs
  behind the surviving clusters rather than every IOC in two or more cases. It uses the
  same rule as the cluster cards, so the two cannot disagree. The "Shared IOCs" and
  "Correlated cases" summary cards count the same set, and an empty table now reports
  how many IOCs exist below the threshold instead of reading as "no data".

- **Labels state which surface the threshold governs.** "Min shared IOCs" counts
  distinct indicators a case *pair* must have in common; it is not a minimum number of
  cases an indicator must appear in. The control, the cluster panel and the IOC table
  now say so, since the distinction determines which IOCs appear.

---

## [IRIS-NG-v1.0.2] — 2026-08-04

### Fixed

- **CSRF token was sent as a header on two `/api/v2/` POSTs, which the validator
  never reads.** `ac_api_requires` validates through `FlaskForm().validate()`, and
  Flask-WTF supplies `request.get_json()` as that form's data — so the token must be
  a field in the body. The case notification bell's acknowledge call failed with
  HTTP 400 on every click, leaving the unread badge permanently stuck; the
  master-timeline AI panel's generate and re-run failed the same way, less visibly,
  because the panel kept serving previously cached output over GET.

- **Cluster decay score could exceed its own range.** Tag weights multiplied the
  score through an unbounded product, so any fresh IOC carrying a single galaxy tag
  scored 1.40 and the UI rendered it as "140%" (fully stacked reached 464%). Tags now
  scale the type half-life instead, which confines the result to [0, 1] by
  construction and matches what the tags actually describe.

- **Decay aged indicators from the oldest case that contained them**, so a campaign
  scored staler the longer it persisted. Re-observation is evidence an indicator is
  still live; the anchor is now the most recent sighting.

- **Free-text tag keywords were matched as substrings**, so `rat` matched inside
  `misp-galaxy:sector="corporate"` and `apt` inside `adapter`. Matching is now on word
  boundaries.

### Changed

- **Cluster confidence is now weighted by rarity and credibility rather than being a
  function of shared-IOC count.** An indicator present in most cases contributes
  almost nothing, noise-flagged indicators contribute little, and sparsely connected
  clusters are discounted — single-linkage clustering means A–B plus B–C forms one
  cluster even when A and C share nothing. Confidence also no longer responds to the
  "Min shared IOCs" control, which is a view filter and should not move a measure of
  evidence. New fields on each cluster: `cohesion`, `min_edge_weight`,
  `distinctive_evidence`.

  Expect lower confidence figures than previous releases, and markedly lower ones on
  instances with few cases, where little is statistically distinctive.

- **TLP no longer affects decay weighting.** It expresses a sharing restriction, not
  fidelity or longevity, and correlation already excludes TLP:RED/AMBER indicators.

- Admiralty-scale reliability and credibility moved from decay weighting to confidence
  weighting: they describe whether an indicator is true, not how long it stays useful.

---

## [IRIS-NG-v1.0.1] — 2026-08-01

Chart-only release. The application code is identical to `IRIS-NG-v1.0.0`; the
version moves because the shipped artifact set does.

### Fixed

- **The Helm chart attached to `IRIS-NG-v1.0.0` deployed the wrong application
  version.** It was labelled `appVersion: IRIS-NG-v1.0.0` but pinned
  `v2.5.0-beta.1-iris-ng.7` for every image, so installing from the release asset
  gave you the previous release — without the Sponsor tab or IOC History — while
  claiming to be v1.0.0. The container images published under that tag were correct
  throughout; only the chart asset was wrong.

  The cause was an ordering trap rather than a slip: the images for a release do not
  exist until its tag has built, so hardcoded pins in `values.yaml` can only be
  corrected *after* tagging — which guarantees the chart packaged into every release
  pins the previous one.

### Changed

- **Chart image tags now default to the chart's `appVersion`** rather than being
  pinned in `values.yaml` (chart `0.4.0`). The packaged chart is therefore
  self-consistent with the release it ships with, by construction, and the ordering
  problem cannot recur. Pinning is still supported — set `irisapp.tag`,
  `irisworker.tag`, `irisaiworker.tag` or `postgres.tag` to override. `rabbitmq` is
  unaffected: it is an upstream image with its own version.

---

## [IRIS-NG-v1.0.0] — 2026-08-01

**Version scheme change.** Releases are now `IRIS-NG-v<major>.<minor>.<patch>`,
replacing `v2.5.0-beta.1+iris-ng.<build>`. Two things to be aware of: the new string
is not SemVer-parseable, and `1.0.0` sorts below every prior release. The upstream
API compatibility range this fork targets is unchanged and still reported on
**Settings → System** (Min/Max API supported).

> **Upgrading from a `v2.5.0-beta.1+iris-ng.N` release?** Nothing in the database or
> the API changed with the rename — it is a label change only. Follow the normal
> upgrade steps.

### Added

- **Sponsor tab** on Server Settings, listing the project's funding links. Read from
  the repository's `.github/FUNDING.yml` at runtime, parsing every platform key
  GitHub supports, so adding a funding platform later is a YAML edit with no code
  change. This is the only component in IRIS-NG that reaches the public internet on
  its own, and it is built to fail soft: loaded when the tab is first opened rather
  than on page load, 5-second timeout, cached for six hours, honours the proxies
  configured on the General tab, serves the last known values when GitHub is
  unreachable, and shows an empty panel rather than an error when there are none.
- **IOC History panel** on the IOC modal — a `History` item in the kebab menu and a
  clock icon beside the title, both shown only when history exists, opening a
  collapsible list of every recorded change with actor and timestamp. IOC create and
  update now write `modification_history`, which no previous release did; only IOCs
  touched from this release onward have entries, and nothing is backfilled.

### Fixed

- **Tag-driven workflows would have silently produced nothing under the new version
  scheme.** All four fired on `v*.*.*`, which `IRIS-NG-v1.0.0` does not match, so
  tagging would have built no images and created no release while every workflow
  reported success. They now accept both forms, keeping earlier `v*` releases
  re-dispatchable.
- **The publish sanitizer let real API keys through.** Its `Bearer` token floor was
  80 characters, set so a 64-character upstream demo key would fall through
  untouched, which also meant any genuine 40–79 character key in a published script
  passed straight through. The floor is now 40 and upstream boilerplate is protected
  by an explicit allowlist instead of a length coincidence. Separately, the
  leading-underscore "private" convention for `scripts/` only applied to `.py` files,
  so a fixture CSV published on every push while appearing excluded.
- **Chart publishing never worked.** `chart-releaser` detects changed charts by
  diffing against the previous commit, and this repository is republished as a fresh
  single-commit history, so it never found a changed chart and released nothing on
  every run since it was added. Chart packaging now happens in the release workflow
  and the packaged chart is attached to the release.
- **Helm chart brought forward to the current stack** (chart `0.3.0`): it defaults to
  the published images, deploys the `ai_worker` that AI summary and chat depend on,
  and requests a normal volume from the cluster default StorageClass instead of a
  node-local `hostPath` one that loses the database when a pod reschedules. The
  Postgres password environment variable was also misspelled in all three templates,
  masked by authentication being hardcoded to `trust`. Verified on a live single-node
  cluster.

### Changed

- Documentation no longer claims the stack "runs fully air-gapped once the images are
  pulled" — the Sponsor tab makes that untrue. The wiki names it as the single
  exception instead.

---

## [v2.5.0-beta.1+iris-ng.7] — 2026-08-01

First tagged release under the `+iris-ng.<build>` version scheme, and the first with
published container images. Builds `.5` and `.6` were version-string bumps that were
never tagged, so this entry covers everything since `+iris-next.4`.

### Added

- **Per-case notification bell** — a header bell showing what changed in the case
  currently in context, scoped strictly per case. Reads the existing `user_activity`
  audit log rather than a new notification store, so it works retroactively over
  history predating the feature. `case_notification_ack` (Alembic `f4a92c7e1b58`)
  holds a durable per-`(user, case)` read watermark that survives logout;
  acknowledging carries the newest timestamp actually shown, so activity arriving
  mid-read stays unread, and the watermark only moves forward. Own interactive edits
  are filtered out while `is_from_api` rows still notify. A never-acknowledged case
  falls back to a 14-day lookback rather than full history.
- **MISP cluster publishing (`IrisMISPCluster`)** — a *Push to MISP* button on each
  correlation cluster publishes it as one campaign event: narrative to an **Event
  Report**, linked notes to **analyst Notes** on the indicator they document,
  `ioc_description` to the attribute **comment**, IOC tags to attribute tags.
  **Entity names are redacted automatically** from all free text, with terms derived
  on every push from client records and case names; IOC values are never redacted.
  `misp_cluster_link` (Alembic `e7c1a94d2f38`) makes a repeat push return 409.
- **Analyst manual override of AI output** — the executive case summary and the AI
  cluster narrative can be corrected by hand. The original model output is always
  preserved, with *View AI original* and *Revert to AI*; regeneration returns HTTP
  409 (`reason: manual_edit_present`) unless explicitly discarded, so edits are never
  silently orphaned. Corrections flow into the STIX 2.1 export. Alembic
  `d3b8f5a1c674`.
- **Knowledge map layers on the case Graph tab** — note and evidence nodes plus
  direct `ioc_note_link` / `evidence_asset_link` / `ioc_asset_link` edges, with
  per-layer toggles. Upstream drew only assets and IOCs and connected them only when
  they shared a timeline event, so genuinely-linked objects appeared unconnected.
- **Master/working timeline deduplication** — on-demand exact and near-duplicate
  detection with a side-by-side merge editor.
- **Drive capacity planning and data retention policy** — rolling case-intake average
  drives a runway estimate and order recommendation; a retention threshold flags
  drives held past it. Alembic `c2e1f4d9b3a7`, `f2a8c6d1e4b9`.
- **Cloud and Kubernetes documentation** — a Helm chart ships in `deploy/kubernetes`,
  documented honestly as experimental: it predates the `ai_worker` split, ships
  placeholder values, and until this release had no published images to pull.

### Changed

- **Community Edition branding** — LGPL-3.0, no feature gates, no license key or
  activation, no telemetry, self-hosted. Corrected stale `develop` branch references
  across `README.md`, `CONTRIBUTING.md` and `FORK.md`; `develop` is retired with
  unrelated history and `main` is the active branch and PR target.
- Help menu links the iris-ng wiki instead of upstream `docs.dfir-iris.org`, and the
  Settings → System version links to the Releases page.
- Dashboard *Attributed open tasks* excludes tasks belonging to closed cases.
- Cluster narrative prompt v2 prohibits entity names in model output, making cached
  narratives safe to embed in STIX bundles shared with third parties.

### Fixed

- **Container image publishing was broken for every tagged release** — the three
  image workflows hardcoded `ghcr.io/dfir-iris/…`, the upstream org, so each run
  failed with `denied: permission_denied`. `GITHUB_TOKEN` can only write packages for
  its own owner; the namespace now follows the repository owner. This is why no
  images existed before this release.
- **Module configuration schemas were frozen at first registration** — adding a
  parameter to any module never reached an existing install, and an incomplete stored
  entry raised `KeyError` in `is_mod_configured()`, surfacing as a 500 on
  `/manage/modules/list` and an opaque DataTables Ajax error.
  `reconcile_module_configurations()` now runs every boot, adding declared-but-missing
  parameters and refreshing metadata while preserving admin-set values.
- **Reasoning models leaked their chain-of-thought into output** — `extract_content`
  now strips Gemma-4 channel markers and DeepSeek R1 / Qwen `<think>` blocks before
  returning to callers, so orchestrators need no per-feature handling.
- **IOC list N+1 query** — the IOC tab issued three queries per IOC; a single bulk
  aliased self-join replaces the loop (~2.6 s to ~30 ms on a 38-IOC case).
- **Evidence physical location rendered blank** — the list column now resolves from
  the linked drive rather than the deprecated per-row column.
- Settings save returned 400 when retention and capacity-planning fields were left
  blank; empty strings are now coerced to null before submit.
- Two STIX narrative lookup bugs (`art.content`, `order_by(generated_at)`) that made
  cluster exports silently skip AI enrichment.
- The *Generate report* button was dead after the Vite 8 migration — rolldown
  tree-shook handlers referenced only from inline `onclick` attributes.
- `sanitize_for_publish.py` wrote text files with platform line endings, shipping
  CRLF shell scripts that crash-looped the app and nginx containers on a fresh build.

### Security

- `setuptools >= 83` (MANIFEST.in sdist-exclusion advisory) with a build-time
  `pkg_resources` shim — `setuptools >= 81` removed `pkg_resources`, which
  `docxcompose` and `graphene-sqlalchemy` still import at module load. The shim
  rewrites both to `importlib` during the image build, changing no dependency
  versions.
- `brace-expansion` 1.1.16 (exponential-expansion DoS), `eslint` 9.39.5,
  `eslint-plugin-svelte` 3.22.0, `ajv` 6.15.0, transitive `postcss` 8.5.23.
- Replaced `showdown` with `marked` 18.0.5 (ReDoS with no upstream fix).
- CodeQL: open-redirect allowlist in `is_safe_url`, incomplete-sanitization fixes,
  explicit `permissions:` blocks on all workflows, and credential values removed from
  helper-script output.

### Known limitations

- The Helm chart in `deploy/kubernetes` is not deployable unmodified: it ships
  placeholder values, has no `ai_worker` deployment (AI summary and chat jobs would
  enqueue and never be consumed), and its `appVersion` still reads `2.4.5`.
- IOC updates do not write `modification_history`, so IOC edits cannot be surfaced
  the way timeline event history is.

---

## [v2.5.0-beta.1+iris-next.4] — 2026-07-04

### Fixed

- **`migrate_postgres_17.sh` restore: auto re-issue role passwords as scram-sha-256** —
  pg17 defaults to `scram-sha-256` auth for remote connections; a pg12 dump stores role
  passwords as MD5 hashes that are incompatible with scram-sha-256. The `restore` phase now
  reads `POSTGRES_USER/PASSWORD` and `POSTGRES_ADMIN_USER/PASSWORD` from `.env` and runs
  `ALTER USER ... PASSWORD '...'` for both the `postgres` and app (`raptor`) roles after the
  dump loads. Without this step the app container cannot connect to the database and the
  stack fails to start. Previously required a manual `ALTER USER` inside `docker exec psql`.

---

## [v2.5.0-beta.1+iris-next.3] — 2026-07-04

### Security

- **Replace showdown with marked@18.0.5** — Dependabot #99. showdown's link/anchor
  regex subparser has a catastrophic backtracking ReDoS with no upstream fix.
  `get_showdown_convert()` wraps `marked.parse()` with an identical `.makeHtml()` interface;
  all callers unchanged. img `on*` attribute sanitization and Bootstrap table
  post-processing inlined in the wrapper.

---

## [v2.5.0-beta.1+iris-next.2] — 2026-07-04

### Security

- **`vite-plugin-static-copy` 1.0.6→3.4.0** — dev-server path-traversal (Dependabot);
  3.3.0 is the minimum declaring Vite 8 peer support.
- **`picomatch` 2.3.1→2.3.2** — POSIX bracket-expression method injection via
  tailwindcss→chokidar→micromatch.
- **8 Python Dependabot patches** — urllib3, Flask, flask-cors, marshmallow, requests,
  Werkzeug, PyJWT, azure-identity.
- **Regex character-range corrected** — CodeQL `js/incomplete-sanitization`: overly-permissive
  range in `process_md_images_links_for_report`.

### Build

- **Vite 8 / rolldown 1.1.4 compatibility** — 36 import-free JS files moved from
  `ui/src/pages/` to `ui/public/` (rolldown silently drops globally-exported function
  declarations not called within their own module; verbatim copy in `public/` bypasses this).
  `popper.js` restored to `package.json` (vite-plugin-static-copy silently skips missing npm
  packages → Bootstrap tooltip 404 on every page). `jqvmap` removed (confirmed dead code
  since the fork).

### Fixed

- **N+1 IOC links query** — `case_list_ioc()` called `get_ioc_links(ioc_id)` in a
  per-IOC loop (3 DB round-trips × N). Replaced with a single SQLAlchemy aliased self-join
  (`get_ioc_links_bulk`). Measured ~25-38ms for 33-46 IOCs (was ~2.6s).
- **`User.user` field name in `enqueue_ai_job`** — `ai_jobs.py` read `u.user_login`
  (attribute does not exist on the `User` model); every AI summary + chat POST returned
  HTTP 500. Corrected to `u.user`.

---

## [v2.5.0-beta.1+iris-next.1] — 2026-06-28

All iris-next additions shipped on `develop` since the initial fork commit.

### Added — MISP integration

- **Native MISP sync module** (`source/iris_misp_sync_module/`) — bidirectional sync:
  case create/update → MISP event; IOC create/update → MISP attribute. IOC TLP drives
  distribution and attribute tags. Two new join tables (`misp_event_link`,
  `misp_attribute_link`) via Alembic `a1d9f5d4c2e8`.
- **`IocType.type_taxonomy`** — every IOC type maps to a MISP attribute type at startup
  from the bundled 193-type MISP catalog (`source/app/resources/misp.attribute_types.json`).
  Three IRIS-local types with no clean MISP match (`account`, `file-path`, `ip-any`) get
  an LLM fallback via `ai_type_resolver.py` (confidence ≥ 0.70).
- **MISP catalog enrichment of `/manage/tags/suggest`** — bundled taxonomy + galaxy
  catalog (169 taxonomies, 122 galaxies, 66k machine-tag entries) merges into the tag
  autocomplete endpoint so `tlp:*`, `dhs-ciip-sectors:*`, `misp-galaxy:threat-actor="…"`,
  etc. autocomplete before an analyst has applied them.
- **Celery fork-safety** — worker processes use `NullPool` (keyed on `"worker" in
  sys.argv`) so PostgreSQL connections are not inherited across `fork()`. Fixes
  `PGRES_TUPLES_OK` crashes under concurrent hook workloads.

### Added — AI assistant layer

- **Async AI request queue** (`source/app/iris_engine/ai/ai_jobs.py`, Alembic
  `a7c4e1f90d35`) — `POST` to any AI endpoint returns `202 + task_id`; dedicated
  `ai_worker` container (`ai_queue`, concurrency=1) runs jobs. Poll
  `GET /api/v2/ai/jobs/<id>`; `DELETE` cancels a queued job; `GET /api/v2/ai/jobs`
  lists (owner-scoped). Adding a new async surface = one entry in the `FEATURES` registry.
- **Executive case summary panel** — `POST /api/v2/cases/<id>/ai/summary`. Multi-pass
  map-reduce: 4 domain specialists (notes / timeline / iocs / assets) run in parallel, a
  synthesizer composes a 7-section executive output. Cached per specialist domain; re-runs
  only the affected specialist when a single object changes. Synthesizer routes to a
  smaller sibling model (`SYNTHESIZER_FAST_MODEL_MAP`) for Claude-family backends.
  Prompt lineage: `CaseSummarizationSystemPrompt-v4`.
- **Case-scoped chat assistant** — `POST /api/v2/cases/<id>/ai/ask`. Pill bar on six
  case-detail tabs (Notes / Timeline / Assets / IOC / Tasks / Evidence). Per-tab
  specialized system prompts; multi-turn, client owns history.
- **Per-event AI analysis drawer** — `POST /api/v2/cases/<id>/ai/timeline/events/<eid>/analysis`.
  Right slide-in on timeline card click; 3-paragraph triage; cached per event.
- **Running master-timeline AI analysis panel** — always-visible prose narrative on the
  timeline page. Flag-aware: reviewed events = HIGH confidence, flagged = MEDIUM.
  Auto-refreshes after any promote/add/edit/delete (1.5s debounce, cache-keyed).
  Prompt `TimelineNarrativeSystemPrompt-v4`.
- **MITRE ATT&CK + UKC suggestions** on event create/edit — returns up to 4 validated
  ATT&CK technique IDs + a single UKC phase; `Set Event Category` button auto-selects
  the matching dropdown option.
- **IOC extraction from note text** — type-validated, per-type regex shape sanity,
  noise-flag affordance (CDN / public resolver / sinkhole / parked), dedup against
  existing case IOCs. Available in modal and inline editors. `Accept all` is async-serialized.
- **AI-suggested evidence type on upload** — auto-fires alongside the hash/size step;
  auto-applies to the type dropdown with a confidence chip. Analyst override clears it.
- **AI-suggested case template on alert escalation** — auto-fires when the Escalate
  modal opens; validated against the full live template catalog. 13/13 match in testing.
- **AI tag suggester** (MISP taxonomies + galaxies) — `✨ Suggest tags` pill on IOC,
  asset, task, and event modals. Output validated against the bundled 66k-entry catalog.
- **AI cluster narrative** — per correlation cluster; cached in `case_ai_artifact`;
  confidence + decay pills; footer shows `prompt_id · model · cached · generated_at`.
- **Two-slot AI backend + per-feature overrides** (Alembic `e9d2c5a3f8b1`,
  `a3f7d2c19b4e`) — primary + alternate backend with a global active-slot radio and a
  per-feature override table. `build_default_client(feature=)` resolves feature override
  → global slot → app.config. No restart needed when admins switch slots.

### Added — Dual timeline

- **Working timeline** — right-side review panel for staging forensic events before
  promoting to the master timeline. `case_working_event` table (Alembic `b9e1f4a72c83`).
- **Hayabusa import** (`…/import/hayabusa`) — collapses sigma-rule fan-out on
  `(Timestamp, Computer, Channel, EventID, RecordID)`.
- **EZ Tools / KAPE import** (`…/import/eztools`) — auto-detects 11 sub-formats from
  column headers; stream-decoded, capped at 25k rows. Handles oversized CSV cells via
  `csv.field_size_limit(sys.maxsize)`.
- **Master-timeline CSV → working timeline** — destination radio in the "Upload CSV"
  picker; backed by `iris_master_csv_parser.py`.
- **Optional date-range filter** (From/To inclusive, server-side) on every import source.
- **Promote-time asset materialization** — auto-creates `CaseAssets` rows with
  hostname/account type heuristics.
- **Promote-time AI IOC extraction** — confidence ≥ 0.70, noise-filtered, cross-links
  assets ↔ IOCs via `IocAssetLink`.
- **Per-event ✨ Explain pill** — 3-state toggle (reveal / hide / re-render from memory);
  bulk-joined in list response to avoid N+1 GETs.

### Added — Case relationships

- **Asset ↔ Evidence linking** (Alembic `f6c83a91d201`) — select2 picker on the asset
  modal; inverse view as violet pill chips on the evidence modal.
- **IOC ↔ Note provenance** (Alembic `d4f12a87bc56`) — auto-created on `+add` in the
  IOC extractor; back-links render as violet pill chips on the edit-IOC modal.
- **Jira-style task linking** (Alembic `e5b239c0d128`) — `blocks` / `is blocked by`,
  `depends_on` / `is depended on by`; advisory cycle-detection warning on POST;
  dependency-tree view with flat/tree toggle on the Tasks tab.

### Added — Dashboard

- **Metrics tab** — `GET /api/v2/dashboard/metrics`. Sections: throughput / MTTR,
  Sectors, Case Tagging, Time Tracking. 3-state flip card per section (table → donut →
  multi-year grouped bar). Independent year selectors per section.
- **Inventory tab** — barcode ↔ physical evidence drive management (`EvidenceDrive`,
  Alembic `b4d7e2f93a18`). Lookup resolves barcode → drive → current case + evidence.
  Wipe-and-rotate lifecycle; barcode auto-link on blur; inline drive location editor.
- **Correlation tab** — IOC cross-case correlation (no new DB tables):
  - Union-find clustering on shared `(ioc_value, ioc_type_id)` pairs.
  - Cluster decay score (exponential half-life per IOC type × tag-weight multipliers)
    and IOC confidence (log2 curve, ~40% at threshold, ~95% at 36 shared IOCs).
  - `Apply campaign tag` — tags all cases + all shared IOCs in the cluster.
  - D3 v7 force-directed graph — pan, zoom, cluster filter with graph redraw.
  - Shared IOC click-through drawer — per-case enrichment, note references rendered as
    markdown HTML via `mistletoe`.
  - Per-IOC cross-case panel on the edit-IOC modal.
  - TLP filter — only TLP:GREEN and TLP:CLEAR IOCs participate (prevents cross-case
    information leakage on a shared dashboard).

### Added — Operations + case management

- **Analyst time tracking** (Alembic `b7e4a2d51c93`) — clock icon in the case header;
  15-minute increment enforced by `CHECK` on `__table_args__`; edit-locked on case close;
  opt-in nudge (off by default). Cross-case reporting + estimated case cost from per-analyst
  hourly rates.
- **Analyst skills + ad-hoc team building** (Alembic `e1b6c4d83a92`, `b1c3e7f94d20`) —
  34-skill / 8-category catalog; admin + self-service assignment; greedy set-cover scorer;
  `/manage/teams` coverage + active-case assignment page.
- **Case export/import** — AES-256-GCM encrypted `.iris-case` format; PBKDF2-HMAC-SHA256
  key derivation (260k iterations); password in the request body. Wrong password → HTTP 400.
- **Master timeline events default to flagged** — new events arrive as "needs review";
  unflagged once reviewed. Flag-aware timeline analysis applies appropriate confidence.
- **Event history panel** — collapsible lifecycle log from `CasesEvent.modification_history`
  JSONB; accessible from the event modal's ⋮ dropdown.
- **Mandatory sector tag (soft-enforced)** — create-case modal requires DHS CIIP /
  threatmatch sector selection; server-side warns (not rejects); customer record inherits
  defaults.
- **Physical evidence custody fields** — `created_by` and `barcode` on evidence records;
  `drive_id` links evidence to its physical drive (Alembic `a8e3f1c64b27`).

### Added — Settings + admin

- **Tabbed `/manage/settings`** — General / Security / AI / Analyst / System; tab
  persisted in `localStorage`; single Save form.
- **Unified Kill Chain v1.3 Event Categories** — 7 missing phases added via `post_init`
  (Reconnaissance, Resource Development, Delivery, Social Engineering, Exploitation,
  Pivoting, Objectives — 22 categories total).

### Fixed

- **Alembic migration-commit bug** — upstream `env.py` had `begin_transaction()` commented
  out; column-adds on existing tables silently dropped. Restored.
- **Custom-attribute tab id mismatch** — `modal_attributes_nav.html` `href` used an
  underscore-free id while `modal_attributes_tabs.html` used `id="<name>_{{idx}}"`.
  Bootstrap tab JS couldn't switch panes. Nav `href` now mirrors pane `id=` verbatim.
- **amsifySuggestags `data-val` escape bug** — chip widget interpolated raw tag values
  into `data-val="..."` without escaping `"`, silently truncating every MISP taxonomy
  tag in `<ns>:<pred>="<value>"` form on save. Added `irisAttrEscape()` helper.
- **MISP `GET /tags/search` colon-name bug** — endpoint silently returns `[]` for any
  tag name containing `:`. Switched to `POST /tags/index` with `searchall`. Fixed every
  IOC TLP tag being missing after sync.
- **`is_safe_url` open-redirect** — replaced `urljoin`+netloc comparison (bypassed by
  triple-slash and single-slash URLs) with an explicit allowlist (paths starting with
  `/`, no scheme, no netloc, no `//` prefix, backslash-normalised first).
- **DOCX report rejected by Word** — `{{ case.description|markdown }}` block output
  nested inside `<w:r><w:t>` produced invalid OOXML. Fixed at template level + added
  `docx_repair.py` lxml-flatten as defense-in-depth.
- **Asset tab blank on `analysis_status_id = NULL`** — working-timeline promote created
  `CaseAssets` rows without a default analysis status; frontend JS threw before the
  state-reset path. Fixed in the frontend null-guard, `create_asset()`, and
  `asset_resolver._ensure_asset()`.
- **Working-timeline `event_date` missing `Z` suffix** — bare `dt.isoformat()` on naive
  datetimes let browsers parse UTC events as local time. Added `_iso_utc()` helper.
- **CSP `worker-src blob:`** — ACE editor's syntax-checking web worker blocked by
  `script-src 'self'` fallback. Added `worker-src blob:` to both nginx conf files.
- **GitHub Actions workflow permissions** — added `permissions: contents: read` to
  `ci.yml` to prevent inheriting org-wide read-write defaults.
- **CSV round-trip `event_source` overwrite** — import endpoint was overwriting per-row
  `event_source` with the modal-supplied default. Default is now a fallback only.
- **CSV `event_assets` `"name (Type)"` format tolerance** — EZ Tools / Hayabusa write
  asset cells as `"<name> (<type>)"`; import endpoint now strips the suffix and retries
  `get_asset_by_name`.

---

## [v2.5.0-beta.1+iris-next.0] — 2026-04-28

Initial fork-identity commit. Establishes `iris-next` as a downstream fork of DFIR-IRIS
v2.5.0-beta.1 without changing runtime behaviour.

### Added
- `FORK.md` — attribution to upstream, forking point, rationale, LGPL-3.0 obligations.
- `.gitattributes` — line-ending normalisation (LF for text, CRLF for `*.bat`/`*.cmd`)
  and binary patterns for shipped wheels/images.
- `CHANGELOG.md` — this file.
- `.gitignore` exception `!.env.model` so the env template stays tracked despite the
  blanket `.env*` rule.

### Changed
- `README.md` rewritten to identify the fork, the drop-in-compatibility goal, the
  branching model (`main` / `develop` / `upstream-fixes`), and inherited upstream commit
  conventions (`[ADD]/[FIX]/[IMP]/[DEL]`).
- `docker-compose.yml` image namespaces switched from `ghcr.io/dfir-iris/iriswebapp_*`
  to `iris-next/*`. Default tag changed from the stale `v2.4.20` to `latest`.
- `.env.model` image-name defaults updated to match.
- `source/app/configuration.py:268` — `IRIS_VERSION` bumped to
  `v2.5.0-beta.1+iris-next.0` (SemVer build metadata).
- `.bumpversion.cfg` — version regex extended to parse the `+iris-next.<build>` suffix;
  `current_version` follows.

### Unchanged (explicitly)
- API routes (legacy `/case|/manage/*` and `/api/v2/*`) — drop-in compatible.
- Database schema and Alembic migrations.
- Runtime logic, modules, hooks, the worker, the frontend.

---

## [baseline-v2.5.0-beta.1] — 2025-02-27 (upstream)

Pristine import of DFIR-IRIS v2.5.0-beta.1 (upstream commit `a4bfeda`).
Tagged `baseline-v2.5.0-beta.1` on `main` as the reference point for upstream
cherry-picks.

[IRIS-NG-v2.3.0]: https://github.com/zach115th/iris-ng/releases/tag/IRIS-NG-v2.3.0
[IRIS-NG-v2.2.1]: https://github.com/zach115th/iris-ng/releases/tag/IRIS-NG-v2.2.1
[IRIS-NG-v2.2.0]: https://github.com/zach115th/iris-ng/releases/tag/IRIS-NG-v2.2.0
[Unreleased]: https://github.com/zach115th/iris-ng/compare/v2.5.0-beta.1+iris-next.3...HEAD
[v2.5.0-beta.1+iris-next.3]: https://github.com/zach115th/iris-ng/releases/tag/v2.5.0-beta.1%2Biris-next.3
[v2.5.0-beta.1+iris-next.2]: https://github.com/zach115th/iris-ng/releases/tag/v2.5.0-beta.1%2Biris-next.2
[v2.5.0-beta.1+iris-next.1]: https://github.com/zach115th/iris-ng/releases/tag/v2.5.0-beta.1%2Biris-next.1
[v2.5.0-beta.1+iris-next.0]: https://github.com/zach115th/iris-ng/releases/tag/v2.5.0-beta.1%2Biris-next.0
[baseline-v2.5.0-beta.1]: https://github.com/dfir-iris/iris-web/releases/tag/v2.5.0-beta.1
