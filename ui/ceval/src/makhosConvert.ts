export interface MakhosCoreMove {
  from: number;
  to: number;
  path: number[];
  captures: number[];
  promotes: boolean;
}

export interface MakhosAnalysisLine {
  multipv: number;
  score_cp: number;
  score_light_cp: number;
  mate_in: number | null;
  best_move: MakhosCoreMove;
  pv: MakhosCoreMove[];
  pv_notations: string[];
}

export interface MakhosAnalysisParams {
  currentServerFen: string;
  maxDepth: number;
  depth: number;
  nodes: number;
  elapsedMs: number;
  lines: MakhosAnalysisLine[];
}

const TCA_FIELDS = 32;

function mirrorTca(sq: number): number {
  return sq >= 1 && sq <= TCA_FIELDS ? TCA_FIELDS + 1 - sq : sq;
}

/**
 * Convert a lidraughts server FEN (Pos64 field numbers 1..32, optional G/P ghosts, :H<n>, :F<n>)
 * into a makhos-core FEN (TCA 1..32 numbers, optional :H<n>, no ghosts, no :F<n>).
 */
export function serverFenToMakhosFen(fen: string): string {
  if (!fen) return fen;
  const parts = fen.trim().split(':');
  if (parts.length < 3) return fen;

  const side = parts[0].trim().toUpperCase();
  const out: string[] = [side === 'B' ? 'B' : 'W'];

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i].trim();
    if (!part) continue;
    const prefix = part.slice(0, 1).toUpperCase();
    if (prefix === 'W' || prefix === 'B') {
      const rest = part.slice(1).trim();
      if (!rest) {
        out.push(prefix);
        continue;
      }
      const mapped: Array<{ role: string; sq: number }> = [];
      for (const rawTok of rest.split(',')) {
        const tok = rawTok.trim();
        if (!tok) continue;
        const first = tok.slice(0, 1).toUpperCase();
        // Thai removes captured pieces immediately; strip any mid-capture ghost tokens.
        if (first === 'G' || first === 'P') continue;
        const isKing = first === 'K';
        const num = parseInt(isKing ? tok.slice(1) : tok, 10);
        if (isNaN(num)) continue;
        mapped.push({ role: isKing ? 'K' : '', sq: mirrorTca(num) });
      }
      mapped.sort((a, b) => a.sq - b.sq);
      out.push(prefix + mapped.map(p => p.role + p.sq.toString()).join(','));
    } else if (prefix === 'H') {
      const plies = parseInt(part.slice(1).trim(), 10);
      if (!isNaN(plies) && plies >= 0) {
        out.push('H' + plies.toString());
      }
    }
    // Strip :F<n> and any non-makhos sections (makhos-core rejects unknown prefixes like F).
  }

  return out.join(':');
}

/** Extract :H<n> king-only half-move clock from a FEN (defaults to 0). */
export function kingOnlyPliesFromFen(fen: string): number {
  if (!fen) return 0;
  for (const part of fen.split(':')) {
    const trimmed = part.trim();
    if (trimmed.length > 1 && trimmed.slice(0, 1).toUpperCase() === 'H') {
      const n = parseInt(trimmed.slice(1), 10);
      if (!isNaN(n) && n >= 0) return n;
    }
  }
  return 0;
}

/** Position+turn key (without :H<n>/:F<n>) for caching makhos-core Zobrist hashes. */
export function fenHashCacheKey(makhosFen: string): string {
  return makhosFen
    .split(':')
    .filter(p => {
      const ch = p.trim().slice(0, 1).toUpperCase();
      return ch !== 'H' && ch !== 'F';
    })
    .join(':');
}

/**
 * Convert a makhos-core Move (TCA squares 1..32) to lidraughts' internal Scan-style
 * server-numbered move token (e.g. `27-23`, `15x24`, `28x19x10x3`), so `scan2uci`,
 * board arrows, evalCache, and click-to-play work without modifying callers.
 */
export function tcaMoveToServerScan(mv: Pick<MakhosCoreMove, 'from' | 'to' | 'path' | 'captures'>): string {
  const squares = mv.path && mv.path.length >= 2 ? mv.path : [mv.from, mv.to];
  const sep = mv.captures && mv.captures.length > 0 ? 'x' : '-';
  return squares.map(sq => mirrorTca(sq).toString()).join(sep);
}

/**
 * Map one makhos-engine AnalysisLine into ceval's White-POV `Tree.PvData`.
 *
 * Score mapping:
 * - makhos-engine `MAN_VALUE = 100` centipawns, matching Scan's `score * 100` centi-piece scale.
 * - `score_light_cp` is already in Light's (White's) perspective (`+` Light, `-` Dark).
 * - `mate_in` is in the side-to-move's perspective (`+N` mover wins, `-N` mover loses),
 *   so we negate it when Dark (`B`) is to move to obtain ceval's White-POV `win`.
 */
export function makhosLineToPvData(line: MakhosAnalysisLine, sideToMove: 'W' | 'B'): Tree.PvData {
  const moves = line.pv.map(tcaMoveToServerScan);
  let win: number | undefined = undefined;
  if (line.mate_in !== null && line.mate_in !== undefined && line.mate_in !== 0) {
    win = sideToMove === 'W' ? line.mate_in : -line.mate_in;
  }
  return win !== undefined ? { moves, win } : { moves, cp: line.score_light_cp };
}

/**
 * Convert a makhos-engine analysis snapshot/result into `Tree.ClientEval`.
 * Returns `null` when `lines` is empty (e.g., terminal position with 0 legal moves)
 * so downstream consumers that index `pvs[0]` never receive an empty PV array.
 */
export function makhosAnalysisToClientEval(params: MakhosAnalysisParams): Tree.ClientEval | null {
  if (!params.lines || params.lines.length === 0) return null;
  const sideToMove: 'W' | 'B' = params.currentServerFen.trim().slice(0, 1).toUpperCase() === 'B' ? 'B' : 'W';
  const pvs = params.lines.map(line => makhosLineToPvData(line, sideToMove));
  const best = pvs[0];
  const millis = Math.max(0, Math.round(params.elapsedMs));
  const knps = params.elapsedMs > 0 ? params.nodes / params.elapsedMs : 0;

  const ev: Tree.ClientEval = {
    fen: params.currentServerFen,
    maxDepth: params.maxDepth,
    depth: params.depth,
    knps,
    nodes: params.nodes,
    millis,
    pvs
  };
  if (best.win !== undefined) ev.win = best.win;
  else if (best.cp !== undefined) ev.cp = best.cp;
  return ev;
}
