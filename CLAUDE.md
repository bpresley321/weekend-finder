# Weekend Finder: notes for Claude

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
- When a `RIDB_KEY` secret is set, the weekly rebuild also pulls Texas federal campgrounds (Army COE, national forests, national parks) from Recreation.gov's RIDB API (`ridbParks` in `src/parks.js`). Each park has a `type` (state, sna, coe, usfs, nps, fws, blm, fed) and a `book` link.
- Burn bans: every 6 hours the refresh reads the Texas A&M Forest Service RSS feed (BURNBAN.XML; a feed meant for automated readers, read with our User-Agent) and stores the county list in the `weekend` record. The park list rebuild matches each park to its county using the Forest Service's county map (`src/bans.js`). The site credits and links the Forest Service burn ban page.
- Request budget per run is 45 (free plan allows 50 outside requests): forecasts refresh every 3 hours per park, then leftover requests go to availability checks.
- Recreation.gov's `state=TX` filter misses many facilities (e.g. Airport Park, Holiday). So each park list rebuild also starts a location sweep (KV key `ridbSweep`): 36 overlapping 100-mile circles over Texas, ~25 requests per run; when done it swaps the full federal list in (Texas counties only). `/api/status` shows sweep progress; `/api/facility?key=...&id=...` looks up one facility.
- Preferred federal source: `.github/workflows/federal-campgrounds.yml` runs weekly (and by hand from GitHub's Actions tab), downloads Recreation.gov's RIDB full export, runs `scripts/build-federal.mjs`, and commits `public/federal-campgrounds.json` (Texas campgrounds with agency and county). When that file has 50+ entries the park rebuild uses it and skips the RIDB API and the location sweep.
- `/admin/parks.html` is a behind-the-scenes review table of every park (not linked from the site; robots.txt and a noindex tag keep it out of search). It is not password-protected.
- `public/tx-zips.json` maps every Texas zip to a center point (Census ZCTA). The page labels a zip by the nearest town in its `TOWNS` list (within 25 miles), otherwise "ZIP 12345".
- Forecast data lives in the KV namespace bound as `WX` (one key: `weekend`).

## Still sample data
- Open sites: real for federal campgrounds (Recreation.gov's month availability feed, read about twice a day per campground, never booking; `src/availability.js`). State parks have no availability until Aspira/TPWD grant permission (Aspira's terms forbid automated access without written consent), so the page shows "check booking site" and leaves availability out of their score. Drive times are estimates.
- Popularity (for the lesser-known boost) is hand-estimated; regions for non-curated parks are approximated from location.

## Before going public
- The owner doesn't want their email public. Before this repo is made public or the site launches publicly,
  change `USER_AGENT` in `src/worker.js` from the email to a URL (the site's domain, or the GitHub repo link).

## Open to-dos
- Owner adds the `RIDB_KEY` secret in Cloudflare, then runs `/api/refresh?key=...&rebuild` to pull federal campgrounds.
- Waiting on replies from Aspira and Texas Parks and Wildlife about state park availability data (requested Dec 13, 2026).
