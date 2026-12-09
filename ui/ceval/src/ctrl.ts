import { CevalCtrl, CevalOpts, CevalPool, Work, Step, Hovering, Started } from './types';
import { parseVariant } from './scanProtocol';

import Pool from './pool';
import MakhosPool from './makhosPool';
import { prop } from 'common';
import { storedProp, StoredProp } from 'common/storage';
import throttle from 'common/throttle';
import { povChances } from './winningChances';

const li = window.lidraughts;

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const half = Math.floor(values.length / 2);
  return values.length % 2 ? values[half] : (values[half - 1] + values[half]) / 2.0;
}

export default function(opts: CevalOpts): CevalCtrl {

  const storageKey = function(k: string): string {
    return opts.storageKeyPrefix ? opts.storageKeyPrefix + '.' + k : k;
  };

  const isThai = opts.variant.key === 'thai';
  const pnaclSupported: boolean = false; // Disabled until stability issues are resolved !opts.failsafe && 'application/x-pnacl' in navigator.mimeTypes;
  const wasmSupported = typeof WebAssembly === 'object' && WebAssembly.validate(Uint8Array.of(0x0, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00));
  const minDepth = 6;
  const maxDepth = opts.variant.key === 'antidraughts'
    ? storedProp<number>(storageKey('ceval.max-depth-ant'), 5)
    : isThai
      ? storedProp<number>(storageKey('ceval.max-depth-thai'), 18)
      : storedProp<number>(storageKey('ceval.max-depth'), 16);
  const multiPv: StoredProp<number> = isThai
    ? storedProp<number>(storageKey('ceval.multipv'), opts.multiPvDefault || 3)
    : (prop('1') as any);
  const threads = storedProp(storageKey('ceval.threads'), Math.ceil((navigator.hardwareConcurrency || 1) / 2));
  const hashSize = storedProp(storageKey('ceval.hash-size'), 128);
  const infinite = storedProp('ceval.infinite', false);
  let curEval: Tree.ClientEval | undefined = undefined;
  const enableStorage = li.storage.makeBoolean(storageKey('client-eval-enabled'));
  const allowed = prop(opts.variant.key !== 'russian' && opts.variant.key !== 'brazilian' && (!isThai || wasmSupported));
  const enabled = prop(opts.possible && allowed() && enableStorage.get() && !document.hidden);
  let started: Started | false = false;
  let lastStarted: Started | false = false; // last started object (for going deeper even if stopped)
  const hovering = prop<Hovering | null>(null);
  const isDeeper = prop(false);

  const pool: CevalPool = isThai
    ? new MakhosPool({
        workerUrl: li.assetUrl('vendor/makhos/makhos-worker.js', { sameDomain: true }),
        wasmUrl: li.assetUrl('vendor/makhos/makhos_wasm.wasm', { sameDomain: true }),
        onCrash: opts.onCrash
      })
    : (() => {
        const scanVariant = parseVariant(opts.variant.key);
        const scanPath = 'vendor/scan/scan';
        return new Pool({
          asmjs: li.assetUrl(scanPath + '_' + scanVariant + '.js', {sameDomain: true}),
          pnacl: pnaclSupported && li.assetUrl(scanPath + '.nmf'),
          wasm: wasmSupported && li.assetUrl(scanPath + '_' + scanVariant + '.wasm.js', {sameDomain: true}),
          onCrash: opts.onCrash
        }, {
          minDepth,
          variant: opts.variant.key,
          threads: pnaclSupported && threads,
          hashSize: pnaclSupported && hashSize
        });
      })();

  // adjusts maxDepth based on nodes per second
  const npsRecorder = (function() {
    const valuesNormal: number[] = [];
    const valuesAnti: number[] = [];
    const valuesThai: number[] = [];
    const applies = function(ev: Tree.ClientEval, minDepth: number) {
      return ev.knps && ev.depth >= minDepth &&
        typeof ev.cp !== 'undefined' && Math.abs(ev.cp) < 500 &&
        (ev.fen.split(',').length - 1) >= 10;
    }
    return function (ev: Tree.ClientEval, v: VariantKey) {
      if (!applies(ev, v === 'antidraughts' ? 3 : 12)) return;
      const values = v === 'antidraughts' ? valuesAnti : (v === 'thai' ? valuesThai : valuesNormal);
      values.push(ev.knps);
      if (values.length > 9) {
        const knps = median(values) || 0
        let depth: number
        if (v === 'antidraughts') {
          depth = 5
          if (knps > 500) depth = 6;
          if (knps > 1000) depth = 7;
          if (knps > 2000) depth = 8;
          if (knps > 3000) depth = 9;
          if (knps > 5000) depth = 10;
          if (knps > 8000) depth = 11;
          if (knps > 11000) depth = 12;
        } else if (v === 'thai') {
          depth = 18;
          if (knps > 1000) depth = 19;
          if (knps > 2000) depth = 20;
          if (knps > 4000) depth = 21;
          if (knps > 8000) depth = 22;
        } else {
          depth = 16
          if (knps > 150) depth = 17;
          if (knps > 250) depth = 18;
          if (knps > 500) depth = 19;
          if (knps > 1000) depth = 20;
          if (knps > 2000) depth = 21;
          if (knps > 3000) depth = 22;
          if (knps > 5000) depth = 23;
          if (knps > 8000) depth = 24;
          if (knps > 11000) depth = 25;
        }
        maxDepth(depth);
        if (values.length > 40) values.shift();
      }
    };
  })();

  let lastEmitFen: string | null = null;

  const onEmit = throttle(200, (ev: Tree.ClientEval, work: Work) => {
    sortPvsInPlace(ev.pvs, (work.ply % 2 === (work.threatMode ? 1 : 0)) ? 'white' : 'black');
    npsRecorder(ev, opts.variant.key);
    curEval = ev;
    opts.emit(ev, work);
    if (ev.fen !== lastEmitFen) {
      lastEmitFen = ev.fen;
      li.storage.set('ceval.fen', ev.fen);
    }
  });

  const infiniteMaxDepth = isThai ? 48 : 99;
  const effectiveMaxDepth = (forceMaxDepth = false) => (forceMaxDepth || isDeeper() || infinite()) ? infiniteMaxDepth : parseInt(maxDepth());

  const sortPvsInPlace = (pvs: Tree.PvData[], color: Color) =>
    pvs.sort(function(a, b) {
      return povChances(color, b) - povChances(color, a);
    });

  const start = (path: Tree.Path, steps: Step[], threatMode: boolean, forceMaxDepth: boolean, deeper: boolean) => {

    if (!enabled() || !opts.possible) return;

    isDeeper(deeper);
    const maxDepth = effectiveMaxDepth(forceMaxDepth);

    const step = steps[steps.length - 1];
    const existing = threatMode ? step.threat : step.ceval;
    if (existing && existing.depth >= maxDepth) return;

    const work: Work = {
      initialFen: steps[0].fen,
      moves: [],
      currentFen: step.fen,
      path,
      ply: step.ply,
      maxDepth,
      multiPv: isThai ? (forceMaxDepth ? 1 : parseInt(multiPv())) : 1,
      threatMode,
      emit(ev: Tree.ClientEval) {
        if (enabled()) onEmit(ev, work);
      }
    };

    if (threatMode) {
      const c = step.ply % 2 === 1 ? 'W' : 'B';
      const fen = c + step.fen.slice(1);
      work.currentFen = fen;
      work.initialFen = fen;
    } else {
      // send fen after last capture and the following moves
      let historyStart = 0;
      for (let i = 1; i < steps.length; i++) {
        let s = steps[i];
        if (s.san!.includes('x')) {
          work.moves = [];
          work.initialFen = s.fen;
          historyStart = i;
        } else work.moves.push(s.uci!);
      }
      if (isThai) {
        work.historyFens = steps.slice(historyStart).map(s => s.fen);
      }
    }

    curEval = undefined
    pool.start(work);

    started = {
      path,
      steps,
      threatMode
    };
  };

  function goDeeper() {
    const s = started || lastStarted;
    if (s) {
      stop();
      start(s.path, s.steps, s.threatMode, false, true);
    }
  };

  function stop() {
    if (!enabled() || !started) return;
    pool.stop();
    lastStarted = started;
    started = false;
  };

  // ask other tabs if a game is in progress
  if (enabled()) {
    li.storage.set('ceval.fen', 'start:' + Math.random());
    li.storage.make('round.ongoing').listen(_ => {
      enabled(false);
      opts.redraw();
    });
  }

  const curDepth = () => curEval ? curEval.depth : 0
  const isComputing = () => !!started && pool.isComputing()

  return {
    pnaclSupported,
    wasmSupported,
    start,
    stop,
    allowed,
    possible: opts.possible,
    enabled,
    multiPv,
    threads,
    hashSize,
    infinite,
    hovering,
    setHovering(fen: Fen, uci?: Uci) {
      hovering(uci ? {
        fen,
        uci
      } : null);
      opts.setAutoShapes();
    },
    toggle() {
      if (!opts.possible || !allowed()) return;
      stop();
      enabled(!enabled());
      if (document.visibilityState !== 'hidden')
        enableStorage.set(enabled());
    },
    curDepth,
    effectiveMaxDepth,
    variant: opts.variant,
    isDeeper,
    goDeeper,
    canGoDeeper: () => curDepth() < infiniteMaxDepth && !isDeeper() && !isComputing(),
    isComputing,
    engineName: pool.engineName,
    destroy: pool.destroy,
    redraw: opts.redraw
  };
};
