package draughts

import draughts.format.Forsyth
import draughts.format.pdn.{ ParsedPdn, Parser, Reader }
import draughts.variant.{ Thai, ThaiNumbering, Variant }
import play.api.libs.json._

import ThaiFixtures._

/**
 * The server plays a capture one jump at a time (the websocket round flow: DraughtsGame.apply(orig, dest) per jump),
 * while the fixtures and the perft/game tests use whole routes. Both ways must lead to the same positions.
 */
class ThaiStepByStepTest extends DraughtsTest {

  private val all = ThaiFixtures.cases("games")

  /** Plays one complete route jump by jump, checking the capture is open until the last jump. */
  private def jumpByJump(game: DraughtsGame, route: Move, id: String, ply: Int): Either[String, DraughtsGame] = {
    val squares = route.orig :: route.capture.fold(List(route.dest))(_.reverse)
    val steps = squares.zip(squares.tail)
    val last = steps.size - 1
    steps.zipWithIndex.foldLeft[Either[String, DraughtsGame]](Right(game)) {
      case (Left(err), _) => Left(err)
      case (Right(g), ((from, to), i)) =>
        g(from, to).fold(
          err => Left(s"game $id ply $ply step $i ($from-$to): ${err.head}"),
          { case (ng, _) =>
            val sit = ng.situation
            if (i < last) {
              if (sit.ghosts == 0) Left(s"game $id ply $ply step $i: capture ended after one jump")
              else if (sit.color != g.situation.color) Left(s"game $id ply $ply step $i: turn passed in mid capture")
              else if (sit.status.isDefined) Left(s"game $id ply $ply step $i: mid capture status ${sit.status}")
              else if (sit.validMoves.keySet != Set(to)) Left(s"game $id ply $ply step $i: ${sit.validMoves.keySet} may move, only $to is capturing")
              else Right(ng)
            } else {
              if (sit.ghosts != 0) Left(s"game $id ply $ply: ghosts left after the last jump")
              else if (sit.color == g.situation.color) Left(s"game $id ply $ply: turn did not pass")
              else Right(ng)
            }
          }
        )
    }
  }

  private def replayStepwise(c: JsObject): List[String] = {
    val id = (c \ "id").get.toString
    var sit = situation((c \ "start").as[String]) // whole route play, as in ThaiGamesTest
    var game = DraughtsGame(sit)
    var errors = List.empty[String]
    var ply = 0
    val it = (c \ "moves").as[List[String]].iterator
    while (errors.isEmpty && it.hasNext) {
      val token = it.next()
      ply += 1
      resolve(token, legalMoves(sit)) match {
        case Left(err) => errors ::= s"game $id ply $ply: $err"
        case Right(route) =>
          sit = after(route)
          jumpByJump(game, route, id, ply) match {
            case Left(err) => errors ::= err
            case Right(g) =>
              game = g
              val sSit = g.situation
              if (ThaiNumbering.toTcaFen(sSit) != ThaiNumbering.toTcaFen(sit))
                errors ::= s"game $id ply $ply ($token): ${ThaiNumbering.toTcaFen(sSit)} after jump by jump, ${ThaiNumbering.toTcaFen(sit)} as a whole"
              else if (sSit.board.history.threefoldRepetition != sit.board.history.threefoldRepetition)
                errors ::= s"game $id ply $ply: repetition differs"
              else if (outcome(sSit) != outcome(sit))
                errors ::= s"game $id ply $ply: outcome ${outcome(sSit)} jump by jump, ${outcome(sit)} as a whole"
              else if (g.turns != g.startedAtTurn + ply)
                errors ::= s"game $id ply $ply: ${g.turns} turns"
          }
      }
    }
    errors
  }

