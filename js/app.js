import { Chess } from '../lib/chess.js';
import { Engine, loadEngine, poolSize } from './engine.js';
import { CLASSES, BAD, win, evalText, classify, explain, accuracy, elo, timeControl, bookKey, uciMove, sanLine } from './review.js';
import { chesscom, lichess, fromText } from './games.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('yurish.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('yurish.' + k, JSON.stringify(v)); } catch { /* xotira yopiq yoki to'lgan */ } },
};
let embedded = false;
try { embedded = self !== top; } catch { embedded = true; }

const S = { main: [], i: 0, v: null, vi: 0, flip: false, job: 0, depth: store.get('depth', 16), arrow: store.get('arrow', true), user: store.get('user', ''), src: store.get('src', 'chesscom'), info: {}, pgn: '' };
const CAP = { 12: 1500, 16: 4000, 20: 12000 };
let book = { names: [], pos: {} }, wasm = null, live = null, liveNode = null;

/* ---------- partiya ---------- */
const cur = () => S.v && S.vi ? S.v[S.vi - 1] : S.main[S.i];
const prevOf = () => S.v && S.vi ? (S.vi > 1 ? S.v[S.vi - 2] : S.main[S.i]) : S.main[S.i - 1];
const sideOf = n => n.fen.split(' ')[1];

function makeNode(ch, m, prev) {
  const n = { fen: ch.fen(), san: m?.san, uci: m?.lan, from: m?.from, to: m?.to, captured: m?.captured, promotion: m?.promotion, ply: prev ? prev.ply + 1 : 0 };
  if (ch.isCheckmate()) n.ev = [{ c: ch.turn() === 'w' ? -10000 : 10000, m: 0, pv: [] }], n.over = true;
  else if (ch.isStalemate() || ch.isInsufficientMaterial()) n.ev = [{ c: 0, m: null, pv: [] }], n.over = true;
  const b = prev && !prev.offbook ? book.pos[bookKey(n.fen)] : undefined;
  if (prev) { n.book = b !== undefined; n.offbook = !n.book; }
  n.opening = b >= 0 ? book.names[b].split('|') : prev?.opening;
  return n;
}
function parse(pgn) {
  const ch = new Chess();
  ch.loadPgn(pgn);
  const h = ch.getHeaders(), hist = ch.history({ verbose: true });
  const start = h.FEN || new Chess().fen(), clk = {};
  for (const c of ch.getComments()) { const t = /\[%clk\s+([\d:.]+)\]/.exec(c.comment || ''); if (t) clk[c.fen] = t[1]; }
  const b = new Chess(start), main = [makeNode(b, null, null)];
  for (const m of hist) { const x = b.move(m.san), n = makeNode(b, x, main.at(-1)); n.clk = clk[n.fen]; main.push(n); }
  if (main.length < 2) throw new Error('PGN ichida yurish topilmadi.');
  return { main, start, info: { white: h.White && h.White !== '?' ? h.White : 'Oq', black: h.Black && h.Black !== '?' ? h.Black : 'Qora', we: h.WhiteElo, be: h.BlackElo, tc: timeControl(h.TimeControl), result: h.Result || '*' } };
}
function load(pgn, saved) {
  let g;
  try { g = parse(pgn); } catch (e) { say(e.message.startsWith('PGN') ? e.message : 'PGN oʻqilmadi. Matn toʻliq nusxalanganini tekshiring.', true); return; }
  Object.assign(S, g, { pgn, i: 0, v: null, vi: 0, free: false });
  store.set('cleared', false); $('msg').textContent = '';
  const me = S.user.toLowerCase();
  S.flip = !!me && g.info.black.toLowerCase() === me && g.info.white.toLowerCase() !== me;
  if (saved?.ev?.length === g.main.length) {
    S.job++; stopPool(); progress(null);
    S.main.forEach((n, k) => { n.ev ??= saved.ev[k].map(([c, m, pv]) => ({ c, m, pv: pv ? pv.split(' ') : [] })); });
    S.main.forEach((_, k) => rate(k));
  } else analyse();
  openImport(false);
  buildMoves(); drawAll();
  scrollTo({ top: 0 });
}
// Toza taxta: partiya olib tashlanadi, taxtada erkin yurilgan yurishlar baholanadi
function clearAll() {
  if (S.main.length > 1) S.was = { pgn: S.pgn, i: S.i, ev: S.main.every(n => n.ev) ? packed() : null };
  S.job++; stopPool(); progress(null); query++;
  const ch = new Chess();
  Object.assign(S, { main: [makeNode(ch, null, null)], start: ch.fen(), i: 0, v: null, vi: 0, free: true, flip: false, pgn: '', info: { white: 'Oq', black: 'Qora', result: '*' } });
  store.set('cleared', true);
  $('pgn').value = ''; setSrc(S.src); openImport(true); buildMoves(); drawAll();
}
function rate(k) {
  const a = S.main[k - 1], b = S.main[k];
  if (a?.ev && b?.ev && !b.cls) Object.assign(b, classify(a, b));
}

