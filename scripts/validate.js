#!/usr/bin/env node
/*
 * Validate the data files, recompute scores and sort the pipeline.
 *   node scripts/validate.js              check only (exit 1 on problems)
 *   node scripts/validate.js --fix        also write computed scores + sort order back
 *   node scripts/validate.js --check-links  also request every URL and report dead ones
 * Every AI agent runs this with --fix after editing data/, and must not commit while it fails.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const core = require('../lib/core.js');

const DATA = path.join(__dirname, '..', 'data');
const FILES = ['profile', 'pipeline', 'tracking', 'parked', 'skills', 'playbook'];
const args = new Set(process.argv.slice(2));

function load() {
  const db = {};
  for (const f of FILES) {
    const p = path.join(DATA, f + '.json');
    try { db[f] = JSON.parse(fs.readFileSync(p, 'utf8')); }
    catch (e) { console.error('✗ ' + f + '.json: ' + e.message); process.exit(1); }
  }
  // candidates.json is optional (agent staging area for new open roles).
  try { db.candidates = JSON.parse(fs.readFileSync(path.join(DATA, 'candidates.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') { console.error('✗ candidates.json: ' + e.message); process.exit(1); } db.candidates = { companies: [], rejected: [] }; }
  return db;
}

async function checkLinks(db) {
  const urls = new Set();
  db.pipeline.companies.forEach((c) => [c.website, ...c.sources].forEach((u) => urls.add(u)));
  db.parked.companies.forEach((c) => c.sources.forEach((u) => urls.add(u)));
  db.skills.skills.forEach((s) => (s.evidence || []).forEach((u) => urls.add(u)));
  const dead = [];
  const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
  await Promise.all([...urls].map(async (u) => {
    try {
      const r = await fetch(u, { redirect: 'follow', headers: { 'user-agent': ua }, signal: AbortSignal.timeout(20000) });
      const body = r.ok ? (await r.text()).slice(0, 200000) : '';
      const notFound = /page not found|404 not found|job (is )?no longer (available|accepting)|this job has (been )?closed/i.test(body);
      if (!r.ok || notFound) dead.push(u + '  (' + (r.ok ? 'page says not found/closed' : 'HTTP ' + r.status) + ')');
    } catch (e) { dead.push(u + '  (' + e.name + ')'); }
  }));
  return dead;
}

(async () => {
  const db = load();
  const today = core.todayISO();
  const errs = core.validate(db);

  // Every pipeline company needs a tracking entry; every tracking entry needs a company somewhere.
  const ids = new Set(db.pipeline.companies.map((c) => c.id));
  const parkedIds = new Set(db.parked.companies.map((c) => c.id));
  for (const id of ids) if (!db.tracking.companies[id]) {
    if (args.has('--fix')) db.tracking.companies[id] = { status: 'To reach out', followUpOn: null, notes: '' };
    else errs.push('tracking: missing entry for ' + id + ' (run with --fix)');
  }
  for (const id of Object.keys(db.tracking.companies)) if (!ids.has(id) && !parkedIds.has(id)) {
    console.warn('! tracking has "' + id + '" but no pipeline or parked company uses that id');
  }
  if (db.pipeline.companies.length > (db.profile.activeListCap || 15)) {
    console.warn('! pipeline has ' + db.pipeline.companies.length + ' companies; the cap is ' + db.profile.activeListCap);
  }

  core.normalize(db, today);
  if (args.has('--fix')) {
    db.pipeline.updated = today;
    fs.writeFileSync(path.join(DATA, 'pipeline.json'), JSON.stringify(db.pipeline, null, 2) + '\n');
    fs.writeFileSync(path.join(DATA, 'tracking.json'), JSON.stringify(db.tracking, null, 2) + '\n');
  }

  if (args.has('--check-links')) {
    const dead = await checkLinks(db);
    if (dead.length) {
      console.warn('! links that did not load from this machine (confirm in a real browser; some sites block scripts):');
      dead.forEach((d) => console.warn('   ' + d));
    } else console.log('✓ every link answered');
  }

  if (db.candidates.companies.length) console.log('\nWaiting for the link guard: ' + db.candidates.companies.map((c) => c.company).join(', '));
  console.log('\nScore  Company');
  db.pipeline.companies.forEach((c) => console.log(' ' + c.score.toFixed(1) + '   ' + c.company + '  [' + (db.tracking.companies[c.id] || {}).status + ']'));
  const due = core.followUpsDue(db, today);
  if (due.length) console.log('\nFollow-ups due: ' + due.map((c) => c.company).join(', '));

  if (errs.length) {
    console.error('\n✗ ' + errs.length + ' problem(s):');
    errs.forEach((e) => console.error('  - ' + e));
    process.exit(1);
  }
  console.log('\n✓ data is valid' + (args.has('--fix') ? ' (scores and order written)' : ''));
})();
