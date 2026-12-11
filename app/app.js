/* Job Radar web app. Plain JS, no build step. All text from data files is rendered with textContent. */
(function () {
  'use strict';
  const JR = window.JobRadar;
  const FILES = ['profile', 'pipeline', 'tracking', 'parked', 'skills', 'playbook'];
  const OPTIONAL = ['feed']; // written by the job scout; the app works without it
  const CFG_KEY = 'jobradar.github';
  const $ = (s) => document.querySelector(s);

  const state = { db: null, source: null, shas: {}, tracking: null, dirty: false, tab: 'pipeline', open: new Set(),
    filter: { q: '', status: '', access: '', hidePassed: true } };

  // ---------- tiny DOM helper (never uses innerHTML for data) ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  const link = (u, label) => JR.isUrl(u) ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, label || u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')) : h('span', {}, u || '');
  // opts: list of values, or [value, label] pairs
  const select = (opts, val, onchange, label) => h('select', { 'aria-label': label || null, onchange: (e) => onchange(e.target.value), onclick: (e) => e.stopPropagation() },
    opts.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; const op = h('option', { value: v }, l); if (v === (val || '')) op.selected = true; return op; }));
  function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms || 3500); }

  // ---------- UTF-8 safe base64 ----------
  const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), (c) => c.charCodeAt(0)));
  const b64encode = (s) => { const b = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(bin); };

  // ---------- sources ----------
  const cfg = () => { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || null; } catch (e) { return null; } };
  async function gh(c, method, file, body) {
    const url = 'https://api.github.com/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo) + '/contents/' +
      (c.dir ? c.dir.replace(/^\/|\/$/g, '') + '/' : '') + file + (method === 'GET' ? '?ref=' + encodeURIComponent(c.branch || 'main') : '');
    const r = await fetch(url, { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) { const e = new Error('GitHub ' + r.status + ' on ' + file + (r.status === 404 ? ' (check owner/repo/branch/folder and token access)' : r.status === 401 ? ' (token invalid or expired)' : '')); e.status = r.status; throw e; }
    return r.json();
  }
  async function loadGitHub(c) {
    const db = {}; const shas = {};
    await Promise.all(FILES.map(async (f) => { const j = await gh(c, 'GET', f + '.json'); shas[f] = j.sha; db[f] = JSON.parse(b64decode(j.content)); }));
    await Promise.all(OPTIONAL.map(async (f) => { try { db[f] = JSON.parse(b64decode((await gh(c, 'GET', f + '.json')).content)); } catch (e) { db[f] = null; } }));
    return { db, shas, source: { kind: 'github', label: c.owner + '/' + c.repo + '@' + (c.branch || 'main') } };
  }
  async function loadSameOrigin() {
    const db = {};
    await Promise.all(FILES.map(async (f) => { const r = await fetch('../data/' + f + '.json', { cache: 'no-store' }); if (!r.ok) throw new Error('no data'); db[f] = await r.json(); }));
    await Promise.all(OPTIONAL.map(async (f) => { try { const r = await fetch('../data/' + f + '.json', { cache: 'no-store' }); db[f] = r.ok ? await r.json() : null; } catch (e) { db[f] = null; } }));
    return { db, shas: {}, source: { kind: 'local', label: 'Data folder next to the app (read-only; Save downloads tracking.json)' } };
  }
  async function loadFiles(fileList) {
    const db = {};
    for (const file of fileList) { const name = file.name.replace(/\.json$/, ''); if (FILES.includes(name) || OPTIONAL.includes(name)) db[name] = JSON.parse(await file.text()); }
    const missing = FILES.filter((f) => !db[f]);
    if (missing.length) throw new Error('Missing: ' + missing.map((m) => m + '.json').join(', '));
    return { db, shas: {}, source: { kind: 'files', label: 'Files opened from disk (Save downloads tracking.json)' } };
  }

  async function connect(loader) {
    try {
      const res = await loader();
      JR.configure(res.db.profile);
      const problems = JR.validate(res.db);
      JR.normalize(res.db, JR.todayISO());
      Object.assign(state, res, { tracking: structuredClone(res.db.tracking), dirty: false, loadedAt: Date.now() });
      $('#source').textContent = res.source.label;
      $('#btn-settings').textContent = res.source.kind === 'github' ? 'Settings' : 'Connect';
      if (problems.length) toast('Data has ' + problems.length + ' issue(s); run scripts/validate.js. First: ' + problems[0], 8000);
      render();
      if (state.reloading) toast('Up to date with ' + res.source.label);
    } catch (e) { toast(e.message, 7000); }
    finally { state.reloading = false; }
  }

  // ---------- tracking edits ----------
  function track(kind, id) {
    const t = state.tracking; t[kind] = t[kind] || {};
    if (!t[kind][id]) t[kind][id] = kind === 'companies' ? { status: 'To reach out', followUpOn: null, notes: '' } : { status: 'Not started' };
    return t[kind][id];
  }
  function edit(kind, id, key, value) {
    track(kind, id)[key] = value === '' && key === 'followUpOn' ? null : value;
    state.dirty = true; $('#savebar').hidden = false;
    if (key === 'status' && kind === 'companies' && value === 'Contacted' && !track(kind, id).followUpOn) {
      const d = new Date(); d.setDate(d.getDate() + 7); track(kind, id).followUpOn = JR.todayISO(d);
      toast('Follow-up set for 7 days from today'); render();
    } else if (key === 'status' || key === 'followUpOn') render();
  }
  async function save() {
    const text = JSON.stringify(state.tracking, null, 2) + '\n';
    if (state.source.kind !== 'github') {
      const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: 'tracking.json' }); a.click();
      state.db.tracking = structuredClone(state.tracking); state.dirty = false; $('#savebar').hidden = true;
      toast('Downloaded tracking.json. Put it in your data folder (or commit it) to keep the changes.', 6000); return;
    }
    const c = cfg(); $('#btn-save').disabled = true;
    try {
      let attempt = 0;
      for (;;) {
        try {
          const body = JSON.stringify(state.tracking, null, 2) + '\n';
          const res = await gh(c, 'PUT', 'tracking.json', { message: 'Update my tracking (Job Radar app)', content: b64encode(body), sha: state.shas.tracking, branch: c.branch || 'main' });
          state.shas.tracking = res.content.sha; break;
        } catch (e) {
          // Someone (e.g. an agent adding a new company) changed tracking.json: merge, keeping my edits.
          if ((e.status === 409 || e.status === 422) && attempt++ < 2) {
            const j = await gh(c, 'GET', 'tracking.json'); const remote = JSON.parse(b64decode(j.content));
            for (const k of ['companies', 'skills', 'channels']) state.tracking[k] = Object.assign({}, remote[k] || {}, state.tracking[k] || {});
            state.shas.tracking = j.sha; continue;
          }
          throw e;
        }
      }
      state.db.tracking = structuredClone(state.tracking); state.dirty = false; $('#savebar').hidden = true; toast('Saved to GitHub');
    } catch (e) { toast('Save failed: ' + e.message, 7000); }
    finally { $('#btn-save').disabled = false; }
  }


  // ---------- formatting helpers ----------
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtDate = (iso) => iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? (+iso.slice(8, 10)) + ' ' + MONTHS[+iso.slice(5, 7) - 1] + ' ' + iso.slice(0, 4) : '—';
  const chip = (text, tone) => h('span', { class: 'chip' + (tone ? ' ' + tone : '') }, text);
  const block = (label, body, cls) => body ? h('div', { class: 'block' + (cls ? ' ' + cls : '') }, h('div', { class: 'label' }, label), h('div', { class: 'body' }, body)) : null;
  const section = (title, sub, ...kids) => h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', {}, title), sub ? h('p', {}, sub) : null), kids);
  const host = (u) => u.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0];
  const pathOf = (u) => { const p = u.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, ''); return p && p !== '/' ? p : ''; };
  const srcLink = (u) => JR.isUrl(u) ? h('a', { class: 'src', href: u, target: '_blank', rel: 'noopener noreferrer', title: u }, h('span', { class: 'src-host' }, host(u)), pathOf(u) ? h('span', { class: 'src-path' }, pathOf(u)) : null) : h('span', {}, u);
  const linkList = (urls) => h('ul', { class: 'links' }, urls.map((u) => h('li', {}, srcLink(u))));
  const statusOf = (id) => (state.tracking.companies[id] || {}).status || 'To reach out';
  const STATUS_TONE = { 'To research': '', 'To reach out': 'info', Contacted: 'blue', Replied: 'teal', Interviewing: 'purple', Offer: 'good', Passed: 'mute' };

  function accessChip(a) {
    const tone = JR.tierTone(a);
    return chip(a === 'Unknown' ? 'Location unknown' : a, tone);
  }
  function signalChip(c) {
    if (c.roleOpen === 'Yes') {
      const lc = c.linkCheck || {};
      if (lc.status === 'live') return chip('Post live · ' + fmtDate(lc.checkedOn).replace(/ \d{4}$/, ''), 'good');
      if (lc.status === 'unverified') return chip('Post not re-checked', 'warn');
      return chip('Role open', 'good');
    }
    if (c.hiringStated === 'Yes') return chip('Says hiring', 'info');
    return chip('No hiring signal', 'mute');
  }
  const roundLine = (c) => [c.round, c.amount && c.amount !== 'Not stated' ? c.amount : null, c.fundingDate ? fmtDate(c.fundingDate) : null].filter(Boolean).join(' · ');
  const scoreTone = (s) => s >= 4 ? 'hi' : s >= 3.2 ? 'mid' : 'lo';

  // ---------- render ----------
  function render() {
    if (!state.db) return;
    const due = JR.followUpsDue({ pipeline: state.db.pipeline, tracking: state.tracking });
    $('#fu-count').textContent = due.length || '';
    $('#feed-count').textContent = (state.db.feed && state.db.feed.counts && state.db.feed.counts.new) || '';
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
    const views = { pipeline: viewPipeline, followups: () => viewFollowups(due), parked: viewParked, feed: viewFeed, skills: viewSkills, playbook: viewPlaybook, profile: viewProfile };
    const y = window.scrollY;
    $('#main').replaceChildren(views[state.tab](due));
    window.scrollTo(0, y);
  }

  // ---------- pipeline ----------
  function stats(due) {
    const all = state.db.pipeline.companies;
    const active = all.filter((c) => statusOf(c.id) !== 'Passed');
    const stat = (n, label, onclick) => h(onclick ? 'button' : 'div', { class: 'stat' + (onclick ? ' clickable' : ''), onclick }, h('div', { class: 'n' }, String(n)), h('div', { class: 'l' }, label));
    return h('div', { class: 'stats' },
      stat(active.length, 'Active companies'),
      stat(active.filter((c) => c.workAccess === JR.ENUMS.workAccess[0]).length, JR.ENUMS.workAccess[0]),
      stat(active.filter((c) => c.roleOpen === 'Yes').length, 'Open roles'),
      stat(due.length, 'Follow-ups due', () => { state.tab = 'followups'; render(); }),
      h('div', { class: 'stat' }, h('div', { class: 'n small' }, fmtDate(state.db.profile.lastAutomatedRun)), h('div', { class: 'l' }, 'Last research run')));
  }

  function companyRow(c) {
    const t = state.tracking.companies[c.id] || {};
    const open = state.open.has(c.id);
    const toggle = () => { open ? state.open.delete(c.id) : state.open.add(c.id); render(); };
    const head = h('div', { class: 'row-head', role: 'button', tabindex: '0', 'aria-expanded': String(open), onclick: toggle, onkeydown: (e) => { if (e.key === 'Enter') toggle(); } },
      h('div', { class: 'score ' + scoreTone(c.score), title: 'Fit score out of 5' }, c.score.toFixed(1)),
      h('div', { class: 'co' },
        h('div', { class: 'co-name' }, c.company, c.angleReady === 'Needs proof first' ? chip('Needs proof first', 'warn') : null),
        c.roleOpen === 'Yes' && c.roleTitle ? h('div', { class: 'co-role' }, c.roleTitle, ' ', h('a', { class: 'post-link', href: c.jobUrl, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, 'Open job post ↗')) : null,
        h('div', { class: 'co-sub' }, link(c.website), roundLine(c) ? h('span', { class: 'dot-sep' }, roundLine(c)) : null)),
      h('div', { class: 'where' }, accessChip(c.workAccess), signalChip(c)),
      h('div', { class: 'track', onclick: (e) => e.stopPropagation() },
        h('label', { class: 'mini' }, h('span', { class: 'mini-l' }, 'Status'), select(JR.ENUMS.status, t.status, (v) => edit('companies', c.id, 'status', v), 'Status for ' + c.company)),
        h('label', { class: 'mini' }, h('span', { class: 'mini-l' }, 'Follow up'), h('input', { type: 'date', value: t.followUpOn || '', 'aria-label': 'Follow up on', onchange: (e) => edit('companies', c.id, 'followUpOn', e.target.value) }))),
      h('div', { class: 'chev' + (open ? ' up' : '') }, '›'));
    const row = h('article', { class: 'row status-' + (STATUS_TONE[t.status] || 'none') + (t.status === 'Passed' ? ' passed' : '') }, head);
    if (open) row.append(details(c, t));
    return row;
  }

  function details(c, t) {
    const p = JR.parts(c);
    const bar = (label, v, max, note) => h('div', { class: 'bar' }, h('span', { class: 'bl' }, label), h('span', { class: 'track-bar' }, h('span', { class: 'fill', style: 'width:' + Math.round((v / max) * 100) + '%' })), h('span', { class: 'bv' }, note || v + '/' + max));
    return h('div', { class: 'details' },
      block('Opening angle', h('div', {}, c.openingAngle, ' ', chip(c.angleReady, c.angleReady === 'Ready' ? 'good' : 'warn')), 'wide accent'),
      c.jobUrl ? block('Job post', h('div', {}, h('b', {}, c.roleTitle || 'Open role'), h('div', {}, srcLink(c.jobUrl)), c.linkCheck ? h('div', { class: 'muted small' }, 'Link check: ' + c.linkCheck.status + ' on ' + fmtDate(c.linkCheck.checkedOn) + (c.linkCheck.note ? ' (' + c.linkCheck.note + ')' : '')) : null), 'wide') : null,
      block('Who to contact', c.whoToContact),
      block('Route in', c.routeIn),
      block('Remote', c.remoteVerdict),
      block('Hiring signal', c.hiringSignal),
      block('About', c.about, 'wide'),
      block('Watch-outs', c.watchOuts, 'wide warn'),
      block('Round', roundLine(c) || '—'),
      block('Pay vs your rates', c.compVsRates),
      block('Why this score (' + c.score.toFixed(1) + ' / 5)', h('div', { class: 'bars' },
        bar('Access (30%)', p.access, 5), bar('Need (25%)', p.need, 5), bar('Role fit (20%)', p.roleFit, 5),
        bar('Pay (15%)', p.comp, 5), bar('Reachability (10%)', p.reachability, 5),
        bar('Freshness ×', p.freshness, 1, '×' + p.freshness)), 'wide'),
      block('Sources', h('div', {}, linkList(c.sources), h('div', { class: 'muted small' }, 'Role checked ' + fmtDate(c.roleVerifiedOn) + ' · entry verified ' + fmtDate(c.lastVerified))), 'wide'),
      block('My notes', h('textarea', { value: t.notes || '', placeholder: 'Only you write here. Saved with the Save button.', oninput: (e) => edit('companies', c.id, 'notes', e.target.value) }), 'wide'));
  }

  function listHeader() {
    return h('div', { class: 'list-head' }, h('span', {}, 'Score'), h('span', {}, 'Company'), h('span', {}, 'Where · signal'), h('span', { class: 'th-track' }, h('span', {}, 'Status'), h('span', {}, 'Follow up')), h('span', {}));
  }

  function viewPipeline(due) {
    const f = state.filter;
    const all = state.db.pipeline.companies;
    const list = all.filter((c) => {
      const s = statusOf(c.id);
      if (f.hidePassed && s === 'Passed') return false;
      if (f.status && s !== f.status) return false;
      if (f.access && c.workAccess !== f.access) return false;
      if (f.q && !JSON.stringify(c).toLowerCase().includes(f.q.toLowerCase())) return false;
      return true;
    });
    const roles = list.filter((c) => c.roleOpen === 'Yes'); const leads = list.filter((c) => c.roleOpen !== 'Yes');
    const bar = h('div', { class: 'toolbar' },
      h('input', { type: 'search', class: 'grow', placeholder: 'Search companies, people, stack…', value: f.q, 'aria-label': 'Search', oninput: (e) => { f.q = e.target.value; rerenderKeepingFocus(); } }),
      select([['', 'All statuses']].concat(JR.ENUMS.status), f.status, (v) => { f.status = v; render(); }, 'Filter by status'),
      select([['', 'Any location']].concat(JR.ENUMS.workAccess), f.access, (v) => { f.access = v; render(); }, 'Filter by location'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.hidePassed || null, onchange: (e) => { f.hidePassed = e.target.checked; render(); } }), 'Hide passed'));
    return h('div', {},
      stats(due), bar,
      h('p', { class: 'hint' }, 'Showing ' + list.length + ' of ' + all.length + ', best fit first. Click a company for the contact, route in, opening angle and sources.'),
      !list.length ? h('p', { class: 'empty-note' }, 'Nothing matches these filters.') : [
        section('Open roles', 'A live job post for a ' + JR.MATCHING.roleLabel + ' role. Job links are re-checked daily; closed posts move to Parked.',
          roles.length ? [listHeader(), roles.map(companyRow)] : h('p', { class: 'empty-note' }, 'No open roles match these filters.')),
        leads.length ? section('Leads', 'Raised recently and said they’re hiring, but no job post yet: reach out to the founder directly.', [listHeader(), leads.map(companyRow)]) : null]);
  }
  function rerenderKeepingFocus() {
    render();
    const s = document.querySelector('.toolbar input[type=search]');
    if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  }

  // ---------- follow-ups ----------
  function viewFollowups(due) {
    const active = state.db.pipeline.companies.filter((c) => ['Contacted', 'Replied', 'Interviewing', 'Offer'].includes(statusOf(c.id)));
    return h('div', {},
      section('Due today or overdue', 'Conversations where the follow-up date has arrived, or none is set.',
        due.length ? [listHeader(), due.map(companyRow)] : h('p', { class: 'empty-note' }, 'Nothing due. When you set a company to “Contacted”, a follow-up 7 days out is added for you.')),
      section('All active conversations', 'Everyone you have contacted, heard back from or are interviewing with.',
        active.length ? [listHeader(), active.map(companyRow)] : h('p', { class: 'empty-note' }, 'No active conversations yet.')));
  }

  // ---------- parked ----------
  function viewParked() {
    const rows = state.db.parked.companies;
    return section('Parked', rows.length + ' companies that failed a rule (closed role, visa, stack, location, stale funding). Each says what would bring it back.',
      h('div', { class: 'table parked' },
        h('div', { class: 'thead' }, h('span', {}, 'Company'), h('span', {}, 'Why parked'), h('span', {}, 'Revisit if'), h('span', {}, 'Checked · source')),
        rows.map((p) => h('div', { class: 'tr' },
          h('div', { class: 'td strong', 'data-l': 'Company' }, p.company),
          h('div', { class: 'td', 'data-l': 'Why parked' }, p.whyParked),
          h('div', { class: 'td', 'data-l': 'Revisit if' }, p.revisitIf),
          h('div', { class: 'td small', 'data-l': 'Checked' }, h('div', { class: 'muted' }, fmtDate(p.lastChecked)), linkList(p.sources))))));
  }

  // ---------- new posts (job scout feed) ----------
  function viewFeed() {
    const feed = state.db.feed;
    if (!feed || !feed.jobs) return section('New posts', 'The job scout has not run yet. It pulls fresh ' + JR.MATCHING.roleLabel + ' posts from job sites every morning.');
    const f = state.feedFilter || (state.feedFilter = { show: 'new', access: '' });
    const accessOpts = [['', 'Anywhere I can work']].concat(Object.keys(feed.counts.byAccess || {}).map((a) => [a, a]));
    const rows = feed.jobs.filter((j) => (f.show === 'all' || j.status === 'new') && (!f.access || j.workAccess === f.access));
    const tone = (a) => JR.tierTone(a);
    return section('New posts', 'Fresh ' + JR.MATCHING.roleLabel + ' posts pulled from job sites on ' + fmtDate(feed.updated) + ', already filtered for your stack, location and pay floor. '
      + (feed.counts.new || 0) + ' are new to you. Each research run turns the best of these into full entries in your pipeline.',
      h('div', { class: 'toolbar' },
        select([['new', 'Only new to me'], ['all', 'All posts']], f.show, (v) => { f.show = v; render(); }, 'Show'),
        select(accessOpts, f.access, (v) => { f.access = v; render(); }, 'Where')),
      rows.length ? h('div', { class: 'table feed' },
        h('div', { class: 'thead' }, h('span', {}, 'Role'), h('span', {}, 'Where'), h('span', {}, 'Pay'), h('span', {}, 'Posted · source')),
        rows.map((j) => h('div', { class: 'tr' },
          h('div', { class: 'td', 'data-l': 'Role' }, h('a', { href: j.url, target: '_blank', rel: 'noopener noreferrer', class: 'strong' }, j.title + ' ↗'), h('div', { class: 'muted' }, j.company + (j.status !== 'new' ? ' · ' + j.status : ''))),
          h('div', { class: 'td', 'data-l': 'Where' }, chip(j.workAccess, tone(j.workAccess)), j.location ? h('div', { class: 'muted small' }, j.location) : null),
          h('div', { class: 'td', 'data-l': 'Pay' }, j.pay || h('span', { class: 'muted' }, 'Not stated')),
          h('div', { class: 'td small', 'data-l': 'Posted' }, fmtDate(j.postedOn || j.firstSeen), h('div', { class: 'muted' }, [j.source].concat(j.alsoOn || []).join(', '))))))
        : h('p', { class: 'empty-note' }, 'Nothing new right now. Switch to “All posts” to see everything the scout found.'));
  }

  // ---------- skills ----------
  const VERDICT_INFO = {
    'Sharpen now': ['hot', 'Highest leverage for the roles you’re targeting. Do these first; the work doubles as proof.'],
    'Build next': ['warn', 'You mostly have these. Turn existing work into something a founder can see.'],
    'Already strong: show it': ['good', 'You’re ahead here. Package the proof on your resume and portfolio.'],
    'Skip for now': ['mute', 'Deliberately not worth your time yet, and why.']
  };
  function viewSkills() {
    const skills = state.db.skills.skills;
    const prog = (s) => ((state.tracking.skills || {})[s.id] || {}).status || 'Not started';
    const working = skills.filter((s) => s.verdict !== 'Skip for now');
    const done = working.filter((s) => prog(s) === 'Done').length;
    const doing = working.filter((s) => prog(s) === 'In progress').length;
    return h('div', {},
      h('div', { class: 'callout' }, h('strong', {}, 'How this list is filtered. '), state.db.skills.rule),
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('div', { class: 'n' }, String(working.filter((s) => s.verdict === 'Sharpen now').length)), h('div', { class: 'l' }, 'Sharpen now')),
        h('div', { class: 'stat' }, h('div', { class: 'n' }, String(doing)), h('div', { class: 'l' }, 'In progress')),
        h('div', { class: 'stat' }, h('div', { class: 'n' }, done + '/' + working.length), h('div', { class: 'l' }, 'Done'))),
      JR.ENUMS.skillVerdict.map((g) => {
        const items = skills.filter((s) => s.verdict === g);
        if (!items.length) return null;
        const [tone, sub] = VERDICT_INFO[g];
        if (g === 'Skip for now') {
          return section(g, sub, h('div', { class: 'table skip' }, items.map((s) => h('div', { class: 'tr' },
            h('div', { class: 'td strong' }, s.skill), h('div', { class: 'td muted' }, s.why)))));
        }
        return section(g, sub, items.map((s) => h('article', { class: 'card skill tone-' + tone },
          h('div', { class: 'card-top' }, h('h3', {}, s.skill),
            h('label', { class: 'mini' }, 'Progress', select(JR.ENUMS.skillStatus.filter((x) => x !== 'Skip'), prog(s), (v) => edit('skills', s.id, 'status', v), 'Progress on ' + s.skill))),
          h('div', { class: 'two' }, block('Why it matters', s.why), block('How to close it', s.howToClose)),
          h('div', { class: 'meta' },
            h('span', {}, h('b', {}, 'You now: '), s.whereYouStand),
            h('span', {}, h('b', {}, 'Time: '), s.time),
            h('span', {}, h('b', {}, 'Seen in: '), s.seenIn)),
          s.evidence && s.evidence.length ? h('div', { class: 'evidence' }, h('b', {}, 'Job posts: '), s.evidence.map((u, i) => [i ? ' · ' : '', link(u, 'post ' + (i + 1) + ' (' + u.replace(/^https?:\/\/(www\.|jobs\.)?/, '').split('/')[0] + ')')])) : null)));
      }));
  }

  // ---------- playbook ----------
  const PRIORITY = ['This week', 'Ongoing', 'Next week', 'Next 2 weeks', 'Backup', 'Optional'];
  function viewPlaybook() {
    const pb = state.db.playbook;
    const hours = (state.db.profile.rates && state.db.profile.rates.billableHoursPerMonth) || 160;
    const chans = pb.channels.slice().sort((a, b) => PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority));
    const prog = (ch) => ((state.tracking.channels || {})[ch.id] || {}).status || 'Not started';
    return h('div', {},
      section('Channels', 'Where to look and what to do this week, in priority order.',
        h('div', { class: 'table channels' },
          h('div', { class: 'thead' }, h('span', {}, 'When'), h('span', {}, 'Channel and action'), h('span', {}, 'Why it works'), h('span', {}, 'Progress')),
          chans.map((ch) => h('div', { class: 'tr' },
            h('div', { class: 'td', 'data-l': 'When' }, chip(ch.priority, ch.priority === 'This week' ? 'hot' : ch.priority === 'Ongoing' ? 'info' : 'mute')),
            h('div', { class: 'td', 'data-l': 'Channel' }, h('div', { class: 'strong' }, ch.channel), h('div', {}, ch.action), ch.where.length ? h('div', { class: 'small' }, ch.where.map((u, i) => [i ? ' · ' : '', link(u)])) : null),
            h('div', { class: 'td muted', 'data-l': 'Why' }, ch.why),
            h('div', { class: 'td', 'data-l': 'Progress' }, select(JR.ENUMS.channelStatus, prog(ch), (v) => edit('channels', ch.id, 'status', v), 'Progress on ' + ch.channel)))))),
      section('Rates', 'What to quote. Monthly figures assume ' + hours + ' billable hours.',
        h('div', { class: 'table rates' },
          h('div', { class: 'thead' }, h('span', {}, 'Tier'), h('span', { class: 'num' }, 'Hourly'), h('span', { class: 'num' }, 'Monthly'), h('span', { class: 'num' }, 'Full-time / yr'), h('span', {}, 'When to use it')),
          pb.rateTiers.map((r) => h('div', { class: 'tr' },
            h('div', { class: 'td strong', 'data-l': 'Tier' }, r.tier),
            h('div', { class: 'td num', 'data-l': 'Hourly' }, r.hourlyUSD ? '$' + r.hourlyUSD : '—'),
            h('div', { class: 'td num', 'data-l': 'Monthly' }, r.hourlyUSD ? '$' + (r.hourlyUSD * hours).toLocaleString('en-US') : '—'),
            h('div', { class: 'td num', 'data-l': 'Full-time / yr' }, r.yearlyUSD ? '$' + Math.round(r.yearlyUSD / 1000) + 'K' : '—'),
            h('div', { class: 'td muted', 'data-l': 'When' }, r.whenToUse)))),
        h('p', { class: 'hint' }, pb.rateNote)),
      section('Message templates', 'Edit the [brackets] before sending. Copy puts the text on your clipboard.',
        pb.templates.map((tp) => h('article', { class: 'card' },
          h('div', { class: 'card-top' }, h('div', {}, h('h3', {}, tp.template), h('div', { class: 'muted small' }, 'Use for: ' + tp.useFor)),
            h('button', { class: 'ghost', onclick: () => navigator.clipboard.writeText(tp.message).then(() => toast('Copied'), () => toast('Copy failed; select the text instead')) }, 'Copy')),
          h('p', { class: 'msg' }, tp.message)))));
  }

  // ---------- profile ----------
  function viewProfile() {
    const p = state.db.profile; const r = p.rates || {}; const hrs = r.billableHoursPerMonth || 160;
    const ul = (xs) => h('ul', { class: 'plain-list' }, (xs || []).map((x) => h('li', {}, JR.isUrl(String(x).split(' ').pop()) ? [x.replace(/https?:\/\/\S+$/, ''), link(String(x).split(' ').pop())] : x)));
    const chips = (xs) => h('div', { class: 'chips' }, (xs || []).map((x) => chip(x)));
    const scale = (obj) => h('ul', { class: 'plain-list' }, Object.entries(obj).map(([k, v]) => h('li', {}, h('b', {}, v + ' '), k)));
    return h('div', {},
      h('div', { class: 'callout' }, 'This is who the tool works for. Every AI agent reads it before doing anything; edit ', h('code', {}, 'data/profile.json'), ' in the repo to change it.'),
      section('Who', null, h('div', { class: 'grid2' },
        block('Name', p.name), block('Based in', p.basedIn), block('Work authorisation', p.workAuthorisation), block('Wants in a role', p.wantsInRole))),
      section('Targets', null, h('div', { class: 'grid2' },
        block('Titles', chips(p.targetTitles)), block('Core stack', chips(p.coreStack)),
        block('Main stack', p.mainStack), block('Where, in order', h('ol', { class: 'plain-list' }, (p.geographyPriority || []).map((g) => h('li', {}, g)))))),
      section('Rules the research follows', null, h('div', { class: 'grid2' },
        block('Admission', p.admissionRule), block('Stack rule', p.stackRule),
        block('Deal-breakers', ul(p.dealBreakers)), block('Capacity', h('div', {}, 'Up to ' + p.activeListCap + ' companies in the pipeline; ', p.outreachCapacity, ' of outreach.', p.capRule ? h('div', { class: 'muted small' }, p.capRule) : null)))),
      p.batch ? section('Each research run', 'Twice a week (Mon + Thu), across these markets.', h('div', { class: 'grid2' },
        block('New companies per run', p.batch.newPerRun), block('Markets', chips(p.searchMarkets)),
        block('Mix', p.batch.mix), block('Pay rule', p.batch.payRule),
        block('Quality bar', p.batch.qualityBar, 'wide'))) : null,
      section('Money', null, h('div', { class: 'grid2' },
        block('Full-time abroad (USD)', h('div', {}, 'Floor $' + Math.round((r.floorYearlyUSD || 0) / 1000) + 'K/yr · preferred $' + Math.round((r.standardYearlyUSD || 0) / 1000) + 'K/yr and above')),
        block('Contract rates (USD)', h('div', {}, 'Floor $' + r.floorHourly + '/hr · preferred $' + r.standardHourly + '/hr · lead $' + r.leadHourly + '/hr', h('div', { class: 'muted small' }, '= $' + (r.floorHourly * hrs).toLocaleString('en-US') + ' / $' + (r.standardHourly * hrs).toLocaleString('en-US') + ' / $' + (r.leadHourly * hrs).toLocaleString('en-US') + ' a month at ' + hrs + ' h. Stated monthly floor: $' + (r.statedMonthlyFloor || '').toLocaleString('en-US') + '.'))),
        block('Full-time band', p.fullTimeBandLocal || p.fullTimeBandIndia))),
      section('Proof', null, h('div', { class: 'grid2' }, block('Proof points', ul(p.proofPoints)), block('Still to build', ul(p.proofStillToBuild)))),
      section('How the score works', 'Each company gets a fit score out of 5, worked out the same way everywhere (lib/core.js).', h('div', { class: 'grid2' },
        block('Formula', '(0.30 × Access + 0.25 × Need + 0.20 × Role fit + 0.15 × Pay + 0.10 × Reachability) × Freshness', 'wide'),
        block('Access', scale(JR.ACCESS)),
        block('Need', h('ul', { class: 'plain-list' }, h('li', {}, h('b', {}, '5 '), 'matching role open, checked within 14 days'), h('li', {}, h('b', {}, '4 '), 'funded within 3 months and says it’s hiring'), h('li', {}, h('b', {}, '3 '), 'role open (older check) or funded within 6 months'), h('li', {}, h('b', {}, '1 '), 'no signal'))),
        block('Pay vs your rates', scale(JR.COMP)),
        block('Freshness', h('ul', { class: 'plain-list' }, h('li', {}, h('b', {}, '×1.0 '), 'verified within 14 days'), h('li', {}, h('b', {}, '×0.85 '), 'within 30 days'), h('li', {}, h('b', {}, '×0.7 '), 'older'))),
        block('Role fit and reachability', 'Rated 1–5 by the research: stack, seniority and product scope vs your profile; a named decision-maker you can reach directly.'))),
      section('Research sources', 'Where the agents look, and when they last ran.', h('div', { class: 'grid2' }, block('Sources', ul(p.sources)), block('Last research run', fmtDate(p.lastAutomatedRun)))));
  }

  // ---------- wiring ----------
  function openSettings() {
    const c = cfg() || {}; const f = $('#settings-form');
    for (const k of ['owner', 'repo', 'branch', 'dir', 'token']) if (c[k] !== undefined) f.elements[k].value = c[k];
    $('#settings').showModal();
  }
  $('#settings').addEventListener('close', () => {
    const v = $('#settings').returnValue; const f = $('#settings-form');
    if (v === 'forget') { localStorage.removeItem(CFG_KEY); toast('Token removed from this browser'); return; }
    if (v !== 'save') return;
    const c = { owner: f.elements.owner.value.trim(), repo: f.elements.repo.value.trim(), branch: f.elements.branch.value.trim() || 'main', dir: f.elements.dir.value.trim(), token: f.elements.token.value.trim() };
    localStorage.setItem(CFG_KEY, JSON.stringify(c)); connect(() => loadGitHub(c));
  });
  $('#btn-settings').addEventListener('click', openSettings);
  $('#btn-welcome-connect').addEventListener('click', openSettings);
  $('#file-input').addEventListener('change', (e) => connect(() => loadFiles(e.target.files)));
  function reload(quiet) {
    const c = cfg();
    state.reloading = !quiet;
    if (state.source && state.source.kind === 'github' && c) connect(() => loadGitHub(c));
    else if (state.source && state.source.kind === 'local') connect(loadSameOrigin);
    else if (!quiet) toast('Connect a repo or open files first');
  }
  $('#btn-refresh').addEventListener('click', () => {
    if (state.dirty && !confirm('You have unsaved changes. Discard them and reload the latest data?')) return;
    reload(false);
  });
  // Coming back to the tab after a while picks up new research automatically (never over unsaved edits).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.db && !state.dirty && Date.now() - (state.loadedAt || 0) > 5 * 60 * 1000) reload(true);
  });
  $('#btn-save').addEventListener('click', save);
  $('#btn-discard').addEventListener('click', () => { state.tracking = structuredClone(state.db.tracking); state.dirty = false; $('#savebar').hidden = true; render(); });
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (b) { state.tab = b.dataset.tab; window.scrollTo(0, 0); render(); } });
  window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

  // Start: GitHub if configured, else a data folder next to the app (local server), else the welcome screen.
  const c = cfg();
  if (c && c.token) connect(() => loadGitHub(c));
  else if (location.protocol.startsWith('http')) loadSameOrigin().then((res) => connect(() => Promise.resolve(res))).catch(() => {});
})();
