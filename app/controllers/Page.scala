package controllers

import lidraughts.app._
import views._

object Page extends LidraughtsController {

  // Limakhos serves its own static About / Contact / Terms / Privacy pages (lidraughts fetched them from Prismic)
  val tos = staticPage(views.html.site.limakhos.tos()(_))
  val thanks = helpBookmark("thanks")
  val help = helpBookmark("help")
  val contact = staticPage(views.html.site.limakhos.contact()(_))
  val privacy = staticPage(views.html.site.limakhos.privacy()(_))
  val about = staticPage(views.html.site.limakhos.about()(_))
  val master = helpBookmark("master")

  private def staticPage(render: lidraughts.api.Context => scalatags.Text.Frag) = Open { implicit ctx =>
    pageHit
    Ok(render(ctx)).fuccess
  }

  private def helpBookmark(name: String) = Open { implicit ctx =>
    pageHit
    OptionOk(Prismic getBookmark name) {
      case (doc, resolver) => views.html.site.help.page(name, doc, resolver)
    }
  }

  val tjalling = bookmark("tjalling")

  private def bookmark(name: String) = Open { implicit ctx =>
    pageHit
    OptionOk(Prismic getBookmark name) {
      case (doc, resolver) =>
        views.html.site.page(doc, resolver)
    }
  }

  def variantHome = Open { implicit ctx =>
    import play.api.libs.json._
    negotiate(
      html = fuccess {
        views.html.site.variant.home()
      },
      api = _ => Ok(JsArray(draughts.variant.Variant.all.map { v =>
        Json.obj(
          "id" -> v.id,
          "key" -> v.key,
          "name" -> v.name
        )
      })).fuccess
    )
  }

  def variant(key: String) = Open { implicit ctx =>
    (for {
      variant <- draughts.variant.Variant.byKey get key
      perfType <- lidraughts.rating.PerfType.byVariant(variant).fold(lidraughts.rating.PerfType.checkStandard(variant))(x => x.some)
    } yield OptionOk(Prismic.getVariant(variant, ctx.lang)) {
      case (doc, resolver) => views.html.site.variant.show(doc, resolver, variant, perfType)
    }) | notFound
  }
}
