// Yurishlarni baholash: win%, klass, accuracy va izoh. DOM'ga tegmaydi.
import { Chess } from '../lib/chess.js';

export const CLASSES = [
  ['brilliant', 'Brilliant'], ['critical', 'Critical'], ['best', 'Best'], ['excellent', 'Excellent'],
  ['okay', 'Okay'], ['inaccuracy', 'Inaccuracy'], ['mistake', 'Mistake'], ['blunder', 'Blunder'],
  ['theory', 'Theory'], ['forced', 'Forced'],
];
export const BAD = new Set(['inaccuracy', 'mistake', 'blunder']);
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME = { p: 'piyoda', n: 'ot', b: 'fil', r: 'rux', q: 'farzin', k: 'shoh' };

// Lichess formulasi: centipawn -> oqning yutish ehtimoli (0..100)
export const win = c => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, c)))) - 1);
const winFor = (c, side) => side === 'w' ? win(c) : 100 - win(c);

export function evalText(l) {
  if (!l) return '';
  if (l.m === 0) return l.c > 0 ? '1-0' : '0-1';
  if (l.m != null) return (l.m < 0 ? '-' : '') + 'M' + Math.abs(l.m);
  return (l.c > 0 ? '+' : l.c < 0 ? '−' : '') + (Math.abs(l.c) / 100).toFixed(1);
}

// Bitta katakdagi almashinuvdan yurayotgan tomon qancha material yutadi
function gainOn(ch, sq) {
  const caps = ch.moves({ verbose: true }).filter(m => m.to === sq && m.captured);
  if (!caps.length) return 0;
  const m = caps.sort((a, b) => VAL[a.piece] - VAL[b.piece])[0];
  ch.move(m);
  const g = VAL[m.captured] - gainOn(ch, sq);
  ch.undo();
  return Math.max(0, g);
}
// Yurish tomoni raqibning qaysi figuralarini foyda bilan ola oladi
function hanging(fen) {
  const ch = new Chess(fen), out = [], seen = new Set();
  for (const m of ch.moves({ verbose: true })) {
    if (!m.captured || m.captured === 'p' || seen.has(m.to)) continue;
    seen.add(m.to);
    const g = gainOn(ch, m.to);
    if (g >= 2) out.push({ sq: m.to, piece: m.captured, gain: g });
  }
  return out;
}
const captureGain = (fen, mv) => {
  const ch = new Chess(fen), m = ch.move(mv);
  return m.captured ? { piece: m.captured, sq: m.to, san: m.san, gain: VAL[m.captured] - gainOn(ch, m.to) } : { gain: 0, san: m.san };
};
export const uciMove = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
export function sanLine(fen, ucis) {
  const ch = new Chess(fen), out = [];
  for (const u of ucis) { try { out.push(ch.move(uciMove(u)).san); } catch { break; } }
  return out;
}

function isSacrifice(prev, node) {
  const taken = node.captured ? VAL[node.captured] : 0;
  const now = hanging(node.fen).filter(h => h.gain - taken >= 2);
  if (!now.length) return false;
  if (now.some(h => h.sq === node.to)) return true;
  // Oldin ham hujum ostida turgan figura qurbon hisoblanmaydi
  const f = prev.fen.split(' ');
  f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-';
  let before = [];
  try { before = hanging(f.join(' ')).map(h => h.sq); } catch { return false; }
  return now.some(h => !before.includes(h.sq));
}

