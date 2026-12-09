// Thai tablebase conversion unit tests (pure helpers, no browser needed).
// Run after compiling ui/ceval: node test/tablebase.test.js
// Optional live check against a running makhos-tb-server:
//   MAKHOS_TB_URL=http://localhost:8081 node test/tablebase.test.js
const assert = require('assert');
const tb = require('../dist/src/makhosTablebase');

// 1. Piece counting on server FENs (ghosts are mid-capture placeholders, not pieces)
assert.deepStrictEqual(tb.countPieces('W:WK29,5:B12,G3:H0:F1'), { white: 2, black: 1, kings: 1, ghosts: 1 });
assert.deepStrictEqual(tb.countPieces('W:W25,26:B1,K2'), { white: 2, black: 2, kings: 1, ghosts: 0 });

// 2. Which positions the service can answer: <= 3 pieces, or exactly 4 kings; no ghosts; both sides present
assert.strictEqual(tb.thaiTablebaseSupported('W:WK29:BK25:H0:F1'), true);
assert.strictEqual(tb.thaiTablebaseSupported('W:WK29,K28:B25:H0:F1'), true);
assert.strictEqual(tb.thaiTablebaseSupported('W:WK29,K28:BK1,K2:H0:F1'), true); // 2K v 2K
assert.strictEqual(tb.thaiTablebaseSupported('B:WK29,K28,K27:BK1:H0:F1'), true); // 3K v 1K
assert.strictEqual(tb.thaiTablebaseSupported('W:WK29,K28:B1,K2:H0:F1'), false); // 4 pieces with a man
assert.strictEqual(tb.thaiTablebaseSupported('W:W25,26:B1,2:H0:F1'), false); // 4 men
assert.strictEqual(tb.thaiTablebaseSupported('W:W25,26,27,28,29:B1:H0:F1'), false); // 6 pieces
assert.strictEqual(tb.thaiTablebaseSupported('W:W25,G14:B1:H0:F1'), false); // capture in progress
assert.strictEqual(tb.thaiTablebaseSupported('W:WK29:B:H0:F1'), false); // empty side: game over
assert.strictEqual(tb.thaiTablebaseSupported('W:W25..32:B1..8:H0:F1'), false); // start position

// 3. Request URL: server field numbers are mirrored to TCA (tca = 33 - field) and url-encoded
assert.strictEqual(
  tb.thaiTablebaseUrl('http://localhost:8081/', 'W:WK29:BK25:H0:F1'),
  'http://localhost:8081/api/tablebase?fen=' + encodeURIComponent('W:WK4:BK8:H0')
);
assert.strictEqual(
  tb.thaiTablebaseUrl('https://tb.example', 'B:WK29,K32:B25:H3:F7'),
  'https://tb.example/api/tablebase?fen=' + encodeURIComponent('B:WK1,K4:B8:H3')
);

// 4. Notation -> server UCI
assert.strictEqual(tb.parseTcaNotation('8-11').join(','), '8,11');
assert.strictEqual(tb.parseTcaNotation('5x14x23').join(','), '5,14,23');
assert.strictEqual(tb.tcaPathToServerUci([8, 11]), '2522'); // TCA 8 = field 25, TCA 11 = field 22
assert.strictEqual(tb.tcaPathToServerUci([4, 11]), '2922'); // fields are zero padded to two digits
assert.strictEqual(tb.tcaPathToServerUci([29, 20]), '0413');
// fallback without legal moves: origin + destination
assert.strictEqual(tb.tablebaseMoveUci('8-11'), '2522');
assert.strictEqual(tb.tablebaseMoveUci('4x11'), '2922');
// with legal moves: full multi-jump path (short notation 5x32 resolves to 5-14-23-32)
const legal = [
  { from: 5, to: 32, path: [5, 14, 23, 32], captures: [9, 18, 27], notation: '5x32', short_notation: '5x32', long_notation: '5x14x23x32' },
  { from: 5, to: 30, path: [5, 14, 21, 30], captures: [9, 17, 26], notation: '5x14x21x30', short_notation: '5x30', long_notation: '5x14x21x30' },
  { from: 5, to: 30, path: [5, 13, 22, 30], captures: [9, 18, 26], notation: '5x13x22x30', short_notation: '5x30', long_notation: '5x13x22x30' }
];
assert.strictEqual(tb.tablebaseMoveUci('5x32', legal), '28191001');
assert.strictEqual(tb.tablebaseMoveUci('5x14x21x30', legal), '28191203');
assert.strictEqual(tb.tablebaseMoveUci('5x13x22x30', legal), '28201103');
assert.strictEqual(tb.tablebaseMoveUci('6-10', legal), '2723'); // not in list: falls back

