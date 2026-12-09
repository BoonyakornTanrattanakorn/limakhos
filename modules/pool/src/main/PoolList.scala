package lidraughts.pool

import scala.concurrent.duration._

object PoolList {

  import PoolConfig._

  // Limakhos (Thai draughts): three pools, all rated Thai games. Unlimited and correspondence games are not pooled,
  // they are played through friend challenges and the lobby seeks.
  val all: List[PoolConfig] = List(
    PoolConfig(3 ++ 2, Wave(22 seconds, 20 players)),
    PoolConfig(5 ++ 3, Wave(25 seconds, 20 players)),
    PoolConfig(12 ++ 5, Wave(60 seconds, 16 players))
  )

  val clockStringSet: Set[String] = all.map(_.clock.show)(scala.collection.breakOut)

  private implicit class PimpedInt(self: Int) {
    def ++(increment: Int) = draughts.Clock.Config(self * 60, increment)
    def players = NbPlayers(self)
  }
}