/* ---------- engine ---------- */
let pool = [];
const stopPool = () => { pool.forEach(e => e.kill()); pool = []; };
const task = (start, ucis, node, depth) => ({ start, moves: ucis, white: sideOf(node) === 'w', depth, ms: CAP[S.depth] || 4000 });

async function analyse() {
  const job = ++S.job, { main, start } = S, ucis = main.slice(1).map(n => n.uci);
  stopPool();
  main.forEach(n => { if (!n.over) n.ev = null; n.cls = null; });
  progress(0, 'Engine yuklanmoqda');
  try {
    wasm = await loadEngine(p => job === S.job && progress(p, 'Engine yuklanmoqda'));
    if (job !== S.job) return;
    const todo = main.map((n, k) => k).filter(k => !main[k].over);
    let at = 0, done = 0;
    progress(0, `0 / ${todo.length} pozitsiya`);
    pool = Array.from({ length: Math.min(poolSize(), todo.length) }, () => new Engine(wasm));
    await Promise.all(pool.map(async e => {
      while (job === S.job && at < todo.length) {
        const k = todo[at++], r = await e.go(task(start, ucis.slice(0, k), main[k], S.depth));
        if (job !== S.job) return;
        main[k].ev = r.lines; done++;
        rate(k); rate(k + 1);
        progress(done / todo.length, `${done} / ${todo.length} pozitsiya`);
        queueDraw();
      }
    }));
    if (job !== S.job) return;
    stopPool(); progress(null); remember(); draw(); kick();
  } catch (e) {
    if (job !== S.job) return;
    stopPool(); console.warn(e); progress(0, 'Engine ishga tushmadi. Sozlamalarda «Qayta tahlil»ni bosing.');
  }
}
// Variantdagi yurishlarni jonli hisoblash
async function kick() {
  const c = cur(), p = prevOf(), want = (S.free ? [c, p, ...S.main] : S.v ? [c, p] : []).filter(n => n && !n.ev && (S.free || n !== S.main[S.i] || !pool.length));
  if (liveNode) { if (!want.includes(liveNode)) live.stop(); return; }
  const n = want[0];
  if (!n) return;
  liveNode = n;
  try {
    wasm ??= await loadEngine();
    live ??= new Engine(wasm);
    const at = S.main.indexOf(n), path = at >= 0 ? S.main.slice(1, at + 1) : S.main.slice(1, S.i + 1).concat(S.v.slice(0, S.v.indexOf(n) + 1));
    const r = await live.go(task(S.start, path.map(x => x.uci), n, S.depth), l => { n.part = l; if (cur() === n) queueDraw(); });
    if (!r.stopped) n.ev = r.lines;
    delete n.part;
  } catch (e) { live?.kill(); live = null; say('Engine xatosi: ' + e.message, true); liveNode = null; return; }
  liveNode = null;
  if (S.free) S.main.forEach((_, k) => rate(k));
  if (S.v) S.v.forEach((x, j) => { const a = j ? S.v[j - 1] : S.main[S.i]; if (a.ev && x.ev && !x.cls) Object.assign(x, classify(a, x)); });
  draw(); kick();
}
function progress(p, text) {
  $('prog').hidden = p == null;
  if (p == null) return;
  $('prog').firstElementChild.style.transform = `scaleX(${p})`;
  $('prog').lastElementChild.textContent = text;
}

/* ---------- saqlash ---------- */
const packed = () => S.main.map(n => n.ev.map(l => [l.c, l.m, l.pv.join(' ')]));
function remember() {
  const id = bookKey(S.pgn.replace(/ /g, '_')), ev = packed();
  const all = store.get('recent', []).filter(x => x.id !== id);
  all.unshift({ id, ...S.info, at: Date.now(), pgn: S.pgn, ev });
  store.set('recent', all.slice(0, 12)); undo = null;
  if (!$('list').children.length || $('list').querySelector('.lh')) recents();
}

