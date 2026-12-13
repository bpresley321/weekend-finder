// Weekend Finder: serves the site, and on a timer fetches National Weather Service
// forecasts for every park and stores one weekend summary file in Workers KV.

import parks from '../public/parks.json';
import { weekendWindow, summarize } from './weather.js';

// The NWS asks every app to identify itself with a contact. Put your own email here.
// TODO before going public: replace the email with the site's URL (owner doesn't want their email public).
const USER_AGENT = '(weekend-finder, benpresley@gmail.com)';

// The free Workers plan allows 50 outside requests per run, so each run updates a
// batch of parks and picks up where the last one stopped. On the $5/month paid plan,
// raise this to cover every park in one run.
const REQUESTS_PER_RUN = 45;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/weekend') {
      const data = await env.WX.get('weekend', { type: 'json' });
      if (!data) return json({ error: 'No forecast stored yet' }, 503);
      const { grids, cursor, errors, ...pub } = data; // keep internal fields private
      return json(pub, 200, { 'Cache-Control': 'public, max-age=300' });
    }

    // Manual refresh for testing: /api/refresh?key=YOUR_REFRESH_KEY
    if (url.pathname === '/api/refresh') {
      if (!env.REFRESH_KEY || url.searchParams.get('key') !== env.REFRESH_KEY) return json({ error: 'Not allowed' }, 403);
      const result = await refresh(env);
      return json(result);
    }

    if (url.pathname === '/api/status') {
      const data = await env.WX.get('weekend', { type: 'json' });
      return json({
        weekend: data?.weekend, updated: data?.updated,
        parksWithForecast: data ? Object.keys(data.parks || {}).length : 0,
        parksTotal: parks.length, recentErrors: data?.errors || []
      });
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(refresh(env));
  }
};

async function nws(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/geo+json' } });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).pathname}`);
  return res.json();
}

async function refresh(env) {
  const win = weekendWindow();
  const data = (await env.WX.get('weekend', { type: 'json' })) || {};
  data.grids ||= {};
  if (data.weekend !== win.label) {   // a new weekend: start fresh
    data.weekend = win.label;
    data.parks = {};
  }
  data.parks ||= {};

  let budget = REQUESTS_PER_RUN;
  let i = data.cursor || 0;
  let updated = 0;
  for (let n = 0; n < parks.length && budget > 0; n++) {
    const park = parks[i % parks.length];
    try {
      let gridUrl = data.grids[park.id];
      if (!gridUrl) {                  // first time only: find the park's forecast grid square
        if (budget < 2) break;
        const point = await nws(`https://api.weather.gov/points/${park.lat.toFixed(4)},${park.lon.toFixed(4)}`);
        budget--;
        gridUrl = data.grids[park.id] = point.properties.forecastGridData;
      }
      const grid = await nws(gridUrl);
      budget--;
      data.parks[park.id] = { ...summarize(grid, win), at: new Date().toISOString() };
      updated++;
    } catch (err) {
      budget--;
      data.errors = [...(data.errors || []), `${new Date().toISOString()} ${park.id}: ${err.message}`].slice(-20);
    }
    i++;
  }

  data.cursor = i % parks.length;
  data.updated = new Date().toISOString();
  await env.WX.put('weekend', JSON.stringify(data)); // one write per run keeps us inside the free KV limits
  return { weekend: data.weekend, updated, parksWithForecast: Object.keys(data.parks).length, parksTotal: parks.length };
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}
