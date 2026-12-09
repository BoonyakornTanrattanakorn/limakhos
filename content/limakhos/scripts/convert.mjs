// Phase 4 content conversion: Limakhos engine-repo content (TCA numbering) -> lidraughts data files (server numbering).
//
//   node --experimental-strip-types content/limakhos/scripts/convert.mjs --src <path to the limakhos engine repo>
//
// Node 22.6+ (the flag is not needed on 23.6+). No npm dependencies. Output goes to content/limakhos/data/ and is committed,
// so importing never needs the engine repo. All numbering knowledge mirrors modules/draughts/.../variant/ThaiNumbering.scala:
//   server field = 33 - TCA square, Thai FEN `W|B:W<pieces>:B<pieces>[:H<n>]` with K for kings.
// The Scala test ThaiContentTest replays every generated artifact through the real Thai variant.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, '..', 'data');
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};
const src = resolve(arg('src', join(here, '..', '..', '..', '..', 'limakhos')));
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------- numbering

const FIELDS = 32;
const tcaToField = (tca) => {
  if (!Number.isInteger(tca) || tca < 1 || tca > FIELDS) throw new Error(`TCA square out of range: ${tca}`);
  return FIELDS + 1 - tca;
};
const pad2 = (n) => String(n).padStart(2, '0');

/** Parse a makhos-core FEN (TCA numbers). Returns { turn, white: Map, black: Map, clock }. Maps are field -> 'man' | 'king'. */
function parseTcaFen(fen) {
  const parts = fen.trim().split(':');
  const turn = parts[0].toUpperCase();
  if (turn !== 'W' && turn !== 'B') throw new Error(`bad side to move in ${fen}`);
  const sides = { W: new Map(), B: new Map() };
  let clock = 0;
  for (const part of parts.slice(1)) {
    if (!part) continue;
    const head = part[0].toUpperCase();
    if (head === 'W' || head === 'B') {
      for (const tok of part.slice(1).split(',').filter(Boolean)) {
        const king = tok[0].toUpperCase() === 'K';
        const sq = tcaToField(Number(king ? tok.slice(1) : tok));
        if (sides.W.has(sq) || sides.B.has(sq)) throw new Error(`duplicate square in ${fen}`);
        sides[head].set(sq, king ? 'king' : 'man');
      }
    } else if (head === 'H') {
      clock = Number(part.slice(1));
    } else throw new Error(`unknown FEN section ${part} in ${fen}`);
  }
  return { turn, white: sides.W, black: sides.B, clock };
}

/** Server FEN exactly as Forsyth >> writes it: pieces ascending by field, `:H<clock>:F<full move>`. */
function serverFen({ turn, white, black, clock }, ply = turn === 'W' ? 0 : 1) {
  const list = (m) =>
    [...m.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([sq, role]) => (role === 'king' ? 'K' : '') + sq)
      .join(',');
  return `${turn}:W${list(white)}:B${list(black)}:H${clock}:F${1 + Math.floor(ply / 2)}`;
}

/** Ply of a position as the server derives it from `F` and the side to move (SituationPlus.turns). */
const rootPly = (turn) => (turn === 'W' ? 0 : 1);

function tcaFenToServer(fen) {
  const p = parseTcaFen(fen);
  return { fen: serverFen(p), ply: rootPly(p.turn), turn: p.turn, parsed: p };
}

/** Hops of a TCA move token. `9x18x27` -> [[9,18],[18,27]], `21-17` -> [[21,17]]. Short capture form `5x30` is a single pair. */
function hops(token) {
  const sep = token.includes('x') ? 'x' : '-';
  const sq = token.split(sep).map(Number);
  if (sq.length < 2 || sq.some((n) => !Number.isInteger(n))) throw new Error(`bad move ${token}`);
  const out = [];
  for (let i = 0; i + 1 < sq.length; i++) out.push([sq[i], sq[i + 1]]);
  return { capture: sep === 'x', hops: out };
}
const hopUci = ([a, b]) => pad2(tcaToField(a)) + pad2(tcaToField(b));
const origDestUci = (token) => {
  const { hops: h } = hops(token);
  return pad2(tcaToField(h[0][0])) + pad2(tcaToField(h[h.length - 1][1]));
};

// ---------------------------------------------------------------- ids

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function stableId(key, size) {
  const h = createHash('sha1').update(key).digest();
  let s = '';
  for (let i = 0; i < size; i++) s += ALNUM[h[i] % ALNUM.length];
  return s;
}
const sha = (s) => createHash('sha1').update(s).digest('hex');

