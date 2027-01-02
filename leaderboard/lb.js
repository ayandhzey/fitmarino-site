// FitMarino shared leaderboard (Firebase Firestore + anonymous sign-in, plain REST calls).
// Used by Yanjee's Deck Run, FitMarino World, FitMarino Pickleball, the Top players page and the check page.
// Written for older phone browsers too (no ?. ?? or object spread).
// Nothing is sent unless the player typed a name. Games work the same when this is offline.
window.FM_FIREBASE = window.FM_FIREBASE || {
  apiKey: 'AIzaSyB-SZe92p_xdYPSQgNEzvLgn76DM5dYAvk',   // from Firebase > Project settings > Your apps > Web app config
  projectId: 'fitmarino-31bb2',
};

(() => {
  const CFG = window.FM_FIREBASE;
  const EMU = CFG.emulator || null;   // { auth: 'http://127.0.0.1:9099', fs: 'http://127.0.0.1:8080' } in tests only
  const AUTH_KEY = 'fm-lb-auth';
  const enabled = () => !!(CFG && CFG.apiKey && CFG.projectId);
  const COL = { run: 'scores_run', world: 'scores_world', pickle: 'scores_pb' };

  // ---------- sign-in (an anonymous device code, kept on this phone) ----------
  const idUrl = p => (EMU ? EMU.auth + '/identitytoolkit.googleapis.com' : 'https://identitytoolkit.googleapis.com') + p + '?key=' + CFG.apiKey;
  const tokUrl = () => (EMU ? EMU.auth + '/securetoken.googleapis.com' : 'https://securetoken.googleapis.com') + '/v1/token?key=' + CFG.apiKey;
  let auth = null, authP = null;
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };
  try { auth = JSON.parse(ls.get(AUTH_KEY) || 'null'); } catch (e) { auth = null; }

  async function postJson(url, body, headers = {}) {
    const r = await fetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error((j.error && (j.error.message || j.error.status)) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
    return j;
  }
  async function signIn() {
    if (auth && auth.exp > Date.now() + 60000) return auth;
    if (auth && auth.refresh) {
      try {
        const r = await fetch(tokUrl(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(auth.refresh) });
        const j = await r.json();
        if (r.ok && j.id_token) {
          auth = { uid: j.user_id, id: j.id_token, refresh: j.refresh_token, exp: Date.now() + (+j.expires_in || 3600) * 1000 };
          ls.set(AUTH_KEY, JSON.stringify(auth)); return auth;
        }
      } catch (e) { /* fall through to a new sign-in */ }
    }
    const j = await postJson(idUrl('/v1/accounts:signUp'), { returnSecureToken: true });
    auth = { uid: j.localId, id: j.idToken, refresh: j.refreshToken, exp: Date.now() + (+j.expiresIn || 3600) * 1000 };
    ls.set(AUTH_KEY, JSON.stringify(auth));
    return auth;
  }
  function token() {
    if (!authP) authP = signIn().then(a => { authP = null; return a; }, e => { authP = null; throw e; });
    return authP;
  }

  // ---------- Firestore REST ----------
  const root = () => (EMU ? EMU.fs : 'https://firestore.googleapis.com') + '/v1/projects/' + CFG.projectId + '/databases/(default)/documents';
  const docName = (col, id) => 'projects/' + CFG.projectId + '/databases/(default)/documents/' + col + '/' + id;
  function enc(v) {
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (v && v.ts) return { timestampValue: v.ts };
    return { stringValue: String(v) };
  }
  function dec(f) {
    if (!f) return undefined;
    if ('integerValue' in f) return +f.integerValue;
    if ('doubleValue' in f) return +f.doubleValue;
    if ('booleanValue' in f) return f.booleanValue;
    if ('timestampValue' in f) return Date.parse(f.timestampValue);
    if ('stringValue' in f) return f.stringValue;
    return null;
  }
  const fields = o => Object.keys(o).reduce((r, k) => { r[k] = enc(o[k]); return r; }, {});
  const unpack = d => { const o = { id: d.name.split('/').pop() }; for (const [k, v] of Object.entries(d.fields || {})) o[k] = dec(v); return o; };
  async function authHeaders(needAuth) {
    if (!needAuth) return {};
    const a = await token();
    return { Authorization: 'Bearer ' + a.id };
  }
  async function commit(writes) {
    const h = await authHeaders(true);
    return postJson(root() + ':commit', { writes }, h);
  }
  async function getDoc(col, id, needAuth = false) {
    const r = await fetch(root() + '/' + col + '/' + id + '?key=' + CFG.apiKey, { headers: await authHeaders(needAuth) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return unpack(await r.json());
  }
  async function query(col, where, limit, needAuth = false) {
    const cut = col.lastIndexOf('/');   // pb_months/202701/rows: the list 'rows' inside that month
    const sq = { from: [{ collectionId: col.slice(cut + 1) }], orderBy: [{ field: { fieldPath: 's' }, direction: 'DESCENDING' }], limit };
    if (where) sq.where = where;
    const j = await postJson(root() + (cut < 0 ? '' : '/' + col.slice(0, cut)) + ':runQuery?key=' + CFG.apiKey, { structuredQuery: sq }, await authHeaders(needAuth));
    return j.filter(x => x.document).map(x => unpack(x.document));
  }
  async function countAbove(col, s) {
    const j = await postJson(root() + ':runAggregationQuery?key=' + CFG.apiKey, {
      structuredAggregationQuery: {
        // counts at most 100 (the rules cap every query at 100); 101 means "outside the top 100"
        structuredQuery: { from: [{ collectionId: col }], where: { fieldFilter: { field: { fieldPath: 's' }, op: 'GREATER_THAN', value: { integerValue: String(s) } } }, limit: 100 },
        aggregations: [{ alias: 'n', count: {} }],
      },
    });
    const r = j.find(x => x.result);
    return r ? +r.result.aggregateFields.n.integerValue : 0;
  }

  // ---------- names ----------
  const NAME_OK = /^[A-Za-z0-9À-ÖØ-öø-ÿ .'_-]+$/;
  function cleanName(n) { return String(n || '').replace(/\s+/g, ' ').trim().slice(0, 16); }
  function nameKey(n) {
    return cleanName(n).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 16);
  }
  function nameOk(n) { n = cleanName(n); return n.length >= 2 && NAME_OK.test(n) && nameKey(n).length >= 1; }

  // ---------- a game ----------
  function randId() {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const b = new Uint8Array(20); crypto.getRandomValues(b);
    return Array.from(b, x => A[x % 62]).join('');
  }
  // Call when a game starts. Never blocks the game.
  function startRun(game) {
    if (!enabled()) return null;
    const run = { game, id: randId(), st: null, best: 0 };
    const make = async () => {
      const a = await token();
      const j = await commit([
        { update: { name: docName('devices', a.uid), fields: {} }, updateTransforms: [{ fieldPath: 'last', setToServerValue: 'REQUEST_TIME' }] },
        { update: { name: docName('runs', run.id), fields: fields({ u: a.uid, g: game }) },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] },
      ]);
      run.st = j.writeResults[1].transformResults[0].timestampValue;
      return run;
    };
    // A quick restart can come inside the 2 second gap between game starts: try once more.
    run.ready = make().catch(() => new Promise(r => setTimeout(r, 2300)).then(make)).catch(e => { run.err = e; return null; });
    return run;
  }
  // Call when a game ends. Resolves to a short result for the end screen.
  async function submit(run, name, data) {
    if (!enabled()) return { state: 'off' };
    name = cleanName(name);
    if (!name) return { state: 'noname' };
    if (!nameOk(name)) return { state: 'badname' };
    if (!run || !(data.s >= 1)) return { state: 'skip' };
    try {
      const ok = await run.ready;
      if (!ok || !run.st) return { state: 'offline' };
      const a = await token();
      const k = nameKey(name), id = a.uid + '_' + k, col = COL[run.game];
      if (!run.best) {
        const prev = await getDoc(col, id).catch(() => null);
        run.best = prev ? prev.s : 0;
      }
      if (data.s <= run.best) return { state: 'kept', best: run.best, rank: await rankOf(col, k).catch(() => 0) };
      const doc = { n: name, k, u: a.uid, s: data.s, r: run.id, st: { ts: run.st }, gs: +data.gs.toFixed(2), it: data.it | 0, h: false, c: false, v: 1 }; Object.assign(doc, data.extra || {});
      const prev = run.best > 0;
      const w = { update: { name: docName(col, id), fields: fields(doc) }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] };
      if (prev) {
        // keep the hidden mark as it is: leave h out of the update
        delete w.update.fields.h;
        w.updateMask = { fieldPaths: Object.keys(doc).filter(x => x !== 'h') };
        w.currentDocument = { exists: true };
      } else {
        w.currentDocument = { exists: false };
      }
      await commit([w]);
      run.best = data.s;
      const rank = await rankOf(col, k).catch(() => 0);
      return { state: 'sent', rank, best: data.s };
    } catch (e) {
      return { state: 'offline', err: String(e && e.message || e) };
    }
  }

  // ---------- one name, one player ----------
  // Before a game starts with a name, look for that name on the board from another phone.
  const MINE_KEY = 'fm-lb-mine';   // names this phone said are its own with "It's me"
  function mine() { try { const m = JSON.parse(ls.get(MINE_KEY) || '[]'); return Array.isArray(m) ? m : []; } catch (e) { return []; } }
  function markMine(k) { const m = mine(); if (m.indexOf(k) < 0) { m.push(k); ls.set(MINE_KEY, JSON.stringify(m.slice(-20))); } }
  // Resolves to 'ok', 'taken' (another phone has this name on the board) or 'unknown' (offline or slow). Never rejects.
  function checkName(game, name) {
    if (!enabled() || !nameOk(name) || !COL[game]) return Promise.resolve('ok');
    const k = nameKey(name), me = auth && auth.uid;
    if (mine().indexOf(k) >= 0) return Promise.resolve('ok');
    const sq = { from: [{ collectionId: COL[game] }], where: { fieldFilter: { field: { fieldPath: 'k' }, op: 'EQUAL', value: { stringValue: k } } }, limit: 10 };
    const ask = postJson(root() + ':runQuery?key=' + CFG.apiKey, { structuredQuery: sq })
      .then(j => j.filter(x => x.document).map(x => unpack(x.document)).some(r => r.u !== me) ? 'taken' : 'ok')
      .catch(() => 'unknown');
    return Promise.race([ask, new Promise(r => setTimeout(() => r('unknown'), 3000))]);
  }
  // Start-screen guard. o = { game, name, input, anchor, go, allowItsMe }.
  // Starts at once when there is no name to check; otherwise checks first and, if another phone
  // has the name, shows a note above o.anchor with "Pick another" and (if allowed) "It's me".
  const okThisVisit = {};
  let gatePending = false, gateBox = null;
  function nameGate(o) {
    const name = cleanName(o.name);
    if (!enabled() || !nameOk(name) || okThisVisit[o.game + ':' + nameKey(name)]) { hideGate(); return o.go(); }
    if (gatePending) return;
    gatePending = true;
    checkName(o.game, name).then(r => {
      gatePending = false;
      if (r !== 'taken') { if (r === 'ok') okThisVisit[o.game + ':' + nameKey(name)] = true; hideGate(); return o.go(); }
      showGate(o, name);
    });
  }
  function hideGate() { if (gateBox) gateBox.hidden = true; }
  function showGate(o, name) {
    if (!gateBox) {
      gateBox = document.createElement('div');
      gateBox.className = 'taken'; gateBox.setAttribute('role', 'alert');
      gateBox.innerHTML = '<p class="takenMsg"></p><button class="big" type="button" data-a="pick">Pick another</button>' +
        '<button class="mine" type="button" data-a="mine">It\'s me</button>';
      o.input.addEventListener('input', hideGate);
    }
    o.anchor.parentNode.insertBefore(gateBox, o.anchor);
    const ex = (name.length > 14 ? name.slice(0, 14) : name) + (2 + Math.floor(Math.random() * 98));
    gateBox.querySelector('.takenMsg').textContent = 'Someone on another phone already plays as "' + name + '". Please pick another name, for example ' + ex + ', so the leaderboard stays clear.';
    const mineBtn = gateBox.querySelector('[data-a=mine]');
    mineBtn.hidden = !o.allowItsMe;
    gateBox.querySelector('[data-a=pick]').onclick = () => { hideGate(); o.input.focus(); try { o.input.select(); } catch (e) {} };
    mineBtn.onclick = () => { markMine(nameKey(name)); okThisVisit[o.game + ':' + nameKey(name)] = true; hideGate(); o.go(); };
    gateBox.hidden = false;
    try { gateBox.scrollIntoView({ block: 'center' }); } catch (e) {}
  }

  // ---------- reading the board ----------
  // One line per name on the board (capital letters don't matter). Rows come highest score first,
  // so the first shown row of each name is its best, from whichever phone. Nothing stored changes.
  function bestPerName(rows) {
    const seen = {}, out = [];
    for (const r of rows) {
      const k = r.k || nameKey(r.n);
      if (r.h || seen[k]) continue;
      seen[k] = true; out.push(r);
    }
    return out;
  }
  async function top(game, n = 25) {
    const rows = await query(COL[game], null, 100);
    return bestPerName(rows).slice(0, n);
  }
  // A name's place on the board above (0 when it is outside the top 100 rows or hidden).
  async function rankOf(col, k) {
    const rows = bestPerName(await query(col, null, 100));
    for (let i = 0; i < rows.length; i++) if ((rows[i].k || nameKey(rows[i].n)) === k) return i + 1;
    return 0;
  }
  async function topAll(game, n = 60) { return query(COL[game], null, Math.min(100, n)); }
  async function byDevice(game, uid) {
    return query(COL[game], { fieldFilter: { field: { fieldPath: 'u' }, op: 'EQUAL', value: { stringValue: uid } } }, 30);
  }
  async function setMarks(game, id, marks) {
    return commit([{ update: { name: docName(COL[game], id), fields: fields(marks) }, updateMask: { fieldPaths: Object.keys(marks) } }]);
  }

  // ---------- FitMarino Pickleball ----------
  // Points add up, so each win goes in on its own: into the player's total and into this month's list, together.
  // A win that can't be sent waits on this phone for up to a day and goes first next time. Months turn at midnight in Manila.
  // Ranks by the game's own names for them: what the board calls them, and what an 11-point win is worth.
  // The game and the leaderboard rules hold the same numbers: change all three together.
  const PB_RANKS = {
    'cadet': ['Cadet', 5], 'engine-cadet': ['Engine Cadet', 5], 'os': ['Ordinary Seaman', 10], 'wiper': ['Wiper', 10], 'messman': ['Messman', 10],
    'ab': ['Able Seaman', 20], 'oiler': ['Oiler', 20], 'bosun': ['Bosun', 35], 'fitter': ['Fitter', 35], 'chief-cook': ['Chief Cook', 35],
    'electrician': ['Electrician', 45], 'third-officer': ['Third Officer', 55], 'fourth-engineer': ['Fourth Engineer', 55],
    'second-officer': ['Second Officer', 80], 'third-engineer': ['Third Engineer', 80], 'chief-officer': ['Chief Officer', 110], 'second-engineer': ['Second Engineer', 110],
    'captain': ['Captain', 150], 'chief-engineer': ['Chief Engineer', 150], 'yanjee': ['Yanjee', 200], 'yanjee-engine': ['Yanjee', 200],
  };
  const PB_WAIT = 'fm-lb-pb-wait', PB_DAY = 86400000, PB_SEC = 4;   // PB_SEC: the fewest seconds a played point can take
  let skew = 0;   // how far this phone's clock is from the server's
  // '202701' for the month that holds this moment in Manila; back = 1 for the month before.
  function pbMonth(ms, back) {
    const d = new Date(ms + 8 * 3600000), m = d.getUTCFullYear() * 12 + d.getUTCMonth() - (back || 0);
    return String(Math.floor(m / 12) * 100 + m % 12 + 1);
  }
  const pbCol = m => (m ? 'pb_months/' + m + '/rows' : COL.pickle);
  function pbStart() {
    const run = startRun('pickle');
    if (run) run.ready.then(r => { if (r && r.st) { run.heard = Date.now(); skew = Date.parse(r.st) - run.heard; } });
    return run;
  }
  function pbQueue() { try { const q = JSON.parse(ls.get(PB_WAIT) || '[]'); return Array.isArray(q) ? q.filter(e => e && e.r && e.st && e.w) : []; } catch (e) { return []; } }
  let pbHeld = null;   // the same list, for a browser that keeps nothing
  const pbList = () => pbHeld || pbQueue();
  function pbKeep(q) { q = q.slice(-20); const t = JSON.stringify(q); ls.set(PB_WAIT, t); pbHeld = ls.get(PB_WAIT) === t ? null : q; }
  // Sends one win. Resolves to sent, waiting (no connection) or lost (the server will not take it).
  async function pbSend(e) {
    const a = await token().catch(() => null);
    if (!a) return { state: 'waiting' };
    if (a.uid !== e.u) return { state: 'lost' };
    const k = nameKey(e.n), id = a.uid + '_' + k, began = Date.parse(e.st), now = Date.now() + skew, w = e.w;
    if (now - began > PB_DAY) return { state: 'lost' };
    const months = [pbMonth(now), pbMonth(now), pbMonth(began), pbMonth(began + PB_DAY)];   // the first again, in case another tab was quicker
    let why = '';
    for (let i = 0; i < months.length; i++) {
      if (i > 1 && months.indexOf(months[i]) < i) continue;
      const col = pbCol(months[i]);
      try {
        const all = await getDoc(COL.pickle, id), mon = await getDoc(col, id);
        if (all && all.r === e.r) return { state: 'sent', s: mon ? mon.s : 0, all: all.s, month: months[i] };   // it did arrive; only the answer was lost
        if (all && all.st >= began) return { state: 'lost' };
        const add = old => {
          const doc = { n: cleanName(e.n), k, u: a.uid, r: e.r, st: { ts: e.st }, h: !!(all && all.h), c: false, v: 1,
            s: (old ? old.s : 0) + w.p, it: (old ? old.it : 0) + 1, gs: (old ? old.gs : 0) + w.g,
            t: old && PB_RANKS[old.t] && PB_RANKS[old.t][1] >= PB_RANKS[w.f][1] ? old.t : w.f, f: w.f, a: w.a, b: w.b, to: w.to, p: w.p, g: w.g };
          return doc;
        };
        const write = (c, old) => ({ update: { name: docName(c, id), fields: fields(add(old)) }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }], currentDocument: { exists: !!old } });
        await commit([write(COL.pickle, all), write(col, mon)]);
        return { state: 'sent', s: (mon ? mon.s : 0) + w.p, all: (all ? all.s : 0) + w.p, month: months[i] };
      } catch (x) {
        if (!x.status || x.status === 401 || x.status === 408 || x.status === 429 || x.status >= 500) return { state: 'waiting' };
        why = String(x.message || x);
      }
    }
    return { state: 'lost', why };
  }
  // Sends everything that waits, oldest first, one at a time. Stops at the first that can't get through.
  let pbLine = Promise.resolve();
  function pbFlush(want) {
    pbLine = pbLine.then(async () => {
      let mine = { state: 'waiting' };
      for (;;) {
        const e = pbList()[0]; if (!e) break;
        const r = await pbSend(e).catch(() => ({ state: 'waiting' }));
        if (r.state === 'waiting') break;
        pbKeep(pbList().filter(x => x.r !== e.r));
        if (e.r === want) mine = r;
      }
      return mine;
    });
    return pbLine;
  }
  // Call when a match against the computer is won. w = { f: rank, a, b: the score, to, p: points, g: seconds played }.
  // Resolves to { state: 'sent', s: this month, all, rank } or { state: 'waiting' | 'late' | 'lost' | 'badname' | 'off' }.
  async function pbWin(run, name, w) {
    if (!enabled()) return { state: 'off' };
    if (!nameOk(name) || !PB_RANKS[w.f]) return { state: 'badname' };
    const ok = run && await Promise.race([run.ready, new Promise(r => setTimeout(() => r(null), 8000))]);
    if (!ok || !run.st) return { state: 'late' };   // the start of the match never reached the server
    const least = PB_SEC * (w.a + w.b), since = (Date.now() - run.heard) / 1000;
    const g = Math.round(Math.max(least, Math.min(w.g, since)));
    if (since < least - 1) return { state: 'late' };
    const a = auth; if (!a) return { state: 'late' };
    pbKeep(pbList().concat([{ r: run.id, st: run.st, u: a.uid, n: cleanName(name), w: { f: w.f, a: w.a, b: w.b, to: w.to, p: w.p, g } }]));
    const r = await pbFlush(run.id);
    if (r.state === 'sent') r.rank = await pbRank(r.month, nameKey(name)).catch(() => 0);
    return r;
  }
  // month: a month such as '202701', or '' for all time.
  async function pbTop(month, n = 25) { return bestPerName(await query(pbCol(month), null, 100)).slice(0, n); }
  async function pbRank(month, k) {
    const rows = bestPerName(await query(pbCol(month), null, 60));
    for (let i = 0; i < rows.length; i++) if (rows[i].k === k) return i + 1;
    return 0;
  }
  // This phone's own two totals for a name. Nothing is made or signed in for it when the phone has never sent anything.
  async function pbMine(name) {
    if (!enabled() || !auth) return { s: 0, all: 0 };
    const id = auth.uid + '_' + nameKey(name);
    const r = await Promise.all([getDoc(pbCol(pbMonth(Date.now() + skew)), id), getDoc(COL.pickle, id)]);
    return { s: r[0] ? r[0].s : 0, all: r[1] ? r[1].s : 0 };
  }
  // For the check page: a mark goes on the player's total and on their rows in this month and the month before.
  async function pbMark(id, marks) {
    const cols = ['', pbMonth(Date.now()), pbMonth(Date.now(), 1)].map(pbCol), there = await Promise.all(cols.map(c => getDoc(c, id)));
    return commit(cols.filter((c, i) => there[i]).map(c => ({ update: { name: docName(c, id), fields: fields(marks) }, updateMask: { fieldPaths: Object.keys(marks) }, currentDocument: { exists: true } })));
  }
  const pbRows = month => query(pbCol(month), null, 60);
  const itsMe = name => markMine(nameKey(name));
  const pbDrop = () => pbKeep([]);

  async function myCode() { const a = await token(); return a.uid; }

  // ---------- score checks (soft flags for the check page) ----------
  // Deck Run: distance is set by game time alone; each water or mango adds 50 m.
  function runDist(t) {
    const tc = 320 / 9;   // speed tops out at 620 after 35.6 s
    if (t <= tc) return 0.05 * (300 * t + 4.5 * t * t);
    return 0.05 * (300 * tc + 4.5 * tc * tc) + 31 * (t - tc);
  }
  // FitMarino World with a boss on every deck, decks 1 to 12: points from a clean run (every item, enemy,
  // boss hit and the full time bonus), fewest seconds, items on the deck. Worked out from the game's deck
  // builder and boss list on 29 Dec 2026. Update if the decks or bosses change.
  // A boss refills after a lost life and some bosses throw barrels, so a real player can pass the clean total.
  const W_MAX = [4220, 5440, 5970, 5000, 5470, 6230, 6230, 7140, 7730, 8170, 9450, 9420];
  const W_MIN = [28.7, 32.7, 33.5, 32.2, 32.1, 37.2, 35.6, 39.5, 40.0, 41.8, 45.8, 46.7];
  const W_ITEMS = [27, 40, 44, 38, 41, 48, 44, 66, 66, 56, 75, 63];
  const sum = (a, i, j) => a.slice(i, j).reduce((x, y) => x + y, 0);
  function flags(game, r) {
    const out = [];
    if (game === 'pickle') {
      // The rules refuse a win that is worth too much or came too fast, so these look at many wins together.
      // Pretend players who win every match, measured in January 2027: 1,200 points an hour at best, and 10 seconds a point in the quickest match.
      const hour = r.s / Math.max(r.gs, 1) * 3600, per = r.gs / Math.max(r.it, 1);
      if (hour > 2400 && r.it > 2) out.push(['bad', 'Points come in faster than anyone can play (' + Math.round(hour).toLocaleString('en-US') + ' an hour)']);
      else if (hour > 1400 && r.it > 2) out.push(['warn', 'Points come in very fast (' + Math.round(hour).toLocaleString('en-US') + ' an hour)']);
      if (per < 45 && r.it > 2) out.push(['bad', 'Matches are over too soon (' + Math.round(per) + ' seconds each)']);
      if (r.g < 8 * (r.a + r.b)) out.push(['warn', 'The last match was quicker than usual for its score']);
      return out;
    }
    const el = r.at && r.st ? (r.at - r.st) / 1000 : null;
    if (el != null && r.gs > el + 5) out.push(['bad', 'Game time is longer than the real time since the game began']);
    if (game === 'run') {
      const expect = runDist(r.gs) + 50 * r.it;
      const off = r.s - expect;
      if (Math.abs(off) > 30 + expect * 0.01) out.push(['bad', 'Score does not match the play time and pickups (' + (off > 0 ? '+' : '') + Math.round(off) + ' m)']);
      if (r.it > 1.34 * r.gs + 2) out.push(['bad', 'More pickups than the game can give in that time']);
      if (r.gs > 600) out.push(['warn', 'Very long run (' + Math.round(r.gs / 60) + ' min): worth asking for a screen recording']);
    } else {
      const lastDeck = r.w ? 12 : r.d;
      const maxS = sum(W_MAX, r.d0 - 1, lastDeck);
      const cleared = r.d - r.d0 + (r.w ? 1 : 0);
      const minT = sum(W_MIN, r.d0 - 1, r.d0 - 1 + cleared);
      const maxIt = sum(W_ITEMS, r.d0 - 1, r.d);
      const range = 'decks ' + r.d0 + ' to ' + lastDeck + ' (' + maxS.toLocaleString('en-US') + ')';
      if (r.s > maxS * 1.6) out.push(['bad', 'Far above a clean run of ' + range]);
      else if (r.s > maxS) out.push(['warn', 'Above a clean run of ' + range + ', possible by fighting a boss again after losing a life']);
      else if (r.s > maxS * 0.9) out.push(['warn', 'Near-perfect score for those decks']);
      if (r.gs < minT * 0.9) out.push(['bad', 'Cleared ' + cleared + ' decks faster than the game allows']);
      if (r.it > maxIt) out.push(['bad', 'More items than those decks hold']);
    }
    return out;
  }

  window.FMLB = { PB_RANKS, pbMonth, pbStart, pbWin, pbFlush, pbDrop, pbTop, pbRows, pbMine, pbMark, itsMe, checkName, nameGate, bestPerName, enabled, startRun, submit, top, topAll, byDevice, setMarks, myCode, flags, nameOk, cleanName, nameKey, runDist };
})();
