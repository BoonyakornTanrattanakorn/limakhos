# Phase 2, server half: Thai is the game

Branch `limakhos/phase2-server` (from `limakhos/phase1-thai-variant`). The `ui/` half (draughtsground, i18n) is done
elsewhere; this file lists what the server does and what the client may rely on.

Thai: variant id 13, key `thai`, PDN game type 27, board `Pos64`. TCA square number = `33 - server field`. All TCA
knowledge is in `draughts.variant.ThaiNumbering`; the wire format of the server (uci, FEN, dests, SAN in `move` events
and `steps`) stays in **server field numbers**, TCA appears only in exported/imported PDN and in what the client
displays.

## What changed

### Rating category (Thai games can be rated)

| Where | Change |
|---|---|
| `rating/PerfType` | `PerfType.Thai` (id 24, key `thai`, name "Thai"), also in `byVariant`, `variantOf`, `all`. |
| `user/Perfs` | `Perfs.thai`, BSON read/write (`thai`), `variantLens`, `perfsMap`, `apply(PerfType)`, `Leaderboards.thai`. |
| `user/RankingApi`, `User` | Thai leaderboard fetched; Thai is the first row of "best perfs". |
| `history/*` | `History.thai`, `HistoryApi.add` records Thai rating points, rating chart lists only the Thai series (`name: "Thai"`). |
| `round/PerfsUpdater` | Glicko update of `thai` for Thai games (`ratingVariant.thai`). |
| `game/PerfPicker` | no change needed: any non standard variant maps to `variant.key`, so Thai games use perf `thai` whatever the clock. |

The speed perfs (bullet ... correspondence) belong to the Standard variant, so Thai games never touch them: there is
one Thai rating for all time controls.

### Thai is the only playable variant, and the default

Hidden, not deleted: `PerfType.all` and `Variant.all` still know every variant (stored data decodes, ids/keys/game
types resolve). The lists that feed UI, forms and pools are Thai only:

* `Variant.allVariants = List(Thai)`, new `Variant.defaultPlayable = Thai` (`Variant.default` stays Standard: it is what
  a stored game without a variant decodes to).
* `PerfType.nonPuzzle / leaderboardable / variants / variantsPlus = List(Thai)`.
* `setup/Config`: `variants`, `variantsWithVariants` = Thai; `variantDefault = Thai`; AI = Thai + from position;
  from-position games take a Thai FEN (`fromPositionVariants = Thai`, `Positional.fenGame` parses and instantiates
  them as `Thai` rather than `FromPosition` 10×10). `ApiConfig` also defaults to `Thai`. `FilterConfig` (lobby filter) = Thai.
  `SetupHelper` choice lists = Thai (+ "from position" where it was offered). Hook, friend and AI forms therefore only
  accept `variant=13` (and `FromPosition=3` with `fenVariant=13`).
* Defaults of `Setup`, `Editor`, `UserAnalysis` controllers and the setup FEN preview are Thai
  (`/analysis`, `/editor` open Thai; `/analysis/thai/<server FEN>` works).
* Lobby pools (`pool/PoolList`): **3+2, 5+3, 12+5**, all rated Thai (`PoolConfig.perfType = PerfType.Thai`,
  `GameStarter` starts a Thai game). Unlimited and correspondence games are not pooled; they exist as friend challenges
  (`timeMode` unlimited/correspondence, unchanged lidraughts behaviour) and lobby seeks. There is no pool for them in
  lidraughts' design (a pool needs a clock).
* Challenges: Thai accepted as from-position variant (`Challenge.fromPositionVariants`, `FromPosition` falls back to
  `Thai` when `fenVariant` is omitted), rematches keep the initial position (`Rematcher`).
