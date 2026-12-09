package lidraughts.importer

import draughts.Status
import draughts.variant.{ Thai, ThaiNumbering }
import org.specs2.matcher.ValidationMatchers
import org.specs2.mutable._

/** Thai (TCA 2025) PDNs exactly as makhos-core's to_pdn writes them (engine repo, notation.rs). */
class ThaiImportTest extends Specification with ValidationMatchers {

  // from the normal start position, light wins by capturing every dark piece
  private val fromStart = """[Event "Makhos core sample 1"]
[Site "Limakhos"]
[White "Light player"]
[Black "Dark player"]
[GameType "27"]
[Rules "Makhos 8 (TCA 2025)"]
[Result "1-0"]

1. 6-9 27-24 2. 8-12 25-21 3. 2-6 29-25 4. 4-8 26-23 5. 9-13 24-19 6. 13-17 21x14 7. 7-10 14x7 8. 3x10 31-26 9. 8-11 32-27 10. 11-15 23-18 11. 15x22x31 27-24 12. 31x20 19-15 13. 10x19 30-26 14. 20-24 26-23 15. 19x26 28x19 16. 5-9 19-16 17. 12x19 25-21 18. 9-13 21-17 19. 13x22 1-0"""

  // from a position with Dark to move, a five square capture written in full, a 16 move counter in the FEN
  private val fromPosition = """[Event "Makhos core sample 0"]
[Site "Limakhos"]
[White "Light player"]
[Black "Dark player"]
[GameType "27"]
[Rules "Makhos 8 (TCA 2025)"]
[Result "0-1"]
[SetUp "1"]
[FEN "B:WK6,K7,K8,K9,K17,K18,K20:BK4,K5,K19,K24,K26,29,K32:H23"]

1... 32x14x21x3x12 2. 20x27 5x32 3. 6x24 12-8 4. 24-31 32-27 5. 31x22 8x25 0-1"""

  "Importing a Thai PDN" should {

    "give a finished Thai game from the start position" in {
      ImportData(fromStart, None).preprocess(None) must beSuccess.like {
        case p =>
          p.game.sloppy.variant must_== Thai
          p.initialFen must beNone // the normal start is not a custom position
          p.replay.moves.size must_== 37
          p.game.sloppy.status must_== Status.Mate
          p.game.sloppy.winnerColor must beSome(draughts.White)
          ThaiNumbering.toTcaFen(p.replay.state.situation) must_== "B:W1,6,19,22,26:B"
      }
    }

    "keep the TCA position and the 16 move counter of a game from a position" in {
      ImportData(fromPosition, None).preprocess(None) must beSuccess.like {
        case p =>
          p.game.sloppy.variant must_== Thai
          p.initialFen must beSome
          ThaiNumbering.toTcaFen(p.replay.setup.situation) must_== "B:WK6,K7,K8,K9,K17,K18,K20:BK4,K5,K19,K24,K26,29,K32:H23"
          p.replay.moves.size must_== 9
          p.game.sloppy.winnerColor must beSome(draughts.Black)
      }
    }

    "stop at a move that is not legal" in {
      ImportData(fromStart.replace("1. 6-9", "1. 6-12"), None).preprocess(None).toOption.map(_.replay.moves.size) must beSome(0)
    }
  }
}