/* ---------- navigatsiya ---------- */
function go(i) { S.v = null; S.vi = 0; S.i = Math.max(0, Math.min(S.main.length - 1, i)); drawAll(); reveal(); }
function step(d) {
  if (!S.v) return go(S.i + d);
  S.vi = Math.min(S.v.length, S.vi + d);
  if (S.vi <= 0) { S.v = null; S.vi = 0; }
  drawAll(); reveal();
}
function play(uci) {
  const n = cur(), ch = new Chess(n.fen);
  let m; try { m = ch.move(uciMove(uci)); } catch { return; }
  if (!S.v && S.main[S.i + 1]?.uci === m.lan) return go(S.i + 1);
  if (S.free) {
    S.main = S.main.slice(0, S.i + 1).concat(makeNode(ch, m, n));
    const g = new Chess(); S.main.slice(1).forEach(x => g.move(x.san)); S.pgn = g.pgn();
    buildMoves(); return go(S.i + 1);
  }
  S.v = (S.v || []).slice(0, S.vi); S.v.push(makeNode(ch, m, n)); S.vi = S.v.length;
  drawAll(); reveal();
}
const nextWhere = f => { const N = S.main.length; for (let d = 1; d <= N; d++) { const k = (S.i + d) % N; if (S.main[k].cls && f(S.main[k], k)) return go(k); } };

/* ---------- taxta ---------- */
const board = $('board'), els = new Map();
let sel = null, drag = null;
const xy = sq => { const f = sq.charCodeAt(0) - 97, r = 8 - sq[1]; return S.flip ? [7 - f, 7 - r] : [f, r]; };
const put = (el, sq) => { const [x, y] = xy(sq); el.style.transform = `translate(${x * 100}%,${y * 100}%)`; };
const sqAt = e => { const b = board.getBoundingClientRect(); let x = Math.floor((e.clientX - b.left) / b.width * 8), y = Math.floor((e.clientY - b.top) / b.height * 8); if (x < 0 || y < 0 || x > 7 || y > 7) return null; if (S.flip) x = 7 - x, y = 7 - y; return 'abcdefgh'[x] + (8 - y); };
const piecesOf = fen => { const o = {}; fen.split(' ')[0].split('/').forEach((row, r) => { let f = 0; for (const c of row) if (c > '0' && c < '9') f += +c; else o['abcdefgh'[f++] + (8 - r)] = (c < 'a' ? 'w' : 'b') + c.toUpperCase(); }); return o; };

const P = {
  best: '<svg class="s" viewBox="0 0 24 24"><path d="M12 2l3 7 7.5.6-5.7 5 1.7 7.4L12 18l-6.5 4 1.7-7.4-5.7-5L9 9z"/></svg>',
  excellent: '<svg viewBox="0 0 24 24"><path d="M2 13l4.5 5L14 8M12 16.500l2 1.500L22 8"/></svg>', okay: '<svg viewBox="0 0 24 24"><path d="M4 13l5.5 6L20 6"/></svg>',
  theory: '<svg viewBox="0 0 24 24"><path d="M12 6v14M12 6C9 4 6 4 3 5v13c3-1 6-1 9 1M12 6c3-2 6-2 9-1v13c-3-1-6-1-9 1"/></svg>', forced: '<svg viewBox="0 0 24 24"><path d="M3 12h17M13 5l7 7-7 7"/></svg>',
  brilliant: '!!', critical: '!', inaccuracy: '?!', mistake: '?', blunder: '??',
};
const badge = c => `<span class="bd" style="--c:var(--${c})" aria-hidden="true">${P[c]}</span>`;

