#!/usr/bin/env node
/*
 * Wait for the link guard (GitHub Action) to check the roles you just pushed to data/candidates.json.
 *   node scripts/await-guard.js            run right after `git push`
 * Polls origin/main until the bot's "Link guard" commit lands (up to ~10 minutes), pulls it, and prints what
 * happened: roles added to the pipeline, roles rejected (dead posts), roles still waiting.
 * Uses plain git, so it works in any environment that can push to the repo.
 * Exit codes: 0 = guard finished, 2 = timed out (the roles stay in candidates.json and the daily run checks them).
 */
'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const git = (cmd) => execSync('git ' + cmd, { cwd: path.join(__dirname, '..'), encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIMIT_MS = 10 * 60 * 1000;

(async () => {
  const pushed = git('rev-parse HEAD');
  const t0 = Date.now();
  process.stdout.write('Waiting for the link guard');
  while (Date.now() - t0 < LIMIT_MS) {
    await sleep(20000);
    process.stdout.write('.');
    try { git('fetch -q origin main'); } catch (e) { continue; }
    const log = git('log --format=%an%x09%s ' + pushed + '..origin/main');
    if (/github-actions\[bot\]\tLink guard/.test(log)) {
      git('pull -q --rebase origin main');
      const c = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'candidates.json'), 'utf8'));
      const g = c.lastGuard || {};
      console.log('\n\nLink guard finished at ' + g.at);
      console.log('Added to the pipeline (' + (g.promoted || []).length + '): ' + ((g.promoted || []).join(', ') || 'none'));
      console.log('Rejected (' + (g.rejected || []).length + '): ' + ((g.rejected || []).join('; ') || 'none'));
      console.log('Still waiting: ' + ((g.waiting || []).join(', ') || 'none'));
      process.exit(0);
    }
  }
  console.log('\nThe link guard did not finish within 10 minutes. The roles stay in data/candidates.json and the daily check will handle them.');
  process.exit(2);
})();
