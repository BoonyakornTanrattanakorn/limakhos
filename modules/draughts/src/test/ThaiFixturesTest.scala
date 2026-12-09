package draughts

import draughts.variant.{ Thai, ThaiNumbering, Variant }
import play.api.libs.json._

import ThaiFixtures._

/**
 * Proves that the Thai variant plays exactly like makhos-core, using the JSON fixtures generated from it.
 * See src/test/resources/thai/FIXTURES.md for the schema and docs/limakhos/PHASE1-THAI.md for how to run this.
 */
class ThaiPerftTest extends DraughtsTest {

  // Plain move generation node counts, no game end rules. Depth d needs the positions of depth d-1 to be expanded,
  // so the budget is on those: the default of 2M expanded positions reaches depth 8 of the start position
  // (14.5M leaves) and depth 8 of most other cases. THAI_PERFT_BUDGET=<n> overrides it.
  private val budget = sys.env.get("THAI_PERFT_BUDGET").map(_.toLong).getOrElse(2000000L)

  // A fresh Board: the lazily cached actors of m.after would otherwise keep every searched position reachable from the root.
  private def child(sit: Situation, m: Move) = Situation(m.after.copy(), !sit.color)

  // sequential below the root: nested parallel collections hold too many live positions at once
  def perft(sit: Situation, depth: Int): Long =
    if (depth == 0) 1L
    else {
      val moves = legalMoves(sit)
      if (depth == 1) moves.size.toLong
      else moves.map(m => perft(child(sit, m), depth - 1)).sum
    }

  def perftParallel(sit: Situation, depth: Int): Long =
    if (depth <= 1) perft(sit, depth)
    else legalMoves(sit).par.map(m => perft(child(sit, m), depth - 1)).sum

  private def expandedPositions(nodes: List[Long], depth: Int): Long = if (depth <= 1) 1L else nodes(depth - 2)

  val all = ThaiFixtures.cases("perft")

  "Thai perft" should {

    "have the fixture cases" in {
      all.size must be_>=(200)
      (all.head \ "id").as[String] must_== "start"
    }

    "start position matches to a solid depth" in {
      val start = all.head
      val nodes = (start \ "nodes").as[List[Long]]
      val sit = situation((start \ "fen").as[String])
      val depths = (1 to nodes.size).filter(d => expandedPositions(nodes, d) <= budget)
      depths.max must be_>=(8)
      val mismatches = depths.flatMap { d =>
        val got = perftParallel(sit, d)
        if (got == nodes(d - 1)) None else Some(s"start depth $d: expected ${nodes(d - 1)}, got $got")
      }
      mismatches must beEmpty
    }

    "start position divide matches (depth 4)" in {
      val start = all.head
      val sit = situation((start \ "fen").as[String])
      val legal = legalMoves(sit)
      val divide = (start \ "divide").as[List[JsArray]]
      val bad = divide.flatMap { pair =>
        val notation = (pair(0)).as[String]
        val expected = (pair(1)).as[Long]
        resolve(notation, legal) match {
          case Right(m) =>
            val got = perft(child(sit, m), 3)
            if (got == expected) None else Some(s"$notation: expected $expected, got $got")
          case Left(err) => Some(err)
        }
      }
      divide.size must_== legal.size
      bad must beEmpty
    }

    "all other cases match" in {
      val checked = new java.util.concurrent.atomic.AtomicInteger
      val skipped = new java.util.concurrent.atomic.AtomicInteger
      val failures = all.tail.par.flatMap { c =>
        val id = (c \ "id").as[String]
        val nodes = (c \ "nodes").as[List[Long]]
        val sit = situation((c \ "fen").as[String])
        val (run, over) = (1 to nodes.size).partition(d => expandedPositions(nodes, d) <= budget)
        skipped.addAndGet(over.size)
        run.flatMap { d =>
          checked.incrementAndGet()
          val got = perft(sit, d)
          if (got == nodes(d - 1)) None else Some(s"$id depth $d: expected ${nodes(d - 1)}, got $got")
        }
      }.toList
      println(s"[thai perft] ${all.size} cases; this run checked ${checked.get} other (case, depth) counts and skipped ${skipped.get} over the budget of $budget expanded positions")
      failures must beEmpty
    }
  }
}

class ThaiMovesTest extends DraughtsTest {

  val all = ThaiFixtures.cases("moves")

  "Thai legal moves" should {

    "have the fixture cases" in {
      all.size must be_>=(1000)
    }

    "match makhos-core for every case (move sets, notation, captures, promotion, resulting FEN and outcome)" in {
      val failures = all.par.flatMap { c =>
        val id = (c \ "id").as[String]
        val sit = situation((c \ "fen").as[String])
        val legal = legalMoves(sit)
        val actual = legal.map(view(_, legal))
        val expected = (c \ "moves").as[List[JsValue]].map(view)
        val initial = outcome(sit)
        val errors = List(
          if (readOutcome((c \ "initial_outcome").get) == initial) None else Some(s"$id: initial outcome ${initial} instead of ${readOutcome((c \ "initial_outcome").get)}"),
          if (actual.size == expected.size && actual.toSet == expected.toSet) None
          else Some(s"$id: ${(c \ "fen").as[String]} missing ${(expected.toSet -- actual).toList.map(_.long)} unexpected ${(actual.toSet -- expected).toList.map(_.long)} (${actual.size} vs ${expected.size})")
        ).flatten
        // step by step generation (what the board UI uses) offers the same routes
        val stepwise = sit.validMoves.values.flatten.map(ThaiNumbering.longNotation).toSet
        val stepErrors =
          if (stepwise == expected.map(_.long).toSet) Nil
          else List(s"$id: step by step routes differ: ${stepwise -- expected.map(_.long)} / ${expected.map(_.long).toSet -- stepwise}")
        errors ++ stepErrors
      }.toList
      println(s"[thai moves] ${all.size} cases, ${all.map(c => (c \ "moves").as[JsArray].value.size).sum} moves compared")
      failures must beEmpty
    }
  }
}

