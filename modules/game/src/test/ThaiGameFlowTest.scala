package lidraughts.game

import scala.concurrent.Await
import scala.concurrent.duration._

import draughts.format.{ FEN, Forsyth }
import draughts.format.pdn.{ Parser, Reader }
import draughts.variant.{ Russian, Thai, ThaiNumbering, Variant }
import draughts.{ DraughtsGame, Mode, Status, White, Black }
import org.specs2.mutable.Specification
import play.api.libs.json.Json

/**
 * The Thai (TCA 2025) rules that live in the game flow rather than in the move generator:
 * no draw offers, automatic draws (threefold repetition, 16 move rule), a flag always loses, and the PDN a game exports.
 */
class ThaiGameFlowTest extends Specification {

  private def newGame(variant: Variant, serverFen: Option[String] = None): Game =
    Game.make(
      draughts = DraughtsGame(Some(variant), serverFen),
      whitePlayer = Player.make(White),
      blackPlayer = Player.make(Black),
      mode = Mode.Casual,
      source = Source.Friend,
      pdnImport = None
    ).sloppy.start

  private def field(variant: Variant, n: Int) = variant.boardSize.pos.posAt(n).get

  /** Plays one jump or step with server field numbers, the way Player.applyUci does it: DraughtsGame.apply, then Game.update. */
  private def play(game: Game, from: Int, to: Int): Progress = {
    val v = game.variant
    val (newGame, move) = game.draughts(field(v, from), field(v, to)).toOption
      .getOrElse(sys.error(s"illegal $from-$to in ${Forsyth >> game.draughts}"))
    game.update(newGame, move)
  }

  private def playAll(game: Game, moves: List[(Int, Int)]): Progress =
    moves.foldLeft(Progress(game)) { case (p, (a, b)) => play(p.game, a, b) }

  private def moveEventThreefold(p: Progress) = p.events.collectFirst { case m: Event.Move => m.threefold }

  // Two kings that never meet or capture, shuffling back and forth (server field numbers, 32 = g1, 1 = b8).
  // TCA: light king 1, dark king 32; the plies are 1-5 32-28 5-1 28-32. The position repeats every 4 plies.
  private val kingsFen = "W:WK32:BK1"
  private val shuffle = List(32 -> 28, 1 -> 5, 28 -> 32, 5 -> 1)

  // start position moves: TCA 6-10 27-24 5-9 (server 27-23 6-9 28-24)
  private val opening = List(27 -> 23, 6 -> 9, 28 -> 24)

  "Draw offers" should {

    "be impossible in a Thai game, whoever moved and however long it has been going" in {
      val g = playAll(newGame(Thai), opening).game
      g.turns must_== 3
      g.playable must beTrue
      g.playerCanOfferDraw(White) must beFalse
      g.playerCanOfferDraw(Black) must beFalse
      g.drawable must beFalse
      g.drawOffersAllowed must beFalse
    }

    "still be possible in a variant that allows them (control)" in {
      val g = playAll(newGame(Russian), List(21 -> 17, 12 -> 16, 22 -> 18)).game
      g.turns must_== 3
      g.playerCanOfferDraw(White) must beTrue
      g.drawable must beTrue
    }

    "be announced in the JSON of the variant" in {
      val js = Json.toJson(Thai)(JsonView.variantWriter)
      (js \ "key").as[String] must_== "thai"
      (js \ "gameType").as[Int] must_== 27
      (js \ "drawOffers").as[Boolean] must beFalse
      (js \ "tca").as[Boolean] must beTrue
      (Json.toJson(Russian)(JsonView.variantWriter) \ "drawOffers").toOption must beNone
    }
  }

  "Threefold repetition" should {

    "end a Thai game as a draw by itself, without a claim" in {
      val beforeLast = playAll(newGame(Thai, Some(kingsFen)), shuffle ::: shuffle.take(3)).game
      beforeLast.status must_== Status.Started
      val last = play(beforeLast, 5, 1)
      last.game.status must_== Status.Draw
      last.game.finished must beTrue
      last.game.winnerColor must beNone
      // the move event does not offer a claim and nothing is auto claimed afterwards
      moveEventThreefold(last) must beSome(false)
      last.game.threefoldClaimable must beFalse
    }

    "stay a claim in a variant where it is one (control)" in {
      // Russian draws 1v1 king endings in 10 plies (rule 7.2.8), so use 2v2 kings (60-ply limit);
      // Russian also does not count the start position, so it takes 12 plies for threefold.
      val russianKingsFen = "W:WK31,K32:BK1,K2"
      val last = playAll(newGame(Russian, Some(russianKingsFen)), shuffle ::: shuffle ::: shuffle)
      last.game.status must_== Status.Started
      last.game.history.threefoldRepetition must beTrue
      last.game.threefoldClaimable must beTrue
      moveEventThreefold(last) must beSome(true)
    }
  }

