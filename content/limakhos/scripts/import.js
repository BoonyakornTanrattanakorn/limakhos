// Phase 4 content import for lidraughts, run by the mongo shell (4.0 compatible, ES5 on purpose):
//
//   mongo --quiet lidraughts --eval 'var DATA_DIR="/path/to/content/limakhos/data"' import.js
//
// content/limakhos/scripts/import.sh does the copying into the container and the call. Idempotent: running it again updates
// content in place and keeps what users produced (puzzle ratings, votes, attempts, study likes). Writes:
//   puzzle_thai                  puzzles (schema of modules/puzzle/Puzzle.scala; collection name follows puzzle_frisian / puzzle_russian)
//   study, study_chapter         seed studies (modules/study BSONHandlers): Thai openings, practice drills, basics
//   flag  (_id "practice")       practice config (HOCON text), only when absent or previously written by this script
// Optional variables: OWNER (study owner user id, default "lidraughts"), PUZZLE_COLL (default "puzzle_thai"), DRY_RUN=true.

if (typeof DATA_DIR === 'undefined') throw new Error('set DATA_DIR');
var OWNER_ID = typeof OWNER === 'undefined' ? 'lidraughts' : OWNER;
var PUZZLE_COLLECTION = typeof PUZZLE_COLL === 'undefined' ? 'puzzle_thai' : PUZZLE_COLL;
var DRY = typeof DRY_RUN !== 'undefined' && DRY_RUN;
var THAI_VARIANT_ID = 13;
var CONFIG_MARKER = '# managed by content/limakhos/scripts/import.js\n';

function readJson(name) {
  return JSON.parse(cat(DATA_DIR + '/' + name));
}
function int(n) {
  return NumberInt(n);
}
function log(msg) {
  print('[limakhos-content] ' + msg);
}

// ------------------------------------------------------------------ puzzles

// draughts.Piotr: field number 1..50 -> 'a'..'z','A'..'X'
var PIOTR = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWX';
function piotrKey(uci4) {
  // Puzzle.linesBSONHandler writeMove: doubleKeyToPiotr(first four characters) + rest
  var a = parseInt(uci4.substr(0, 2), 10);
  var b = parseInt(uci4.substr(2, 2), 10);
  if (!(a >= 1 && a <= 50 && b >= 1 && b <= 50)) throw new Error('bad move key ' + uci4);
  return PIOTR.charAt(a - 1) + PIOTR.charAt(b - 1) + uci4.substr(4);
}
function encodeLines(lines) {
  if (lines === true) return true; // Win
  var out = {};
  for (var k in lines) {
    if (lines.hasOwnProperty(k)) out[piotrKey(k)] = encodeLines(lines[k]);
  }
  return out;
}

function importPuzzles() {
  var file = readJson('puzzles.thai.json');
  var coll = db.getCollection(PUZZLE_COLLECTION);
  var now = new Date();
  if (!DRY) {
    coll.createIndex({ srcId: 1 }, { unique: true, sparse: true, background: true });
    // the anonymous selector query (Selector.anonPuzzle) and the rated selector (Selector.rangeSelector)
    coll.createIndex({ 'vote.ratio': -1 }, { partialFilterExpression: { 'vote.nb': { $gte: 1 } }, background: true });
    coll.createIndex({ 'perf.gl.r': 1, _id: 1 }, { background: true });
  }
  var existing = {};
  var maxId = 0;
  coll.find({}, { srcId: 1 }).forEach(function (d) {
    if (d.srcId) existing[d.srcId] = d._id;
    if (d._id > maxId) maxId = d._id;
  });

  var inserted = 0;
  var updated = 0;
  var bulk = coll.initializeUnorderedBulkOp();
  var pending = 0;
  file.puzzles.forEach(function (p) {
    var content = {
      variant: 'thai',
      gameId: 'custom', // JsonView: no game to load, the board starts from `fen`
      history: p.history.join(' '),
      fen: p.fen,
      lines: encodeLines(p.lines),
      depth: int(p.depth),
      white: p.white,
      mate: false,
      srcId: p.srcId,
      themes: p.themes
    };
    if (existing.hasOwnProperty(p.srcId)) {
      bulk.find({ _id: existing[p.srcId] }).updateOne({ $set: content });
      updated++;
    } else {
      maxId += 1;
      var doc = { _id: int(maxId) };
      for (var key in content) if (content.hasOwnProperty(key)) doc[key] = content[key];
      doc.date = now;
      // rating from the engine miner; deviation 150 so rated play corrects it (Glicko: r rating, d deviation, v volatility)
      doc.perf = { gl: { r: p.rating, d: 150.0, v: 0.06 }, nb: int(0) };
      // AggregateVote.default; anonymous puzzles need vote.nb >= 1
      doc.vote = { up: int(1), down: int(0), nb: int(1), ratio: int(100) };
      doc.attempts = int(0);
      bulk.insert(doc);
      inserted++;
    }
    pending++;
    if (pending >= 500 && !DRY) {
      bulk.execute();
      bulk = coll.initializeUnorderedBulkOp();
      pending = 0;
    }
  });
  if (pending > 0 && !DRY) bulk.execute();
  log('puzzles (' + PUZZLE_COLLECTION + '): inserted ' + inserted + ', updated ' + updated + ', total now ' + coll.count());
}

