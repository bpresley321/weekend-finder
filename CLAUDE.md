# Camp This Weekend (working title; repo still weekend-finder): notes for Claude

Brand: "Camp This Weekend" + "TEXAS" in small spaced capitals; logo is a tent inside a calendar page (orange header strip). Domain idea: campthisweekend.com (not bought yet).

## Product decisions (from the owner, Ben)
- Goal: first $100. Free core tool; paid "season pass" (~$10, one payment, no auto-renew) with "go" alerts, picks for your zip, watch list.
- Lesser-known parks matter; "Hidden gem" only when hand-picked (low popularity can mean run-down parks).
- Free Wednesday email = statewide picks + a "Near you" section for the reader's metro (5 editions, not per person). Season pass = fully personalized.
- Social: one template, editions by metro (Austin, DFW, Houston, San Antonio; parks within ~2.5 h), top 3 each. Reddit: short and upbeat, lead with the headline ("Sunny weekend ahead"), one sentence on how we score, then each pick with its score and one or two concrete facts. No links for now (avoid self-promotion), no logo, few caveats, no talk about what data we can't reach, and not just a weather forecast. Facebook groups: one statewide image card with the top 3 and scores + a one-line caption. Ben posts by hand; Claude drafts. First drafts: Claude Doc "Social post drafts: Dec 18–20 weekend".
- Accuracy is the brand. Every published claim is pressure-tested: forecasts against api.weather.gov, open sites against Recreation.gov with an "as of" time, burn bans against the Forest Service list, drive times rounded with "about". No unverifiable color ("falls are running", "best fall color"). List anything unverified for Ben.
- Ben prefers mockups before changes to the live site, and short answers on his phone.

## In progress / next
- Mock up the email (social posts are drafted). Then set up a Wednesday-morning scheduled task that drafts them for Ben to review and post.
- Needs network access from Claude's workspace: Ben is adding weekend-finder.benpresley.workers.dev and api.weather.gov to Settings > Capabilities (the shell can't reach them otherwise; WebFetch only gives summaries).
- Mockups so far (claude.ai artifacts): header skyline, results cards, logo/title bar, Wednesday email (made-up numbers; cut the unverifiable claims).

## Hosting
- This project is hosted on **Cloudflare** (Workers + Workers KV), not Vercel.
- Live address: https://weekend-finder.benpresley.workers.dev/ (status: /api/status, review table: /admin/parks.html)
- Deploys happen automatically when `main` is pushed to GitHub (bpresley321/weekend-finder), through Cloudflare Workers Builds.
- The owner's other projects may be on Vercel. Don't mix up their settings or move this project between hosts without asking.