// 5. Service response -> explorer data. Service wdl is from the mover's POV; explorer follows the lichess
//    convention: move wdl is for the position *after* the move (-2 = the mover wins), data wdl for the side to move.
const fen = 'W:WK29,K32:BK4:H0:F1';
const win = tb.serviceResponseToData(
  fen,
  {
    available: true,
    wdl: 'win',
    dtz: 2,
    best_moves: [
      { notation: '1-15', wdl: 'win', dtz: 2 },
      { notation: '1-8', wdl: 'draw', dtz: 0 },
      { notation: '4x11', wdl: 'loss', dtz: 5 }
    ]
  }
);
assert.strictEqual(win.available, true);
assert.strictEqual(win.wdl, 2);
assert.strictEqual(win.dtz, 2);
assert.deepStrictEqual(win.moves, [
  { uci: '3218', san: '1-15', wdl: -2, dtz: 2 },
  { uci: '3225', san: '1-8', wdl: 0, dtz: 0 },
  { uci: '2922', san: '4x11', wdl: 2, dtz: 5 }
]);

const loss = tb.serviceResponseToData(fen, { available: true, wdl: 'loss', dtz: 2, best_moves: [] });
assert.strictEqual(loss.wdl, -2);
const draw = tb.serviceResponseToData(fen, { available: true, wdl: 'draw', dtz: 0, best_moves: [] });
assert.strictEqual(draw.wdl, 0);
const none = tb.serviceResponseToData(fen, { available: false, wdl: null, dtz: null, best_moves: [] });
assert.deepStrictEqual(none, { fen, available: false, wdl: null, dtz: null, moves: [] });

assert.strictEqual(tb.hasCaptures({ available: true, wdl: 'win', dtz: 1, best_moves: [{ notation: '4x11', wdl: 'win', dtz: 1 }] }), true);
assert.strictEqual(tb.hasCaptures({ available: true, wdl: 'win', dtz: 1, best_moves: [{ notation: '4-8', wdl: 'win', dtz: 1 }] }), false);

console.log('makhos tablebase unit tests passed');

// 6. Optional live check against a running service
const base = process.env.MAKHOS_TB_URL;
if (!base) {
  console.log('MAKHOS_TB_URL not set: skipping live service checks');
} else {
  (async () => {
    async function probe(serverFen) {
      const res = await fetch(tb.thaiTablebaseUrl(base, serverFen));
      assert.strictEqual(res.status, 200);
      return res.json();
    }
    // Light K on TCA 4 (field 29) vs Dark K on TCA 8 (field 25): Light captures 4x11, win in 1
    const w = await probe('W:WK29:BK25:H0:F1'); // TCA W:WK4:BK8
    assert.strictEqual(w.available, true);
    assert.strictEqual(w.wdl, 'win');
    assert.strictEqual(w.dtz, 1);
    assert.strictEqual(w.best_moves[0].notation, '4x11');
    const unavailable = await probe('W:WK29,K28:B25,26:H0:F1');
    assert.strictEqual(unavailable.available, false);
    console.log('makhos tablebase live service checks passed against ' + base);
  })().catch(e => { console.error(e); process.exit(1); });
}