function drawBoard() {
  const n = cur(), want = piecesOf(n.fen), turn = sideOf(n);
  const free = [], need = [];
  for (const [sq, el] of els) if (want[sq] !== el.dataset.p) { free.push([sq, el]); els.delete(sq); }
  for (const sq in want) if (!els.has(sq)) need.push(sq);
  // Avval haqiqiy yurish, keyin eng yaqin bir xil figura siljiydi
  need.sort((a, b) => (b === n.to) - (a === n.to));
  for (const sq of need) {
    const dist = s => (s === n.from && sq === n.to ? -1 : Math.hypot(s.charCodeAt(0) - sq.charCodeAt(0), s[1] - sq[1]));
    const c = free.filter(([, e]) => e.dataset.p === want[sq]).sort((a, b) => dist(a[0]) - dist(b[0]))[0];
    let el;
    if (c) { free.splice(free.indexOf(c), 1); el = c[1]; }
    else { el = document.createElement('div'); el.className = 'pc'; el.dataset.p = want[sq]; el.style.backgroundImage = `url(pieces/${want[sq]}.svg)`; board.append(el); }
    els.set(sq, el);
  }
  free.forEach(([, e]) => e.remove());
  for (const [sq, el] of els) { put(el, sq); el.classList.toggle('mv', el.dataset.p[0] === turn && !n.over); }

  board.querySelectorAll('.t').forEach(e => e.remove());
  const add = (cls, sq, html = '') => { const e = document.createElement('div'); e.className = 't ' + cls; e.innerHTML = html; put(e, sq); board.append(e); return e; };
  for (let k = 0; k < 8; k++) {
    const r = S.flip ? k + 1 : 8 - k, f = 'abcdefgh'[S.flip ? 7 - k : k];
    add('xy ' + (k % 2 ? 'l' : 'k'), (S.flip ? 'h' : 'a') + r).textContent = r;
    add('xy f ' + (k % 2 ? 'k' : 'l'), f + (S.flip ? 8 : 1)).textContent = f;
  }
  if (n.from) for (const s of [n.from, n.to]) { const e = add('hl', s); if (n.cls) e.style.setProperty('--c', `var(--${n.cls})`); }
  if (n.cls) add('on', n.to, badge(n.cls));
  if (sel) {
    add('sel', sel);
    for (const m of new Chess(n.fen).moves({ verbose: true, square: sel })) if (!m.promotion || m.promotion === 'q') add('dot' + (m.captured ? ' cap' : ''), m.to);
  }
  const l = (n.ev || n.part)?.[0], u = S.arrow && !sel && l?.pv[0];
  if (u) {
    const [x1, y1] = xy(u.slice(0, 2)), [x2, y2] = xy(u.slice(2, 4)), L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
    const p = (d, w) => `${(x1 + .5 + ux * d - uy * w).toFixed(3)},${(y1 + .5 + uy * d + ux * w).toFixed(3)}`, e = L - .12;
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('class', 't'); s.setAttribute('viewBox', '0 0 8 8');
    s.innerHTML = `<path fill="#1d5fd0" opacity=".78" d="M${p(.3, -.09)}L${p(e - .36, -.09)}L${p(e - .36, -.25)}L${p(e, 0)}L${p(e - .36, .25)}L${p(e - .36, .09)}L${p(.3, .09)}Z"/>`;
    board.append(s);
  }
  const it = n.san ? `${Math.ceil(n.ply / 2)}-yurish, ${n.san}` : 'boshlangʻich holat';
  board.setAttribute('aria-label', 'Shaxmat taxtasi: ' + it);
}
function tryMove(from, to) {
  const ms = new Chess(cur().fen).moves({ verbose: true, square: from }).filter(m => m.to === to);
  sel = null;
  if (!ms.length) return drawBoard();
  if (!ms[0].promotion) return play(ms[0].lan);
  drawBoard();
  const d = document.createElement('div'), c = sideOf(cur());
  d.className = 'promo t';
  for (const [k, name] of [['q', 'Farzin'], ['r', 'Rux'], ['b', 'Fil'], ['n', 'Ot']]) {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('aria-label', name); b.style.backgroundImage = `url(pieces/${c}${k.toUpperCase()}.svg)`;
    b.onclick = () => play(from + to + k); d.append(b);
  }
  board.append(d);
}
board.addEventListener('pointerdown', e => {
  if (e.button || e.target.closest('.promo')) return;
  const sq = sqAt(e), el = els.get(sq);
  if (sel && sel !== sq && !el?.classList.contains('mv')) return tryMove(sel, sq);
  if (!el?.classList.contains('mv')) { if (sel) { sel = null; drawBoard(); } return; }
  drag = { sq, el, id: e.pointerId, was: sel === sq, x: e.clientX, y: e.clientY, on: false };
  sel = sq; drawBoard();
  board.setPointerCapture(e.pointerId);
});
board.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
  drag.on = true; drag.el.classList.add('drag');
  const b = board.getBoundingClientRect(), s = b.width / 8;
  drag.el.style.transform = `translate(${e.clientX - b.left - s / 2}px,${e.clientY - b.top - s / 2}px)`;
});
const drop = e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; d.el.classList.remove('drag');
  const to = e.type === 'pointerup' && d.on ? sqAt(e) : null;
  if (to && to !== d.sq) return tryMove(d.sq, to);
  if (d.was && !d.on) sel = null;
  drawBoard();
};
board.addEventListener('pointerup', drop); board.addEventListener('pointercancel', drop);

