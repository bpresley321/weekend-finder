# Weekend Finder

Ranks Texas parks for the coming weekend by weather, open sites and how lesser-known they are.
One Cloudflare Worker serves the site and, every 15 minutes, pulls National Weather Service
forecasts for the parks and saves a weekend summary.

## What's in here

| Path | What it is |
| --- | --- |
| `public/index.html` | The site. Loads `parks.json` and `/api/weekend`, then scores and ranks in the browser. |
| `public/parks.json` | Curated park details (regions, highlights, popularity) and the Army COE parks. The full state park list is built from Texas Parks and Wildlife's public campground data. |
| `public/tx-zips.json` | Every Texas zip code's center point (about 2,000), from the US Census Bureau's ZIP Code Tabulation Areas, via github.com/iloveitaly/zip-code-database. |
| `src/parks.js` | Builds the full park list from the state's campground layer, merged with the curated details. |
| `src/weather.js` | Turns an NWS gridpoint forecast into weekend numbers (highs, lows, rain, gusts, wind, clouds). |
| `src/worker.js` | Serves the site and the API, and runs the scheduled forecast refresh. |
| `wrangler.toml` | Cloudflare settings: the timer, the storage, the site folder. |
| `test/weather.test.mjs` | Tests for the weather math. Run with `npm test`. |

## Set it up (about 15 minutes)

You need [Node.js](https://nodejs.org) 20 or newer and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account.

1. **Install the tools.** In this folder run `npm install`.
2. **Sign in to Cloudflare.** Run `npx wrangler login` and approve in the browser.
3. **Create the storage.** Run `npx wrangler kv namespace create WX`. Copy the `id` it prints into `wrangler.toml`, replacing `PASTE_YOUR_KV_NAMESPACE_ID_HERE`.
4. **Contact for the Weather Service.** `USER_AGENT` in `src/worker.js` identifies the app (the Weather Service asks for this). It currently uses the owner's email.
5. **Set a refresh key** (lets you trigger a refresh by hand): `npx wrangler secret put REFRESH_KEY` and type any long random word.
6. **Deploy.** Run `npm run deploy`. Wrangler prints your site's address, like `https://weekend-finder.<you>.workers.dev`.
7. **Fill the forecast.** Visit `https://<your address>/api/refresh?key=<your key>` two or three times (each visit updates a batch of parks), then check `/api/status`. After that, the timer keeps it fresh on its own.

## Try it on your computer first (optional)

`npm run dev` starts it at `http://localhost:8787`. To run the timer once, open
`http://localhost:8787/__scheduled` in another tab, then reload the site.

## Git and automatic deploys (recommended)

Not required: `npm run deploy` works from your computer. But putting the folder on GitHub gives you
history and backups, and Cloudflare can deploy every time you push:

1. Create a private GitHub repository and push this folder to it.
2. In the Cloudflare dashboard, open Workers & Pages, select `weekend-finder`, then Settings, Builds, and connect the repository.

## Your own domain

Buy the domain (any registrar, or Cloudflare's), then in the Worker's Settings add it under Domains & Routes.

## Limits to know

- **Free plan:** each timer run can make 50 outside requests, so the job updates about 45 parks per run and
  continues where it left off. With 50 parks, everything refreshes about every 15–30 minutes. If the park list grows
  past a few hundred, consider the $5/month Workers Paid plan and raise `REQUESTS_PER_RUN`.
- **Storage:** the job writes one summary per run (96 writes a day), well under the free limit of 1,000.
- **Still sample data:** open sites and burn bans in `parks.json`. Drive times are straight-line estimates.
- **Forecast range:** the NWS forecast covers about 7 days, so early in the week Sunday may be missing; the page fills it from the other days.
