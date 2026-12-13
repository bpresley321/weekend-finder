# Weekend Finder: notes for Claude

## Hosting
- This project is hosted on **Cloudflare** (Workers + Workers KV), not Vercel.
- Deploys happen automatically when `main` is pushed to GitHub (bpresley321/weekend-finder), through Cloudflare Workers Builds.
- The owner's other projects may be on Vercel. Don't mix up their settings or move this project between hosts without asking.

## How it fits together
- `public/` is the site (static files served by the Worker).
- `src/worker.js` serves the site, `/api/weekend`, `/api/status`, `/api/refresh?key=...`, and runs the scheduled NWS forecast refresh (cron every 15 minutes).
- `src/weather.js` holds the pure weather math. Run `npm test` after changing it.
- Forecast data lives in the KV namespace bound as `WX` (one key: `weekend`).

## Still sample data
- Open sites and burn bans in `public/parks.json`. Drive times are estimates.

## Before going public
- The owner doesn't want their email public. Before this repo is made public or the site launches publicly,
  change `USER_AGENT` in `src/worker.js` from the email to a URL (the site's domain, or the GitHub repo link).