class ThaiGamesTest extends DraughtsTest {

  val all = ThaiFixtures.cases("games")

  private def replay(c: JsObject): List[String] = {
    val id = (c \ "id").get.toString
    val tokens = (c \ "moves").as[List[String]]
    val expected = readOutcome((c \ "outcome").get)
    var sit = situation((c \ "start").as[String])
    var current = outcome(sit)
    val keys = scala.collection.mutable.ArrayBuffer(positionKey(sit))
    var errors = List.empty[String]
    var ply = 0
    val it = tokens.iterator
    while (errors.isEmpty && it.hasNext) {
      val token = it.next()
      ply += 1
      if (current != ongoing) errors ::= s"game $id: continues after the end ($current) at ply $ply"
      else resolve(token, legalMoves(sit)) match {
        case Left(err) => errors ::= s"game $id ply $ply: $err"
        case Right(move) =>
          sit = after(move)
          keys += positionKey(sit)
          val repeated = keys.count(_ == keys.last)
          if (sit.board.history.threefoldRepetition != (repeated >= 3))
            errors ::= s"game $id ply $ply: threefold flag ${sit.board.history.threefoldRepetition} with $repeated occurrences"
          current = outcome(sit)
      }
    }
    if (errors.isEmpty) {
      if (current != expected) errors ::= s"game $id: outcome $current instead of $expected"
      val finalFen = ThaiNumbering.toTcaFen(sit)
      if (finalFen != (c \ "final_fen").as[String]) errors ::= s"game $id: final FEN $finalFen instead of ${(c \ "final_fen").as[String]}"
      val repetitions = keys.count(_ == keys.last)
      if (repetitions != (c \ "final_repetitions").as[Int]) errors ::= s"game $id: final repetitions $repetitions instead of ${(c \ "final_repetitions").as[Int]}"
      if (ply != (c \ "plies").as[Int]) errors ::= s"game $id: $ply plies instead of ${(c \ "plies").as[Int]}"
    }
    errors
  }

  "Thai games" should {

    "have the fixture cases" in {
      all.size must be_>=(3000)
    }

    "replay every game with legal moves and the recorded outcome and final position" in {
      val failures = all.par.flatMap(replay).toList
      val byOutcome = all.groupBy(c => readOutcome((c \ "outcome").get).toString).mapValues(_.size)
      println(s"[thai games] ${all.size} games, ${all.map(c => (c \ "plies").as[Int]).sum} plies, outcomes $byOutcome")
      failures.take(20) must beEmpty
    }
  }
}

class ThaiNumberingTest extends DraughtsTest {

  "Thai start position" should {

    "be eight men per side on two ranks, light moving first" in {
      val sit = Situation(Thai)
      sit.color must_== White
      sit.board.count(White.man) must_== 8
      sit.board.count(Black.man) must_== 8
      ThaiNumbering.toTcaFen(sit) must_== "W:W1,2,3,4,5,6,7,8:B25,26,27,28,29,30,31,32"
      ThaiFixtures.situation("W:W1,2,3,4,5,6,7,8:B25,26,27,28,29,30,31,32").board.pieces must_== sit.board.pieces
      sit.validMoveCount must_== 7
    }

    "use the documented TCA to field mapping" in {
      ThaiNumbering.tcaToField(4) must_== 29 // a1, Light's bottom left corner
      ThaiNumbering.tcaToField(1) must_== 32 // g1, Light's bottom right corner
      ThaiNumbering.tcaToField(29) must_== 4 // h8, the main diagonal 4-29 is a1-h8
      ThaiNumbering.tcaToField(32) must_== 1 // b8
      (1 to 32).map(t => ThaiNumbering.fieldToTca(ThaiNumbering.tcaToField(t))) must_== (1 to 32)
      Thai.boardSize.pos.algebraic(ThaiNumbering.tcaToField(4)) must beSome("a1")
      Thai.boardSize.pos.algebraic(ThaiNumbering.tcaToField(1)) must beSome("g1")
      Thai.boardSize.pos.algebraic(ThaiNumbering.tcaToField(5)) must beSome("h2")
    }

    "be registered as a variant and the only one offered" in {
      Variant.byKey.get("thai") must beSome(Thai)
      Variant(13) must beSome(Thai)
      Variant.byGameType(27) must beSome(Thai)
      Variant.allVariants must_== List(Thai)
      Variant.defaultPlayable must_== Thai
      Variant.default must_== draughts.variant.Standard // what stored games without a variant decode to
    }
  }
}