// ---------------------------------------------------------------- Thai rules validator

const FIELD_COORDS = Array.from({ length: FIELDS + 1 }, (_, f) => {
  if (f === 0) return null;
  const y = Math.floor((f - 1) / 4) + 1;
  const x = ((f - 1) % 4) + 1;
  const col = y % 2 === 1 ? 2 * x : 2 * x - 1;
  return { y, col };
});

function stepField(f, dy, dcol) {
  const { y, col } = FIELD_COORDS[f];
  const y2 = y + dy;
  const col2 = col + dcol;
  if (y2 < 1 || y2 > 8 || col2 < 1 || col2 > 8) return null;
  const x2 = y2 % 2 === 1 ? col2 / 2 : (col2 + 1) / 2;
  return (y2 - 1) * 4 + x2;
}

const ALL_DIRS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];
const FWD_DIRS = {
  W: [
    [-1, -1],
    [-1, 1],
  ],
  B: [
    [1, -1],
    [1, 1],
  ],
};
const PROMO_Y = { W: 1, B: 8 };

function validateThaiBoard(pos) {
  if (pos.white.size === 0 || pos.black.size === 0) return 'missing pieces for a side';
  for (const [sq, role] of pos.white) if (role === 'man' && FIELD_COORDS[sq].y === PROMO_Y.W) return `white man on promo rank field ${sq}`;
  for (const [sq, role] of pos.black) if (role === 'man' && FIELD_COORDS[sq].y === PROMO_Y.B) return `black man on promo rank field ${sq}`;
  return null;
}

function legalThaiMoves(pos) {
  const mine = pos.turn === 'W' ? pos.white : pos.black;
  const theirs = pos.turn === 'W' ? pos.black : pos.white;
  const promoY = PROMO_Y[pos.turn];
  const captures = [];

  for (const [start, role] of mine) {
    const isMan = role === 'man';
    const dirs = isMan ? FWD_DIRS[pos.turn] : ALL_DIRS;
    const isEmpty = (sq, taken) => sq !== null && (sq === start || (!mine.has(sq) && (!theirs.has(sq) || taken.includes(sq))));
    const isEnemy = (sq, taken) => sq !== null && theirs.has(sq) && !taken.includes(sq);

    function walk(cur, landings, taken) {
      let extended = false;
      function jump(captured, landing) {
        extended = true;
        const nl = [...landings, landing];
        const nt = [...taken, captured];
        if (isMan && FIELD_COORDS[landing].y === promoY) {
          captures.push({ orig: start, landings: nl, taken: nt, promotes: true });
        } else {
          walk(landing, nl, nt);
        }
      }
      for (const [dy, dcol] of dirs) {
        if (isMan) {
          const next = stepField(cur, dy, dcol);
          if (isEnemy(next, taken)) {
            const landing = stepField(next, dy, dcol);
            if (isEmpty(landing, taken)) jump(next, landing);
          }
        } else {
          let s = stepField(cur, dy, dcol);
          while (s !== null && isEmpty(s, taken)) s = stepField(s, dy, dcol);
          if (isEnemy(s, taken)) {
            const landing = stepField(s, dy, dcol);
            if (isEmpty(landing, taken)) jump(s, landing);
          }
        }
      }
      if (!extended && taken.length > 0) {
        captures.push({ orig: start, landings, taken, promotes: false });
      }
    }
    walk(start, [], []);
  }
  if (captures.length > 0) return captures;

  const quiets = [];
  for (const [start, role] of mine) {
    const isMan = role === 'man';
    const dirs = isMan ? FWD_DIRS[pos.turn] : ALL_DIRS;
    for (const [dy, dcol] of dirs) {
      if (isMan) {
        const to = stepField(start, dy, dcol);
        if (to !== null && !mine.has(to) && !theirs.has(to)) {
          quiets.push({ orig: start, landings: [to], taken: [], promotes: FIELD_COORDS[to].y === promoY });
        }
      } else {
        let to = stepField(start, dy, dcol);
        while (to !== null && !mine.has(to) && !theirs.has(to)) {
          quiets.push({ orig: start, landings: [to], taken: [], promotes: false });
          to = stepField(to, dy, dcol);
        }
      }
    }
  }
  return quiets;
}