  "The 16 move rule" should {

    "end a Thai game as a draw as soon as 32 plies went by without a capture or a man move" in {
      // 31 plies are on the counter (FEN :H31), the next king move makes 32
      val g = newGame(Thai, Some(kingsFen + ":H31"))
      g.status must_== Status.Started
      val last = play(g, 32, 28)
      last.game.status must_== Status.Draw
      last.game.winnerColor must beNone
      moveEventThreefold(last) must beSome(false)
    }

    "not end the game one ply earlier" in {
      val g = newGame(Thai, Some(kingsFen + ":H30"))
      play(g, 32, 28).game.status must_== Status.Started
    }
  }

  "Running out of time" should {

    "always lose, also when only kings are left (no insufficient material draw)" in {
      val kings = newGame(Thai, Some(kingsFen))
      kings.winnerOnFlag must_== Black // light is to move and runs out of time
      playAll(kings, List(32 -> 28)).game.winnerOnFlag must_== White
      playAll(newGame(Thai), opening).game.winnerOnFlag must_== White
    }
  }

  "The PDN of a Thai game" should {

    val dump = new PdnDump("https://example.org", _ => scala.concurrent.Future.successful(None))
    val flags = PdnDump.WithFlags(clocks = false, evals = false, opening = false)

    // GameRepo stores the FEN the game started from for every Thai game (it has no "standard" start)
    def pdnOf(game: Game, initialFen: String) =
      Await.result(dump(game, Some(FEN(initialFen)), flags), 10.seconds)

    "use TCA notation, no FEN for the normal start, the Thai game type and rules" in {
      val game = playAll(newGame(Thai), opening).game
      val pdn = pdnOf(game, Thai.initialFen)
      pdn.tags(_.GameType) must beSome("27")
      pdn.tags("Rules") must beSome("Makhos 8 (TCA 2025)")
      pdn.tags(_.Result) must beSome("*")
      pdn.tags(_.FEN) must beNone
      pdn.tags("SetUp") must beNone
      pdn.moves.map(_.san) must_== List("6-10", "27-24", "5-9")
      pdn.toString must contain("1. 6-10 27-24 2. 5-9")
    }

    "write a drawn game with makhos-core results and a TCA FEN for a custom start" in {
      val drawn = playAll(newGame(Thai, Some(kingsFen)), shuffle ::: shuffle.take(3) ::: List(5 -> 1)).game
      drawn.status must_== Status.Draw
      val pdn = pdnOf(drawn, kingsFen)
      pdn.tags(_.Result) must beSome("1/2-1/2") // never the draughts style 1-1
      pdn.tags(_.Termination) must beSome("Normal")
      pdn.tags("SetUp") must beSome("1")
      pdn.tags(_.FEN) must beSome("W:WK1:BK32")
      pdn.moves.map(_.san) must_== List("1-5", "32-28", "5-1", "28-32", "1-5", "32-28", "5-1", "28-32")
    }

    "read back to the same game through the PDN parser" in {
      val played = playAll(newGame(Thai, Some(kingsFen)), List(32 -> 28, 1 -> 5)).game
      val text = pdnOf(played, kingsFen).toString
      text must contain("[GameType \"27\"]")
      text must contain("1. 1-5 32-28")
      val parsed = Parser.full(text).toOption.get
      parsed.tags.variant must beSome(Thai)
      val replay = Reader.fullWithSans(parsed, identity, iteratedCapts = true).valid.toOption.get
      ThaiNumbering.toTcaFen(replay.state.situation) must_== ThaiNumbering.toTcaFen(played.situation)
    }

    "write a capture made jump by jump in the short notation" in {
      // light man 9 jumps dark 14 and 23 (TCA numbers) in two websocket steps, 9 -> 18 -> 27; the PDN has 9x27
      val fen = ThaiNumbering.tcaFenToServer("W:W9,12:B14,16,23")
      val tca = ThaiNumbering.tcaToPos _
      val g0 = newGame(Thai, Some(fen))
      val p1 = play(g0, tca(9).fieldNumber, tca(18).fieldNumber)
      p1.game.turns must_== 0 // the capture is not over yet
      val p2 = play(p1.game, tca(18).fieldNumber, tca(27).fieldNumber)
      p2.game.turns must_== 1
      val pdn = pdnOf(p2.game, fen)
      pdn.moves.map(_.san) must_== List("9x27")
      pdn.tags(_.FEN) must beSome("W:W9,12:B14,16,23")
    }
  }

  "Analysis eligibility" should {

    "allow computer analysis for finished Thai games with more than 4 plies" in {
      Game.analysableVariants must contain(Thai)
      val sixPlies = opening ::: List(9 -> 13, 24 -> 20, 13 -> 17)
      val game = playAll(newGame(Thai), sixPlies).game.finish(Status.Resign, Some(White)).game
      game.analysable must beTrue
    }
  }
}