// prev: oldingi pozitsiya, node: yurishdan keyingi pozitsiya, ikkalasida ham .ev bor
export function classify(prev, node) {
  const r = grade(prev, node);
  // Kitobda hazil debyutlar ham bor (masalan Fool's Mate), xato yurish nazariya bo'lib o'tib ketmasin
  return node.book && !BAD.has(r.cls) ? { cls: 'theory', loss: 0 } : r;
}
function grade(prev, node) {
  const side = prev.fen.split(' ')[1], s = side === 'w' ? 1 : -1;
  const [b1, b2] = prev.ev, a = node.ev[0];
  const wb = winFor(b1.c, side), wa = winFor(a.c, side);
  const isBest = b1.pv[0] === node.uci || a.m === 0;
  const loss = isBest ? 0 : Math.max(0, wb - wa);
  const ch = new Chess(prev.fen);
  if (ch.moves().length === 1) return { cls: 'forced', loss: 0 };

  if (loss <= 2 && wa >= 50 && a.m !== 0 && !node.promotion && !ch.inCheck()
      && b2 && winFor(b2.c, side) < 95 && isSacrifice(prev, node)) return { cls: 'brilliant', loss };
  if (isBest) {
    const recapture = node.captured && prev.to === node.to;
    if (b2 && a.m !== 0 && wb >= 30 && wb - winFor(b2.c, side) >= 10 && !recapture && !ch.inCheck()
        && captureGain(prev.fen, uciMove(node.uci)).gain < 2) return { cls: 'critical', loss };
    return { cls: 'best', loss };
  }
  let level = loss <= 2 ? 0 : loss <= 5 ? 1 : loss <= 10 ? 2 : loss <= 20 ? 3 : 4;
  const atLeast = n => { level = Math.max(level, n); };
  const hadMate = b1.m != null && b1.m * s > 0, hasMate = a.m != null && a.m * s > 0;
  const wasMated = b1.m != null && b1.m * s < 0, isMated = a.m != null && a.m * s < 0;
  if (hadMate && hasMate) { if (Math.abs(a.m) >= Math.abs(b1.m) + 2) atLeast(1); }
  else if (wasMated && isMated) { const d = Math.abs(b1.m) - Math.abs(a.m); if (d >= 2) atLeast(d >= 3 ? 2 : 1); }
  else if (hadMate) atLeast(Math.abs(b1.m) <= 3 ? 2 : 1);
  else if (isMated) atLeast(2);
  else if (b1.m == null && a.m == null) {
    // Baho ±10 atrofida win% deyarli o'zgarmaydi, shuning uchun hal bo'lgan pozitsiyada yo'qotilgan
    // material ham hisobga olinadi. Yutib turgan tomon uchun bu ko'pi bilan inaccuracy.
    // Katta baholarda engine shovqini ham katta, chegara bahoga mos kengayadi.
    const drop = (b1.c - a.c) * s / Math.max(1, Math.abs(b1.c) / 1000);
    if (drop > 150) atLeast(1);
    if (drop > 350) atLeast(2);
    if (drop > 700 && wa < 95) atLeast(3);
  }
  return { cls: ['excellent', 'okay', 'inaccuracy', 'mistake', 'blunder'][level], loss };
}

const TITLE = {
  brilliant: 'brilliant, qurbon ish berdi', critical: 'yagona toʻgʻri yurish', best: 'eng yaxshi yurish',
  excellent: 'yaxshi yurish', okay: 'yomon emas', inaccuracy: 'noaniq yurish', mistake: 'xato', blunder: 'qoʻpol xato',
  theory: 'debyut nazariyasi', forced: 'majburiy yurish',
};
export function explain(prev, node) {
  const title = `${node.san}: ${TITLE[node.cls]}`;
  const side = prev.fen.split(' ')[1], s = side === 'w' ? 1 : -1, b = prev.ev[0], a = node.ev[0];
  const changed = `Baho ${evalText(b)} dan ${evalText(a)} ga oʻzgardi.`;
  let why = '';
  if (!BAD.has(node.cls)) {
    if (node.cls === 'theory' || node.cls === 'forced' || a.m === 0) return { title, why };
    if (['excellent', 'okay'].includes(node.cls) && evalText(a) !== evalText(b)) why = changed;
    if (winFor(a.c, side) < 8) why += (why ? ' ' : '') + `Holat baribir ogʻir${why ? '' : ': ' + evalText(a)}.`;
    return { title, why: why.trim() };
  }
  if (a.m != null && a.m * s < 0 && !(b.m != null && b.m * s < 0)) why = `Raqibga ${Math.abs(a.m)} yurishda mot qilish imkoni ochildi.`;
  else if (b.m != null && b.m * s > 0 && !(a.m != null && a.m * s > 0)) why = `${Math.abs(b.m)} yurishda mot bor edi.`;
  else {
    const r = a.pv[0] && captureGain(node.fen, uciMove(a.pv[0]));
    const m = b.pv[0] && captureGain(prev.fen, uciMove(b.pv[0]));
    if (r && r.piece && r.piece !== 'p' && r.gain >= 2) why = `${r.sq} dagi ${NAME[r.piece]} zarba ostida, raqib ${r.san} bilan yutib oladi.`;
    else if (m && m.piece && m.piece !== 'p' && m.gain >= 2) why = `${m.san} bilan ${NAME[m.piece]} yutish mumkin edi.`;
    else why = changed;
  }
  return { title, why };
}

