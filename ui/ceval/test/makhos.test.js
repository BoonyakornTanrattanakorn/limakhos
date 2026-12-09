// Thai Makhos ceval conversion & WASM protocol unit tests.
// Run after compiling ui/draughtsground, ui/draughts, ui/ceval: node test/makhos.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const convert = require('../dist/src/makhosConvert');
const pv2san = require('../dist/src/pv2san').default;
const draughts = require('draughts');

function scan2uci(san) {
  if (!san) return san;
  if (san.includes('x')) return san.split('x').map(m => (m.length === 1 ? '0' + m : m)).join('');
  if (san.includes('-')) return san.split('-').map(m => (m.length === 1 ? '0' + m : m)).join('');
  return san;
}

// 1. FEN conversion: server Pos64 field numbers -> makhos-core TCA 1-32
assert.strictEqual(
  convert.serverFenToMakhosFen('W:W25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8:H0:F1'),
  'W:W1,2,3,4,5,6,7,8:B25,26,27,28,29,30,31,32:H0'
);

// Kings, half-move clock, ghosts, full-move number stripping, canonical ascending sort
assert.strictEqual(
  convert.serverFenToMakhosFen('B:WK32,25:BK1,G14,P10,5:H12:F9'),
  'B:WK1,8:B28,K32:H12'
);

// Empty side
assert.strictEqual(
  convert.serverFenToMakhosFen('W:WK29:B:H4:F20'),
  'W:WK4:B:H4'
);

assert.strictEqual(convert.kingOnlyPliesFromFen('B:WK1,8:B28,K32:H12'), 12);
assert.strictEqual(convert.kingOnlyPliesFromFen('W:W1,2,3,4,5,6,7,8:B25,26,27,28,29,30,31,32'), 0);
assert.strictEqual(convert.fenHashCacheKey('W:WK1:BK32:H10'), 'W:WK1:BK32');

// 2. Move conversion: makhos CoreMove (TCA) -> server Scan token -> UCI / TCA display
assert.strictEqual(
  convert.tcaMoveToServerScan({ from: 6, to: 10, path: [6, 10], captures: [] }),
  '27-23'
);
assert.strictEqual(scan2uci('27-23'), '2723');
assert.strictEqual(draughts.san2tca('27-23'), '6-10');

assert.strictEqual(
  convert.tcaMoveToServerScan({ from: 5, to: 30, path: [5, 14, 23, 30], captures: [9, 18, 27] }),
  '28x19x10x3'
);
assert.strictEqual(scan2uci('28x19x10x3'), '28191003');
assert.strictEqual(draughts.san2tca('28x3'), '5x30');

// 3. Score & mate mapping (White / Light POV)
const pvLightCp = convert.makhosLineToPvData({
  multipv: 1,
  score_cp: 125,
  score_light_cp: 125,
  mate_in: null,
  best_move: { from: 6, to: 10, path: [6, 10], captures: [], promotes: false },
  pv: [{ from: 6, to: 10, path: [6, 10], captures: [], promotes: false }],
  pv_notations: ['6-10']
}, 'W');
assert.deepStrictEqual(pvLightCp, { moves: ['27-23'], cp: 125 });

const pvDarkCp = convert.makhosLineToPvData({
  multipv: 1,
  score_cp: 210, // Dark is +2.10 ahead
  score_light_cp: -210, // Light is -2.10 behind
  mate_in: null,
  best_move: { from: 25, to: 21, path: [25, 21], captures: [], promotes: false },
  pv: [{ from: 25, to: 21, path: [25, 21], captures: [], promotes: false }],
  pv_notations: ['25-21']
}, 'B');
assert.deepStrictEqual(pvDarkCp, { moves: ['8-12'], cp: -210 });

// Forced win/loss: Dark to move loses in 2 -> White wins in 2 (+2)
const pvDarkLoses = convert.makhosLineToPvData({
  multipv: 1,
  score_cp: -29996,
  score_light_cp: 29996,
  mate_in: -2,
  best_move: { from: 25, to: 21, path: [25, 21], captures: [], promotes: false },
  pv: [{ from: 25, to: 21, path: [25, 21], captures: [], promotes: false }],
  pv_notations: ['25-21']
}, 'B');
assert.deepStrictEqual(pvDarkLoses, { moves: ['8-12'], win: 2 });

// Dark to move wins in 1 -> win: -1 (Black wins in 1)
const pvDarkWins = convert.makhosLineToPvData({
  multipv: 1,
  score_cp: 29999,
  score_light_cp: -29999,
  mate_in: 1,
  best_move: { from: 25, to: 18, path: [25, 18], captures: [21], promotes: false },
  pv: [{ from: 25, to: 18, path: [25, 18], captures: [21], promotes: false }],
  pv_notations: ['25x18']
}, 'B');
assert.deepStrictEqual(pvDarkWins, { moves: ['8x15'], win: -1 });

