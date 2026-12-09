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

// ---------------------------------------------------------------- puzzles

function convertPuzzles() {
  const raw = JSON.parse(readFileSync(join(src, 'web/public/puzzles/puzzles.json'), 'utf8'));
  if (raw.count !== raw.puzzles.length) throw new Error('puzzles.json count mismatch');
  const puzzles = raw.puzzles.map((p) => {
    const { fen, turn } = tcaFenToServer(p.fen);
    // lines: every hop of every solution move is one entry, nested in play order, the last entry is the win marker.
    // The solver plays solution[0], solution[2], ...; solution[1], solution[3], ... are the opponent replies.
    const chain = p.solution.flatMap((move) => hops(move).hops.map(hopUci));
    let lines = true;
    for (let i = chain.length - 1; i >= 0; i--) lines = { [chain[i]]: lines };
    const depth = Math.floor((1 + chain.length) / 2); // Line.minDepth for a single chain
    return {
      srcId: p.id,
      fen,
      history: [origDestUci(p.setup)],
      white: turn === 'B', // the solver is the side that did NOT make the setup move
      lines,
      depth,
      rating: p.rating,
      themes: p.themes,
      tca: { fen: p.fen, setup: p.setup, solution: p.solution },
    };
  });
  // Deterministic shuffle. lidraughts hands out puzzles in id order inside a rating window (Selector), so ids must
  // not correlate with rating.
  puzzles.sort((a, b) => (sha('limakhos-puzzle:' + a.srcId) < sha('limakhos-puzzle:' + b.srcId) ? -1 : 1));
  puzzles.forEach((p, i) => (p.order = i + 1));
  const ratings = puzzles.map((p) => p.rating);
  return {
    variant: 'thai',
    source: 'web/public/puzzles/puzzles.json',
    sourceVersion: raw.version,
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
    lesson.steps.map((step) =>
      chapterFromPosition({
        key: `basics-${step.id}`,
        order: ++order,
        name: `${lesson.titleEn}: ${step.titleEn}`,
        tcaFen: step.fen,
        orientation: 'white',
        comments: [
          comment(
            `basics-${step.id}`,
            `${step.explanationEn}\n\nTask: ${step.promptEn}\nHint: ${step.hintEn}\nAccepted: ${step.acceptedMoves.join(', ')}\n\n${step.explanationTh}\n\n${step.promptTh}\n${step.hintTh}`,
          ),
        ],
        description: lesson.summaryEn + ' / ' + lesson.summaryTh,
      }),
    ),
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
// (side to move, white pieces, black pieces) in server field numbers. Not yet consulted by FullOpeningDB,
// see docs/limakhos/PHASE4-CONTENT.md ("Opening names") for the three lines that hook it up.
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
  `puzzles=${puzzles.count} openingStudies=${openings.studies.length} openingChapters=${openings.studies.reduce((n, s) => n + s.chapters.length, 0)} ` +
    `openingNames=${openings.names.count} practiceStudies=${practice.studies.length} basicsChapters=${basics.studies[0].chapters.length}`,
);
