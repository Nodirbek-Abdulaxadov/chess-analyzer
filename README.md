# Yurish

Shaxmat partiyasini brauzerning oʻzida tahlil qiladigan sayt. Server yoʻq, build yoʻq, reklama yoʻq.

- Partiya manbasi: chess.com yoki lichess username, lichess linki, PGN matni yoki fayli
- Har yurishga baho (Brilliant dan Blunder gacha), accuracy, taxminiy Elo, baho grafigi, debyut nomi
- Xato nima uchun xatoligi va oʻrniga nima oʻynash kerakligi
- Taxtada oʻz variantingizni sinash, jonli engine bahosi bilan
- PGN linkning ichida: ulashish uchun ham server kerak emas
- Toza taxta: partiyasiz, oʻzingiz yurib koʻrsangiz ham engine baholaydi

## Ishga tushirish

ES module va Web Worker ishlatilgani uchun `file://` emas, HTTP kerak:

    python3 -m http.server 8000

## Hosting

GitHub Pages: Settings → Pages → Deploy from a branch → `main`, `/ (root)`. Cloudflare Pages yoki Netlify'da ham build buyrugʻisiz shu papkaning oʻzi qoʻyiladi. COOP/COEP header'lari shart emas.

## Fayllar

| Fayl | Vazifasi |
| --- | --- |
| `js/app.js` | Interfeys, taxta, navigatsiya, saqlash |
| `js/engine.js` | Stockfish worker'lari |
| `js/review.js` | Yurish klasslari, accuracy, izohlar. Chegaralar `grade()` ichida |
| `js/games.js` | chess.com, lichess va PGN oʻqish |
| `data/openings.json` | `tools/build-openings.mjs` bilan yasalgan |

## Litsenziyalar

Stockfish.js 19 GPLv3 (`engine/COPYING.txt`), figuralar Colin M.L. Burnett GPLv2+, chess.js BSD-2-Clause, debyutlar lichess-org/chess-openings CC0. Saytni tarqatsangiz, manba kodi ochiq boʻlishi kerak: bu yerda hamma fayl ochiq holda beriladi.