* Tournaments: only Thai can be chosen (`DataForm.validVariants`, forms default to Thai), swiss likewise
  (`SwissForm`), simuls (`SimulForm`, `CrudForm`). **The automatic tournament schedule is switched off**
  (`tournament.scheduler.enabled = false` in `conf/base.conf`): it creates daily/weekly/shield tournaments of the
  other variants. Users and admins can still create Thai tournaments.
* TV: channels are `best` (rated Thai games) and `thai`, plus `bot` and `computer`.
* User profile and leaderboard pages show the Thai rating only.
* Not done (Phase 4 / out of scope): the **puzzle** module still serves its Standard/Frisian/Russian puzzles and its
  menu entries; Thai puzzles need `PerfType.PuzzleThai`, Mongo collections `puzzle_thai*`, `Pref.puzzleVariants`.

### Game flow (TCA 2025)

| Rule | Server behaviour |
|---|---|
| Threefold repetition (art. 13), 16 moves without capture or man move (art. 14/16) | **Automatic draws.** `Thai.specialDraw` / `Board.autoDraw` make `Situation.status = Draw`, `Game.update` sets the status, `Player.moveFinish` finishes the game (`Status.Draw`, no winner). The `move` event never carries `threefold: true` for Thai and the game JSON `game.threefold` is false, so nothing offers or auto-claims a draw (`Game.threefoldClaimable`). `Drawer.claim` and `Drawer.autoThreefold` refuse Thai games. |
| No draw offers (art. 15) | `Game.playerCanOfferDraw` and `Game.drawable` are false for Thai; `Drawer.yes/no` do nothing; the "draw-force" (opponent left) path is closed too. The bot API uses the same checks. |
| Running out of time always loses (art. 21) | `Finisher.outOfTime` uses `Game.winnerOnFlag` (= the opponent) in every case, there is no "insufficient material" outcome. Status `Outoftime`. |
| Stalemate / no legal move = loss | unchanged lidraughts logic (`Status.Mate`, the player to move loses). |
| Capture in progress | The round flow plays a capture jump by jump (`DraughtsGame.apply(orig, dest)`, ghosts = already captured pieces). New in `Thai`: `finalizeBoard` ends the move when the jumping piece cannot capture again or when a man was crowned by the capture; while a capture is open only that piece may move (`validMoves`, `validMovesFrom`). Phase 1 only tested whole-route play; `ThaiStepByStepTest` now replays all 3007 fixture games jump by jump. |

### PDN (TCA notation, game type 27)

Export (`game/PdnDump`, used by game export, API, analysis board export):
* tags `[GameType "27"]`, `[Rules "Makhos 8 (TCA 2025)"]`, `[Result "1-0" | "0-1" | "1/2-1/2" | "*"]` (always the chess
  style results, the same as makhos-core; the draughts style `2-0` is never used for Thai). `[SetUp "1"]` and
  `[FEN ...]` only when the game did not start from the Thai start position, FEN in TCA numbers
  (`W|B:W...:B...[:H<n>]`, king = `K` prefix, `H` only when > 0), exactly makhos-core's format.
* moves in TCA short notation (`8-11`, `5x30`), the full path (`5x14x23x30`) only when another legal capture has the
  same start and end square (`Replay.thaiPdnMoves`, uses `ThaiNumbering.notation`, the rule makhos-core follows).
* never algebraic.

Import (`Parser.full`, used by the importer and the analysis board "paste PDN"): when the tags say Thai
(`GameType 27`, `Variant "Thai"`, or a `Rules` tag containing "makhos"), move text, variations, FEN comments and the
`FEN` tag are converted from TCA to server numbers before anything else sees them. `Parser.moves` (internal game
storage, replays) is **not** converted. A Thai game from the normal start is not treated as "from position".

### JSON (what the client may rely on)

* `variant` objects (game JSON, round JSON, analysis JSON, from `game.JsonView.variantWriter`) now have, for Thai only:
  `"tca": true` (display squares with TCA numbers, `33 - field`) and `"drawOffers": false` (no draw button, no
  offer/accept/decline flow, no "claim draw" button; the server ignores the messages anyway).
  Other variants do not have these two keys.
