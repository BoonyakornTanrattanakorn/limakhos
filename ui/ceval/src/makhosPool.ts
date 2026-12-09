import { CevalPool, Work } from './types';
import {
  MakhosAnalysisLine,
  fenHashCacheKey,
  kingOnlyPliesFromFen,
  makhosAnalysisToClientEval,
  serverFenToMakhosFen
} from './makhosConvert';

export interface MakhosPoolOpts {
  workerUrl: string;
  wasmUrl: string;
  onCrash: (err: any) => void;
}

interface PendingCall {
  resolve: (resp: any) => void;
  reject: (err: Error) => void;
  onProgress?: (progress: { depth: number; nodes: number; lines?: MakhosAnalysisLine[] }) => void;
}

interface WorkerSlot {
  worker: Worker;
  pending: Map<number, PendingCall>;
  abortView: Int32Array | null;
  drainResolvers: Array<() => void>;
}

interface LastSearchMeta {
  slot: WorkerSlot;
  fen: string;
  historyKey: string;
  multiPv: number;
}

const MAX_SUPPORTED_DEPTH = 48;

function getSharedMemoryApis(): { SharedArrayBufferCtor: any; AtomicsObj: any } | null {
  const g = typeof window !== 'undefined' ? (window as any) : undefined;
  if (!g || g.crossOriginIsolated !== true) return null;
  if (typeof g.SharedArrayBuffer !== 'function' || !g.Atomics) return null;
  return { SharedArrayBufferCtor: g.SharedArrayBuffer, AtomicsObj: g.Atomics };
}

export default class MakhosPool implements CevalPool {
  private slot: WorkerSlot | null = null;
  private compiledModule: WebAssembly.Module | null = null;
  private loadPromise: Promise<WebAssembly.Module> | null = null;
  private hashCache: Map<string, string> = new Map();
  private lastSearch: LastSearchMeta | null = null;
  private currentRunId = 0;
  private nextReqId = 1;
  private computing = false;
  private destroyed = false;

  constructor(private opts: MakhosPoolOpts) {}

