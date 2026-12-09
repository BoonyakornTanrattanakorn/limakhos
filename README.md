Limakhos
========

Limakhos is a free, ad-free and open source Thai draughts (หมากฮอส 8 ตัว, Makhos 8, TCA rules) server. Source code: https://github.com/BoonyakornTanrattanakorn/limakhos

Limakhos is based on [lidraughts](https://github.com/RoepStoep/lidraughts) by RoepStoep and contributors, itself a fork of [lichess / lila](https://github.com/lichess-org/lila) by Thibault Duplessis and contributors. Everything is released under the GNU AGPL v3. The rest of this file is the upstream lidraughts README, kept for attribution.

---

[lidraughts.org](https://lidraughts.org)
==================================

Lidraughts is a rewrite of [lichess/lila](https://github.com/ornicar/lila/) for draughts, supporting both 10x10 and 8x8 boards. It includes the 10x10 variants [Frisian draughts](https://lidraughts.org/variant/frisian), [Antidraughts](https://lidraughts.org/variant/antidraughts), [Frysk!](https://lidraughts.org/variant/frysk) and [Breakthrough](https://lidraughts.org/variant/breakthrough). The 8x8 variants are [Russian](https://lidraughts.org/variant/russian) and [Brazilian](https://lidraughts.org/variant/brazilian) draughts.

It features [live games](https://lidraughts.org/?any#hook),
[computer opponents](https://lidraughts.org/setup/ai),
[tournaments](https://lidraughts.org/tournament),
[simuls](https://lidraughts.org/simul),
[tactics](https://lidraughts.org/training),
[board editor](https://lidraughts.org/editor),
[analysis](https://lidraughts.org/analysis) (with engine),
[studies / shared analysis](https://lidraughts.org/study),
[coordinates training](https://lidraughts.org/training/coordinate),
[forums](https://lidraughts.org/forum) and
[teams](https://lidraughts.org/team).

Computer opposition and analysis is made possible by Fabien Letouzey's great engine [Scan 3.1](https://github.com/rhalbersma/scan) for all 10x10 draughts variants.

The UI is currently available in 27 languages, translated from English (GB and US) with a varying degree of completeness: Belarusian, Chinese Simplified, Chinese Traditional, Czech, Dutch, German, Greek, French, Hebrew, Hungarian, Italian, Japanese, Latvian, Lithuanian, Mongolian, Polish, Romanian, Russian, Portuguese Brazilian, Portuguese European, Spanish, Taiwanese, Turkish, Ukrainian, Vietnamese and Welsh; and out of respect for Frisian draughts of course also in Frisian!

Please help us translate Lidraughts [with Crowdin](https://crowdin.com/project/lidraughts). If your language isn't in the list, send us an email and we can add it.

The source includes a draughts implementation of [scalachess](https://github.com/ornicar/scalachess/) in modules/draughts. The UI component [chessground](https://github.com/ornicar/chessground) is implemented for draughts as ui/draughtsground.