* `data.game.variant = {key: "thai", name: "Thai", short: "Thai", gameType: 27, board: {key: "64", size: [8, 8]}, tca: true, drawOffers: false}`.
* `game.threefold` is never true for Thai; `move` events never have `threefold: true`. A draw arrives as an ordinary
  `status` change (`{id: 34, name: "draw"}`, no `winner`) on the `move` event that causes it (and on `endData`).
* FEN, `uci` (`"2420"`), `dests`, `san` strings in `move` events, `steps`, `lastMove`: **server numbers**. The server
  FEN of the start is `W:W25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8:H0:F1`. Display TCA = `33 - n` of every number.
* Board orientation is unchanged (Light at the bottom for White; field 29 = a1 = TCA 4, field 32 = g1 = TCA 1,
  field 4 = h8 = TCA 29, main diagonal TCA 4-29).
* Moves are sent and acknowledged jump by jump, like Russian: after the first jump of a multi capture the `move` event
  has `dests` for the jumping piece only and `captLen` = longest remaining route. In Thai a man crowned by a capture
  ends its move, a piece may re-cross squares emptied earlier in the same move, and routes need not be maximal
  (any route that cannot be continued).
* Ratings: perf key `thai` (`perfs.thai`, rating charts, leaderboards `thai`, pools' `perf: "Thai"`, hook `perf: "Thai"`,
  hook/seek JSON `variant: "thai"`). Rating chart data has one series named `Thai`.
* Pools: `lobby` pools JSON lists `3+2`, `5+3`, `12+5`.

## Verification

All checks ran in Docker (`eclipse-temurin:8-jdk-jammy` / `sbt 0.13.18` / `node:14` + `mongo:4.0`):

* Full app compile & stage (`docker build --target build`, `sbt stage`): PASS.
* `draughts` (`sbt "project draughts" test`): 21 passed, 0 failed, 3 skipped (upstream perf benchmarks) — includes `ThaiPerftTest` (4), `ThaiMovesTest` (2), `ThaiGamesTest` (2), `ThaiNumberingTest` (3), `ThaiStepByStepTest` (3), `ThaiPdnTest` (7).
* `game` (`sbt "project game" test`): 12 passed, 0 failed (`ThaiGameFlowTest`).
* `importer` (`sbt "project importer" test`): 5 passed, 0 failed, 1 skipped (upstream perf benchmark) — includes `DataFormTest` (2), `ThaiImportTest` (3).
* `user` (9/9), `common` (39/39), `evaluation` (8/8), `security` (4/4), `shutup` (12/12): all passed.
* Live app check (`docker compose -p lk-server`, port 9664):
  * `GET /` (200) and `Accept: application/vnd.lidraughts.v3+json`: `pools` = `["3+2", "5+3", "12+5"]`, `filter.variant` = `["thai"]`.
  * `GET /setup/hook`, `/setup/friend`, `/setup/ai`, `/setup/filter` (XHR): Thai (`value="13"`) present (plus FromPosition `value="3"` where applicable); Standard/Frisian/Russian/Brazilian/Antidraughts/Breakthrough/Frysk absent.
  * `GET /editor`, `/analysis`, `/player`, `/tv`: default to Thai and list only Thai.
  * Signup two accounts, create rated Thai friend challenge (`variant=13`, `mode=1`, `5+3`), accept: game JSON has `variant.key="thai"`, `gameType=27`, `tca=true`, `drawOffers=false`, `rated=true`, `perf="thai"`, Thai `initialFen`.
  * `GET /game/export/:id`: PDN has `[GameType "27"]` and `[Rules "Makhos 8 (TCA 2025)"]`.
  * `POST /setup/friend` with `variant=11` (Russian): rejected with HTTP 400.
  * Tournament auto-scheduler did not start (`tournament.scheduler.enabled = false`).