function applyThaiMove(pos, move) {
  const next = {
    turn: pos.turn === 'W' ? 'B' : 'W',
    white: new Map(pos.white),
    black: new Map(pos.black),
    clock: pos.clock,
  };
  const mine = pos.turn === 'W' ? next.white : next.black;
  const theirs = pos.turn === 'W' ? next.black : next.white;
  const role = mine.get(move.orig);
  mine.delete(move.orig);
  for (const sq of move.taken) theirs.delete(sq);
  const dest = move.landings[move.landings.length - 1];
  mine.set(dest, move.promotes ? 'king' : role);
  next.clock = move.taken.length > 0 || role === 'man' ? 0 : pos.clock + 1;
  return next;
}

function resolveThaiToken(pos, token) {
  const { capture, hops: h } = hops(token);
  const legal = legalThaiMoves(pos);
  const fields = [tcaToField(h[0][0]), ...h.map(([, b]) => tcaToField(b))];
  if (!capture) {
    if (fields.length !== 2) throw new Error(`bad quiet move ${token}`);
    const matches = legal.filter((m) => m.taken.length === 0 && m.orig === fields[0] && m.landings[0] === fields[1]);
    if (matches.length !== 1) throw new Error(`illegal quiet move ${token}`);
    return matches[0];
  }
  const exact = legal.filter((m) => {
    if (m.taken.length === 0 || m.orig !== fields[0] || m.landings.length !== fields.length - 1) return false;
    return m.landings.every((sq, i) => sq === fields[i + 1]);
  });
  if (exact.length === 1) return exact[0];
  if (fields.length === 2) {
    const shortMatches = legal.filter((m) => m.taken.length > 0 && m.orig === fields[0] && m.landings[m.landings.length - 1] === fields[1]);
    if (shortMatches.length === 1) return shortMatches[0];
    if (shortMatches.length > 1) throw new Error(`ambiguous short capture ${token}`);
  }
  throw new Error(`illegal capture ${token}`);
}

function validatePuzzle(p, parsedPos) {
  const boardErr = validateThaiBoard(parsedPos);
  if (boardErr) return boardErr;
  let pos = parsedPos;
  try {
    const setupMove = resolveThaiToken(pos, p.setup);
    // Puzzle.initialMove resolves by (orig, dest) without fullCapture path
    const origDestMatches = legalThaiMoves(pos).filter(
      (m) => m.orig === setupMove.orig && m.landings[m.landings.length - 1] === setupMove.landings[setupMove.landings.length - 1],
    );
    if (origDestMatches.length !== 1) return `ambiguous setup ${p.setup}`;
    pos = applyThaiMove(pos, setupMove);
    if (!Array.isArray(p.solution) || p.solution.length === 0) return 'empty solution';
    for (let i = 0; i < p.solution.length; i++) {
      const m = resolveThaiToken(pos, p.solution[i]);
      pos = applyThaiMove(pos, m);
    }
  } catch (err) {
    return err.message;
  }
  return null;
}

// ---------------------------------------------------------------- puzzles

function convertPuzzles() {
  const raw = JSON.parse(readFileSync(join(src, 'web/public/puzzles/puzzles.json'), 'utf8'));
  if (raw.count !== raw.puzzles.length) throw new Error('puzzles.json count mismatch');
  const rejected = [];
  const puzzles = [];
  for (const p of raw.puzzles) {
    const { fen, turn, parsed } = tcaFenToServer(p.fen);
    const err = validatePuzzle(p, parsed);
    if (err) {
      rejected.push({ id: p.id, reason: err });
      continue;
    }
    // Trim a trailing opponent reply (even-length solution) so `lines` always ends on the solver's winning move.
    // Otherwise lidraughts' moveTest would stop mid-sequence if the trailing opponent reply is a multi-capture.
    const solverMoves = p.solution.length % 2 === 0 ? p.solution.slice(0, -1) : p.solution;
    const chain = solverMoves.flatMap((move) => hops(move).hops.map(hopUci));
    let lines = true;
    for (let i = chain.length - 1; i >= 0; i--) lines = { [chain[i]]: lines };
    const depth = Math.floor((1 + chain.length) / 2); // Line.minDepth for a single chain
    puzzles.push({
      srcId: p.id,
      fen,
      history: [origDestUci(p.setup)],
      white: turn === 'B', // the solver is the side that did NOT make the setup move
      lines,
      depth,
      rating: p.rating,
      themes: p.themes,
      tca: { fen: p.fen, setup: p.setup, solution: p.solution },
    });
  }
  // Deterministic shuffle. lidraughts hands out puzzles in id order inside a rating window (Selector), so ids must
  // not correlate with rating.
  puzzles.sort((a, b) => (sha('limakhos-puzzle:' + a.srcId) < sha('limakhos-puzzle:' + b.srcId) ? -1 : 1));
  puzzles.forEach((p, i) => (p.order = i + 1));
  const ratings = puzzles.map((p) => p.rating);
  return {
    variant: 'thai',
    source: 'web/public/puzzles/puzzles.json',
    sourceVersion: raw.version,
    sourceCount: raw.puzzles.length,
    rejectedCount: rejected.length,
    rejected,
    count: puzzles.length,
    ratingRange: [Math.min(...ratings), Math.max(...ratings)],
    puzzles,
  };
}

