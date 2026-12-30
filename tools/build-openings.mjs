// data/openings.json ni lichess-org/chess-openings (CC0) TSV fayllaridan yasaydi:
//   node tools/build-openings.mjs a.tsv b.tsv c.tsv d.tsv e.tsv
import { readFileSync, writeFileSync } from 'node:fs';
import { Chess } from '../lib/chess.js';
import { bookKey } from '../js/review.js';
const names = [], pos = {};
for (const f of process.argv.slice(2)) for (const line of readFileSync(f, 'utf8').trim().split('\n').slice(1)) {
  const [eco, name, pgn] = line.split('\t'), ch = new Chess();
  const sans = pgn.split(' ').filter(x => !/^\d+\.$/.test(x));
  sans.forEach((s, i) => {
    ch.move(s);
    const k = bookKey(ch.fen());
    if (i === sans.length - 1) { names.push(eco + '|' + name); pos[k] = names.length - 1; } else pos[k] ??= -1;
  });
}
writeFileSync(new URL('../data/openings.json', import.meta.url), JSON.stringify({ names, pos }));
console.log(names.length, 'nom,', Object.keys(pos).length, 'pozitsiya');