// Lichess usulidagi game accuracy: volatility bo'yicha vaznli o'rtacha + garmonik o'rtacha
export function accuracy(nodes) {
  if (nodes.length < 2 || nodes.some(n => !n.ev)) return null;
  const w = nodes.map(n => win(n.ev[0].c)), k = Math.max(2, Math.min(8, Math.floor((nodes.length - 1) / 10)));
  const wins = [];
  for (let i = 0; i < k - 2; i++) wins.push(w.slice(0, k));
  for (let i = 0; i + k <= w.length; i++) wins.push(w.slice(i, i + k));
  const dev = a => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
  const acc = { w: [], b: [] };
  for (let i = 1; i < nodes.length; i++) {
    const side = nodes[i - 1].fen.split(' ')[1];
    const d = side === 'w' ? w[i - 1] - w[i] : w[i] - w[i - 1];
    const a = d <= 0 || nodes[i].loss === 0 ? 100 : Math.max(0, Math.min(100, 103.1668100711649 * Math.exp(-0.04354415386753951 * d) - 3.166924740191411 + 1));
    acc[side].push([a, Math.max(0.5, Math.min(12, dev(wins[i - 1] || w.slice(-k))))]);
  }
  const mix = l => {
    if (!l.length) return null;
    const wm = l.reduce((x, [a, v]) => x + a * v, 0) / l.reduce((x, [, v]) => x + v, 0);
    const hm = l.length / l.reduce((x, [a]) => x + 1 / Math.max(1, a), 0);
    return (wm + hm) / 2;
  };
  return { w: mix(acc.w), b: mix(acc.b) };
}

// Shu partiyadagi oʻyindan taxminiy Elo (Lichess shkalasi). Koeffitsiyentlar Lichess bazasidagi 100 ming
// tahlil qilingan partiyadan, Elo boʻyicha tekis vazn bilan olingan. Kitob va majburiy yurishlar kirmaydi.
// tc: soniyada vaqt nazorati (asosiy vaqt + 40 * qoʻshimcha), nomaʼlum boʻlsa rapid deb olinadi.
const ELO = [291.6, -31.5, -44, 4.9, 500.2, 238.7, -147.3, 579.1, -17.5, 42.3];
export function elo(nodes, side, acc, tc = 600) {
  const mv = [], cap = c => Math.max(-1000, Math.min(1000, c));
  for (let i = 1; i < nodes.length; i++) {
    const p = nodes[i - 1], n = nodes[i], s = side === 'w' ? 1 : -1;
    if (p.fen.split(' ')[1] !== side || n.book || n.cls === 'forced') continue;
    const best = p.ev[0].pv[0] === n.uci, wp = winFor(p.ev[0].c, side);
    mv.push({ wp, win: best ? 0 : Math.max(0, wp - winFor(n.ev[0].c, side)), cp: best ? 0 : Math.max(0, (cap(p.ev[0].c) - cap(n.ev[0].c)) * s) });
  }
  if (mv.length < 10) return null;
  const avg = (l, f) => l.reduce((x, m) => x + f(m), 0) / l.length, within = d => mv.filter(m => m.wp > d && m.wp < 100 - d);
  const all = avg(mv, m => Math.min(m.cp, 400)), t = Math.log(Math.max(60, Math.min(1800, tc)) / 600);
  const x = [1, Math.log(1 + all), Math.sqrt(all), acc, within(20).length / mv.length,
    Math.log(mv.length), Math.sqrt(avg(mv.slice(0, 8), m => m.win)), within(5).length / mv.length, t, t * t];
  const e = x.reduce((sum, v, i) => sum + v * ELO[i], 0), r50 = v => Math.round(v / 50) * 50;
  // Haqiqiy reyting partiyalarning taxminan uchdan ikkisida shu oraliqqa tushadi
  const d = tc < 180 ? 400 : tc < 480 ? 350 : tc < 1500 ? 300 : 250;
  return { elo: r50(e), from: r50(e - d), to: r50(e + d) };
}
export function timeControl(tag) {
  const m = /^(\d+)(?:\+(\d+))?$/.exec(tag || '');
  return m ? +m[1] + 40 * +(m[2] || 0) : /^\d+\/\d+$/.test(tag || '') ? 1800 : undefined;
}
// Debyut kitobi kaliti: figuralar joylashuvi + navbat, qisqa hash
export function bookKey(fen) {
  const s = fen.split(' ').slice(0, 2).join(' ');
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