// ---------------------------------------------------------------- shared study helpers

const charOf = (field) => String.fromCharCode(35 + field - 1); // UciCharPair: chr(35 + Pos.hashCode), hashCode = field - 1
const startTca = 'W:W1,2,3,4,5,6,7,8:B25,26,27,28,29,30,31,32';

/** Replay quiet moves (opening lines are all quiet). Returns the node chain with server uci/san/fen. */
function replayQuiet(moves) {
  const pos = parseTcaFen(startTca);
  const nodes = [];
  moves.forEach((token, i) => {
    const { capture, hops: h } = hops(token);
    if (capture) throw new Error(`opening line contains a capture (${token}); extend replayQuiet`);
    const [from, to] = [tcaToField(h[0][0]), tcaToField(h[0][1])];
    const mine = pos.turn === 'W' ? pos.white : pos.black;
    const theirs = pos.turn === 'W' ? pos.black : pos.white;
    if (mine.get(from) !== 'man') throw new Error(`no man on ${h[0][0]} for ${token}`);
    if (mine.has(to) || theirs.has(to)) throw new Error(`${token}: destination occupied`);
    // forward = towards the far rank: Light (W) moves up in TCA numbers, i.e. down in field numbers.
    if (pos.turn === 'W' ? !(to < from) : !(to > from)) throw new Error(`${token}: not a forward move`);
    mine.delete(from);
    mine.set(to, 'man');
    pos.turn = pos.turn === 'W' ? 'B' : 'W';
    pos.clock = 0; // a man move resets the 16 move counter
    const ply = i + 1;
    nodes.push({
      i: charOf(from) + charOf(to),
      p: ply,
      u: pad2(from) + pad2(to),
      s: `${from}-${to}`, // Dumper: orig.shortKey + "-" + dest.shortKey
      f: serverFen(pos, ply),
      tca: token,
    });
  });
  return nodes;
}

function chainTree(nodes) {
  let child = [];
  for (let k = nodes.length - 1; k >= 0; k--) {
    const { tca, ...n } = nodes[k];
    child = [{ ...n, n: child }];
  }
  return child; // children of the root
}

const comment = (key, text) => ({ id: stableId('comment:' + key, 4), text, by: 'l' });

// ---------------------------------------------------------------- openings

async function loadTs(rel) {
  return import(pathToFileURL(join(src, rel)).href);
}

