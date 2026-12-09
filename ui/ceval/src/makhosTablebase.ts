import { serverFenToMakhosFen } from './makhosConvert';

/**
 * Pure helpers for the Thai (Makhos) endgame tablebase service (`makhos-tb-server`,
 * `GET /api/tablebase?fen=<TCA FEN>`). No browser globals, so they are unit-testable in Node.
 *
 * Service JSON (all from the side to move's point of view, TCA 1-32 numbering):
 *   {"available": true, "wdl": "win", "dtz": 2, "best_moves": [{"notation": "1-15", "wdl": "win", "dtz": 2}, ...]}
 *   {"available": false, "wdl": null, "dtz": null, "best_moves": []}
 * `best_moves` lists every legal move, ranked best first; `wdl` of a move is the mover's result.
 */

export type TbWdl = 'win' | 'draw' | 'loss';

export interface TbServiceMove {
  notation: string;
  wdl: TbWdl;
  dtz: number;
}

export interface TbServiceResponse {
  available: boolean;
  wdl: TbWdl | null;
  dtz: number | null;
  best_moves: TbServiceMove[];
}

/** Subset of makhos-wasm `MoveDto` (from an `inspect` snapshot's `legal_moves`). */
export interface MakhosLegalMove {
  from: number;
  to: number;
  path: number[];
  captures: number[];
  notation: string;
  short_notation?: string;
  long_notation?: string;
}

/** Same shape as lichess' tablebase JSON consumed by the analysis explorer view. */
export interface ThaiTbMove {
  uci: string;
  san: string;
  /** Result for the side that moves *after* this move (-2: the mover wins, 0 draw, 2: the mover loses). */
  wdl: number;
  dtz: number;
}

export interface ThaiTbData {
  fen: string;
  available: boolean;
  /** Result for the side to move (2 win, 0 draw, -2 loss), null when unavailable. */
  wdl: number | null;
  dtz: number | null;
  moves: ThaiTbMove[];
}

/** Maximum men+kings the service covers in general (2-3 pieces). */
export const TB_MAX_PIECES = 3;
/** 4-piece endings are only covered when they are all kings (3K v 1K, 2K v 2K, 1K v 3K). */
export const TB_MAX_KING_ONLY_PIECES = 4;

export interface PieceCounts {
  white: number;
  black: number;
  kings: number;
  ghosts: number;
}

/** Count pieces of a lidraughts server FEN (`W:WK29,5:B12,G3:H0:F1`). */
export function countPieces(fen: string): PieceCounts {
  const out: PieceCounts = { white: 0, black: 0, kings: 0, ghosts: 0 };
  if (!fen) return out;
  const parts = fen.trim().split(':');
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i].trim();
    const side = part.slice(0, 1).toUpperCase();
    if (side !== 'W' && side !== 'B') continue;
    const rest = part.slice(1).trim();
    if (!rest) continue;
    for (const raw of rest.split(',')) {
      const tok = raw.trim();
      if (!tok) continue;
      const first = tok.slice(0, 1).toUpperCase();
      if (first === 'G' || first === 'P') {
        out.ghosts++;
        continue;
      }
      // `25..32` range shorthand (as accepted when parsing FENs)
      const range = /^K?(\d+)\.\.(\d+)$/i.exec(tok);
      const n = range ? Math.max(0, parseInt(range[2], 10) - parseInt(range[1], 10) + 1) : 1;
      if (side === 'W') out.white += n;
      else out.black += n;
      if (first === 'K') out.kings += n;
    }
  }
  return out;
}

/**
 * Whether the tablebase service can answer for this position: no capture in progress (ghosts),
 * both sides have pieces, and at most 3 pieces, or exactly 4 kings.
 */
export function thaiTablebaseSupported(fen: string): boolean {
  const c = countPieces(fen);
  if (c.ghosts > 0 || c.white === 0 || c.black === 0) return false;
  const total = c.white + c.black;
  if (total <= TB_MAX_PIECES) return true;
  return total === TB_MAX_KING_ONLY_PIECES && c.kings === total;
}

/** Request URL for a server-numbered FEN: converts to TCA and url-encodes. */
export function thaiTablebaseUrl(endpoint: string, serverFen: string): string {
  return endpoint.replace(/\/+$/, '') + '/api/tablebase?fen=' + encodeURIComponent(serverFenToMakhosFen(serverFen));
}

/** Mover result (service) -> explorer's lichess-style value for the *position after* the move. */
export function moverWdlToChildWdl(wdl: TbWdl): number {
  return wdl === 'win' ? -2 : (wdl === 'loss' ? 2 : 0);
}

/** Side to move result (service) -> explorer's lichess-style value for the position itself. */
export function stmWdl(wdl: TbWdl): number {
  return wdl === 'win' ? 2 : (wdl === 'loss' ? -2 : 0);
}

/** Two-digit zero padded server field number. */
function pad(n: number): string {
  return n < 10 ? '0' + n : '' + n;
}

/** Server UCI (concatenated zero-padded field numbers, full capture path) for a TCA path `[from, ..., to]`. */
export function tcaPathToServerUci(path: number[]): string {
  return path.map(sq => pad(33 - sq)).join('');
}

/** Parse TCA notation `8-11`, `5x14`, `5x14x23` into its squares. */
export function parseTcaNotation(notation: string): number[] {
  return notation.split(/[-x]/).map(s => parseInt(s, 10)).filter(n => !isNaN(n));
}

/**
 * Server UCI of a tablebase move.
 *
 * With `legal` (makhos-wasm legal moves) the full capture path is looked up by notation, which is what
 * the board needs to play a multi-jump capture in one go. Without it (or when not found) falls back to
 * origin + destination, which is exact for quiet moves and single-jump captures.
 */
export function tablebaseMoveUci(notation: string, legal?: MakhosLegalMove[]): string {
  const hit = legal && legal.find(m => m.notation === notation || m.long_notation === notation);
  if (hit) {
    const squares = hit.path && hit.path.length >= 2 ? hit.path : [hit.from, hit.to];
    return tcaPathToServerUci(squares);
  }
  const sq = parseTcaNotation(notation);
  return tcaPathToServerUci([sq[0], sq[sq.length - 1]]);
}

/** Convert a service response (plus optional legal moves for full capture paths) into explorer data. */
export function serviceResponseToData(fen: string, res: TbServiceResponse, legal?: MakhosLegalMove[]): ThaiTbData {
  if (!res || !res.available || !res.wdl) {
    return { fen, available: false, wdl: null, dtz: null, moves: [] };
  }
  return {
    fen,
    available: true,
    wdl: stmWdl(res.wdl),
    dtz: res.dtz === null || res.dtz === undefined ? null : res.dtz,
    moves: (res.best_moves || []).map(m => ({
      uci: tablebaseMoveUci(m.notation, legal),
      san: m.notation,
      wdl: moverWdlToChildWdl(m.wdl),
      dtz: m.wdl === 'draw' ? 0 : m.dtz
    }))
  };
}

/** True when any tablebase move is a capture (so its full path may need resolving). */
export function hasCaptures(res: TbServiceResponse): boolean {
  return !!res && !!res.best_moves && res.best_moves.some(m => m.notation.indexOf('x') !== -1);
}
