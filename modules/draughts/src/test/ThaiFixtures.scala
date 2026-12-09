package draughts

import draughts.format.Forsyth
import draughts.variant.{ Thai, ThaiNumbering }
import play.api.libs.json._

/**
 * Loader and helpers for the makhos-core fixtures (src/test/resources/thai, schema in FIXTURES.md).
 * Everything the fixtures say is in TCA numbers; the server uses field numbers, and ThaiNumbering is the bridge.
 */
object ThaiFixtures {

  def load(name: String): JsObject = {
    val in = getClass.getResourceAsStream(s"/thai/$name.json")
    require(in != null, s"missing fixture resource /thai/$name.json")
    try Json.parse(in).as[JsObject]
    finally in.close()
  }

  def cases(name: String): List[JsObject] = (load(name) \ "cases").as[List[JsObject]]

  /** Situation for a TCA FEN, with the history set up like a fresh game started from that FEN. */
  def situation(tcaFen: String): Situation =
    Forsyth.<<<@(Thai, ThaiNumbering.tcaFenToServer(tcaFen)).getOrElse(sys.error(s"cannot read FEN $tcaFen")).situation

  /** Complete legal moves (whole capture routes) of the side to move, as the server produces them. */
  def legalMoves(sit: Situation): List[Move] = sit.validMovesFinal.values.flatten.toList

  def after(move: Move): Situation = move.situationAfter(true)

  case class Outcome(status: String, winner: Option[String], reason: Option[String]) {
    override def toString = status + winner.fold("")(" " + _) + reason.fold("")(" " + _)
  }

  val ongoing = Outcome("ongoing", None, None)

  def readOutcome(js: JsValue) = Outcome(
    (js \ "status").as[String],
    (js \ "winner").asOpt[String],
    (js \ "reason").asOpt[String]
  )

  private def name(color: Color) = if (color.white) "light" else "dark"

  /**
   * The game result, in the precedence order of makhos-core: no pieces, no legal moves, threefold repetition,
   * 16 move rule. The library's own view (status, winner, end) is cross checked on the way.
   */
  def outcome(sit: Situation): Outcome = {
    val noPieces = !sit.board.pieces.values.exists(p => p.color == sit.color && !p.isGhost)
    val noMoves = legalMoves(sit).isEmpty
    val threefold = sit.board.history.threefoldRepetition
    val sixteen = sit.board.autoDraw
    val result =
      if (noPieces) Outcome("win", Some(name(!sit.color)), Some("no_pieces"))
      else if (noMoves) Outcome("win", Some(name(!sit.color)), Some("no_legal_moves"))
      else if (threefold) Outcome("draw", None, Some("threefold_repetition"))
      else if (sixteen) Outcome("draw", None, Some("sixteen_move_rule"))
      else ongoing
    val libraryAgrees = result.status match {
      case "win" => sit.end && sit.status.contains(Status.Mate) && sit.winner.contains(!sit.color)
      case "draw" => sit.end && sit.status.contains(Status.Draw) && sit.winner.isEmpty
      case _ => !sit.end && sit.status.isEmpty
    }
    if (libraryAgrees) result else sys.error(s"library status ${sit.status} / winner ${sit.winner} disagrees with $result")
  }

  /** Position identity for repetition counting: pieces and side to move, clock ignored. */
  def positionKey(sit: Situation): String = ThaiNumbering.toTcaFen(sit).split(":H")(0)

  /** Resolve a recorded move (`8-11`, `5x30`, `5x14x23x30`) like makhos-core's resolve_move_notation. */
  def resolve(token: String, legal: List[Move]): Either[String, Move] = {
    val parts = token.split("[x-]").toList.map(_.toInt)
    if (token.contains("x")) {
      def capture(m: Move) = m.capture.exists(_.nonEmpty)
      legal.filter(m => capture(m) && ThaiNumbering.longNotation(m) == token) match {
        case List(exact) => Right(exact)
        case _ if parts.size == 2 =>
          legal.filter(m => capture(m) && ThaiNumbering.shortNotation(m) == token) match {
            case List(single) => Right(single)
            case Nil => Left(s"no legal capture $token")
            case _ => Left(s"ambiguous short capture $token")
          }
        case _ => Left(s"no legal capture $token")
      }
    } else legal.filter(m => !m.capture.exists(_.nonEmpty) && ThaiNumbering.longNotation(m) == token) match {
      case List(single) => Right(single)
      case _ => Left(s"illegal quiet move $token")
    }
  }

  /** What a fixture move (or a library move) looks like when compared: everything but the order. */
  case class MoveView(notation: String, long: String, short: String, captures: List[Int], promotes: Boolean, after: String, afterOutcome: Outcome)

  def view(move: Move, legal: List[Move]): MoveView = {
    val afterSit = after(move)
    MoveView(
      ThaiNumbering.notation(move, legal),
      ThaiNumbering.longNotation(move),
      ThaiNumbering.shortNotation(move),
      move.taken.getOrElse(Nil).reverse.map(ThaiNumbering.posToTca),
      move.promotes,
      ThaiNumbering.toTcaFen(afterSit),
      outcome(afterSit)
    )
  }

  def view(js: JsValue): MoveView = MoveView(
    (js \ "notation").as[String],
    (js \ "long").as[String],
    (js \ "short").as[String],
    (js \ "captures").as[List[Int]],
    (js \ "promotes").as[Boolean],
    (js \ "after").as[String],
    (js \ "after_outcome").asOpt[JsValue].fold(ongoing)(readOutcome)
  )
}