## How it fits together
- `public/` is the site (static files served by the Worker).
- `src/worker.js` serves the site, `/api/weekend`, `/api/status`, `/api/refresh?key=...` (add `&rebuild` to rebuild the park list immediately), and runs the scheduled NWS forecast refresh (cron every 15 minutes).
- `src/weather.js` holds the pure weather math; `src/parks.js` builds the park list. Run `npm test` after changing either.
- The park list is rebuilt weekly from Texas Parks and Wildlife's public campground layer (KV key `parks`), merged with `public/parks.json` (curated details and Army COE parks). The page loads it from `/api/parks`.
- Fallback only: when a `RIDB_KEY` secret is set and the export file is empty, the weekly rebuild pulls Texas federal campgrounds (Army COE, national forests, national parks) from Recreation.gov's RIDB API (`ridbParks` in `src/parks.js`). Each park has a `type` (state, sna, coe, usfs, nps, fws, blm, fed) and a `book` link.
- Burn bans: every 6 hours the refresh reads the Texas A&M Forest Service RSS feed (BURNBAN.XML; a feed meant for automated readers, read with our User-Agent) and stores the county list in the `weekend` record. The park list rebuild matches each park to its county using the Forest Service's county map (`src/bans.js`). The site credits and links the Forest Service burn ban page.
- Request budget per run is 45 (free plan allows 50 outside requests): forecasts refresh every 3 hours per park, then leftover requests go to availability checks.
- Recreation.gov's `state=TX` API filter misses many facilities (e.g. Airport Park, Holiday), so the full export file is the main federal source; the API query is only a fallback when that file is empty. `/api/facility?key=...&id=...` looks up one facility. (A location-sweep approach was tried and removed.)
- Texas only: a campground must sit inside a Texas county outline; the ~15-mile nearest-county fallback applies only along the Rio Grande (south of 32°N, west of 97°W), because elsewhere it pulled in Oklahoma and Arkansas campgrounds across the Red River.
- Preferred federal source: `.github/workflows/federal-campgrounds.yml` runs weekly (and by hand from GitHub's Actions tab), downloads Recreation.gov's RIDB full export, runs `scripts/build-federal.mjs`, and commits `public/federal-campgrounds.json` (Texas campgrounds with agency and county). When that file has 50+ entries the park rebuild uses it and skips the RIDB API. A newly deployed file triggers a park list rebuild automatically.
- `/admin/parks.html` is a behind-the-scenes review table of every park (not linked from the site; robots.txt and a noindex tag keep it out of search). It is not password-protected.
- `public/tx-zips.json` maps every Texas zip to a center point (Census ZCTA). The page labels a zip by the nearest town in its `TOWNS` list (within 25 miles), otherwise "ZIP 12345".
- Forecast data lives in the KV namespace bound as `WX` (one key: `weekend`).
- Email sign-ups: `POST /api/signup` {list: 'picks' | 'pass', email, zip?} stores one KV key per address (`signup:<list>:<email>`). Owner list: `/api/signups?key=REFRESH_KEY`; counts show in /api/status. Nothing is emailed yet. `public/pass.html` is the season pass "coming soon" page (about $10, one payment, no auto-renew).
- Long weekend: "Add Thursday night" checkbox (shown Sunday–Thursday only). The forecast summary has a `thu` part (Thu 5 p.m.–Fri noon) and availability records have a `long` part (Thu–Sat nights); `weekendLong` is the Thu–Sun label. Campgrounds not yet rechecked for Thursday show "check booking site" when the box is ticked.
- Camper type is hidden on the page (always "all") until it changes results visibly, e.g. RV = electric sites, tent = tent/standard sites.

## Data notes
- Open sites: real for federal campgrounds (Recreation.gov's month availability feed, read about twice a day per campground, never booking; `src/availability.js`). State parks have no availability until Aspira/TPWD grant permission (Aspira's terms forbid automated access without written consent), so the page shows "check booking site" and leaves availability out of their score. Drive times are estimates.
- Popularity (for the lesser-known boost) is hand-estimated; regions for non-curated parks are approximated from location.

## Before going public
- The owner doesn't want their email public. Before this repo is made public or the site launches publicly,
  change `USER_AGENT` in `src/worker.js` from the email to a URL (the site's domain, or the GitHub repo link).

## Scoring (one method: public/score.js)
- `public/score.js` is the only scoring code. The site page, the review table and `/api/picks` (social posts and the email) all load it, so what we post, email and show is ranked the same way. Never score parks anywhere else.
- `/api/picks?metro=statewide|austin|dfw|houston|san-antonio` (parks within 2.5 h of the metro; `&thu` for the long weekend, `&all` to include unrated parks, `&n=` count) returns this weekend's ranked picks with the score broken into parts and "as of" times. Social and email use only parks rated 2 or 3.
- Quality ratings (1 Skip −10, 2 Solid 0, 3 Standout +4, unrated 0) are set by Ben in `/admin/parks.html` (needs the owner key = REFRESH_KEY; saved in KV key `ratings`, backup at `/api/ratings?key=`). `public/ratings.json` holds bulk ratings (Ben approved the Dec 16 set, built from his Google Maps check; `by: "ben"`); ratings saved in the review table win. Unrated parks are left out of the file. Google ratings can't be pulled in or stored (Google's terms), so Ben checks Google by hand while rating.
- The lesser-known boost (and the "Off the beaten path" chip) only applies to parks rated 2 or 3.
- Score = weather (0–100) + quality + lesser-known adjustment (famous −8 … little-known +8) + open-sites adjustment
  (6+ open 0 for now (was +4; off until state parks have availability), 3–5 open 0, 1–2 open −6, one night only −10, first-come only −4; no data 0). Above 90 it eases off by half.
- Booked campgrounds show as Full (gray), not a score.
- Cards: Weather / Sites Fri–Sat / Extras columns (one row when the list is 860px+ wide, otherwise under the park name), tinted by campground type. Each column shows what it added to the score.
- Extras: Burn ban, "Hidden gem" only for parks marked `"gem": true` in public/parks.json (hand-picked), otherwise "Off the beaten path" for popularity 1–2; Dark skies; one "best nearby" pick; Lakeside/Riverside/Beach from name and highlight; Remote (90+ mi from a city) / Close to town (<20 mi). Max 3.
- Federal open sites are split by kind (electric, no hookups, tent, walk-in, shelter) from Recreation.gov's campsite types.
- Open-site counts leave out group, day-use, picnic, parking, mooring, management, equestrian and boat-in sites. Cabins and overnight shelters are counted separately (`cabins`, shown as their own line on the card). Status `dayuse` (calendar has sites but none for an individual overnight stay, e.g. Mustang at Benbrook) and `closed` are hidden everywhere (`hidden` in score.js).
- "Tent only" chip: `tentOnly: true` in parks.json (hand-checked on Recreation.gov, e.g. Murrell Park: no RVs or trailers), or every bookable site is tent or walk-in (`layout` in the availability record). "Walk-in sites only" when every site is walk-in.
- First-come (non-reservable) federal campgrounds have no Recreation.gov page, so their button is "Map" (Google Maps at the campground). Duplicate Recreation.gov records within half a mile are dropped (`dedupe` in scripts/build-federal.mjs).

## Open to-dos
- Once state park availability arrives, Ben wants availability re-weighted into the score for all parks (the +4 for plenty of open sites was turned off Dec 16, 2026 because only federal campgrounds could earn it; `PLENTY_BONUS` in public/score.js). Revisit how open sites are shown and weighted (state parks have far more sites than most COE campgrounds, so the open-site steps may need to be relative to size).
- Waiting on replies from Aspira and Texas Parks and Wildlife about state park availability data (requested Dec 13, 2026).
- The site shows only parks with a real forecast; there is no stand-in or sample weather anymore.