  private ensureLoaded(): Promise<WebAssembly.Module> {
    if (this.compiledModule) return Promise.resolve(this.compiledModule);
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      try {
        const res = await fetch(this.opts.wasmUrl);
        if (!res.ok) {
          throw new Error(`Failed to fetch Makhos WASM (${res.status} ${res.statusText || 'error'})`);
        }
        let mod: WebAssembly.Module;
        const ct = res.headers && res.headers.get('content-type') || '';
        if (typeof WebAssembly.compileStreaming === 'function' && ct.indexOf('application/wasm') !== -1) {
          mod = await WebAssembly.compileStreaming(res);
        } else {
          const bytes = await res.arrayBuffer();
          mod = await WebAssembly.compile(bytes);
        }
        if (this.destroyed) throw new Error('Makhos engine destroyed');
        this.compiledModule = mod;
        return mod;
      } catch (err) {
        this.loadPromise = null;
        this.opts.onCrash(err);
        throw err;
      }
    })();

    return this.loadPromise;
  }

  private flushDrain(slot: WorkerSlot): void {
    if (slot.pending.size > 0) return;
    if (slot.drainResolvers.length > 0) {
      const resolvers = slot.drainResolvers.splice(0);
      for (const resolve of resolvers) resolve();
    }
  }

  private terminateSlot(): void {
    if (!this.slot) return;
    const old = this.slot;
    this.slot = null;
    if (this.lastSearch && this.lastSearch.slot === old) {
      this.lastSearch = null;
    }
    old.worker.terminate();
    const err = new Error('Analysis cancelled');
    old.pending.forEach(p => p.reject(err));
    old.pending.clear();
    this.flushDrain(old);
  }

  private createSlot(): WorkerSlot {
    const worker = new Worker(this.opts.workerUrl);
    const pending = new Map<number, PendingCall>();
    const sharedApis = getSharedMemoryApis();
    let abortBuffer: any;
    let abortView: Int32Array | null = null;
    if (sharedApis) {
      abortBuffer = new sharedApis.SharedArrayBufferCtor(4);
      abortView = new Int32Array(abortBuffer);
    }

    const slot: WorkerSlot = {
      worker,
      pending,
      abortView,
      drainResolvers: []
    };

    try {
      worker.postMessage({
        type: 'init',
        module: this.compiledModule || undefined,
        wasmUrl: this.opts.wasmUrl,
        abortBuffer
      });
    } catch (_) {
      worker.postMessage({
        type: 'init',
        wasmUrl: this.opts.wasmUrl,
        abortBuffer
      });
    }

    worker.onmessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data) return;
      const entry = pending.get(data.id);
      if (!entry) return;
      if (data.progress) {
        if (entry.onProgress) entry.onProgress(data.progress);
        return;
      }
      if (!data.resp) return;
      pending.delete(data.id);
      this.flushDrain(slot);
      if (data.resp.ok === 'error') {
        entry.reject(new Error(data.resp.message || 'Makhos WASM error'));
      } else {
        entry.resolve(data.resp);
      }
    };

    worker.onerror = (ev: ErrorEvent) => {
      const err = new Error(ev.message || 'Makhos worker crashed');
      pending.forEach(p => p.reject(err));
      pending.clear();
      this.flushDrain(slot);
      if (this.slot === slot) this.slot = null;
      if (this.lastSearch && this.lastSearch.slot === slot) this.lastSearch = null;
      this.opts.onCrash(err);
    };

    return slot;
  }

  private async ensureIdleSlot(): Promise<WorkerSlot> {
    if (!this.slot) {
      this.slot = this.createSlot();
      return this.slot;
    }
    const slot = this.slot;
    if (slot.pending.size === 0) return slot;

    if (slot.abortView) {
      const sharedApis = getSharedMemoryApis();
      if (sharedApis) sharedApis.AtomicsObj.store(slot.abortView, 0, 1);
      await new Promise<void>(resolve => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 150);
        slot.drainResolvers.push(finish);
      });
      if (slot.pending.size === 0 && this.slot === slot) return slot;
    }

    this.terminateSlot();
    this.slot = this.createSlot();
    return this.slot;
  }

  private callOnSlot(
    slot: WorkerSlot,
    req: any,
    onProgress?: (progress: { depth: number; nodes: number; lines?: MakhosAnalysisLine[] }) => void
  ): Promise<any> {
    const id = this.nextReqId++;
    if (slot.abortView) {
      const sharedApis = getSharedMemoryApis();
      if (sharedApis) sharedApis.AtomicsObj.store(slot.abortView, 0, 0);
    }
    return new Promise((resolve, reject) => {
      slot.pending.set(id, { resolve, reject, onProgress });
      slot.worker.postMessage({ id, req });
    });
  }

  private async resolveHistoryHashes(
    slot: WorkerSlot,
    makhosFen: string,
    historyServerFens: string[] | undefined,
    runId: number
  ): Promise<string[]> {
    if (!historyServerFens || historyServerFens.length <= 1) return [];
    const plies = kingOnlyPliesFromFen(makhosFen);
    if (plies < 2 && historyServerFens.length <= 2) return [];

    const hashes: string[] = [];
    for (const sFen of historyServerFens) {
      if (this.currentRunId !== runId || this.destroyed) return [];
      const mf = serverFenToMakhosFen(sFen);
      const key = fenHashCacheKey(mf);
      let hash = this.hashCache.get(key);
      if (!hash) {
        const snap = await this.callOnSlot(slot, { cmd: 'inspect', fen: mf });
        if (this.currentRunId !== runId || this.destroyed) return [];
        hash = snap.hash as string;
        this.hashCache.set(key, hash);
      }
      hashes.push(hash);
    }
    return hashes;
  }

  start(work: Work): void {
    if (this.destroyed) return;
    const runId = ++this.currentRunId;
    this.computing = true;

    this.runWork(work, runId).catch(err => {
      if (this.currentRunId === runId) {
        this.computing = false;
        if (!this.destroyed && err && err.message !== 'Analysis cancelled') {
          this.opts.onCrash(err);
        }
      }
    });
  }

  private async runWork(work: Work, runId: number): Promise<void> {
    await this.ensureLoaded();
    if (this.currentRunId !== runId || this.destroyed) return;

    const slot = await this.ensureIdleSlot();
    if (this.currentRunId !== runId || this.destroyed) return;

    const makhosFen = serverFenToMakhosFen(work.currentFen);
    const historyHashes = await this.resolveHistoryHashes(slot, makhosFen, work.historyFens, runId);
    if (this.currentRunId !== runId || this.destroyed) return;

    const historyKey = historyHashes.join(',');
    const resume = !!(
      this.lastSearch &&
      this.lastSearch.slot === slot &&
      this.lastSearch.fen === makhosFen &&
      this.lastSearch.historyKey === historyKey &&
      this.lastSearch.multiPv === work.multiPv
    );

    const maxDepth = Math.max(1, Math.min(MAX_SUPPORTED_DEPTH, Math.round(work.maxDepth)));
    const startedAt = performance.now();
    let latestLines: MakhosAnalysisLine[] = [];

    const resp = await this.callOnSlot(
      slot,
      {
        cmd: 'analyze',
        fen: makhosFen,
        max_depth: maxDepth,
        max_nodes: 0,
        multipv: Math.max(1, work.multiPv || 1),
        history_hashes: historyHashes,
        resume
      },
      progress => {
        if (this.currentRunId !== runId || this.destroyed) return;
        if (progress.lines !== undefined) {
          latestLines = progress.lines;
        }
        if (progress.depth >= 1 && latestLines.length > 0) {
          const ev = makhosAnalysisToClientEval({
            currentServerFen: work.currentFen,
            maxDepth: work.maxDepth,
            depth: progress.depth,
            nodes: progress.nodes,
            elapsedMs: performance.now() - startedAt,
            lines: latestLines
          });
          if (ev) work.emit(ev);
        }
      }
    );

    if (this.currentRunId !== runId || this.destroyed) return;
    this.computing = false;

    const finalEv = makhosAnalysisToClientEval({
      currentServerFen: work.currentFen,
      maxDepth: work.maxDepth,
      depth: resp.depth,
      nodes: resp.nodes,
      elapsedMs: performance.now() - startedAt,
      lines: resp.lines || []
    });

    this.lastSearch = {
      slot,
      fen: makhosFen,
      historyKey,
      multiPv: work.multiPv
    };

    if (finalEv) {
      work.emit(finalEv);
    }
  }

  stop = (): void => {
    this.currentRunId += 1;
    this.computing = false;
    if (!this.slot || this.slot.pending.size === 0) {
      return;
    }
    const slot = this.slot;
    if (slot.abortView) {
      const sharedApis = getSharedMemoryApis();
      if (sharedApis) sharedApis.AtomicsObj.store(slot.abortView, 0, 1);
      return;
    }
    this.terminateSlot();
  };

  destroy = (): void => {
    this.destroyed = true;
    this.currentRunId += 1;
    this.computing = false;
    this.terminateSlot();
    this.compiledModule = null;
    this.loadPromise = null;
    this.hashCache.clear();
  };

  isComputing = (): boolean => this.computing;

  engineName = (): string => 'Makhos Engine WASM';
}
