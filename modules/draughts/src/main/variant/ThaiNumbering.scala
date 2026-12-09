package draughts
package variant

/**
 * The only place that knows about TCA square numbers (Thailand Chess Association 2025, article 4).
 *
 * Everything else in the code base uses the server field numbers (Pos64): 1 = b8 (top left dark square as
 * seen from White), 4 = h8, 29 = a1, 32 = g1.
 * TCA numbers 1..32 start at Light's bottom right corner: 1 = g1, 4 = a1, 5 = h2, 8 = b2, 29 = h8, 32 = b8.
 * Light (White) plays from the bottom, so both systems describe the same board geometry
 * and the mapping is a simple reversal, tca = 33 - field. It was checked against every position, move
 * and game of the makhos-core fixtures (ThaiFixturesTest), not only assumed.
 *
 * Thai FENs in this notation (as written by makhos-core): `W|B:W<light pieces>:B<dark pieces>[:H<plies>]`,
 * a leading K marks a king, and H is the number of plies since the last capture or man move.
 */
object ThaiNumbering {

  val fields = 32

  def tcaToField(tca: Int): Int = {
    require(tca >= 1 && tca <= fields, s"TCA square out of range: $tca")
    fields + 1 - tca
  }

  def fieldToTca(field: Int): Int = {
    require(field >= 1 && field <= fields, s"field out of range: $field")
    fields + 1 - field
  }

  def tcaToPos(tca: Int): Pos = Thai.boardSize.pos.posAt(tcaToField(tca)).get
  def posToTca(pos: Pos): Int = fieldToTca(pos.fieldNumber)

  /** Convert a makhos-core FEN (TCA numbers) to a canonical server FEN (field numbers, ascending) that Forsyth can read. */
  def tcaFenToServer(tcaFen: String): String =
    tcaFen.trim.split(':').map { section =>
      if (section.isEmpty) section
      else section.charAt(0) match {
        case 'W' | 'B' =>
          val pieces = section.drop(1).split(',').filter(_.nonEmpty).map { tok =>
            val king = tok.charAt(0) == 'K' || tok.charAt(0) == 'k'
            val sq = tcaToField((if (king) tok.drop(1) else tok).toInt)
            (sq, (if (king) "K" else "") + sq)
          }.sortBy(_._1).map(_._2)
          section.charAt(0) + pieces.mkString(",")
        case _ => section
      }
    }.mkString(":")

  /** The TCA FEN of a situation (makhos-core format: pieces by ascending TCA number, `:H<n>` only when n > 0). */
  def toTcaFen(situation: Situation): String = {
    val board = situation.board
    def side(color: Color) =
      (1 to fields).flatMap { tca =>
        board.pieces.get(tcaToPos(tca)).filter(p => p.color == color && !p.isGhost).map { p =>
          (if (p.role == King) "K" else "") + tca
        }
      }.mkString(",")
    val clock = board.history.halfMoveClock
    s"${situation.color.letter}:W${side(White)}:B${side(Black)}" + (if (clock > 0) s":H$clock" else "")
  }

  private val numberR = """\d+""".r

  // Out of range numbers are left alone, so that the move or FEN parsers reject them like any other garbage.
  private def mapNumbers(text: String, f: Int => Int): String =
    numberR.replaceAllIn(text, m => {
      val n = scala.util.Try(m.matched.toInt).getOrElse(0)
      if (n >= 1 && n <= fields) f(n).toString else m.matched
    })

  /** TCA move text (`8-11`, `5x30`, `5x14x23x30`) to server field numbers. */
  def tcaMoveToServer(move: String): String = mapNumbers(move, tcaToField)

  /** Server move text (as in a game's PDN moves) to TCA numbers. The mapping is its own inverse. */
  def serverMoveToTca(move: String): String = mapNumbers(move, fieldToTca)

  private val fenSectionR = """^[WB](:[WB][\w,]*){2}(:H\d+)?$""".r

  /** A FEN comment in the movetext (`{W:W1,2:B31,32}`) to server numbers; any other comment is returned unchanged. */
  def tcaCommentToServer(comment: String): String =
    if (fenSectionR.findFirstIn(comment.trim).isDefined) scala.util.Try(tcaFenToServer(comment)).getOrElse(comment)
    else comment

  /** TCA long notation of a move: `8-11`, or `5x14x23x30` listing every landing square. */
  def longNotation(move: Move): String = {
    val from = posToTca(move.orig)
    move.capture match {
      case Some(landings) if landings.nonEmpty => (from :: landings.reverse.map(posToTca)).mkString("x")
      case _ => s"$from-${posToTca(move.dest)}"
    }
  }

  /** TCA short notation (article 44): `8-11`, or `5x30` (origin and final square of a capture). */
  def shortNotation(move: Move): String =
    if (move.capture.exists(_.nonEmpty)) s"${posToTca(move.orig)}x${posToTca(move.dest)}"
    else longNotation(move)

  /** What a game records: the short form unless another legal capture has the same origin and destination. */
  def notation(move: Move, legal: Seq[Move]): String =
    if (!move.capture.exists(_.nonEmpty)) longNotation(move)
    else if (legal.count(m => m.capture.exists(_.nonEmpty) && m.orig == move.orig && m.dest == move.dest) > 1) longNotation(move)
    else shortNotation(move)
}