// ------------------------------------------------------------------ studies

// Node and Root documents (study BSONHandlers): i id, p ply, u uci, s san, f fen, co comments, n children
function nodeDoc(n) {
  return {
    i: n.i,
    p: int(n.p),
    u: n.u,
    s: n.s,
    f: n.f,
    n: n.n.map(nodeDoc)
  };
}

function importStudies(files) {
  var studyColl = db.getCollection('study');
  var chapterColl = db.getCollection('study_chapter');
  var now = new Date();
  var nbStudies = 0;
  var nbChapters = 0;
  files.forEach(function (name) {
    var data = readJson(name);
    data.studies.forEach(function (s) {
      var chapters = s.chapters.slice().sort(function (a, b) { return a.order - b.order; });
      var first = chapters[0];
      var isPractice = chapters.some(function (c) { return c.practice; });
      var studyContent = {
        name: s.name,
        members: (function () { var m = {}; m[OWNER_ID] = { role: 'w' }; return m; })(),
        position: first.id,
        ownerId: OWNER_ID,
        visibility: 'public',
        settings: {
          computer: isPractice ? 'nobody' : 'everyone',
          explorer: 'everyone',
          cloneable: 'everyone',
          chat: 'member',
          sticky: true,
          description: true
        },
        from: 'scratch',
        description: s.description,
        updatedAt: now,
        uids: [OWNER_ID]
      };
      var studyInsertOnly = { createdAt: now, likes: int(1), likers: [OWNER_ID], rank: now };
      if (!DRY) studyColl.update({ _id: s.id }, { $set: studyContent, $setOnInsert: studyInsertOnly }, { upsert: true });
      nbStudies++;
      chapters.forEach(function (c) {
        var root = { p: int(c.rootPly), f: c.rootFen, n: c.children.map(nodeDoc) };
        if (c.comments && c.comments.length) root.co = c.comments;
        var content = {
          studyId: s.id,
          name: c.name,
          setup: { variant: int(THAI_VARIANT_ID), orientation: c.orientation === 'white', fromFen: c.children.length === 0 },
          root: root,
          tags: c.tags || [],
          order: int(c.order),
          ownerId: OWNER_ID
        };
        if (c.practice) content.practice = true;
        if (c.description) content.description = c.description;
        if (!DRY) chapterColl.update({ _id: c.id }, { $set: content, $setOnInsert: { createdAt: now } }, { upsert: true });
        nbChapters++;
      });
    });
  });
  log('studies: ' + nbStudies + ' upserted with ' + nbChapters + ' chapters (study=' + studyColl.count({ ownerId: OWNER_ID }) + ' owned by ' + OWNER_ID + ', study_chapter=' + chapterColl.count({ ownerId: OWNER_ID }) + ')');
}

// ------------------------------------------------------------------ practice config

function importPracticeConfig() {
  var conf = readJson('practice.config.json');
  var text = CONFIG_MARKER + JSON.stringify(conf, null, 2) + '\n'; // JSON is valid HOCON
  var coll = db.getCollection('flag');
  var cur = coll.findOne({ _id: 'practice' });
  if (!cur || typeof cur.config !== 'string' || cur.config.indexOf(CONFIG_MARKER) === 0) {
    if (!DRY) coll.update({ _id: 'practice' }, { $set: { config: text } }, { upsert: true });
    log('practice config: ' + (cur ? 'updated' : 'created') + ' in flag/practice (section ' + conf.sections[0].id + ', ' + conf.sections[0].studies.length + ' studies)');
  } else {
    log('practice config: flag/practice already holds a hand written config, left untouched. Add this section to it (/practice/config):');
    print(JSON.stringify(conf.sections[0], null, 2));
  }
}

// ------------------------------------------------------------------ main

log('data dir ' + DATA_DIR + (DRY ? ' (dry run)' : ''));
importPuzzles();
importStudies(['studies.openings.json', 'studies.practice.json', 'studies.basics.json']);
importPracticeConfig();
log('done');
