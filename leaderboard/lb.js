// FitMarino shared leaderboard (Firebase Firestore + anonymous sign-in, plain REST calls).
// Used by Yanjee's Deck Run, FitMarino World, the Top players page and the check page.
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
  const COL = { run: 'scores_run', world: 'scores_world' };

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
    const sq = { from: [{ collectionId: col }], orderBy: [{ field: { fieldPath: 's' }, direction: 'DESCENDING' }], limit };
    if (where) sq.where = where;
    const j = await postJson(root() + ':runQuery?key=' + CFG.apiKey, { structuredQuery: sq }, await authHeaders(needAuth));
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

  window.FMLB = { checkName, nameGate, bestPerName, enabled, startRun, submit, top, topAll, byDevice, setMarks, myCode, flags, nameOk, cleanName, nameKey, runDist };
})();
