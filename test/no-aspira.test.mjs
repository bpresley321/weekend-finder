// Aspira refused any automated access to ReserveAmerica or its agency reservation sites (Dec 17, 2026).
// Nothing that runs (worker, scripts, workflows) may name those hosts. Booking links people click live in public/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BANNED = /reserveamerica|aspira|usedirect|reservations\.texasstateparks|texasstateparks\.reserve/i;

function files(dir) {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

test('no code, script or workflow requests Aspira-hosted reservation sites', () => {
  const hits = ['src', 'scripts', '.github'].flatMap(files).filter(f => BANNED.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits, []);
});
