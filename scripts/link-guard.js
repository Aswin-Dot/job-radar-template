#!/usr/bin/env node
/*
 * Link guard: opens every open role's job post, and every new role waiting in data/candidates.json, and acts on the result.
 * New roles only reach the pipeline (and the app) after this check finds the post live.
 *   node scripts/link-guard.js           check and write results into data/ (used by the GitHub Action)
 *   node scripts/link-guard.js --dry     check and print only
 * - Dead post (404/410, "no longer available", closed board...): the company moves to Parked, unless you are
 *   already talking to them (Contacted/Replied/Interviewing/Offer), in which case it stays and is marked closed.
 * - Live post: linkCheck = live, roleVerifiedOn = today.
 * - Blocked / unclear (403, timeouts, page doesn't mention the role): linkCheck = unverified, nothing moves.
 * Runs on GitHub's servers, which can reach every job site, so it works no matter which AI added the entry.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const core = require('../lib/core.js');

const DATA = path.join(__dirname, '..', 'data');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f + '.json'), 'utf8'));
const write = (f, v) => fs.writeFileSync(path.join(DATA, f + '.json'), JSON.stringify(v, null, 2) + '\n');
const DRY = process.argv.includes('--dry');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const DEAD_TEXT = /(no longer (available|accepting|active|open)|this (job|position|role|listing) (has been |is )?(closed|filled|expired|removed)|job (is )?closed|posting (has )?(closed|expired)|page not found|couldn'?t find (anything|that page)|404 error|job board you were viewing is no longer active|position has been filled)/i;
const ACTIVE = ['Contacted', 'Replied', 'Interviewing', 'Offer'];

async function check(url, title) {
  try {
    const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(25000) });
    if (r.status === 404 || r.status === 410) return { status: 'dead', why: 'HTTP ' + r.status };
    if (!r.ok) return { status: 'unverified', why: 'HTTP ' + r.status };
    if (/[?&]error=true|\/404\b/.test(r.url)) return { status: 'dead', why: 'redirected to an error page' };
    const html = (await r.text()).slice(0, 400000);
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    if (DEAD_TEXT.test(text.slice(0, 20000))) return { status: 'dead', why: 'page says the post is closed or missing' };
    // Broad titles (full-stack, product engineer) must still show the stack on the page.
    const key = (title.match(core.TARGET_ROLE) || (core.BROAD_ROLE && core.BROAD_ROLE.test(title) ? (core.MATCHING.stackKeywords || ['react native']).slice(0, 1) : null) || [title.split(/\s+/)[0]])[0];
    if (!new RegExp(key.replace(/\s+/g, '\\s*'), 'i').test(text)) return { status: 'unverified', why: 'page loaded but does not mention "' + key + '"' };
    return { status: 'live', why: 'post loads and mentions the role' };
  } catch (e) { return { status: 'unverified', why: e.name === 'TimeoutError' ? 'timed out' : e.message }; }
}

function readOpt(f, dflt) { try { return read(f); } catch (e) { if (e.code === 'ENOENT') return dflt; throw e; } }
const MAX_TRIES = 3; // a candidate that can't be confirmed after this many checks is rejected

(async () => {
  const today = core.todayISO();
  const profile = read('profile'); core.configure(profile);
  const pipeline = read('pipeline'); const parked = read('parked'); const tracking = read('tracking');
  const candidates = readOpt('candidates', { companies: [], rejected: [] });
  candidates.companies = candidates.companies || []; candidates.rejected = candidates.rejected || [];

  // 1. Existing open roles in the pipeline.
  const open = pipeline.companies.filter((c) => c.roleOpen === 'Yes' && c.jobUrl);
  const results = await Promise.all(open.map(async (c) => [c, await check(c.jobUrl, c.roleTitle || '')]));
  const moved = []; const closedButActive = [];
  for (const [c, res] of results) {
    console.log(res.status.padEnd(10) + c.company + '  —  ' + res.why + '  (' + c.jobUrl + ')');
    c.linkCheck = { status: res.status, checkedOn: today, by: 'link-guard', note: res.why };
    if (res.status === 'live') { c.roleVerifiedOn = today; c.lastVerified = today; }
    if (res.status !== 'dead') continue;
    const st = (tracking.companies[c.id] || {}).status;
    if (ACTIVE.includes(st)) {
      c.roleOpen = 'No'; delete c.linkCheck;
      c.watchOuts = 'Job post closed (' + today + '). ' + (c.watchOuts || '');
      closedButActive.push(c.company);
    } else {
      moved.push(c.company);
      park(c, 'Job post closed or removed (' + res.why + ', checked ' + today + ')');
    }
  }
  pipeline.companies = pipeline.companies.filter((c) => !moved.includes(c.company));

  // 2. New roles waiting in candidates.json: live ones join the pipeline, dead ones are rejected for good.
  const promoted = []; const rejected = []; const waiting = [];
  const cres = await Promise.all(candidates.companies.map(async (c) => [c, await check(c.jobUrl, c.roleTitle || '')]));
  for (const [c, res] of cres) {
    console.log('candidate ' + res.status.padEnd(10) + c.company + '  —  ' + res.why + '  (' + c.jobUrl + ')');
    const tries = (c.checkTries || 0) + 1;
    if (res.status === 'live') {
      delete c.checkTries;
      c.linkCheck = { status: 'live', checkedOn: today, by: 'link-guard', note: res.why };
      c.roleVerifiedOn = today; c.lastVerified = today;
      const i = pipeline.companies.findIndex((x) => x.id === c.id);
      if (i >= 0) pipeline.companies[i] = Object.assign({}, pipeline.companies[i], c); // a lead got a real post
      else pipeline.companies.push(c);
      parked.companies = parked.companies.filter((p) => p.id !== c.id); // a parked company is back with a new post
      if (!tracking.companies[c.id]) tracking.companies[c.id] = { status: 'To reach out', followUpOn: null, notes: '' };
      promoted.push(c.company);
    } else if (res.status === 'dead' || tries >= MAX_TRIES) {
      const why = res.status === 'dead' ? 'Job post closed or missing (' + res.why + ')' : 'Could not confirm the post loads after ' + tries + ' checks (' + res.why + ')';
      candidates.rejected.unshift({ company: c.company, jobUrl: c.jobUrl, why, on: today });
      if (!pipeline.companies.some((x) => x.id === c.id)) park(c, why + ', checked ' + today);
      rejected.push(c.company + ' (' + why + ')');
    } else {
      c.checkTries = tries; c.linkCheck = { status: res.status, checkedOn: today, by: 'link-guard', note: res.why };
      waiting.push(c.company);
    }
  }
  candidates.companies = candidates.companies.filter((c) => waiting.includes(c.company));
  candidates.rejected = candidates.rejected.slice(0, 400);
  candidates.lastGuard = { at: new Date().toISOString(), promoted, rejected, waiting, closed: moved };

  core.normalize({ pipeline }, today);
  pipeline.updated = today;
  const problems = core.validate({ profile, pipeline, parked, tracking, candidates, skills: read('skills') });
  if (problems.length) console.warn('! validation notes:\n  ' + problems.join('\n  '));
  const summary = 'Promoted ' + promoted.length + ', rejected ' + rejected.length + ', waiting ' + waiting.length + ', closed ' + moved.length;
  console.log('\nMoved to Parked: ' + (moved.join(', ') || 'none') + '\nClosed but kept (you are talking to them): ' + (closedButActive.join(', ') || 'none'));
  console.log('New roles added: ' + (promoted.join(', ') || 'none') + '\nNew roles rejected: ' + (rejected.join('; ') || 'none') + '\nStill checking: ' + (waiting.join(', ') || 'none'));
  console.log('SUMMARY ' + summary);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'summary=' + summary + '\n');
  if (!DRY) {
    write('pipeline', pipeline); write('parked', parked);
    if (candidates.companies.length || candidates.rejected.length || fs.existsSync(path.join(DATA, 'candidates.json'))) write('candidates', candidates);
    if (promoted.length) write('tracking', tracking);
  }

  function park(c, why) {
    parked.companies = parked.companies.filter((p) => p.id !== c.id);
    parked.companies.unshift({ id: c.id, company: c.company, whyParked: why, revisitIf: 'They post a ' + core.MATCHING.roleLabel + ' role again',
      lastChecked: today, sources: [c.jobUrl, c.website].filter(Boolean) });
  }
})();