/* ---------- panel ---------- */
const VAL = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };
function drawPlayers() {
  const n = cur(), sum = { w: 0, b: 0 };
  Object.values(piecesOf(n.fen)).forEach(p => sum[p[0]] += VAL[p[1]]);
  const clock = s => { for (let k = S.i; k > 0; k--) if (S.main[k].clk && sideOf(S.main[k - 1]) === s) return S.main[k].clk.replace(/^0:/, ''); return ''; };
  for (const [id, s] of [['top', S.flip ? 'w' : 'b'], ['bot', S.flip ? 'b' : 'w']]) {
    const d = sum[s] - sum[s === 'w' ? 'b' : 'w'], c = clock(s), r = s === 'w' ? S.info.we : S.info.be;
    $(id).innerHTML = `<i class="${s}"></i><span>${esc(s === 'w' ? S.info.white : S.info.black)}</span>${r ? `<small>${esc(r)}</small>` : ''}${d > 0 ? `<small>+${d}</small>` : ''}${c ? `<time>${esc(c)}</time>` : ''}`;
  }
}
let lastC = 0;
function drawBar() {
  const n = cur(), l = (n.ev || n.part)?.[0];
  if (l) lastC = l.m != null ? (l.c > 0 ? 1e5 : -1e5) : l.c;
  const w = lastC >= 1e5 ? 100 : lastC <= -1e5 ? 0 : win(lastC), up = lastC < 0, t = l ? evalText(l).replace(/^[+−-]/, '') : '';
  $('bar').className = S.flip ? 'f' : '';
  $('bar').children[0].style.transform = `scaleY(${w / 100})`;
  const b = $('bar').children[1]; b.textContent = t; b.className = (up !== S.flip ? 't ' : '') + (up ? 'd' : '');
  $('bar').setAttribute('aria-label', l ? 'Baho ' + evalText(l) : 'Baho hisoblanmoqda');
}
function drawVerdict() {
  const n = cur(), p = prevOf(), op = n.opening ? `${n.opening[1]} (${n.opening[0]})` : '';
  let h = '';
  if (n.cls && p?.ev) {
    const { title, why } = explain(p, n), b = p.ev[0].pv[0];
    const alt = b && b !== n.uci && n.cls !== 'theory' ? sanLine(p.fen, [b])[0] : '';
    h = badge(n.cls) + `<b>${esc(title)}</b>${alt ? `<button type="button" id="alt" data-u="${b}" aria-label="Eng yaxshi yurishni koʻrsatish: ${esc(alt)}">Koʻrsat: ${esc(alt)}</button>` : ''}` + (why ? `<p class="why">${esc(why)}</p>` : `<p>${esc(op)}</p>`);
  } else if (n.san) h = `<b style="grid-column:1/-1">${esc(n.san)}</b><p style="grid-column:1/-1">${esc(op || 'Hisoblanmoqda')}</p>`;
  else if (S.free) h = `<b style="grid-column:1/3">Toza taxta</b>${S.was ? '<button type="button" id="was">Qaytarish</button>' : ''}<p style="grid-column:1/-1">Partiya kiriting yoki taxtada oʻzingiz yuring, engine har yurishni baholaydi.</p>`;
  else h = `<b style="grid-column:1/-1">${esc(S.info.white)} va ${esc(S.info.black)}${S.info.result === '*' ? '' : ', ' + esc(S.info.result.replace('1/2-1/2', '½-½'))}</b><p style="grid-column:1/-1">Yurishlarni pastdagi tugmalar yoki klaviatura strelkalari bilan koʻring. Taxtada boshqa yurishni ham sinab koʻrsa boʻladi.</p>`;
  if (S.v) h += `<p>Bu sizning variantingiz. <a href="#" id="back">Partiyaga qaytish</a></p>`;
  if ($('verdict').dataset.h !== h) { $('verdict').dataset.h = h; $('verdict').innerHTML = h; }
}
$('verdict').addEventListener('click', e => {
  if (e.target.id === 'alt') { const u = e.target.dataset.u; if (S.v) { S.vi--; if (!S.vi) S.v = null; } else S.i--; play(u); }
  if (e.target.id === 'was') { const w = S.was; load(w.pgn, w); go(w.i); }
  if (e.target.id === 'back') { e.preventDefault(); go(S.i); }
});
function drawGraph() {
  const g = $('graph'), W = g.clientWidth, H = g.clientHeight, N = S.main.length - 1;
  if (!W || !N) return;
  g.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const x = k => k / N * W, y = n => H - (n.ev[0].m != null ? (n.ev[0].c > 0 ? 100 : 0) : win(n.ev[0].c)) / 100 * H;
  const pts = S.main.map((n, k) => n.ev ? [x(k), y(n)] : null);
  let area = '', run = [];
  const flush = () => { if (run.length) area += `M${run[0][0]},${H}` + run.map(p => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('') + `L${run.at(-1)[0]},${H}Z`; run = []; };
  pts.forEach(p => p ? run.push(p) : flush()); flush();
  const dots = S.main.map((n, k) => pts[k] && ['brilliant', 'critical', 'mistake', 'blunder'].includes(n.cls) ? `<circle cx="${x(k).toFixed(1)}" cy="${Math.max(4, Math.min(H - 4, pts[k][1])).toFixed(1)}" r="3.5" fill="var(--${n.cls})" stroke="#17343c"/>` : '').join('');
  g.innerHTML = `<path d="${area}" fill="#eef5f4"/><path d="M0,${H / 2}H${W}" stroke="#6f9aa2" stroke-dasharray="3 4"/><path d="M${x(S.i)},0V${H}" stroke="#1fb6c1" stroke-width="2.5"/>${dots}`;
}
const scrub = e => { const b = $('graph').getBoundingClientRect(); go(Math.round((e.clientX - b.left) / b.width * (S.main.length - 1))); };
$('graph').addEventListener('pointerdown', e => { $('graph').setPointerCapture(e.pointerId); scrub(e); });
$('graph').addEventListener('pointermove', e => { if (e.buttons) scrub(e); });

function buildMoves() {
  const first = sideOf(S.main[0]) === 'w' ? 0 : 1, no = +S.main[0].fen.split(' ')[5] || 1, rows = [];
  S.main.slice(1).forEach((n, k) => { const r = Math.floor((k + first) / 2); (rows[r] ??= []).push(k + 1); });
  $('moves').innerHTML = rows.map((r, j) => `<li><span>${no + j}.</span>${r.map(k => `<button type="button" data-k="${k}">${esc(S.main[k].san)}</button>`).join('')}</li>`).join('');
}
$('moves').addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(+b.dataset.k); });
function drawMoves() {
  for (const b of $('moves').querySelectorAll('button')) {
    const n = S.main[b.dataset.k], on = +b.dataset.k === S.i, c = n.cls || '';
    if (b.dataset.c !== c) { b.dataset.c = c; b.innerHTML = esc(n.san) + (['brilliant', 'critical', 'inaccuracy', 'mistake', 'blunder'].includes(c) ? badge(c) : ''); }
    if (on !== b.hasAttribute('aria-current')) b.toggleAttribute('aria-current', on);
    if (on) { const l = $('moves'), r = b.getBoundingClientRect(), o = l.getBoundingClientRect(); l.scrollLeft += r.left - o.left - (o.width - r.width) / 2; l.scrollTop += r.top - o.top - (o.height - r.height) / 2; }
  }
  if (!S.i) $('moves').scrollTo(0, 0);
}
function drawReport() {
  const cnt = { w: {}, b: {} };
  S.main.forEach((n, k) => { if (n.cls) { const s = sideOf(S.main[k - 1]); cnt[s][n.cls] = (cnt[s][n.cls] || 0) + 1; } });
  const a = S.main.every(n => n.ev) ? accuracy(S.main) : null, f = v => v == null ? '…' : v.toFixed(1) + '%';
  const cell = (s, c, name) => `<button type="button" data-s="${s}" data-c="${c}" ${cnt[s][c] ? '' : 'disabled'} aria-label="${esc(s === 'w' ? S.info.white : S.info.black)}, ${name}: ${cnt[s][c] || 0}">${cnt[s][c] || 0}</button>`;
  const e = s => { const r = a && elo(S.main, s, a[s], S.info.tc); return !a ? '' : r ? `<em>≈${r.elo} Elo</em>${r.from}–${r.to}` : '<em>Elo</em>yurish kam'; };
  const h = `<div class="acc"><div><span>${esc(S.info.white)}</span><b>${f(a?.w)}</b>accuracy${e('w')}</div><div><span>${esc(S.info.black)}</span><b>${f(a?.b)}</b>accuracy${e('b')}</div></div>` +
    (a ? '<p class="hint">Elo faqat shu partiyadagi yurishlardan taxmin qilingan, Lichess shkalasida.</p>' : '') +
    CLASSES.map(([c, name]) => `<div class="cl"><span>${name}</span>${cell('w', c, name)}${badge(c)}${cell('b', c, name)}</div>`).join('');
  if ($('report').dataset.h !== h) { $('report').dataset.h = h; $('report').innerHTML = h; }
}
$('report').addEventListener('click', e => { const b = e.target.closest('button'); if (b) nextWhere((n, k) => n.cls === b.dataset.c && sideOf(S.main[k - 1]) === b.dataset.s); });
function drawLines() {
  const n = cur(), ls = n.ev || n.part;
  $('lines').innerHTML = n.over ? '' : `<h2>Engine variantlari${ls?.[0]?.d ? `, depth ${ls[0].d}` : ''}</h2>` + (ls ? ls.map((l, k) => `<button type="button" class="ln" data-k="${k}"><b>${evalText(l)}</b><span>${esc(sanLine(n.fen, l.pv.slice(0, 8)).join(' '))}</span></button>`).join('') : '<p>Hisoblanmoqda</p>');
}
$('lines').addEventListener('click', e => { const b = e.target.closest('.ln'), n = cur(); if (b) { const l = (n.ev || n.part)[b.dataset.k]; if (l) play(l.pv[0]); } });

