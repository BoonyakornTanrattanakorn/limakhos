package draughts
package variant

import scala.annotation.tailrec
import scala.collection.breakOut
import scala.collection.mutable.ArrayBuffer

/**
 * Thai draughts (Makhos 8), Thailand Chess Association 2025 rules.
 * The authoritative implementation is makhos-core (Rust); the JSON fixtures in
 * src/test/resources/thai are generated from it and checked by ThaiFixturesTest.
 *
 * Differences from Russian draughts:
 * - 8 men per side on the two nearest ranks, White ("Light") moves first.
 * - Men capture forward only.
 * - A king captures along a diagonal and lands on the square directly behind the captured piece
 *   (not on any empty square beyond); it may fly on to the next capture from there.
 * - Captured pieces are removed immediately, so a later jump of the same move may cross a square
 *   that was emptied earlier in the move (no "Turkish strike" rule).
 * - A man that lands on the promotion rank by capturing is crowned and the move ends there.
 * - Capture is mandatory but there is no majority rule: any complete capture route may be chosen.
 *   Complete means the route cannot be continued.
 * - Automatic draws: the same position (pieces and side to move) three times, and 16 full moves
 *   (32 plies) without a capture or a man move. No draw offers, no insufficient-material draws.
 *
 * Squares use the server field numbers (Pos64). TCA numbers are mapped in [[ThaiNumbering]].
 */