async function convertOpenings() {
  const { FORMATIONS, OPENING_BOOK } = await loadTs('web/src/study/openings.ts');
  const studies = FORMATIONS.map((f) => {
    const lines = OPENING_BOOK.filter((l) => l.formationId === f.id);
    return {
      key: `opening-${f.id}`,
      id: stableId('study:opening-' + f.id, 8),
      name: `Thai opening: ${f.nameEn}`,
      nameTh: f.nameTh,
      description: `${f.summaryEn}\n\n${f.summaryTh}`,
      chapters: lines.map((l, idx) => {
        const nodes = replayQuiet(l.moves);
        return {
          key: l.id,
          id: stableId('chapter:' + l.id, 8),
          order: idx + 1,
          name: l.nameEn.slice(0, 80),
          orientation: l.side === 'light' ? 'white' : 'black',
          rootFen: serverFen(parseTcaFen(startTca), 0),
          rootPly: 0,
          comments: [comment(l.id, `${l.noteEn}\n\n${l.noteTh}`)],
          description: `${l.variationEn} / ${l.variationTh}`,
          children: chainTree(nodes),
          tcaMoves: l.moves,
        };
      }),
    };
  });

  // Opening-name table, keyed by position (the first three FEN sections: side to move and both piece lists).
  // Every ply-prefix of every line is an entry. A prefix that equals a whole line is named after that line, a prefix
  // shared by lines of one formation after the formation, and a prefix shared by several formations stays unnamed.
  const byPrefix = new Map(); // "6-10 27-23" -> lines
  for (const l of OPENING_BOOK)
    for (let n = 1; n <= l.moves.length; n++) {
      const k = l.moves.slice(0, n).join(' ');
      byPrefix.set(k, [...(byPrefix.get(k) ?? []), l]);
    }
  const formationById = new Map(FORMATIONS.map((f) => [f.id, f]));
  const table = new Map(); // fen key -> entry (a position can be reached by transposition; the most specific name wins)
  for (const [prefix, lines] of byPrefix) {
    const moves = prefix.split(' ');
    const exact = lines.find((l) => l.moves.length === moves.length);
    const formations = new Set(lines.map((l) => l.formationId));
    let entry;
    if (exact && lines.length === 1) {
      entry = { code: exact.id, name: exact.nameEn, nameTh: exact.nameTh, specificity: 3, ply: moves.length, line: exact.id };
    } else if (formations.size === 1) {
      const f = formationById.get([...formations][0]);
      entry = { code: f.id, name: f.nameEn, nameTh: f.nameTh, specificity: 1, ply: moves.length, line: lines[0].id };
    } else continue;
    const nodes = replayQuiet(moves);
    const last = nodes[nodes.length - 1];
    const key = last.f.split(':').slice(0, 3).join(':');
    const old = table.get(key);
    if (!old || old.specificity < entry.specificity) table.set(key, { fen: key, moves: moves.join(' '), ...entry });
  }
  const entries = [...table.values()].sort((a, b) => a.ply - b.ply || (a.fen < b.fen ? -1 : 1));
  return { studies, names: { variant: 'thai', source: 'web/src/study/openings.ts', count: entries.length, entries } };
}

// ---------------------------------------------------------------- practice + basics

function chapterFromPosition({ key, order, name, tcaFen, orientation, comments, description, tags, practice }) {
  const { fen, ply } = tcaFenToServer(tcaFen);
  return {
    key,
    id: stableId('chapter:' + key, 8),
    order,
    name: name.slice(0, 80),
    orientation,
    rootFen: fen,
    rootPly: ply,
    comments: comments ?? [],
    description: description ?? null,
    tags: tags ?? [],
    practice: !!practice,
    children: [],
    tcaFen,
  };
}

async function convertPractice() {
  const { PRACTICE_MODULES } = await loadTs('web/src/study/practice.ts');
  const studies = PRACTICE_MODULES.map((m) => ({
    key: `practice-${m.id}`,
    id: stableId('study:practice-' + m.id, 8),
    name: m.titleEn,
    nameTh: m.titleTh,
    description: `${m.descriptionEn}\n\n${m.descriptionTh}`,
    practiceDesc: m.descriptionEn,
    chapters: m.drills.map((d, idx) =>
      chapterFromPosition({
        key: `practice-${m.id}-${d.id}`,
        order: idx + 1,
        name: d.titleEn,
        tcaFen: d.fen,
        orientation: d.humanColor === 'light' ? 'white' : 'black',
        practice: true,
        // The Termination tag is the practice goal (PracticeGoal.scala): "Win in N" is won within N moves, "Win" has no limit.
        tags: [`Termination:${m.id === '2kings' || m.id === '3kings' ? 'Win in 16' : 'Win'}`],
        comments: [comment(`practice-${m.id}-${d.id}`, `${d.goalEn}\n\n${d.goalTh}`)],
        description: `${d.goalEn} / ${d.goalTh}`,
        aiLevel: d.aiLevel,
      }),
    ),
  }));
  return { studies };
}

