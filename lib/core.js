/*
 * Job Radar core: the one place where scoring, enums and validation live.
 * Used by the web app (loaded as a plain <script>) and by scripts/validate.js (require).
 * No dependencies. Keep it that way so any tool can run it.
 */
(function (root) {
  'use strict';

  const ENUMS = {
    status: ['To research', 'To reach out', 'Contacted', 'Replied', 'Interviewing', 'Offer', 'Passed'],
    workAccess: ['Remote worldwide', 'India: Bengaluru or remote', 'India: other city', 'Remote, India unconfirmed', 'Unknown', 'US/EU only'],
    roleOpen: ['Yes', 'No', 'Unknown'],
    hiringStated: ['Yes', 'No'],
    compVsRates: ['At/above lead rate or 42 LPA', 'At/above standard', 'At/above floor', 'Unknown', 'Below floor'],
    angleReady: ['Ready', 'Needs proof first'],
    skillVerdict: ['Sharpen now', 'Build next', 'Already strong: show it', 'Skip for now'],
    skillStatus: ['Not started', 'In progress', 'Done', 'Skip'],
    channelStatus: ['Not started', 'In progress', 'Done']
  };

  const ACCESS = { 'Remote worldwide': 5, 'India: Bengaluru or remote': 4, 'India: other city': 3, 'Remote, India unconfirmed': 3, 'Unknown': 2, 'US/EU only': 1 };
  const COMP = { 'At/above lead rate or 42 LPA': 5, 'At/above standard': 4, 'At/above floor': 3, 'Unknown': 2, 'Below floor': 1 };

  // Person-specific matching rules. They live in profile.json under "matching", so a new person never edits code.
  // These defaults are used when the profile has no "matching" block.
  const DEFAULT_MATCHING = {
    roleLabel: 'mobile / React Native',
    roleKeywords: ['react native', 'mobile', 'expo', 'ios', 'android'],
    // Broader titles that also count when the post itself lists the stack (stackKeywords); the entry must then
    // quote that in 'stackEvidence'. Empty list = only roleKeywords titles count.
    broadTitleKeywords: [],
    stackKeywords: ['react native', 'expo'],
    // Best to worst. score 1-5 feeds the Access part of the score; tone colours the chip in the app.
    locationTiers: [
      { label: 'Remote worldwide', score: 5, tone: 'good' },
      { label: 'India: Bengaluru or remote', score: 4, tone: 'teal' },
      { label: 'India: other city', score: 3, tone: 'info' },
      { label: 'Remote, India unconfirmed', score: 3, tone: 'warn' },
      { label: 'Unknown', score: 2, tone: 'warn' },
      { label: 'US/EU only', score: 1, tone: 'bad' }
    ],
    // Exactly five labels, best to worst (scored 5..1). Keep 'Unknown' and 'Below floor' as the last two.
    payTiers: ['At/above lead rate or 42 LPA', 'At/above standard', 'At/above floor', 'Unknown', 'Below floor']
  };
  let MATCHING = DEFAULT_MATCHING;
  const escapeRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keywordsRe = (kws) => new RegExp(kws.map((k) => '(?<![a-z0-9])' + escapeRe(k.trim().toLowerCase()).replace(/\s+/g, '[\\s-]*') + '(?![a-z0-9])').join('|'), 'i');

  // Apply a profile's "matching" block (or the defaults). Mutates the shared tables in place so every caller sees it.
  function configure(profile) {
    const m = Object.assign({}, DEFAULT_MATCHING, (profile && profile.matching) || {});
    MATCHING = m;
    TARGET_ROLE = keywordsRe(m.roleKeywords);
    BROAD_ROLE = m.broadTitleKeywords && m.broadTitleKeywords.length ? keywordsRe(m.broadTitleKeywords) : null;
    STACK = keywordsRe(m.stackKeywords && m.stackKeywords.length ? m.stackKeywords : m.roleKeywords);
    ENUMS.workAccess.length = 0; Object.keys(ACCESS).forEach((k) => delete ACCESS[k]);
    m.locationTiers.forEach((t) => { ENUMS.workAccess.push(t.label); ACCESS[t.label] = t.score; });
    ENUMS.compVsRates.length = 0; Object.keys(COMP).forEach((k) => delete COMP[k]);
    m.payTiers.forEach((label, i) => { ENUMS.compVsRates.push(label); COMP[label] = 5 - i; });
    return m;
  }
  const tierTone = (label) => ((MATCHING.locationTiers.find((t) => t.label === label) || {}).tone) || 'info';
  const WEIGHTS = { access: 0.30, need: 0.25, roleFit: 0.20, comp: 0.15, reachability: 0.10 };

  // Dates are plain 'YYYY-MM-DD' strings. "today" is the caller's local date.
  function todayISO(d) {
    d = d || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function daysSince(iso, today) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const a = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    const t = today || todayISO();
    const b = Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10));
    return Math.round((b - a) / 86400000);
  }

  function parts(c, today) {
    const access = ACCESS[c.workAccess] ?? 2;
    const comp = COMP[c.compVsRates] ?? 2;
    const roleAge = daysSince(c.roleVerifiedOn, today);
    const fundAge = daysSince(c.fundingDate, today);
    let need = 1;
    if (c.roleOpen === 'Yes' && roleAge !== null && roleAge <= 14) need = 5;
    else if (c.hiringStated === 'Yes' && fundAge !== null && fundAge <= 92) need = 4;
    else if (c.roleOpen === 'Yes' || (fundAge !== null && fundAge <= 183)) need = 3;
    const verAge = daysSince(c.lastVerified, today);
    const freshness = verAge === null ? 0.7 : verAge <= 14 ? 1 : verAge <= 30 ? 0.85 : 0.7;
    return { access, need, comp, freshness, roleFit: Number(c.roleFit) || 0, reachability: Number(c.reachability) || 0 };
  }

  function score(c, today) {
    const p = parts(c, today);
    const raw = (WEIGHTS.access * p.access + WEIGHTS.need * p.need + WEIGHTS.roleFit * p.roleFit +
      WEIGHTS.comp * p.comp + WEIGHTS.reachability * p.reachability) * p.freshness;
    return Math.round(raw * 10 + 1e-9) / 10;
  }

  function slug(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-');
  }

  const normUrl = (u) => String(u || '').trim().toLowerCase().replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^https?:\/\/(www\.)?/, '');
  const isUrl = (u) => typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u);
  const isDate = (d) => d === null || d === undefined || d === '' || /^\d{4}-\d{2}-\d{2}$/.test(d);
  const BANNED_LINKS = [/workatastartup\.com\/jobs\//i, /fundz\.net/i, /notion\.(so|site)/i];
  // A job link must point at one specific posting, not a company page, a search or a generic role listing.
  const GENERIC_JOB_LINKS = [/wellfound\.com\/(role|company|location)\//i, /himalayas\.app\/companies\/[^/]+\/?$/i, /simplify\.jobs\/c\//i,
    /\/careers\/?$/i, /\/jobs\/?$/i, /linkedin\.com\/(company|jobs\/search)/i, /indeed\.[a-z.]+\/(q-|jobs\?)/i];
  // Open roles must name the person's target (profile.matching.roleKeywords). A generic title is not enough.
  let TARGET_ROLE = keywordsRe(DEFAULT_MATCHING.roleKeywords);
  let BROAD_ROLE = null;
  let STACK = keywordsRe(DEFAULT_MATCHING.stackKeywords);
  // True when a title counts: it names the target role, or it is a broader title and the post lists the stack.
  function roleTitleOk(title, stackEvidence) {
    if (typeof title !== 'string') return false;
    if (TARGET_ROLE.test(title)) return true;
    return !!(BROAD_ROLE && BROAD_ROLE.test(title) && typeof stackEvidence === 'string' && STACK.test(stackEvidence));
  }

  // Returns a list of human-readable problems. Empty list = valid.
  function validate(db) {
    if (db.profile) configure(db.profile);
    const errs = [];
    const need = (cond, msg) => { if (!cond) errs.push(msg); };
    const pipe = (db.pipeline && db.pipeline.companies) || [];
    const ids = new Set();
    function checkEntry(c, at) {
      need(c.id && c.id === slug(c.id), at + ': id must be a lowercase slug');
      need(c.company, at + ': company is required');
      need(isUrl(c.website), at + ': website must be an http(s) URL');
      need(Array.isArray(c.sources) && c.sources.length > 0 && c.sources.every(isUrl), at + ': sources must be a non-empty list of URLs');
      need(ENUMS.workAccess.includes(c.workAccess), at + ': workAccess must be one of ' + ENUMS.workAccess.join(' | '));
      need(ENUMS.roleOpen.includes(c.roleOpen), at + ': roleOpen must be Yes | No | Unknown');
      need(ENUMS.hiringStated.includes(c.hiringStated), at + ': hiringStated must be Yes | No');
      need(ENUMS.compVsRates.includes(c.compVsRates), at + ': compVsRates invalid');
      need(ENUMS.angleReady.includes(c.angleReady), at + ': angleReady must be Ready | Needs proof first');
      need(Number.isInteger(c.roleFit) && c.roleFit >= 1 && c.roleFit <= 5, at + ': roleFit must be 1-5');
      need(Number.isInteger(c.reachability) && c.reachability >= 1 && c.reachability <= 5, at + ': reachability must be 1-5');
      ['fundingDate', 'roleVerifiedOn', 'lastVerified'].forEach((k) => need(isDate(c[k]), at + ': ' + k + ' must be YYYY-MM-DD or null'));
      if (c.roleOpen === 'Yes') {
        need(roleTitleOk(c.roleTitle, c.stackEvidence), at + ': roleTitle must name a ' + MATCHING.roleLabel + ' role' + (BROAD_ROLE ? ', or be a broader title (' + MATCHING.broadTitleKeywords.join(', ') + ') with stackEvidence quoting the post' : '') + ' (got "' + (c.roleTitle || '') + '")');
        need(isUrl(c.jobUrl) && !GENERIC_JOB_LINKS.some((re) => re.test(c.jobUrl)), at + ': jobUrl must link to the specific live job post');
        need(c.roleFit >= 4, at + ': an open role needs roleFit 4 or 5; weaker fits go to parked');
        if (c.linkCheck && c.linkCheck.status === 'dead') errs.push(at + ': jobUrl was found dead on ' + c.linkCheck.checkedOn + '; park it');
      }
      [c.website, c.jobUrl].filter(Boolean).concat(c.sources || []).forEach((u) => {
        if (BANNED_LINKS.some((re) => re.test(u))) errs.push(at + ': banned link (login-gated or renders blank): ' + u);
      });
    }
    pipe.forEach((c, i) => {
      const at = 'pipeline[' + (c.id || i) + ']';
      need(!ids.has(c.id), at + ': duplicate id'); ids.add(c.id);
      checkEntry(c, at);
      // Open roles only reach the pipeline through the link guard (see candidates.json in AGENT.md).
      if (c.roleOpen === 'Yes' && !(c.linkCheck && c.linkCheck.by === 'link-guard')) {
        errs.push(at + ': new open roles go in data/candidates.json; the link guard moves them here once the post loads');
      }
    });
    const parkedAll = (db.parked && db.parked.companies) || [];
    const cand = (db.candidates && db.candidates.companies) || [];
    const closedUrls = new Set();
    parkedAll.forEach((p) => (p.sources || []).forEach((u) => closedUrls.add(normUrl(u))));
    ((db.candidates && db.candidates.rejected) || []).forEach((r) => r.jobUrl && closedUrls.add(normUrl(r.jobUrl)));
    const candIds = new Set();
    cand.forEach((c, i) => {
      const at = 'candidates[' + (c.id || i) + ']';
      need(!candIds.has(c.id), at + ': duplicate id'); candIds.add(c.id);
      checkEntry(c, at);
      need(c.roleOpen === 'Yes', at + ': candidates are open roles only (roleOpen "Yes"); leads go straight to the pipeline');
      const inPipe = pipe.find((x) => x.id === c.id);
      if (inPipe && inPipe.roleOpen === 'Yes') errs.push(at + ': already an open role in the pipeline');
      if (c.jobUrl && closedUrls.has(normUrl(c.jobUrl))) errs.push(at + ': this job post was already found closed or rejected; do not re-add it (' + c.jobUrl + ')');
    });
    parkedAll.forEach((p, i) => {
      const at = 'parked[' + (p.id || i) + ']';
      need(p.company && p.whyParked && p.revisitIf, at + ': company, whyParked and revisitIf are required');
      need(Array.isArray(p.sources) && p.sources.every(isUrl), at + ': sources must be URLs');
      if (ids.has(p.id)) errs.push(at + ': also in pipeline');
    });
    const tracking = (db.tracking && db.tracking.companies) || {};
    Object.entries(tracking).forEach(([id, t]) => {
      if (t.status) need(ENUMS.status.includes(t.status), 'tracking[' + id + ']: status invalid');
      need(isDate(t.followUpOn), 'tracking[' + id + ']: followUpOn must be YYYY-MM-DD or null');
    });
    ((db.skills && db.skills.skills) || []).forEach((s, i) => {
      need(s.id && s.skill, 'skills[' + i + ']: id and skill are required');
      need(ENUMS.skillVerdict.includes(s.verdict), 'skills[' + (s.id || i) + ']: verdict invalid');
      need((s.evidence || []).every(isUrl), 'skills[' + (s.id || i) + ']: evidence must be URLs');
    });
    return errs;
  }

  // Fills computed fields and sorts the pipeline by score (desc). Returns the same object.
  function normalize(db, today) {
    const pipe = db.pipeline.companies;
    pipe.forEach((c) => { c.score = score(c, today); });
    pipe.sort((a, b) => b.score - a.score || a.company.localeCompare(b.company));
    return db;
  }

  // Rows the person should act on today.
  function followUpsDue(db, today) {
    const t = today || todayISO();
    const tracking = (db.tracking && db.tracking.companies) || {};
    return db.pipeline.companies.filter((c) => {
      const tr = tracking[c.id] || {};
      if (!['Contacted', 'Replied', 'Interviewing'].includes(tr.status)) return false;
      return !tr.followUpOn || tr.followUpOn <= t;
    });
  }

  const api = { get TARGET_ROLE() { return TARGET_ROLE; }, get BROAD_ROLE() { return BROAD_ROLE; }, get STACK() { return STACK; }, roleTitleOk, get MATCHING() { return MATCHING; }, configure, tierTone, DEFAULT_MATCHING,
    GENERIC_JOB_LINKS, ENUMS, WEIGHTS, ACCESS, COMP, todayISO, daysSince, parts, score, slug, isUrl, normUrl, validate, normalize, followUpsDue, BANNED_LINKS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JobRadar = api;
})(typeof self !== 'undefined' ? self : this);