// Empty lines must return null (never emit empty pvs)
assert.strictEqual(
  convert.makhosAnalysisToClientEval({
    currentServerFen: 'W:W:B25:H0:F1',
    maxDepth: 18,
    depth: 0,
    nodes: 0,
    elapsedMs: 1,
    lines: []
  }),
  null
);

// 4. pv2san with tca=true displays TCA notation & shortened captures
assert.strictEqual(
  pv2san('W:W25..32:B1..8:H0:F1', false, ['27-23', '8-12', '28x19x10x3'], undefined, 0, true),
  '1. 6-10 25-21 2. 5x30'
);
assert.strictEqual(
  pv2san('B:WK29:B15:H0:F5', false, ['15-19'], undefined, 9, true),
  '5... 18-14'
);

// 5. End-to-end WASM test with compiled public/vendor/makhos/makhos_wasm.wasm
const wasmPath = path.resolve(__dirname, '../../../public/vendor/makhos/makhos_wasm.wasm');
const wasmBytes = fs.readFileSync(wasmPath);
const enc = new TextEncoder();
const dec = new TextDecoder();
let ex;
const inst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {
  env: {
    host_now_ms: () => performance.now(),
    host_should_abort: () => 0,
    host_on_progress: () => {}
  }
});
ex = inst.exports;

function wasmCall(obj) {
  const bytes = enc.encode(JSON.stringify(obj));
  const ptr = ex.wasm_alloc(bytes.length);
  new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
  const packed = ex.wasm_dispatch(ptr, bytes.length);
  ex.wasm_dealloc(ptr, bytes.length);
  const mask = BigInt(0xffffffff);
  const rPtr = Number(packed & mask);
  const rLen = Number((packed >> BigInt(32)) & mask);
  const out = dec.decode(new Uint8Array(ex.memory.buffer, rPtr, rLen));
  ex.wasm_dealloc(rPtr, rLen);
  return JSON.parse(out);
}

// Start position multi-PV=3
const startServerFen = 'W:W25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8:H0:F1';
const startMakhosFen = convert.serverFenToMakhosFen(startServerFen);
const startAnalysis = wasmCall({
  cmd: 'analyze',
  fen: startMakhosFen,
  max_depth: 6,
  max_nodes: 0,
  multipv: 3
});
assert.strictEqual(startAnalysis.ok, 'analysis');
assert.strictEqual(startAnalysis.lines.length, 3);
const startEval = convert.makhosAnalysisToClientEval({
  currentServerFen: startServerFen,
  maxDepth: 18,
  depth: startAnalysis.depth,
  nodes: startAnalysis.nodes,
  elapsedMs: 10,
  lines: startAnalysis.lines
});
assert.ok(startEval);
assert.strictEqual(startEval.fen, startServerFen);
assert.strictEqual(startEval.pvs.length, 3);
assert.strictEqual(typeof startEval.cp, 'number');
// First PV move in server UCI must map back cleanly to TCA notation from makhos-engine
assert.strictEqual(
  draughts.san2tca(startEval.pvs[0].moves[0]),
  startAnalysis.lines[0].pv_notations[0]
);

// Immediate forced win: Light King on TCA 4 (server 29) captures lone Dark Man on TCA 18 (server 15) -> 4x22 (server 29x11)
const mateServerFen = 'W:WK29:B15:H0:F10';
const mateAnalysis = wasmCall({
  cmd: 'analyze',
  fen: convert.serverFenToMakhosFen(mateServerFen),
  max_depth: 4,
  max_nodes: 0,
  multipv: 1
});
assert.strictEqual(mateAnalysis.ok, 'analysis');
const mateEval = convert.makhosAnalysisToClientEval({
  currentServerFen: mateServerFen,
  maxDepth: 18,
  depth: mateAnalysis.depth,
  nodes: mateAnalysis.nodes,
  elapsedMs: 1,
  lines: mateAnalysis.lines
});
assert.ok(mateEval);
assert.strictEqual(mateEval.win, 1);
assert.strictEqual(mateEval.cp, undefined);
assert.strictEqual(scan2uci(mateEval.pvs[0].moves[0]), '2911');
assert.strictEqual(pv2san(mateServerFen, false, mateEval.pvs[0].moves, mateEval.win, 18, true), '10. 4x22');

console.log('makhos ceval tests passed');
