#!/usr/bin/env node
// Builds ./site with ONLY the app (no data), so it can be hosted publicly while your data stays in the private repo.
// Host settings (Cloudflare Pages / Netlify / Vercel): build command `node scripts/build-site.js`, output folder `site`.
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'site');
fs.rmSync(out, { recursive: true, force: true });
for (const dir of ['app', 'lib']) fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><title>Job Radar</title><link rel="icon" href="app/favicon.svg" type="image/svg+xml"><meta http-equiv="refresh" content="0; url=app/"><a href="app/">Open Job Radar</a>\n');
fs.writeFileSync(path.join(out, '_headers'), '/*\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n');
if (fs.existsSync(path.join(out, 'data'))) throw new Error('data/ must never be in the public site');
console.log('Built ' + path.relative(root, out) + '/ (app + lib only, no data)');