  "Thai played one jump at a time" should {

    "reach the same position, repetition count and outcome as whole route play in every fixture game" in {
      val failures = all.par.flatMap(replayStepwise).toList
      failures.take(20) must beEmpty
    }

    "let only the piece that is jumping go on, and refuse any other piece until the capture is done" in {
      import ThaiNumbering.tcaToPos
      // TCA: light men on 9 and 11, dark men on 14, 16 and 23. 9x18x27 is a double jump, 11x20 a single one.
      val sit = situation("W:W9,11:B14,16,23")
      legalMoves(sit).map(ThaiNumbering.longNotation).toSet must_== Set("9x18x27", "11x20")
      val first = DraughtsGame(sit)(tcaToPos(9), tcaToPos(18)).toOption.get._1
      first.situation.ghosts must_== 1
      first.situation.color must_== White
      first.situation.validMoves.keySet must_== Set(tcaToPos(18))
      first(tcaToPos(11), tcaToPos(20)).isFailure must beTrue // the other man may not capture in the middle of the double jump
      val done = first(tcaToPos(18), tcaToPos(27)).toOption.get._1
      done.situation.ghosts must_== 0
      done.situation.color must_== Black
      ThaiNumbering.toTcaFen(done.situation) must_== "B:W11,27:B16"
    }

    "end the move when a man is crowned by a capture, even if the new king could capture on" in {
      import ThaiNumbering.tcaToPos
      // TCA: light man 22 jumps the dark man on 26 and lands on 31 (d8). As a king it could take 27 next, but the move ends.
      val sit = situation("W:W22:B26,27")
      val routes = legalMoves(sit)
      routes.map(ThaiNumbering.longNotation) must_== List("22x31")
      routes.head.promotes must beTrue
      val done = DraughtsGame(sit)(tcaToPos(22), tcaToPos(31)).toOption.get._1
      done.situation.ghosts must_== 0
      done.situation.color must_== Black
      ThaiNumbering.toTcaFen(done.situation) must_== "B:WK31:B27"
    }
  }
}

/**
 * PDN with TCA notation: what Parser.full reads, what PdnDump writes (Replay.thaiPdnMoves), and compatibility with
 * the PDN that makhos-core's to_pdn produces (makhos-core-pdn.json holds 100+ of its games verbatim).
 */
class ThaiPdnTest extends DraughtsTest {

  private val games = ThaiFixtures.cases("games")

  private def pdnText(start: String, tokens: List[String], result: String): String = {
    val fresh = start == "W:W1,2,3,4,5,6,7,8:B25,26,27,28,29,30,31,32"
    val header = List(
      "Event" -> "Fixture game", "Site" -> "Limakhos", "White" -> "Light", "Black" -> "Dark",
      "GameType" -> "27", "Rules" -> "Makhos 8 (TCA 2025)", "Result" -> result
    ) ++ (if (fresh) Nil else List("SetUp" -> "1", "FEN" -> start))
    var side: Color = if (start.startsWith("W")) White else Black
    var number = 1
    val text = new StringBuilder
    if (side == Black && tokens.nonEmpty) text.append(s"$number... ")
    tokens foreach { token =>
      if (side == White) text.append(s"$number. ")
      text.append(token).append(' ')
      if (side == Black) number += 1
      side = !side
    }
    header.map { case (k, v) => s"""[$k "$v"]""" }.mkString("\n") + "\n\n" + text + result
  }

  private def resultOf(outcome: JsValue) = (outcome \ "result").as[String]

  private def replayOf(parsed: ParsedPdn): Either[String, Replay] =
    Reader.fullWithSans(parsed, identity, iteratedCapts = true) match {
      case Reader.Result.Complete(replay) => Right(replay)
      case Reader.Result.Incomplete(_, failures) => Left(failures.head)
    }

  /** Import, check the position, then write the moves again (what PdnDump does) and compare with the notation. */
  private def roundTrip(label: String, pdn: String, tokens: List[String], finalFen: String): List[String] =
    Parser.full(pdn).fold(
      err => List(s"$label: cannot parse: ${err.head}"),
      parsed =>
        if (!parsed.tags.variant.contains(Thai)) List(s"$label: variant ${parsed.tags.variant}")
        else replayOf(parsed) match {
          case Left(err) => List(s"$label: cannot replay: $err")
          case Right(replay) =>
            val fen = ThaiNumbering.toTcaFen(replay.state.situation)
            val sans = replay.chronoMoves.map(_.toFullSan)
            val startFen = Forsyth >> replay.setup
            val written = Replay.thaiPdnMoves(sans, Some(startFen)).fold(err => Left(err.head), Right(_))
            List(
              if (fen != finalFen) Some(s"$label: final position $fen instead of $finalFen") else None,
              if (replay.moves.size != tokens.size) Some(s"$label: ${replay.moves.size} moves instead of ${tokens.size}") else None,
              written match {
                case Left(err) => Some(s"$label: cannot write moves: $err")
                case Right(moves) => if (moves == tokens) None else Some(s"$label: wrote ${moves.mkString(" ")} instead of ${tokens.mkString(" ")}")
              }
            ).flatten
        }
    )

