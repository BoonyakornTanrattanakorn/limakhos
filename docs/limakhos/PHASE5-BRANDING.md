# Phase 5: Branding (lidraughts -> Limakhos)

Branch `limakhos/phase5-branding`, from `limakhos/integration`. Goal: no lidraughts branding visible in the UI; AGPL attribution to the
upstream stays. Internal identifiers (Scala packages `lidraughts.*`, JS global `lidraughts`, `LidraughtsRound` etc., cookie names, Mongo db
names, CSS classes, the `lidraughts.woff2` icon font, i18n key names such as `newToLidraughts`) are untouched.

## What changed

### Header, titles, meta
- `app/views/base/layout.scala`: `<title>` suffix `• Limakhos` (dev: `[dev] ... • Limakhos.dev`); header text `Limakhos` with our logo
  (`public/favicon.svg`, class `site-logo`, CSS in `ui/common/css/header/_title.scss`); top-of-page HTML comment now credits lidraughts + lichess and
  links our source; favicon links (`favicon.svg`, PNGs, new `apple-touch-icon`). `app/views/base/topnav.scala`, `app/ui/OpenGraph.scala`
  (`og:site_name = Limakhos`), `app/views/lobby/home.scala` (title, OG title/image), `app/views/user/show/page.scala` (OG image).
- `GET /manifest.json` (`app/controllers/Main.scala`): name `Limakhos — หมากฮอส 8 ตัว (Thai Draughts)`, short name, Limakhos description, `lang th`, our
  icons (32..512 PNG + SVG). The lidraughts Play/App Store `related_applications` and the 1024 icon are removed.
- `public/oops/*.html` error pages renamed, upstream blog/browser links removed.
- Notifications / service worker icons are now relative (`/assets/images/logo.256.png`); draughtsground default piece URL is relative.

### Logos and images (copied/resized from `limakhos/web/public`, `icon-512.png`)
`public/favicon.{32,64,128,192,256,512}.png`, `favicon.png`, `favicon.ico`, `favicon.svg`, `apple-touch-icon.png`, `images/logo.256.png`,
`images/logo.svg`, `images/favicon-32-white.png` (+ `-black.png` = same icon with an amber dot, used by the "your turn" favicon blink),
`images/flags/_lidraughts.png` (the "Limakhos" country/flag entry), `images/limakhos-og.png` (our og-image, 1200x630). Removed:
`favicon.1024.png`, `images/lidraughts-tile-wide.png`, `images/logo.256.gif`, `images/logo.510.jpg`, `app/views/mobile.scala`.

### Text
- Scala views/controllers/templating: every user-visible "Lidraughts"/"lidraughts.org" -> "Limakhos" (FAQ, help menu, OAuth pages, TV/embed titles, streamer, relay,
  plan item names, error pages, ...). `faq.scala`: "Why is it called Limakhos?" rewritten (li + makhos), contribution entry now points at our GitHub.
- Modules: `PdnDump` (AI name `Makhos level N`, tournament/swiss/simul events no longer carry a lidraughts.org URL), `Namer`/`GameHelper` ("Makhos level N" instead
  of "A.I. level N"), chat/round/system messages, `ModPreset`, `AutomaticEmail`, `Mailgun` footer, titles (`LM -> Limakhos Master`), `_lidraughts` country, CRUD image
  choice, `Quote`, SwissTrf federation. `LameName` and tournament/simul name validation now also reject "limakhos".
- `conf/base.conf`: `net.domain = limakhos.tanrattanakorn.com` (placeholder, dev overrides), `net.email = contact@limakhos.tanrattanakorn.com`
  (**placeholder mailbox**), mailgun sender, ws user agent, streamer keyword `limakhos`.
- i18n: all `translation/source/*.xml` and all 536 `translation/dest/**/*.xml` (every language) renamed (text nodes only, key names untouched); "(France)" lag
  text fixed; `tooManyKings`/patron texts no longer say Scan; en `siteDescription`/`freeOnlineDraughts` mention Thai draughts. New key `basedOnLidraughts`
  ("Based on lidraughts", also in `I18nKeys.scala`). **Thai (`th-TH` site.xml)**: added 16 strings for the visible chrome (title/description, about, source code,
  contact, terms, privacy, FAQ, forum, ...). Thai coverage of the site file is still partial (about 190 of ~915 keys), missing keys fall back to English.