let queued = false;
const queueDraw = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } };
// force bo'lmasa, foydalanuvchi figura ushlab turganda taxtaga tegilmaydi
function draw(force) {
  $('graphbox').hidden = $('report').hidden = $('moves').parentElement.hidden = S.main.length < 2;
  $('copy').disabled = $('share').disabled = !S.pgn;
  if (force || !(drag || sel || board.querySelector('.promo'))) drawBoard();
  drawPlayers(); drawBar(); drawVerdict(); drawGraph(); drawMoves(); drawReport(); drawLines();
  const end = S.v ? S.vi >= S.v.length : S.i >= S.main.length - 1;
  $('n0').disabled = $('n1').disabled = !S.i && !S.v; $('n2').disabled = end; $('n3').disabled = !S.v && end;
  $('nx').disabled = !S.main.some(n => BAD.has(n.cls));
}
function drawAll() { sel = null; draw(true); kick(); }
// Pastga scroll qilingan bo'lsa, yurish almashganda taxtani ko'rsatamiz
function reveal() { const r = board.getBoundingClientRect(); if (r.bottom < r.height * .6) document.querySelector('.play').scrollIntoView({ block: 'start' }); }

/* ---------- import ---------- */
function say(t, err) { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; if (t) openImport(true); }
function openImport(on) { $('imp').classList.toggle('shut', !on); $('new').setAttribute('aria-expanded', on); }
function setSrc(v) {
  S.src = v; $('src').querySelector(`[value=${v}]`).checked = true;
  $('fu').hidden = v === 'pgn'; $('fp').hidden = v !== 'pgn'; say('');
  recents(); marks();
}
const when = t => t ? new Date(t).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '';
function rows(box, games, onPick, onDrop) {
  for (const g of games) {
    const me = S.user.toLowerCase(), w = String(g.white).toLowerCase() === me, b = String(g.black).toLowerCase() === me;
    const r = !(w || b) || g.result === '*' ? '' : g.result.includes('½') ? 'D' : (g.result === '1-0') === w ? 'W' : 'L';
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'g';
    el.innerHTML = `<i class="${r}"></i><span>${esc(g.white)}${g.we ? ` (${esc(g.we)})` : ''} · ${esc(g.black)}${g.be ? ` (${esc(g.be)})` : ''}<small>${esc([g.speed, when(g.at) || g.date].filter(Boolean).join(', '))}</small></span><b>${esc(g.result)}</b>`;
    el.onclick = () => onPick(g);
    if (!onDrop) { box.append(el); continue; }
    const row = document.createElement('div'), x = document.createElement('button');
    row.className = 'gr'; x.type = 'button'; x.className = 'x'; x.innerHTML = $('ux').innerHTML;
    x.setAttribute('aria-label', `Oʻchirish: ${g.white} va ${g.black}`);
    x.onclick = () => onDrop(g); row.append(el, x); box.append(row);
  }
}
let undo = null; // oxirgi o'chirishdan oldingi ro'yxat
function recents() {
  const l = $('list'), r = store.get('recent', []);
  l.replaceChildren();
  if (!r.length && !undo) return;
  l.innerHTML = `<div class="lh"><h2>${r.length ? 'Oxirgi tahlillar' : 'Tahlillar oʻchirildi'}</h2>${undo ? '<button type="button" id="undo">Qaytarish</button>' : ''}${r.length ? '<button type="button" id="wipe">Hammasini tozalash</button>' : ''}</div>`;
  const keep = next => { undo = r; store.set('recent', next); recents(); };
  if (undo) $('undo').onclick = () => { store.set('recent', undo); undo = null; recents(); };
  if (r.length) $('wipe').onclick = () => keep([]);
  rows(l, r.map(x => ({ ...x, result: String(x.result).replace('1/2-1/2', '½-½') })), g => load(g.pgn, g), g => keep(r.filter(x => x.id !== g.id)));
}
let query = 0;
$('fu').addEventListener('submit', async e => {
  e.preventDefault();
  const u = $('user').value.trim();
  if (!u) return say('Username kiriting.', true);
  S.user = u; store.set('user', u); store.set('src', S.src);
  const q = ++query, next = (S.src === 'lichess' ? lichess : chesscom)(u), l = $('list');
  l.replaceChildren();
  const more = async () => {
    say('Partiyalar olinmoqda');
    try {
      const r = await next();
      if (q !== query) return;
      l.querySelector('.more')?.remove();
      rows(l, r.games, g => load(g.pgn));
      say(l.children.length ? '' : 'Bu userda oddiy shaxmat partiyasi topilmadi.');
      if (r.more) { const b = document.createElement('button'); b.type = 'button'; b.className = 'more'; b.textContent = 'Eskiroq partiyalar'; b.onclick = more; l.append(b); }
    } catch (x) { if (q === query) say(x.message, true); }
  };
  more();
});
async function fromInput(text) {
  try {
    const g = await fromText(text);
    if (g.length === 1) return load(g[0].pgn);
    $('list').replaceChildren(); say(`${g.length} ta partiya topildi, birini tanlang.`); rows($('list'), g, x => load(x.pgn));
  } catch (x) { say(x.message, true); }
}
$('fp').addEventListener('submit', e => { e.preventDefault(); fromInput($('pgn').value); });
$('file').addEventListener('change', async e => { const f = e.target.files[0]; if (f) { $('pgn').value = await f.text(); marks(); fromInput($('pgn').value); } e.target.value = ''; });
// Maydonlarni tozalash
const marks = () => { $('ux').hidden = !$('user').value; $('px').hidden = !$('pgn').value; };
$('user').addEventListener('input', marks); $('pgn').addEventListener('input', marks);
$('ux').onclick = () => { query++; $('user').value = ''; S.user = ''; store.set('user', ''); setSrc(S.src); $('user').focus(); };
$('px').onclick = () => { $('pgn').value = ''; setSrc(S.src); $('pgn').focus(); };
$('src').addEventListener('change', e => { query++; setSrc(e.target.value); });
$('new').onclick = () => { const on = $('imp').classList.contains('shut'); openImport(on); if (on) { setSrc(S.src); scrollTo({ top: 0 }); } };

