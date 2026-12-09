package lidraughts.draughtsnet

import org.joda.time.DateTime
import org.specs2.mutable.Specification
import play.api.libs.json.Json

import draughts.format.{ FEN, Uci }
import draughts.variant.{ Thai, ThaiNumbering }
import lidraughts.analyse.{ Advice, Info }
import lidraughts.tree.Eval

class ThaiDraughtsnetTest extends Specification {

  import JsonApi.readers._
  import JsonApi.writers._

  "JsonApi" should {

    "export a 33-char Scan position and Scan moves for a Thai game" in {
      val workGame = Work.Game(
        id = "thai0001",
        initialFen = None,
        studyId = None,
        simulId = None,
        variant = Thai,
        moves = List("2723", "0610"),
        finalSquare = false
      )
      val apiGame = JsonApi.fromGame(workGame)
      apiGame.variant must_== Thai
      apiGame.position.value must_== ("W" + ("b" * 8) + ("e" * 16) + ("w" * 8))
      apiGame.position.value.length must_== 33
      apiGame.moves must_== "27-23 6-10"
    }

    "fold step-by-step multi-jump UCIs into a single Scan capture move" in {
      val fen = FEN(ThaiNumbering.tcaFenToServer("W:W5:B9,18,26"))
      val workGame = Work.Game(
        id = "thai0002",
        initialFen = Some(fen),
        studyId = None,
        simulId = None,
        variant = Thai,
        moves = List("28191003", "191003", "1003"),
        finalSquare = false
      )
      val apiGame = JsonApi.fromGame(workGame)
      apiGame.position.value.length must_== 33
      apiGame.moves must_== "28x3x24x15x7"
    }

    "write Move and Analysis work JSON with variant thai" in {
      val workGame = Work.Game(
        id = "thai0003",
        initialFen = None,
        studyId = None,
        simulId = None,
        variant = Thai,
        moves = List("2723"),
        finalSquare = false
      )
      val moveWork = Work.Move(
        _id = Work.Id("move1234"),
        game = workGame,
        currentFen = FEN("W:W25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8:H0:F1"),
        level = 8,
        clock = Some(Work.Clock(wtime = 30000, btime = 29000, inc = 3)),
        tries = 0,
        lastTryByKey = None,
        acquired = None,
        createdAt = DateTime.now
      )
      val moveJson = Json.toJson[JsonApi.Work](JsonApi.moveFromWork(moveWork))
      (moveJson \ "variant").as[String] must_== "thai"
      (moveJson \ "work" \ "type").as[String] must_== "move"
      (moveJson \ "work" \ "level").as[Int] must_== 8
      (moveJson \ "position").as[String].length must_== 33

      val anaWork = Work.Analysis(
        _id = Work.Id("anal1234"),
        sender = Work.Sender(Some("alice"), None, mod = false, system = false),
        game = workGame,
        startPly = 0,
        tries = 0,
        lastTryByKey = None,
        acquired = None,
        skipPositions = List(0),
        createdAt = DateTime.now
      )
      val anaJson = Json.toJson[JsonApi.Work](JsonApi.analysisFromWork(5000000)(anaWork))
      (anaJson \ "variant").as[String] must_== "thai"
      (anaJson \ "work" \ "type").as[String] must_== "analysis"
      (anaJson \ "nodes").as[Int] must_== 5000000
      (anaJson \ "skipPositions").as[List[Int]] must_== List(0)
    }

    "parse PostMove and PostAnalysis with Thai multi-jump PVs" in {
      val moveBody = Json.parse(
        """{
          |  "draughtsnet": {"version": "1.0.0", "python": "rust/makhos-draughtsnet 0.1.0", "apikey": "abcd1234"},
          |  "scan": {"name": "Makhos 0.1.0"},
          |  "move": {"bestmove": "2803", "taken": "241507"}
          |}""".stripMargin
      ).as[JsonApi.Request.PostMove]
      moveBody.move.uci must_== Some(Uci.Move(ThaiNumbering.tcaToPos(5), ThaiNumbering.tcaToPos(30)))
      moveBody.move.taken must_== "241507"

      val anaBody = Json.parse(
        """{
          |  "draughtsnet": {"version": "1.0.0", "apikey": "abcd1234"},
          |  "scan": {"name": "Makhos 0.1.0", "options": {"threads": "1", "hash": "8"}},
          |  "analysis": [
          |    {"skipped": true},
          |    {"pv": "28191003 0610", "score": {"cp": 150}, "time": 25, "nodes": 12000, "nps": 480000, "depth": 8},
          |    {"pv": "", "score": {"win": 0}, "time": 0, "nodes": 0, "nps": 0, "depth": 0}
          |  ]
          |}""".stripMargin
      ).as[JsonApi.Request.PostAnalysis]
      anaBody.analysis.size must_== 3
      anaBody.analysis(0) must_== Some(Left(JsonApi.Request.Evaluation.Skipped))
      val ev = anaBody.analysis(1).get.right.get
      ev.pv.map(_.uci) must_== List("28191003", "0610")
      ev.score.cp must_== Some(Eval.Cp(150))
      anaBody.analysis(2).get.right.get.isWin must beTrue
    }
  }

  "UciToPdn" should {

    "convert a Thai multi-jump UCI variation into PDN and format advice in TCA" in {
      val fen = ThaiNumbering.tcaFenToServer("W:W5:B9,18,26")
      val sit = draughts.format.Forsyth.<<@(Thai, fen).get
      val uci = Uci("28191003").get
      val pdnMoves = UciToPdn(sit, List(uci)).toOption.get
      pdnMoves must_== List("28x3")

      val prev = Info(ply = 0, eval = Eval(Some(Eval.Cp(100)), None, None))
      val info = Info(ply = 1, eval = Eval(Some(Eval.Cp(-250)), None, Some(uci)), variation = pdnMoves)
      val advice = Advice(prev, info).get
      advice.makeComment(withEval = false, withBestMove = true, ThaiNumbering.serverMoveToTca) must contain("Best move was 5x30.")
    }
  }
}
