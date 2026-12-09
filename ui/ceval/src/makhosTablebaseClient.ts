import {
  MakhosLegalMove,
  TbServiceResponse,
  ThaiTbData,
  hasCaptures,
  serviceResponseToData,
  thaiTablebaseSupported,
  thaiTablebaseUrl
} from './makhosTablebase';
import { serverFenToMakhosFen } from './makhosConvert';

export interface ThaiTablebaseClientOpts {
  /** Base URL of `makhos-tb-server`, e.g. `http://localhost:9671` (empty: tablebase disabled). */
  endpoint: string;
  /** makhos-wasm worker + module, only used to expand capture notation (`5x32`) into the full jump path. */
  workerUrl: string;
  wasmUrl: string;
}

export interface ThaiTablebaseClient {
  /** Resolves to unavailable data (not an error) for unsupported positions; rejects when the service is unreachable. */
  fetch(serverFen: string): Promise<ThaiTbData>;
  destroy(): void;
}

/**
 * Browser side of the Thai tablebase: `GET <endpoint>/api/tablebase?fen=` (browser -> service directly, CORS)
 * plus an on-demand makhos-wasm worker that lists the legal moves with their full capture paths, so a
 * tablebase capture row can be played on the board in one step. Results are cached by FEN.
 */
export function thaiTablebaseClient(opts: ThaiTablebaseClientOpts): ThaiTablebaseClient {
  const cache: { [fen: string]: Promise<ThaiTbData> } = {};
  let worker: Worker | null = null;
  let nextId = 1;
  const pending: { [id: number]: { resolve: (m: MakhosLegalMove[]) => void; reject: (e: Error) => void } } = {};

  function failAll(err: Error) {
    Object.keys(pending).forEach(k => {
      const p = pending[k as any];
      delete pending[k as any];
      p.reject(err);
    });
  }

  function ensureWorker(): Worker {
    if (worker) return worker;
    const w = new Worker(opts.workerUrl);
    w.onmessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || !data.resp) return;
      const entry = pending[data.id];
      if (!entry) return;
      delete pending[data.id];
      if (data.resp.ok === 'error') entry.reject(new Error(data.resp.message || 'Makhos WASM error'));
      else entry.resolve(data.resp.legal_moves || []);
    };
    w.onerror = (ev: ErrorEvent) => {
      failAll(new Error(ev.message || 'Makhos worker crashed'));
      if (worker === w) worker = null;
    };
    w.postMessage({ type: 'init', wasmUrl: opts.wasmUrl });
    worker = w;
    return w;
  }

  function legalMoves(serverFen: string): Promise<MakhosLegalMove[]> {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending[id] = { resolve, reject };
      try {
        ensureWorker().postMessage({ id, req: { cmd: 'inspect', fen: serverFenToMakhosFen(serverFen) } });
      } catch (e) {
        delete pending[id];
        reject(e);
      }
    });
  }

  async function load(serverFen: string): Promise<ThaiTbData> {
    if (!opts.endpoint) throw new Error('Thai tablebase endpoint not configured');
    if (!thaiTablebaseSupported(serverFen)) return serviceResponseToData(serverFen, { available: false, wdl: null, dtz: null, best_moves: [] });
    const res = await fetch(thaiTablebaseUrl(opts.endpoint, serverFen));
    if (!res.ok) throw new Error('Tablebase HTTP ' + res.status);
    const json: TbServiceResponse = await res.json();
    let legal: MakhosLegalMove[] | undefined;
    if (hasCaptures(json)) {
      try {
        legal = await legalMoves(serverFen);
      } catch (_) {
        legal = undefined; // falls back to origin+destination
      }
    }
    return serviceResponseToData(serverFen, json, legal);
  }

  return {
    fetch(serverFen: string): Promise<ThaiTbData> {
      const hit = cache[serverFen];
      if (hit) return hit;
      const p = load(serverFen);
      cache[serverFen] = p;
      // Do not cache transient failures.
      p.catch(() => {
        if (cache[serverFen] === p) delete cache[serverFen];
      });
      return p;
    },
    destroy() {
      if (worker) worker.terminate();
      worker = null;
      failAll(new Error('Tablebase client destroyed'));
    }
  };
}