/* ---------- tugmalar ---------- */
$('clr').onclick = () => { clearAll(); scrollTo({ top: 0 }); };
$('n0').onclick = () => go(0); $('n1').onclick = () => step(-1); $('n2').onclick = () => step(1); $('n3').onclick = () => go(S.main.length - 1);
$('nf').onclick = () => { S.flip = !S.flip; drawAll(); };
$('nx').onclick = () => nextWhere(n => BAD.has(n.cls));
addEventListener('keydown', e => {
  if (e.target.closest('input,textarea,dialog') || e.ctrlKey || e.metaKey || e.altKey) return;
  const f = { ArrowLeft: () => step(-1), ArrowRight: () => step(1), ArrowUp: () => go(0), ArrowDown: () => go(S.main.length - 1), f: $('nf').onclick, x: $('nx').onclick }[e.key];
  if (f) { e.preventDefault(); f(); }
});
$('set').onclick = () => { $('d' + S.depth).checked = true; $('arr').checked = S.arrow; $('dlg').returnValue = ''; $('dlg').showModal(); };
$('dlg').addEventListener('close', () => {
  S.depth = +document.querySelector('[name=depth]:checked').value; S.arrow = $('arr').checked;
  store.set('depth', S.depth); store.set('arrow', S.arrow);
  if ($('dlg').returnValue === 'redo') {
    S.v = null; S.vi = 0;
    if (S.free) { if (liveNode) live.stop(); S.main.forEach(n => { if (!n.over) n.ev = null; n.cls = null; }); } else analyse();
  }
  drawAll();
});
const copy = async (b, t) => { const o = b.textContent; try { await navigator.clipboard.writeText(t); b.textContent = 'Nusxalandi'; } catch { b.textContent = 'Nusxalab boʻlmadi'; } setTimeout(() => { b.textContent = o; }, 1500); };
const pipe = async (data, T) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(T)).arrayBuffer());
$('copy').onclick = e => copy(e.currentTarget, S.pgn);
$('share').onclick = async e => {
  const b = e.currentTarget, z = await pipe(S.pgn, new CompressionStream('deflate-raw'));
  copy(b, location.href.split('#')[0] + '#g=' + btoa(String.fromCharCode(...z)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
};
async function fromHash() {
  const m = /^#g=([\w-]+)$/.exec(location.hash);
  if (!m) return false;
  try { load(new TextDecoder().decode(await pipe(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), new DecompressionStream('deflate-raw')))); return true; }
  catch { say('Linkdagi partiya ochilmadi.', true); return false; }
}
addEventListener('hashchange', fromHash);
const ro = new ResizeObserver(drawGraph);

/* ---------- start ---------- */
async function start(d) {
  if (embedded) { $('embed').hidden = false; $('share').hidden = true; for (const id of ['s-cc', 's-li']) $(id).disabled = true; S.src = 'pgn'; $('src').hidden = true; }
  $('user').value = S.user; setSrc(S.src);
  try { book = await (await fetch('data/openings.json')).json(); } catch { /* kitobsiz ham ishlaydi */ }
  ro.observe($('graph'));
  if (await fromHash()) return;
  if (d?.pgn) { const r = store.get('recent', []).find(x => x.pgn === d.pgn); load(d.pgn, r); go(d.i || 0); return; }
  if (store.get('cleared', false)) return clearAll();
  const last = store.get('recent', [])[0];
  if (last) { load(last.pgn, last); openImport(true); return; }
  const s = await (await fetch('data/sample.json')).json();
  load(s.pgn, s); go(s.at); openImport(true);
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ pgn: S.pgn, i: S.i }));
if (hot?.ready) hot.ready(start); else start(hot?.data);
