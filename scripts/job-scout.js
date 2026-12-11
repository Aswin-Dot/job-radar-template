#!/usr/bin/env node
/*
 * Job scout: pulls fresh job posts for the person's target role straight from job boards' and companies' own job APIs,
 * keeps the ones that fit data/profile.json, and writes them to data/feed.json.
 *   node scripts/job-scout.js          fetch, filter and write data/feed.json (used by the GitHub Action)
 *   node scripts/job-scout.js --dry    fetch and print only
 * Runs on GitHub's servers, which can reach every job site (AI research sessions often can't, which is why
 * they found so few roles). Every post comes from the live API, so the link is live when the feed is written.
 * Filters (all from data/profile.json "matching" and "rates"): the title names the target role (roleKeywords), or is a
 * broader title (broadTitleKeywords) whose post lists the stack (stackKeywords); the stack shows in the title or
 * description; not junior; open to someone based where the person lives (matching.scout); pay at or above the floor
 * when stated; posted within sources.maxAgeDays.
 * Posts already in the pipeline, candidates, rejected list or parked are marked, not dropped, so the feed shows
 * what is genuinely new.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const core = require('../lib/core.js');

const DATA = path.join(__dirname, '..', 'data');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f + '.json'), 'utf8')); } catch (e) { if (d !== undefined && e.code === 'ENOENT') return d; throw e; } };
const DRY = process.argv.includes('--dry');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const today = core.todayISO();

// ---------- fetching ----------
async function get(url, opts = {}) {
  const r = await fetch(url, Object.assign({ headers: { 'user-agent': UA, accept: opts.accept || 'application/json' }, signal: AbortSignal.timeout(30000) }, opts));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return opts.text ? r.text() : r.json();
}
const strip = (h) => String(h || '').replace(/&#x([0-9a-f]+);/gi, (m, x) => String.fromCharCode(parseInt(x, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const iso = (d) => { if (!d) return null; const t = typeof d === 'number' ? new Date(d < 1e12 ? d * 1000 : d) : new Date(d); return isNaN(t) ? null : t.toISOString().slice(0, 10); };

// ATS boards worth watching, found in any text or URL (HN posts, job links, your own data).
const ATS_RE = [['greenhouse', /(?:boards|job-boards)\.greenhouse\.io\/(?:embed\/job_board\?for=)?([a-z0-9_-]+)/gi], ['lever', /jobs\.lever\.co\/([a-z0-9_.-]+)/gi],
  ['ashby', /jobs\.ashbyhq\.com\/([a-z0-9_.%-]+)/gi], ['workable', /apply\.workable\.com\/([a-z0-9_-]+)/gi]];
const discovered = new Map(); // 'kind:slug' -> where it was found
function harvest(text, from) {
  for (const [kind, re] of ATS_RE) for (const m of String(text || '').matchAll(re)) {
    const slug = decodeURIComponent(m[1]).replace(/\.$/, '');
    if (!slug || /^(embed|api|v\d|jobs?)$/i.test(slug)) continue;
    const key = kind + ':' + slug; if (!discovered.has(key)) discovered.set(key, from || 'HN Who is hiring');
  }
}

// Each source returns a list of raw posts: { company, title, url, location, desc, posted, pay, source }
const SOURCES = {
  async remotive(cfg) {
    const out = [];
    for (const q of TERMS.slice(0, 4)) {
      const j = await get('https://remotive.com/api/remote-jobs?search=' + encodeURIComponent(q));
      (j.jobs || []).forEach((x) => out.push({ company: x.company_name, title: x.title, url: x.url, location: x.candidate_required_location, desc: strip(x.description), posted: iso(x.publication_date), pay: x.salary }));
    }
    return out;
  },
  async remoteok() {
    const out = [];
    for (const tag of TAGS.slice(0, 4)) {
      const j = await get('https://remoteok.com/api?tags=' + tag);
      (Array.isArray(j) ? j : []).filter((x) => x && x.position).forEach((x) => out.push({ company: x.company, title: x.position, url: x.url || ('https://remoteok.com/remote-jobs/' + x.id), location: x.location || 'Remote', desc: strip(x.description), posted: iso(x.date || x.epoch),
        pay: x.salary_min ? ('$' + x.salary_min + '–' + x.salary_max + '/yr') : '' }));
    }
    return out;
  },
  async himalayas() {
    const out = [];
    for (const q of TERMS.slice(0, 6)) for (const page of [1, 2]) {
      let j;
      try { j = await get('https://himalayas.app/jobs/api/search?q=' + encodeURIComponent(q) + '&page=' + page); } catch (e) { if (page > 1) break; throw e; }
      (j.jobs || []).forEach((x) => out.push({ company: x.companyName, title: x.title, url: x.applicationLink || x.guid, location: (x.locationRestrictions || []).join(', ') || 'Worldwide', desc: strip(x.description || x.excerpt), posted: iso(x.pubDate),
        pay: x.minSalary ? ((x.currency || 'USD') + ' ' + x.minSalary + '–' + x.maxSalary + '/yr') : '' }));
    }
    return out;
  },
  async jobicy() {
    const out = [];
    for (const tag of TAGS.slice(0, 4)) {
      const j = await get('https://jobicy.com/api/v2/remote-jobs?count=50&tag=' + tag);
      (j.jobs || []).forEach((x) => out.push({ company: x.companyName, title: x.jobTitle, url: x.url, location: x.jobGeo, desc: strip(x.jobDescription || x.jobExcerpt), posted: iso(x.pubDate),
        pay: x.annualSalaryMin ? ((x.salaryCurrency || 'USD') + ' ' + x.annualSalaryMin + '–' + x.annualSalaryMax + '/yr') : '' }));
    }
    return out;
  },
  async workingnomads() {
    const j = await get('https://www.workingnomads.com/api/exposed_jobs/');
    return (Array.isArray(j) ? j : []).map((x) => ({ company: x.company_name, title: x.title, url: x.url, location: x.location, desc: strip(x.description) + ' ' + (x.tags || ''), posted: iso(x.pub_date), pay: '' }));
  },
  async weworkremotely() {
    const out = [];
    for (const cat of ['remote-programming-jobs', 'remote-full-stack-programming-jobs', 'remote-front-end-programming-jobs']) {
      const xml = await get('https://weworkremotely.com/categories/' + cat + '.rss', { text: true, accept: 'application/rss+xml' });
      for (const item of xml.split('<item>').slice(1)) {
        const tag = (t) => { const m = item.match(new RegExp('<' + t + '>([\\s\\S]*?)</' + t + '>')); return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : ''; };
        const full = strip(tag('title')); const i = full.indexOf(':');
        out.push({ company: i > 0 ? full.slice(0, i).trim() : '', title: i > 0 ? full.slice(i + 1).trim() : full, url: tag('link') || tag('guid'), location: tag('region') || 'Remote', desc: strip(tag('description')), posted: iso(tag('pubDate')), pay: '' });
      }
    }
    return out;
  },
  async 'hn-whoishiring'() {
    const s = await get('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=10');
    const story = (s.hits || []).find((h) => /who is hiring/i.test(h.title));
    if (!story) return [];
    const out = [];
    // Read the whole thread: every company's ATS link goes on the watch list, React Native / mobile posts go in the feed.
    const all = [];
    for (let page = 0; page < 5; page++) {
      const c = await get('https://hn.algolia.com/api/v1/search?tags=comment,story_' + story.objectID + '&hitsPerPage=200&page=' + page);
      all.push(...(c.hits || [])); if (page + 1 >= (c.nbPages || 0)) break;
    }
    all.forEach((h) => harvest(String(h.comment_text || '').replace(/&#x2F;/g, '/')));
    {
      all.filter((h) => core.STACK.test(strip(h.comment_text)) || core.TARGET_ROLE.test(strip(h.comment_text))).forEach((h) => {
        const text = strip(h.comment_text);
        const head = text.split(/\s(?=[A-Z][a-z]+:)|\n/)[0].slice(0, 300);
        const parts = head.split('|').map((x) => x.trim());
        out.push({ company: parts[0] || 'HN post', title: parts.find((p) => core.TARGET_ROLE.test(p)) || parts[1] || '', url: 'https://news.ycombinator.com/item?id=' + h.objectID,
          location: parts.slice(1).filter((p) => /remote|onsite|hybrid|india|anywhere|worldwide|[A-Z][a-z]+,/i.test(p)).join(' | ') || 'see post', desc: text, posted: iso(h.created_at), pay: (head.match(/\$[\d,.]+k?(\s*[-–]\s*\$?[\d,.]+k?)?/i) || [''])[0] });
      });
    }
    return out;
  },
  async greenhouse(slug) {
    const j = await get('https://boards-api.greenhouse.io/v1/boards/' + slug + '/jobs?content=true');
    return (j.jobs || []).map((x) => ({ company: x.company_name || slug, title: x.title, url: x.absolute_url, location: (x.location || {}).name, desc: strip(x.content), posted: iso(x.first_published || x.updated_at), pay: '' }));
  },
  async lever(slug) {
    const j = await get('https://api.lever.co/v0/postings/' + slug + '?mode=json');
    return (Array.isArray(j) ? j : []).map((x) => ({ company: slug, title: x.text, url: x.hostedUrl, location: [(x.categories || {}).location, ...(((x.categories || {}).allLocations) || []), x.workplaceType].filter(Boolean).join(', '),
      desc: x.descriptionPlain + ' ' + (x.additionalPlain || '') + ' ' + (x.lists || []).map((l) => strip(l.content)).join(' '), posted: iso(x.createdAt),
      pay: x.salaryRange ? ((x.salaryRange.currency || '') + ' ' + x.salaryRange.min + '–' + x.salaryRange.max + '/' + String(x.salaryRange.interval || 'yr').replace(/per-|-salary/g, '')) : '' }));
  },
  async ashby(slug) {
    const j = await get('https://api.ashbyhq.com/posting-api/job-board/' + slug + '?includeCompensation=true');
    return (j.jobs || []).map((x) => ({ company: slug, title: x.title, url: x.jobUrl, location: [x.location, ...((x.secondaryLocations || []).map((l) => l.location)), x.isRemote ? 'Remote' : ''].filter(Boolean).join(', '),
      desc: x.descriptionPlain || strip(x.descriptionHtml), posted: iso(x.publishedAt), pay: ((x.compensation || {}).compensationTierSummary) || '' }));
  },
  async workable(slug) {
    const j = await get('https://apply.workable.com/api/v1/widget/accounts/' + slug + '?details=true');
    return (j.jobs || []).map((x) => ({ company: j.name || slug, title: x.title, url: x.url || x.shortlink, location: [x.city, x.country, x.telecommuting ? 'Remote' : ''].filter(Boolean).join(', '),
      desc: strip(x.description), posted: iso(x.published_on || x.created_at), pay: '' }));
  },
};

// ---------- filtering ----------
// Search terms and location rules come from the profile (set in main()).
let TERMS = []; let TAGS = []; let SC = {};
const re = (src, dflt) => new RegExp(src || dflt, 'i');
const JUNIOR = /\b(intern(ship)?|junior|jr\.?|graduate|trainee|entry[\s-]level|apprentice|student|fresher)\b/i;
const NOT_ENG = /\b(designer|design lead|product manager|recruiter|sales|marketing|qa\b|tester|support|writer|analyst|marketer|growth manager)\b/i;
const WORLD = /worldwide|anywhere|global(ly)?|all countries|any (country|location|timezone)|work from anywhere|\bwfa\b/i;
// Places that, when named without the person's home, mean the role is for someone else.
const ELSEWHERE = /\b(us|usa|u\.s\.a?\.?|united states|america|americas|canada|uk|u\.k\.|united kingdom|england|london|europe|european|eu|emea|cet|latam|latin america|south america|brazil|mexico|argentina|colombia|chile|peru|germany|berlin|france|paris|spain|portugal|netherlands|poland|ireland|italy|sweden|norway|denmark|finland|switzerland|austria|czechia|hungary|greece|australia|new zealand|singapore|philippines|pakistan|bangladesh|sri lanka|nigeria|africa|israel|japan|korea|china|taiwan|hong kong|vietnam|indonesia|malaysia|thailand|india|ukraine|romania|serbia|bulgaria|croatia|turkey|uae|dubai|saudi|qatar|egypt|kenya|ethiopia|south africa|est|pst|cst|mst|new york|san francisco|seattle|austin|toronto|vancouver|ny|ca|tx)\b/i;
const RESTRICT_DESC = /(?:must|need to|required to) (?:be )?(?:located|based|reside|live|residing) in (?:the )?([a-z .]{2,30})|([a-z .]{2,20}) (?:citizens?|residents?) only|authori[sz]ed to work in (?:the )?([a-z .]{2,20})|only (?:accepting|considering) (?:candidates|applicants) (?:from|in|based in) (?:the )?([a-z .]{2,30})|([a-z .]{2,20})[- ]based (?:candidates|applicants) only/i;

// Tier labels come from profile.matching.locationTiers by position: 0 worldwide, 1 home city or home-remote,
// 2 home country other city, 3 remote with home unconfirmed.
function tier(i) { const t = core.MATCHING.locationTiers || []; return (t[i] || t[t.length - 1] || {}).label; }
function where(loc, desc) {
  const l = String(loc || '');
  const HOME = re(SC.homePattern, '$^'); const CITY = re(SC.homeCityPattern, '$^'); const OTHER = re(SC.homeOtherCityPattern, '$^');
  const restricted = () => { const m = String(desc || '').match(RESTRICT_DESC); if (!m) return false; const place = m.slice(1).find(Boolean) || ''; return !HOME.test(place) && !WORLD.test(place); };
  if (HOME.test(l) || CITY.test(l) || OTHER.test(l)) return { ok: true, access: CITY.test(l) || /remote/i.test(l) || !OTHER.test(l) ? tier(1) : tier(2) };
  if (WORLD.test(l)) return restricted() ? { ok: false, why: 'description limits it to another country' } : { ok: true, access: tier(0) };
  if (ELSEWHERE.test(l)) return { ok: false, why: 'location: ' + l.slice(0, 60) };
  if (restricted()) return { ok: false, why: 'description limits it to another country' };
  if (/remote|see post|^$/i.test(l)) return { ok: true, access: tier(3) };
  return { ok: false, why: 'location: ' + l.slice(0, 60) };
}

// Returns false when the stated pay is clearly below the floor, true otherwise (unknown pay passes).
function payOk(pay, rates, band) {
  const s = String(pay || '').toLowerCase().replace(/,/g, '');
  if (!s.trim()) return true;
  const nums = (s.match(/\d+(\.\d+)?\s*k?/g) || []).map((n) => parseFloat(n) * (/k/.test(n) ? 1000 : 1)).filter((n) => n > 0);
  if (!nums.length) return true;
  const max = Math.max(...nums);
  // Pay in the person's local currency: matching.scout.localPay { currencyPattern, floorPerYear, lakh }.
  const lp = SC.localPay;
  if (lp && lp.currencyPattern && new RegExp(lp.currencyPattern, 'i').test(s)) {
    const perYear = lp.lakh && /lpa|lakh/.test(s) ? max * 100000 : max;
    return perYear >= lp.floorPerYear;
  }
  if (/hour|\/hr|per hr|hourly/.test(s)) return max >= (rates.floorHourly || 0);
  if (/month|\/mo/.test(s)) return max >= (rates.statedMonthlyFloor || (rates.floorYearlyUSD || 0) / 12);
  if (max < 500) return max >= (rates.floorHourly || 0); // bare hourly numbers
  return max >= (rates.floorYearlyUSD || 0);
}

function judge(p, profile) {
  const title = String(p.title || '').trim(); const desc = String(p.desc || '');
  if (!title || !p.url) return { ok: false, why: 'missing title or link' };
  const ex = (core.MATCHING.excludeCompanyPatterns || []);
  if (ex.length && new RegExp(ex.join('|'), 'i').test(String(p.company || ''))) return { ok: false, why: 'staffing / IT-services firm' };
  const broad = !core.TARGET_ROLE.test(title) && core.BROAD_ROLE && core.BROAD_ROLE.test(title);
  if (!core.TARGET_ROLE.test(title) && !broad) return { ok: false, why: 'title is not a ' + core.MATCHING.roleLabel + ' role' };
  if (broad && !core.STACK.test(title + ' ' + desc.slice(0, 6000))) return { ok: false, why: 'broad title, post does not list the stack' };
  if (NOT_ENG.test(title)) return { ok: false, why: 'not an engineering role' };
  if (JUNIOR.test(title)) return { ok: false, why: 'junior / intern' };
  const titleRN = core.STACK.test(title);
  if (!titleRN && SC.otherStackTitlePattern && re(SC.otherStackTitlePattern).test(title)) return { ok: false, why: 'other stack in title' };
  if (!titleRN && !core.STACK.test(desc)) return { ok: false, why: 'stack not mentioned' };
  const age = p.posted ? core.daysSince(p.posted, today) : null;
  if (age !== null && age > (profile.maxAgeDays || 45)) return { ok: false, why: 'older than ' + (profile.maxAgeDays || 45) + ' days' };
  const cityInTitle = SC.homeOtherCityPattern ? (title.match(re(SC.homeOtherCityPattern)) || [''])[0] : '';
  const w = where([p.location, cityInTitle].filter(Boolean).join(', '), desc);
  if (!w.ok) return w;
  if (!payOk(p.pay, profile.rates, profile.band)) return { ok: false, why: 'pay below floor (' + p.pay + ')' };
  const m = (title + ' ' + desc).match(core.STACK);
  const at = m ? Math.max(0, (title + ' ' + desc).indexOf(m[0])) : -1;
  const evidence = at >= 0 ? (title + ' ' + desc).slice(Math.max(0, at - 100), at + 120).replace(/\s+/g, ' ').trim() : '';
  return { ok: true, access: w.access, stack: titleRN ? 'title names the stack' : broad ? 'broader title; post lists the stack' : 'description mentions the stack', evidence };
}

async function pool(tasks, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < tasks.length) await fn(tasks[i++]); }));
}

// ---------- main ----------
(async () => {
  const sources = read('sources');
  const profile = read('profile');
  core.configure(profile);
  const prev = read('feed', { jobs: [] });
  const firstSeen = new Map((prev.jobs || []).map((j) => [core.normUrl(j.url), j.firstSeen]));
  const pipeline = read('pipeline'); const parked = read('parked'); const cand = read('candidates', { companies: [], rejected: [] });
  const known = new Map();
  pipeline.companies.forEach((c) => c.jobUrl && known.set(core.normUrl(c.jobUrl), 'in your list'));
  cand.companies.forEach((c) => c.jobUrl && known.set(core.normUrl(c.jobUrl), 'waiting for the link check'));
  (cand.rejected || []).forEach((r) => r.jobUrl && known.set(core.normUrl(r.jobUrl), 'rejected'));
  parked.companies.forEach((p) => (p.sources || []).forEach((u) => known.set(core.normUrl(u), 'parked')));
  const knownCompany = new Map();
  pipeline.companies.forEach((c) => knownCompany.set(core.slug(c.company.split(/[ (]/)[0]), 'in your list'));
  parked.companies.forEach((c) => knownCompany.set(core.slug(c.company.split(/[ (]/)[0]), 'parked'));

  const jobs = []; const stats = {}; const dropped = {}; const nearMisses = [];
  SC = core.MATCHING.scout || {};
  TERMS = [...new Set((SC.searchTerms && SC.searchTerms.length ? SC.searchTerms : (core.MATCHING.stackKeywords || []).concat(core.MATCHING.roleKeywords || [])).map((t) => t.toLowerCase()))];
  TAGS = [...new Set(TERMS.map((t) => t.replace(/\s+/g, '-')))];
  if (!TERMS.length || /EDIT ME/.test(JSON.stringify(core.MATCHING))) { console.error('Fill in profile.matching first (see adapters/setup-profile.md).'); process.exit(0); }
  const opts = { maxAgeDays: sources.maxAgeDays, rates: profile.rates };
  // Boards first (the HN board also discovers new company job boards), then every company board on the watch list.
  const boardTasks = (sources.boards || []).map((b) => [b, () => SOURCES[b]()]);
  const run = async ([name, fn]) => {
    const st = stats[name] = { fetched: 0, matched: 0 };
    try {
      const posts = await fn(); st.fetched = posts.length;
      for (const p of posts) {
        p.source = name;
        const v = judge(p, opts);
        if (!v.ok && core.TARGET_ROLE.test(p.title || '') && nearMisses.length < 80 && !/^(title|junior|not an engineering|broad|stack not)/.test(v.why)) nearMisses.push(v.why + ' — ' + (p.company || '') + ' — ' + p.title + ' [' + String(p.location || '').slice(0, 50) + '] ' + name);
        if (!v.ok) { dropped[v.why.replace(/\(.*$|:.*$/, '').trim()] = (dropped[v.why.replace(/\(.*$|:.*$/, '').trim()] || 0) + 1; continue; }
        st.matched++;
        jobs.push({ company: String(p.company || '').trim(), title: p.title.trim(), url: p.url, location: String(p.location || '').slice(0, 120), workAccess: v.access,
          pay: String(p.pay || '').trim() || null, postedOn: p.posted, source: name, stack: v.stack, stackEvidence: v.evidence });
      }
    } catch (e) { st.error = e.message; }
  };
  await pool(boardTasks, 4, run);
  [pipeline.companies, parked.companies, cand.companies, cand.rejected || []].forEach((list) => list.forEach((c) => harvest([c.jobUrl, c.website].concat(c.sources || []).join(' '), 'your data')));
  Object.entries(sources.ats || {}).forEach(([kind, slugs]) => slugs.forEach((s) => discovered.set(kind + ':' + s, 'sources.json')));
  const prevDead = new Set(((prev.watching || {}).dead) || []);
  const atsTasks = [...discovered.keys()].filter((k) => !prevDead.has(k) || discovered.get(k) === 'sources.json').slice(0, 600)
    .map((k) => { const [kind, slug] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)]; return [k, () => SOURCES[kind](slug)]; });
  await pool(atsTasks, 8, run);
  const dead = Object.entries(stats).filter(([k, v]) => /404/.test(v.error || '')).map(([k]) => k);

  // De-duplicate (same post on several boards), mark what you already have, keep the newest.
  const seen = new Map();
  for (const j of jobs) {
    const k = core.normUrl(j.url); const k2 = core.slug(j.company) + '|' + core.slug(j.title);
    const dup = seen.get(k) || seen.get(k2);
    if (dup) { if (!dup.alsoOn.includes(j.source)) dup.alsoOn.push(j.source); continue; }
    j.alsoOn = []; j.id = core.slug(j.company + '-' + j.title).slice(0, 80);
    j.firstSeen = firstSeen.get(k) || today;
    j.status = known.get(k) || (knownCompany.get(core.slug(j.company.split(/[ (]/)[0])) ? 'company already ' + knownCompany.get(core.slug(j.company.split(/[ (]/)[0])) : 'new');
    seen.set(k, j); seen.set(k2, j);
  }
  const list = [...new Set(seen.values())].sort((a, b) => (b.postedOn || b.firstSeen).localeCompare(a.postedOn || a.firstSeen));
  const feed = { updated: today, note: 'Written by scripts/job-scout.js (GitHub Action). Fresh mobile / React Native posts from job APIs that pass the profile filters. Agents research these into data/candidates.json; never edit this file by hand.',
    counts: { total: list.length, new: list.filter((j) => j.status === 'new').length, byAccess: list.reduce((m, j) => (m[j.workAccess] = (m[j.workAccess] || 0) + 1, m), {}) },
    watching: { boards: Object.keys(stats).filter((k) => k.includes(':') && !stats[k].error).length, dead },
    sources: stats, droppedBecause: dropped, nearMisses, jobs: list.slice(0, 300) };
  console.log('Company job boards watched: ' + feed.watching.boards + ' (' + dead.length + ' not found)');
  console.log('Sources with results:'); Object.entries(stats).filter(([k, v]) => !k.includes(':') || v.matched || (v.error && !/404/.test(v.error))).forEach(([k, v]) => console.log('  ' + k.padEnd(36) + String(v.fetched).padStart(5) + ' fetched ' + String(v.matched).padStart(4) + ' kept' + (v.error ? '   ERROR ' + v.error : '')));
  console.log('Dropped because:', JSON.stringify(dropped));
  console.log('Near misses (role matched, another rule failed):'); nearMisses.forEach((n) => console.log('  ' + n));
  console.log('Kept ' + list.length + ' posts (' + feed.counts.new + ' new): ' + JSON.stringify(feed.counts.byAccess));
  list.slice(0, 60).forEach((j) => console.log('  ' + (j.postedOn || '?') + '  ' + j.workAccess.padEnd(27) + j.company + ' — ' + j.title + '  [' + j.status + ']'));
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'summary=' + list.length + ' posts, ' + feed.counts.new + ' new\n');
  if (!DRY) fs.writeFileSync(path.join(DATA, 'feed.json'), JSON.stringify(feed, null, 2) + '\n');
})();