- UI TS/JS: `Scan level N` / `Scan` AI labels -> `Makhos level N` / `Makhos` (analysis summary `acpl.ts`, round/lobby players, nvui, `lidraughts.engineName`,
  setup form, PDN), notify renderers, study tour texts, coach form, checkout name, language picker help link.

### Pages that were fetched from lidraughts' Prismic CMS
`/about`, `/contact`, `/terms-of-service`, `/privacy` are now static Limakhos pages (`app/views/site/limakhos.scala`, Thai and English, with the AGPL credits
on About). `/mobile` redirects home (no mobile app), logout redirects home. The Prismic API (`prismic.api_url`) is pointed at the unresolvable
`http://prismic.invalid/api`: otherwise the home page showed lidraughts blog posts and Prismic CDN images. Consequence: blog, `/variant/<key>` and the
title-verification page fail soft (see open issues).

### Footer, attribution, patron
- Home footer: **Source code -> https://github.com/BoonyakornTanrattanakorn/limakhos**, **Based on lidraughts -> https://github.com/RoepStoep/lidraughts**
  (Thai: ซอร์สโค้ด / สร้างบน lidraughts). Help/about side menu has both too. About page credits lidraughts, lichess/lila and the AGPL.
- The donate/Patron promotion (home box, top menu entry, account menu entry) is removed: Limakhos has no patron program. The `/patron` routes still exist.
- `README.md` starts with a Limakhos paragraph; the upstream README is kept below for attribution.

### Default language
`I18nLangPicker` (`modules/i18n`): order is user setting -> session cookie -> best Accept-Language match -> **`defaultVisitorLang = th-TH`** (was `defaultLang = en-GB`).
`defaultLang` itself stays `en-GB` because it is the source/fallback language of the messages. The language picker (`ui/dasher/src/langs.ts`) lists Thai first, then English.
So: new visitors with no matching Accept-Language get Thai; browsers that ask for a language we have (en, de, fr ...) keep getting that language.

## Remaining "lidraughts" hits (grep of rendered HTML)
Pages fetched (en and th, anonymous): `/ /analysis /analysis/thai /training /training/thai /study /practice /about /contact /faq /terms-of-service /privacy /login /signup
/variant /tournament /player /forum /team /patron /mobile /lag /api /editor /simul /swiss /tv /account/preferences/game-display`, a 404 page and a Thai game page vs the
computer (raw HTML and rendered DOM). Every hit, case-insensitive, is one of:

| Hit | Why it stays |
|---|---|
| `compiled/lidraughts.site.min.js`, `lidraughts.round/lobby/analyse/editor/...min.js`, `font/lidraughts.woff2` | asset file names (internal) |
| `lidraughts=window.lidraughts\|\|{}`, `lidraughts.quantity`, `lidraughts.user_analysis`, `lidraughts.puzzle`, `LidraughtsEditor`, `LidraughtsTournamentSchedule`, `lidraughts.checkout` | JS global namespace/identifiers (internal) |
| `<!-- ... based on lidraughts and lichess ... -->` on every page | AGPL attribution (our own comment) |
| `Based on lidraughts` / `สร้างบน lidraughts` footer + about menu link, About/FAQ credit text | AGPL attribution, intended |
| FAQ "li as in lichess and lidraughts", About credits | attribution |
| `explorerEndpoint`/CSP `https://expl.lidraughts.org`, `https://tablebase.lidraughts.org` (`conf/base.conf` `explorer.*`) | upstream opening-explorer service endpoints, used only for non-Thai variants, not shown to users |
| `/forum/lidraughts-feedback` link on the error page | internal forum category id |
| `/api` page: redoc loads `roepstoep/lidraughts-api/.../lidraughts-api.yaml` | upstream HTTP API spec (our API is the same); page title and favicon are Limakhos |

Not in HTML but known: `User.lidraughtsId = "lidraughts"` (system user id), cookie `lidraughts2`, db names, `net.*` keys, `modules/common/.../RawHtml.scala` `DOMAIN`, `ui/chat/src/enhance.ts`
link pattern `lidraughts.org/` (own-domain link detection, should follow the final domain in Phase 6), mod-only monitoring link in `app/views/irwin.scala`,
Scala package names. No visible "Scan" remains in Thai (en/th grep of home, analysis, game page); other languages' translation files still say Scan in a few strings.