case object Thai extends Variant(
  id = 13,
  gameType = 27,
  key = "thai",
  name = "Thai",
  shortName = "Thai",
  title = "Makhos 8 (TCA 2025): men capture forward only, flying kings land directly behind the captured piece, promotion ends a capture.",
  standardInitialPosition = false,
  boardSize = Board.D64
) {

  /** Plies without capture or man move after which the game is drawn (16 full moves). */
  val maxPliesWithoutProgress = 32

  val pieces: Map[Pos, Piece] =
    (for (y <- Seq(1, 2, 7, 8); x <- 1 to 4) yield {
      boardSize.pos.posAt(x, y) map { pos =>
        (pos: Pos) -> (if (y <= 2) Black.man else White.man)
      }
    }).flatten.toMap

  // TCA: Light on 1-8 and Dark on 25-32, which are server fields 32..25 and 8..1 (see ThaiNumbering)
  val initialFen = "W:W25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8:H0:F1"
  val startingPosition = StartingPosition("---", initialFen, "", "Initial position".some)

  def captureDirs = Standard.captureDirs
  def moveDirsColor = Standard.moveDirsColor
  def moveDirsAll = Standard.moveDirsAll

  /**
   * Step by step play (what the websocket round flow uses): while a capture is in progress (ghost pieces on the
   * board) only the piece that just jumped may move on. The step's Move lists the whole route (newest landing first),
   * so the first landing, `capture.last`, is where the piece stands. The same holds for a last move read back from
   * storage (the stored string lists all landings, which `Uci.Move.apply` reverses into the same list).
   */
  private def capturingPiece(situation: Situation): Option[Pos] =
    if (situation.ghosts == 0) None
    else situation.board.history.lastMove collect {
      case m: format.Uci.Move => m.capture.flatMap(_.lastOption) getOrElse m.dest
    }

  override def validMovesFrom(situation: Situation, pos: Pos, finalSquare: Boolean = false): List[Move] =
    if (capturingPiece(situation).exists(_ != pos)) Nil
    else super.validMovesFrom(situation, pos, finalSquare)

  /** Capture is mandatory, any complete capture route may be chosen (no majority rule). */
  override def validMoves(situation: Situation, finalSquare: Boolean = false): Map[Pos, List[Move]] = {
    val capturing = capturingPiece(situation)
    val captures: Map[Pos, List[Move]] = situation.actors.collect {
      case actor if capturing.forall(_ == actor.pos) && actor.getCaptures(finalSquare).nonEmpty =>
        actor.pos -> actor.getCaptures(finalSquare)
    }(breakOut)

    if (captures.nonEmpty) captures
    else situation.actors.collect {
      case actor if actor.noncaptures.nonEmpty =>
        actor.pos -> actor.noncaptures
    }(breakOut)
  }

  override def shortRangeCaptures(actor: Actor, finalSquare: Boolean): List[Move] =
    capturesOf(actor, finalSquare)

  override def longRangeCaptures(actor: Actor, finalSquare: Boolean): List[Move] =
    capturesOf(actor, finalSquare)

  // A complete capture route. Both lists are newest first, like Actor.move expects.
  private case class Route(landings: List[PosMotion], taken: List[PosMotion], promotes: Boolean)

  /**
   * Enumerates every complete capture route of one piece.
   * Ghost pieces (captured earlier in a step by step move) count as empty squares, because Thai
   * removes captured pieces immediately.
   */
  private def routes(actor: Actor): List[Route] = {
    val color = actor.color
    val isMan = actor.piece.role == Man
    val dirs = if (isMan) moveDirsColor(color) else captureDirs
    val start = actor.pos
    val live: Map[Pos, Piece] = actor.board.pieces.filter { case (pos, piece) => !piece.isGhost && pos != start }
    val found = new ArrayBuffer[Route]

    def isEmpty(pos: PosMotion, taken: List[PosMotion]) = !live.contains(pos) || taken.contains(pos)
    def isOpponent(pos: PosMotion, taken: List[PosMotion]) =
      !taken.contains(pos) && live.get(pos).exists(_ isNot color)

    def walk(cur: PosMotion, landings: List[PosMotion], taken: List[PosMotion]): Unit = {
      var extended = false
      def jump(captured: PosMotion, landing: PosMotion): Unit = {
        extended = true
        val newLandings = landing :: landings
        val newTaken = captured :: taken
        if (isMan && promotablePos(landing, color)) found += Route(newLandings, newTaken, true)
        else walk(landing, newLandings, newTaken)
      }
      dirs foreach { dir =>
        if (isMan) {
          dir._2(cur) foreach { next =>
            if (isOpponent(next, taken)) dir._2(next) foreach { landing =>
              if (isEmpty(landing, taken)) jump(next, landing)
            }
          }
        } else {
          @tailrec def scan(from: PosMotion): Unit = dir._2(from) match {
            case Some(next) =>
              if (isEmpty(next, taken)) scan(next)
              else if (isOpponent(next, taken)) dir._2(next) foreach { landing =>
                if (isEmpty(landing, taken)) jump(next, landing)
              }
            case None =>
          }
          scan(cur)
        }
      }
      if (!extended && taken.nonEmpty) found += Route(landings, taken, false)
    }

    walk(start, Nil, Nil)
    found.toList
  }

  private def capturesOf(actor: Actor, finalSquare: Boolean): List[Move] = {
    val board = actor.board
    val color = actor.color
    routes(actor) map { route =>
      val promotion: Option[PromotableRole] = if (route.promotes) Some(King) else None
      if (finalSquare) {
        val landing = route.landings.head
        val piece = promotion.fold(actor.piece)(color - _)
        val after = board.withoutGhosts.withPieces(board.withoutGhosts.pieces - actor.pos -- route.taken + (landing -> piece))
        actor.move(landing, after, route.landings, route.taken, promotion)
      } else {
        // step by step: only the first jump is made on the board, the captured piece stays behind as a ghost
        val first = route.landings.last
        val firstTaken = route.taken.last
        val firstPromotes = route.promotes && route.landings.size == 1
        val piece = if (firstPromotes) color.king else actor.piece
        val ghost = board.pieces.get(firstTaken).map(p => Piece(p.color, p.ghostRole))
        val after = board.withPieces(
          ghost.fold(board.pieces - actor.pos)(g => board.pieces.updated(firstTaken, g) - actor.pos) + (first -> piece)
        )
        actor.move(first, after, route.landings, route.taken, if (firstPromotes) Some(King) else None)
      }
    }
  }

  /**
   * In step by step mode each Move is a whole capture route whose destination is the first landing square, and only
   * that first jump is made on the board (the captured piece stays behind as a ghost). Remaining jumps are encoded in
   * `uci.capture` (rather than `situationBefore.captureLengthFrom`, which would pick the longest route under a
   * no-majority rule and leave ghost pieces after a shorter capture). A man crowned by a capture always has `size == 1`.
   */
  override def finalizeBoard(board: Board, uci: format.Uci.Move, captured: Option[List[Piece]], situationBefore: Situation, finalSquare: Boolean): Board = {
    val remainingCaptures = if (finalSquare || uci.promotion.isDefined) 0 else uci.capture.fold(0)(_.size - 1)
    if (remainingCaptures > 0) board
    else board.withoutGhosts
  }

  def maxDrawingMoves(board: Board): Option[Int] = Some(maxPliesWithoutProgress)

  /**
   * The 32 ply counter (history.halfMoveClock) restarts on a capture or a man move (also a quiet
   * promotion step), and counts every other ply (king moves without capture).
   * The hash is taken without ghost pieces so it matches the position after finalizing the move.
   */
  def updatePositionHashes(board: Board, move: Move, hash: draughts.PositionHash): PositionHash = {
    val newHash = Hash(Situation(board.withoutGhosts, !move.piece.color))
    if (move.captures || move.piece.isNot(King)) newHash
    else newHash ++ hash
  }

  /** Threefold repetition is an automatic draw in Thai (TCA article 13). */
  override def specialDraw(situation: Situation) = situation.board.history.threefoldRepetition

  override def validSide(board: Board, strict: Boolean)(color: Color) = {
    val roles = board rolesOf color
    (roles.count(_ == Man) > 0 || roles.count(_ == King) > 0) &&
      (!strict || roles.size <= 8) &&
      (!menOnPromotionRank(board, color) || board.ghosts != 0)
  }
}
