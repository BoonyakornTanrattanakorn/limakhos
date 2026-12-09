import { prop } from 'common';
import { opposite } from 'draughtsground/util';
import { controller as configCtrl } from './explorerConfig';
import xhr = require('./explorerXhr');
import { winnerOf, colorOf } from './explorerUtil';
import * as gameUtil from 'game';
import { pieceCount } from '../util'
import AnalyseCtrl from '../ctrl';
import { Hovering, ExplorerCtrl, ExplorerData, OpeningData, TablebaseData, TablebaseMoveStats, SimpleTablebaseHit } from './interfaces';
import { thaiTablebaseClient, thaiTablebaseSupported, ThaiTbData } from 'ceval';

export function tablebaseGuaranteed(variant: VariantKey, fen: Fen) {
  switch (variant) {
    case 'standard':
    case 'fromPosition':
      return pieceCount(fen) <= 0;
    case 'thai':
      return thaiTablebaseSupported(fen);
    default:
      return false;
  }
}

function tablebaseRelevant(variant: VariantKey, fen: Fen) {
  switch (variant) {
    case 'standard':
    case 'fromPosition':
      return pieceCount(fen) <= 0;
    case 'thai':
      return thaiTablebaseSupported(fen);
    default:
      return false;
  }
}

function toJQueryPromise<T>(p: Promise<T>): JQueryPromise<T> {
  const d = $.Deferred<T>();
  p.then(v => d.resolve(v), e => d.reject(e));
  return d.promise();
}

function thaiToTablebaseData(r: ThaiTbData): TablebaseData {
  return {
    fen: r.fen,
    tablebase: true,
    thai: true,
    unavailable: !r.available,
    wdl: r.wdl,
    dtz: r.dtz,
    dtm: null,
    checkmate: false,
    stalemate: false,
    variant_win: false,
    variant_loss: false,
    insufficient_material: false,
    moves: r.moves.map(m => ({
      uci: m.uci,
      san: m.san,
      wdl: m.wdl,
      dtz: m.dtz,
      dtm: null,
      checkmate: false,
      stalemate: false,
      variant_win: false,
      variant_loss: false,
      insufficient_material: false,
      zeroing: false
    } as TablebaseMoveStats))
  };
}

export default function(root: AnalyseCtrl, opts, allow: boolean): ExplorerCtrl {
  const allowed = prop(allow),
  enabled = prop(false), //root.embed ? prop(false) : storedProp('explorer.enabled', false),
  loading = prop(true),
  failing = prop(false),
  hovering = prop<Hovering | null>(null),
  movesAway = prop(0),
  gameMenu = prop<string | null>(null);

  if ((location.hash === '#explorer' || location.hash === '#opening') && !root.embed) enabled(true);

  let cache = {};
  function onConfigClose() {
    root.redraw();
    cache = {};
    setNode();
  }
  const data = root.data,
  withGames = root.synthetic || gameUtil.replayable(data) || !!data.opponent.ai,
  effectiveVariant = data.game.variant.key === 'fromPosition' ? 'standard' : data.game.variant.key,
  config = configCtrl(data.game, onConfigClose, root.trans, root.redraw),
  isThai = effectiveVariant === 'thai',
  // Thai has no opening explorer; the panel is the Makhos tablebase (browser -> makhos-tb-server, CORS).
  thaiTb = isThai ? thaiTablebaseClient({
    endpoint: opts.thaiTablebaseEndpoint || '',
    workerUrl: window.lidraughts.assetUrl('vendor/makhos/makhos-worker.js', { sameDomain: true }),
    wasmUrl: window.lidraughts.assetUrl('vendor/makhos/makhos_wasm.wasm', { sameDomain: true })
  }) : undefined;

  const fetch = window.lidraughts.debounce(function() {
    const fen = root.node.fen;
    const request: JQueryPromise<ExplorerData> = thaiTb ?
      toJQueryPromise(thaiTb.fetch(fen).then(thaiToTablebaseData)) :
      (withGames && tablebaseRelevant(effectiveVariant, fen)) ?
        xhr.tablebase(opts.tablebaseEndpoint, effectiveVariant, fen) :
        xhr.opening(opts.endpoint, effectiveVariant, fen, config.data, withGames);

    request.then((res: ExplorerData) => {
      cache[fen] = res;
      movesAway(res.moves.length ? 0 : movesAway() + 1);
      loading(false);
      failing(false);
      root.redraw();
    }, () => {
      loading(false);
      failing(true);
      root.redraw();
    });
  }, 250, true);

  const empty = {
    opening: true,
    moves: {}
  };

  function setNode() {
    if (!enabled()) return;
    gameMenu(null);
    const node = root.node;
    if (!isThai && node.ply > 50 && !tablebaseRelevant(effectiveVariant, node.fen)) {
      cache[node.fen] = empty;
    }
    const cached = cache[root.node.fen];
    if (cached) {
      movesAway(cached.moves.length ? 0 : movesAway() + 1);
      loading(false);
      failing(false);
    } else {
      loading(true);
      fetch();
    }
  };

  return {
    allowed,
    enabled,
    setNode,
    loading,
    failing,
    hovering,
    movesAway,
    config,
    withGames,
    gameMenu,
    current: () => cache[root.node.fen],
    toggle() {
      movesAway(0);
      enabled(!enabled());
      setNode();
      root.autoScroll();
    },
    disable() {
      if (enabled()) {
        enabled(false);
        gameMenu(null);
        root.autoScroll();
      }
    },
    setHovering(fen, uci) {
      hovering(uci ? {
        fen,
        uci,
      } : null);
      root.setAutoShapes();
    },
    fetchMasterOpening: (function() {
      const masterCache = {};
      return (fen: Fen): JQueryPromise<OpeningData> => {
        if (masterCache[fen]) return $.Deferred().resolve(masterCache[fen]).promise() as JQueryPromise<OpeningData>;
        return xhr.opening(opts.endpoint, 'standard', fen, {
          db: {
            selected: prop('masters')
          }
        }, false).then((res: OpeningData) => {
          masterCache[fen] = res;
          return res;
        });
      }
    })(),
    fetchTablebaseHit(fen: Fen): JQueryPromise<SimpleTablebaseHit> {
      if (thaiTb) return toJQueryPromise(thaiTb.fetch(fen).then(r => {
        if (!r.available) throw 'unknown tablebase position';
        const mover = colorOf(fen), best = r.moves[0];
        return {
          fen: fen,
          best: best && best.uci,
          san: best && best.san,
          winner: r.wdl === 2 ? mover : (r.wdl === -2 ? opposite(mover) : undefined)
        } as SimpleTablebaseHit;
      }));
      return xhr.tablebase(opts.tablebaseEndpoint, effectiveVariant, fen).then((res: TablebaseData) => {
        const move = res.moves[0];
        if (move && move.dtz == null) throw 'unknown tablebase position';
        return {
          fen: fen,
          best: move && move.uci,
          winner: res.checkmate ? opposite(colorOf(fen)) : (
            res.stalemate ? undefined : winnerOf(fen, move!)
          )
        } as SimpleTablebaseHit
      });
    }
  };
};
