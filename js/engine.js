// Stockfish 19 lite (WASM) worker'lari. .wasm bir marta yuklanadi va hamma worker'ga blob bo'lib beriladi.
const JS = new URL('../engine/stockfish-19-lite-single.js', import.meta.url).href;
const WASM = new URL('../engine/stockfish-19-lite-single.wasm', import.meta.url).href;
const SIZE = 1845971;
let blob;

export function loadEngine(onBytes) {
  return blob ??= (async () => {
    const r = await fetch(WASM);
    if (!r.ok) throw new Error('Engine yuklanmadi: HTTP ' + r.status);
    const rd = r.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      parts.push(value); got += value.length;
      onBytes?.(Math.min(1, got / SIZE));
    }
    return URL.createObjectURL(new Blob(parts, { type: 'application/wasm' }));
  })().catch(e => { blob = null; throw e; });
}

export class Engine {
  constructor(url) {
    this.w = new Worker(JS + '#' + encodeURIComponent(url));
    this.dead = false;
    this.ready = new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error('Engine javob bermadi')), 20000);
      this.w.onerror = e => { clearTimeout(t); no(new Error(e.message || 'Engine ishga tushmadi')); this.fail?.(new Error('Engine toʻxtab qoldi')); };
      this.on = l => { if (l === 'uciok') { clearTimeout(t); ok(); } };
    });
    this.ready.catch(() => {});
    this.w.onmessage = e => typeof e.data === 'string' && this.on?.(e.data);
    this.w.postMessage('uci');
  }
  // {start, moves} pozitsiyasini hisoblaydi. Baho doim oq tomondan: c = centipawn, m = mot
  async go({ start, moves, white, depth, ms, multipv = 2 }, onInfo) {
    await this.ready;
    const lines = [];
    this.stopped = false;
    return new Promise((ok, no) => {
      this.fail = no;
      this.on = l => {
        if (l.startsWith('bestmove')) { this.on = null; ok({ lines: lines.filter(Boolean), stopped: this.stopped }); return; }
        const m = /^info depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+) (?!lowerbound|upperbound).*? pv (.+)$/.exec(l);
        if (!m) return;
        const n = +m[4] * (white ? 1 : -1), k = +m[2] - 1;
        lines[k] = m[3] === 'cp' ? { c: n, m: null } : { c: (n > 0 ? 1 : -1) * (10000 - Math.abs(n)), m: n };
        lines[k].d = +m[1]; lines[k].pv = m[5].trim().split(' ').slice(0, 10);
        if (k === 0) onInfo?.(lines.filter(Boolean));
      };
      this.w.postMessage('setoption name MultiPV value ' + multipv);
      this.w.postMessage(`position fen ${start}${moves.length ? ' moves ' + moves.join(' ') : ''}`);
      this.w.postMessage(`go depth ${depth} movetime ${ms}`);
    });
  }
  stop() { this.stopped = true; this.w.postMessage('stop'); }
  kill() { this.dead = true; this.on = null; this.w.terminate(); }
}
export const poolSize = () => Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