## Verification
- `docker build -f docker/dev/Dockerfile -t lk-brand:run .` OK (ui stage incl. TS type-check, `sbt stage`; image `lk-brand:run` kept).
- Stack `-p lk-brand`: `mongo` + `app` only (override: host port **9672**, `-Dnet.domain/socket.domain/asset.domain=localhost:9672`); tablebase service not started. Phase 4 content
  imported into the empty db (`content/limakhos/scripts/import.sh` equivalent, see below). Playwright 1.49 / Chromium in `node:22` on `lk-brand_default` with a loopback proxy (same pattern as earlier phases).
- Default language (`GET /` by Accept-Language): `ko-KR`, `*` -> `th-TH`; `en-US` -> `en-US`; `en-GB` -> `en-GB`; `th-TH,...` -> `th-TH`; `de-DE` -> `de-DE`; `fr` -> `fr-FR`.
- Home (en and th): title `Limakhos • Free Online Thai Draughts (Makhos)` / `Limakhos • หมากฮอสออนไลน์ฟรี`; header `Limakhos` + our logo; `og:site_name=Limakhos`, `og:image` = our og-image;
  icon links, `apple-touch-icon`, manifest; footer links as above; no page errors, no 4xx/5xx responses. `/assets/favicon.{svg,512.png,32.png,ico}`, `apple-touch-icon.png`,
  `images/limakhos-og.png`, `images/logo.256.png`, both `favicon-32-*.png` and `/manifest.json` return 200 with our files (screenshots show the Limakhos crown icon in the header).
- Play vs computer, Thai, en + th: setup form says `Makhos level 1`/`Makhos ระดับ 1`; game page title `Play Makhos level 3 • Limakhos`, opponent `Makhos level 3 (1650)` / `Makhos ระดับ 3`; no "Scan". (No draughtsnet worker was started; the label is visible without it.)
- Analysis `/analysis/thai` en/th: no "lidraughts" or "Scan" in the rendered text, no page errors.
- `/training`, `/study` (6 opening studies + basics, owner `limakhos`), `/practice` render with the imported content.
- Screenshots: `docs/limakhos/screenshots/branding-{home,header,footer,analysis,setup-ai,game-ai}-{en,th}.png`, raw log `branding-e2e.log`.
- Stack `lk-brand` torn down with `down -v`; image `lk-brand:run` kept. No Scala unit tests were run in this phase (changes are text/config; the image build compiles all modules).

Content-import note: `content/limakhos/scripts/import.sh` fails under Git Bash on Windows here (`docker cp` gets `C:\c\...`), so the same four steps were run by hand from the script directory.
Its default study owner changed from `lidraughts` to `limakhos` (otherwise `/study` listed "lidraughts" as author); a real `limakhos` user must exist in production.

## Open issues
- **Placeholders to settle in Phase 6**: `net.domain`, `net.email` mailbox (`contact@limakhos.tanrattanakorn.com` does not exist yet), ModPreset/mail footer URLs hardcode
  `limakhos.tanrattanakorn.com`, `RawHtml.DOMAIN`, `ui/chat` link pattern, tablebase/explorer endpoints, a `limakhos` user owning the seed studies.
- **Prismic disabled**: `/blog` returns a 500 page (unlinked route), `/variant/<key>` rule pages and the title-verification page are empty/404 because they were lidraughts CMS content.
  Thai rules need our own page (Phase 7 content) and the blog route should be removed or redirected.
- **Thai translation coverage** is partial (~21% of site keys), so many Thai pages mix Thai and English (e.g. top menu "WATCH", lobby time controls). The Thai chrome and brand
  strings are covered; a full Thai pass is separate work. Other languages only got the mechanical rename (inflected languages read slightly off, e.g. Hungarian "Limakhosre").
- Home page still shows lidraughts-era widgets that make no sense for Thai-only (Swiss/Simul/Tournament boxes, `/api` spec page, patron pages reachable by URL). Out of scope here.
- The "your turn" favicon blink uses a generated amber-dot variant of our icon; replace if the brand has a dedicated one.
- Mod/admin-only text (e.g. `ModPreset`, irwin monitoring link, Slack announcements) was renamed only where it reaches users; internal logs still print lidraughts.org URLs.
