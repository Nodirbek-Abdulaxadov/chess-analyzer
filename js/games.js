// Partiyalarni olish: chess.com, lichess (ikkalasi ham ochiq API, key kerak emas) va PGN.
async function get(url, accept) {
  let r;
  try { r = await fetch(url, accept ? { headers: { Accept: accept } } : undefined); }
  catch { throw new Error('Saytga ulanib boʻlmadi. Internetni tekshiring yoki PGN orqali kiriting.'); }
  if (r.status === 404) throw new Error('Topilmadi. Username toʻgʻri yozilganini tekshiring.');
  if (r.status === 429) throw new Error('Soʻrov koʻpayib ketdi, bir daqiqadan keyin qayta urining.');
  if (!r.ok) throw new Error('Sayt xato qaytardi: HTTP ' + r.status);
  return r;
}

// Har manba bir xil iterator qaytaradi: next() -> {games, more}
export function chesscom(user) {
  let months;
  return async () => {
    months ??= (await (await get(`https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`)).json()).archives || [];
    let games = [];
    while (!games.length && months.length) {
      const { games: g = [] } = await (await get(months.pop())).json();
      games = g.filter(x => x.rules === 'chess' && x.pgn).reverse().map(x => ({
        white: x.white.username, black: x.black.username, we: x.white.rating, be: x.black.rating,
        result: x.white.result === 'win' ? '1-0' : x.black.result === 'win' ? '0-1' : '½-½',
        speed: x.time_class, at: x.end_time * 1000, pgn: x.pgn,
      }));
    }
    return { games, more: months.length > 0 };
  };
}
export function lichess(user) {
  let until = '';
  return async () => {
    const r = await get(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=30&pgnInJson=true&clocks=true${until}`, 'application/x-ndjson');
    const all = (await r.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
    if (all.length) until = '&until=' + (all.at(-1).createdAt - 1);
    const nm = p => p.user?.name || (p.aiLevel ? 'Stockfish ' + p.aiLevel : 'Anonim');
    return {
      more: all.length === 30,
      games: all.filter(x => x.pgn && ['standard', 'fromPosition'].includes(x.variant)).map(x => ({
        white: nm(x.players.white), black: nm(x.players.black), we: x.players.white.rating, be: x.players.black.rating,
        result: x.winner ? (x.winner === 'white' ? '1-0' : '0-1') : '½-½', speed: x.speed, at: x.createdAt, pgn: x.pgn,
      })),
    };
  };
}
const tag = (p, k) => new RegExp(`\\[${k}\\s+"([^"]*)"`).exec(p)?.[1];
export async function fromText(text) {
  const t = text.trim();
  const li = /^(?:https?:\/\/)?lichess\.org\/(\w{8})/.exec(t);
  if (li) return [{ pgn: await (await get(`https://lichess.org/game/export/${li[1]}?clocks=true`, 'application/x-chess-pgn')).text() }];
  if (/^(https?:\/\/)?(www\.)?chess\.com\//.test(t)) throw new Error('Chess.com linkini brauzerdan oʻqib boʻlmaydi. Username orqali toping yoki PGN matnini qoʻying.');
  if (!t) throw new Error('PGN matnini qoʻying yoki fayl tanlang.');
  return t.split(/\r?\n\s*\r?\n(?=\[Event\s)/).slice(0, 300).map(p => ({
    pgn: p, white: tag(p, 'White') || 'Oq', black: tag(p, 'Black') || 'Qora', we: tag(p, 'WhiteElo'), be: tag(p, 'BlackElo'),
    result: (tag(p, 'Result') || '*').replace('1/2-1/2', '½-½'), speed: '', at: 0, date: (tag(p, 'Date') || '').replace(/\?/g, ''),
  }));
}
