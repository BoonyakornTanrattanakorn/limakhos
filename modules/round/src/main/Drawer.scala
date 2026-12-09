package lidraughts.round

import lidraughts.game.{ Game, Event, Progress, Pov }
import lidraughts.pref.{ Pref, PrefApi }

import draughts.Centis

private[round] final class Drawer(
    messenger: Messenger,
    finisher: Finisher,
    prefApi: PrefApi,
    isBotSync: lidraughts.common.LightUser.IsBotSync,
    bus: lidraughts.common.Bus
) {

  // Thai (TCA 2025 art. 13-16): no offers, no claims. Threefold repetition and the 16 move rule end the game
  // automatically (Situation.status), and a draw is never agreed. The server refuses anything else.
  private def noDrawsByHand(game: Game) = !game.drawOffersAllowed

  def autoThreefold(game: Game)(implicit proxy: GameProxy): Fu[Option[Pov]] = if (noDrawsByHand(game)) fuccess(none) else Pov(game).map { pov =>
    import Pref.PrefZero
    if (game.playerHasOfferedDraw(pov.color)) fuccess(pov.some)
    else pov.player.userId ?? prefApi.getPref map { pref =>
      pref.autoThreefold == Pref.AutoThreefold.ALWAYS || {
        pref.autoThreefold == Pref.AutoThreefold.TIME &&
          game.clock ?? { _.remainingTime(pov.color) < Centis.ofSeconds(30) }
      } || pov.player.userId.exists(isBotSync)
    } map (_ option pov)
  }.sequenceFu map (_.flatten.headOption)

  def yes(pov: Pov)(implicit proxy: GameProxy): Fu[Events] = pov match {
    case pov if noDrawsByHand(pov.game) => fuccess(Nil)
    case pov if pov.game.history.threefoldRepetition =>
      finisher.other(pov.game, _.Draw, None)
    case pov if pov.opponent.isOfferingDraw =>
      finisher.other(pov.game, _.Draw, None, Some(_.drawOfferAccepted))
    case Pov(g, color) if g playerCanOfferDraw color => proxy.save {
      messenger.system(g, color.fold(_.whiteOffersDraw, _.blackOffersDraw))
      Progress(g) map { g => g.updatePlayer(color, _ offerDraw g.turns) }
    } >>- publishDrawOffer(pov) inject List(Event.DrawOffer(by = color.some))
    case _ => fuccess(List(Event.ReloadOwner))
  }

  def no(pov: Pov)(implicit proxy: GameProxy): Fu[Events] = pov match {
    case pov if noDrawsByHand(pov.game) => fuccess(Nil)
    case Pov(g, color) if pov.player.isOfferingDraw => proxy.save {
      messenger.system(g, _.drawOfferCanceled)
      Progress(g) map { g => g.updatePlayer(color, _.removeDrawOffer) }
    } inject List(Event.DrawOffer(by = none))
    case Pov(g, color) if pov.opponent.isOfferingDraw => proxy.save {
      messenger.system(g, color.fold(_.whiteDeclinesDraw, _.blackDeclinesDraw))
      Progress(g) map { g => g.updatePlayer(!color, _.removeDrawOffer) }
    } inject List(Event.DrawOffer(by = none))
    case _ => fuccess(List(Event.ReloadOwner))
  }

  def claim(pov: Pov)(implicit proxy: GameProxy): Fu[Events] =
    (pov.game.playable && !noDrawsByHand(pov.game) && pov.game.history.threefoldRepetition) ?? finisher.other(pov.game, _.Draw, None)

  def force(game: Game)(implicit proxy: GameProxy): Fu[Events] = finisher.other(game, _.Draw, None, None)

  private def publishDrawOffer(pov: Pov): Unit =
    if (pov.game.isCorrespondence && pov.game.nonAi) bus.publish(
      lidraughts.hub.actorApi.round.CorresDrawOfferEvent(pov.gameId),
      'offerEventCorres
    )
}