Fixes applied to get the Phase 2 test suite compiling and passing:

1. `modules/draughts/src/test/ThaiPlayPdnTest.scala`: explicit `: Color` type annotation on `var side` (Scala 2.11 inferred a refined `Product with Serializable` type on `if/else` of `White`/`Black`), and corrected two handcrafted test positions (`W:W9,11:B14,16,23` because `12` had a longer `12x19x26` capture, and `1... 18x2 2. 10-14` because `18x9` continues to `18x9x2`).
2. `modules/game/src/test/ThaiGameFlowTest.scala`: moved `import play.api.libs.json.Json` to top-level imports so it is not shadowed by `private def play`, and changed the Russian threefold control test to 2v2 kings (`W:WK31,K32:BK1,K2`) because Russian's 1v1 king ending auto-draws in 10 plies (FMJD 64 rule 7.2.8).

## How to verify

```sh
# draughts rules, PDN, step by step play (about 1 minute plus startup)
sbt "project draughts" test
# game flow rules and PdnDump, importer
sbt "project game" test "project importer" test
# everything still compiles
sbt compile
```

(`PHASE0-BUILD.md` and `PHASE1-THAI.md` describe the Docker route; these commands run in the same container.)

Tests added:

| Spec | What it proves |
|---|---|
| `draughts/ThaiStepByStepTest` | every fixture game (3007, 102k plies) played jump by jump reaches the same position, repetition count and outcome as whole route play; capture stays open only for the jumping piece; a man crowned by capture ends its move. |
| `draughts/ThaiPdnTest` | TCA number conversion; Thai PDN detection; for every fixture game: write PDN, import, same final position, same number of moves, moves written back identical to makhos-core's notation; and 106 games written by makhos-core's own `to_pdn` (`src/test/resources/thai/makhos-core-pdn.json`, verbatim output, generated from the engine repo at `2feaabc`) import with the same final FEN and give the same notation back. |
| `game/ThaiGameFlowTest` | no draw offers (Thai) vs control (Russian), automatic threefold and 16 move draw with `threefold:false` events (Russian control keeps the claim), flag winner, `PdnDump` output in TCA with makhos-core results, custom start as TCA FEN, parser round trip, a capture made jump by jump written as `9x27`. |
| `importer/ThaiImportTest` | `ImportData.preprocess` on makhos-core PDNs: variant Thai, no `from position`, TCA FEN with `H` counter read, illegal move stops the replay. |
| `draughts/ThaiFixturesTest` | `Variant.allVariants == List(Thai)`, `defaultPlayable`. |

The makhos-core sample file was produced with a throwaway crate that depends on `crates/makhos-core` by path (engine repo
untouched): it plays 106 games of `games.json` (all with long notation, all draws, the scripted ones, every 90th),
writes `to_pdn`, checks `from_pdn` reads it back, and dumps `{pdn, plies, final_fen, notations}`.
The other direction (PDN written by the Scala server read by makhos-core `from_pdn`) was checked by hand once on the
exported text of the same games (see the results section).

## Open issues

* Computer analysis and play vs AI for Thai need Phase 3 (draughtsnet client, `Game.analysableVariants` still lists no
  Thai, so no "request analysis" button and no automatic analysis for imported games).
* `Annotator` and study PDN export still write server numbers in analysis comments/variations for Thai.
* Puzzles, practice, openings (explorer) for Thai are Phase 4. The puzzle menu entries are not hidden.
* i18n: `variantTitle` falls back to `Variant.title` (English) for Thai; no translated string keys exist.
* The from-position setup/editor take **server-numbered** FENs (what `Forsyth` reads), the PDN `FEN` tag is TCA. The
  board editor UI must convert if it should show TCA numbers.
* The profile still computes "best rating"/stats through `PerfType.standard` for a few legacy features; with Thai only
  they show the default 1500.
