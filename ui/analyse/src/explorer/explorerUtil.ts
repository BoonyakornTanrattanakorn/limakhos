import { TablebaseMoveStats } from './interfaces';

// Draughts FENs have no spaces (`W:W25,26:B1,2`): the side to move is the first character.
export function colorOf(fen: Fen): Color {
  return fen.trim().slice(0, 1).toUpperCase() === 'B' ? 'black' : 'white';
}

/**
 * Winner implied by a tablebase move. `move.wdl` follows the lichess convention: it is the result for the
 * side that is to move *after* the move (-2: that side loses, i.e. the mover wins).
 */
export function winnerOf(fen: Fen, move: TablebaseMoveStats): Color | undefined {
  const stm = colorOf(fen);
  if (move.wdl === null || move.wdl === 0) return undefined;
  const moverWins = move.wdl < 0;
  if (stm === 'white') return moverWins ? 'white' : 'black';
  return moverWins ? 'black' : 'white';
}