async function convertBasics() {
  const { BASICS_LESSONS } = await loadTs('web/src/study/basics.ts');
  let order = 0;
  const chapters = BASICS_LESSONS.flatMap((lesson) =>
    lesson.steps.map((step) => {
      // basics-promotion-crown has `B4` (a Dark man on Dark's promotion rank), which fails lidraughts'
      // `Situation.playable(false)` / `board.valid(false)`; use `BK4` so the board stays playable in Study.
      const tcaFen = step.id === 'basics-promotion-crown' && step.fen === 'W:W27:B4' ? 'W:W27:BK4' : step.fen;
      return chapterFromPosition({
        key: `basics-${step.id}`,
        order: ++order,
        name: `${lesson.titleEn}: ${step.titleEn}`,
        tcaFen,
        orientation: 'white',
        comments: [
          comment(
            `basics-${step.id}`,
            `${step.explanationEn}\n\nTask: ${step.promptEn}\nHint: ${step.hintEn}\nAccepted: ${step.acceptedMoves.join(', ')}\n\n${step.explanationTh}\n\n${step.promptTh}\n${step.hintTh}`,
          ),
        ],
        description: lesson.summaryEn + ' / ' + lesson.summaryTh,
      });
    }),
  );
  return {
    studies: [
      {
        key: 'basics',
        id: stableId('study:basics', 8),
        name: 'Thai Draughts basics',
        nameTh: 'พื้นฐานหมากฮอสไทย',
        description:
          'Board, moves, mandatory capture, multi-jump, no-majority rule, promotion and the flying king (TCA 2025). Numbers in the text are TCA squares.',
        chapters,
      },
    ],
  };
}

// ---------------------------------------------------------------- Scala opening table

function scalaString(s) {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function openingScala(names) {
  const rows = names.entries
    .map((e) => `    new FullOpening(${scalaString(e.code)}, ${scalaString(e.name)}, ${scalaString(e.fen)}, source)`)
    .join(',\n');
  return `package draughts
package opening

// GENERATED by content/limakhos/scripts/convert.mjs from web/src/study/openings.ts of the engine repo. Do not edit.
// Names of Thai (Makhos 8) opening positions, keyed like FullOpeningDB: the first three FEN sections
// (side to move, white pieces, black pieces) in server field numbers. Consulted by FullOpeningDB.all.
// format: OFF
object ThaiOpeningDB {

  private val source = Some("Limakhos")

  lazy val all: Vector[FullOpening] = Vector(
${rows}
  )

  lazy val byFen: Map[String, FullOpening] = all.map { o => o.fen -> o }.toMap

  def findByFen(fen: String): Option[FullOpening] = byFen get fen.split(':').take(3).mkString(":")

  /** Deepest named position along the games' positions (FENs of every ply, root first). */
  def searchInFens(fens: List[format.FEN]): Option[FullOpening] =
    fens.foldRight(Option.empty[FullOpening]) {
      case (fen, None) => findByFen(fen.value)
      case (_, found) => found
    }
}
`;
}

// ---------------------------------------------------------------- main

const write = (file, data) => {
  // ASCII only (\uXXXX escapes): the mongo shell's cat() does not decode UTF-8, so Thai text must not travel as raw bytes.
  const text = JSON.stringify(data, null, 1).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  writeFileSync(join(outDir, file), text + '\n');
  console.log('wrote', join(outDir, file));
};

const puzzles = convertPuzzles();
write('puzzles.thai.json', puzzles);
const openings = await convertOpenings();
write('studies.openings.json', { variant: 'thai', studies: openings.studies });
write('openings.thai.json', openings.names);
const practice = await convertPractice();
write('studies.practice.json', { variant: 'thai', ...practice });
const basics = await convertBasics();
write('studies.basics.json', { variant: 'thai', ...basics });

// practice.thai.json: the HOCON config the practice module stores (config store, `flag` collection, id "practice").
const practiceConfig = {
  sections: [
    {
      id: 'thai-endgames',
      variant: 'thai',
      name: 'Thai endgame technique',
      studies: practice.studies.map((s) => ({ id: s.id, name: s.name, desc: s.practiceDesc })),
    },
  ],
};
write('practice.config.json', practiceConfig);

const scalaOut = resolve(here, '..', '..', '..', 'modules/draughts/src/main/opening/ThaiOpeningDB.scala');
writeFileSync(scalaOut, openingScala(openings.names));
console.log('wrote', scalaOut);
console.log(
  `puzzles=${puzzles.count} (source=${puzzles.sourceCount}, rejected=${puzzles.rejectedCount}) openingStudies=${openings.studies.length} openingChapters=${openings.studies.reduce((n, s) => n + s.chapters.length, 0)} ` +
    `openingNames=${openings.names.count} practiceStudies=${practice.studies.length} basicsChapters=${basics.studies[0].chapters.length}`,
);
if (puzzles.rejectedCount > 0) {
  console.log('rejected puzzles:', puzzles.rejected.slice(0, 20));
}