  "TCA numbers in move text" should {

    "convert both ways" in {
      ThaiNumbering.tcaMoveToServer("8-11") must_== "25-22"
      ThaiNumbering.tcaMoveToServer("5x14x23x30") must_== "28x19x10x3"
      ThaiNumbering.serverMoveToTca("28x19x10x3") must_== "5x14x23x30"
      ThaiNumbering.tcaMoveToServer("1-5!?") must_== "32-28!?"
      ThaiNumbering.tcaMoveToServer("40-1") must_== "40-32" // out of range stays out of range
      ThaiNumbering.tcaCommentToServer("W:W1,K2:B31:H4") must_== "W:WK31,32:B2:H4"
      ThaiNumbering.tcaCommentToServer("a free text comment 12") must_== "a free text comment 12"
    }

    "survive the round trip for every move of every fixture game" in {
      val bad = for {
        c <- games
        token <- (c \ "moves").as[List[String]]
        if ThaiNumbering.serverMoveToTca(ThaiNumbering.tcaMoveToServer(token)) != token
      } yield token
      bad must beEmpty
    }
  }

  "A Thai PDN" should {

    "be recognised from the game type or from the Rules tag" in {
      Parser.full("[GameType \"27\"]\n\n1. 7-10 *").toOption.flatMap(_.tags.variant) must beSome(Thai)
      Parser.full("[Rules \"Makhos 8 (TCA 2025)\"]\n\n1. 7-10 *").toOption.flatMap(_.tags.variant) must beSome(Thai)
      Parser.full("[Variant \"Thai\"]\n\n1. 7-10 *").toOption.flatMap(_.tags.variant) must beSome(Thai)
    }

    "read TCA squares, short and long captures, move numbers for Dark and the FEN tag" in {
      val pdn =
        """[GameType "27"]
[SetUp "1"]
[FEN "B:W6,10,14:B18,19,K25:H3"]

1... 18x2 2. 10-14 *"""
      val parsed = Parser.full(pdn).toOption.get
      parsed.tags.fen.map(_.value) must beSome(ThaiNumbering.tcaFenToServer("B:W6,10,14:B18,19,K25:H3"))
      val replay = replayOf(parsed).right.get
      replay.moves.size must_== 2
      ThaiNumbering.toTcaFen(replay.setup.situation) must_== "B:W6,10,14:B18,19,K25:H3"
      ThaiNumbering.notation(replay.chronoMoves.head, replay.setup.situation.validMovesFinal.values.flatten.toList) must_== "18x2"
    }

    "refuse squares that are not on the board" in {
      Parser.full("[GameType \"27\"]\n\n1. 7-40 *").fold(_ => true, p => replayOf(p).isLeft) must beTrue
    }

    "round trip every fixture game: import, same position, same moves written back" in {
      val failures = games.par.flatMap { c =>
        val id = (c \ "id").get.toString
        val tokens = (c \ "moves").as[List[String]]
        roundTrip(
          s"game $id",
          pdnText((c \ "start").as[String], tokens, resultOf((c \ "outcome").get)),
          tokens,
          (c \ "final_fen").as[String]
        )
      }.toList
      failures.take(20) must beEmpty
    }

    "read the PDN written by makhos-core (to_pdn) and give its moves back in the same notation" in {
      val in = getClass.getResourceAsStream("/thai/makhos-core-pdn.json")
      val sample = try Json.parse(in).as[JsObject] finally in.close()
      val cases = (sample \ "games").as[List[JsObject]]
      cases.size must be_>=(100)
      val failures = cases.flatMap { c =>
        roundTrip(
          s"makhos-core sample ${(c \ "id").get}",
          (c \ "pdn").as[String],
          (c \ "notations").as[List[String]],
          (c \ "final_fen").as[String]
        )
      }
      failures must beEmpty
    }
  }
}
