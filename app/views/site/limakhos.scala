package views.html.site

import lidraughts.api.Context
import lidraughts.app.templating.Environment._
import lidraughts.app.ui.ScalatagsTemplate._

import controllers.routes

/** Static About / Contact / Terms / Privacy pages of Limakhos.
  * They replace the lidraughts pages that were served from its Prismic CMS.
  */
object limakhos {

  private def thai(implicit ctx: Context) = ctx.lang.language == "th"

  private def tx(th: => Frag, en: => Frag)(implicit ctx: Context): Frag = if (thai) th else en

  private def page(active: String, title: String)(body: Frag)(implicit ctx: Context) =
    help.layout(
      title = title,
      active = active,
      contentCls = "page box box-pad",
      moreCss = cssTag("page")
    )(frag(
        h1(title),
        div(cls := "body")(body)
      ))

  private def credits(implicit ctx: Context): Frag = tx(
    frag(
      h2("เครดิตและสัญญาอนุญาต"),
      p(
        "Limakhos สร้างบน ", a(href := upstreamSourceUrl)("lidraughts"),
        " (โดย RoepStoep และผู้ร่วมพัฒนา) ซึ่งเป็นการแยกสาขา (fork) จาก ", a(href := "https://lichess.org")("lichess"),
        " (", a(href := lichessSourceUrl)("lila"), " โดย Thibault Duplessis และผู้ร่วมพัฒนา) ",
        "ทั้งหมดเผยแพร่ภายใต้สัญญาอนุญาต ", a(href := "https://www.gnu.org/licenses/agpl-3.0.html")("GNU AGPL v3"), "."
      ),
      p(
        "ซอร์สโค้ดของ Limakhos (รวมการแก้ไขทั้งหมดที่ทำต่อ lidraughts): ",
        a(href := limakhosSourceUrl)(limakhosSourceUrl), "."
      )
    ),
    frag(
      h2("Credits and license"),
      p(
        "Limakhos is based on ", a(href := upstreamSourceUrl)("lidraughts"),
        " (by RoepStoep and contributors), itself a fork of ", a(href := "https://lichess.org")("lichess"),
        " (", a(href := lichessSourceUrl)("lila"), ", by Thibault Duplessis and contributors). ",
        "All of it is released under the ", a(href := "https://www.gnu.org/licenses/agpl-3.0.html")("GNU AGPL v3"), " license."
      ),
      p(
        "The complete source code of Limakhos, including every change made to lidraughts, is available at ",
        a(href := limakhosSourceUrl)(limakhosSourceUrl), "."
      )
    )
  )

  def about()(implicit ctx: Context) = page("about", trans.aboutX.txt("Limakhos")) {
    frag(
      tx(
        frag(
          p("Limakhos คือเว็บไซต์เล่นหมากฮอส 8 ตัว (หมากฮอสไทย, Thai draughts / Makhos 8) ออนไลน์ฟรี ตามกติกา TCA 2568"),
          ul(
            li("เล่นกับเพื่อน เล่นกับคอมพิวเตอร์ หรือสุ่มคู่ต่อสู้ แบบมีเรตติ้งหรือไม่มีก็ได้"),
            li("วิเคราะห์เกมด้วยกระดานวิเคราะห์ มี tablebase สำหรับตอนจบ"),
            li("กลหมากฮอส (puzzles) ฝึกฝน และคลังเปิดหมาก"),
            li("ฟรี ไม่มีโฆษณา และเป็นโอเพนซอร์ส")
          )
        ),
        frag(
          p("Limakhos is a free online Thai draughts (หมากฮอส 8 ตัว, Makhos 8) server, played under the TCA 2025 rules."),
          ul(
            li("Play with friends, against the computer or against random opponents, rated or casual."),
            li("Analyse games on the analysis board, with an endgame tablebase."),
            li("Puzzles for training and an opening book."),
            li("Free, ad-free and open source.")
          )
        )
      ),
      credits
    )
  }

  def contact()(implicit ctx: Context) = page("contact", trans.contact.txt()) {
    tx(
      frag(
        p("พบข้อผิดพลาดหรือมีข้อเสนอแนะ? แจ้งได้ที่ ", a(href := s"$limakhosSourceUrl/issues")("GitHub issues"), "."),
        p("หากต้องการรายงานผู้เล่น ให้ใช้ปุ่มรายงาน (report) ในหน้าโปรไฟล์ของผู้เล่นนั้น")
      ),
      frag(
        p("Found a bug or have a suggestion? Please open an issue on ", a(href := s"$limakhosSourceUrl/issues")("GitHub"), "."),
        p("To report a player, use the report button on their profile page.")
      )
    )
  }

  def tos()(implicit ctx: Context) = page("tos", trans.termsOfService.txt()) {
    tx(
      frag(
        p("การใช้ Limakhos ถือว่าคุณยอมรับข้อตกลงต่อไปนี้:"),
        ul(
          li("ให้เกียรติผู้เล่นคนอื่น ไม่ใช้ภาษาหยาบคายหรือคุกคามผู้อื่น"),
          li("ห้ามใช้โปรแกรมคอมพิวเตอร์หรือผู้ช่วยภายนอกในเกมที่เล่นกับคนอื่น"),
          li("ห้ามจงใจแพ้เพื่อปั่นเรตติ้ง หรือสร้างหลายบัญชีเพื่อเอาเปรียบ"),
          li("ผู้ดูแลระบบอาจปิดบัญชีที่ละเมิดข้อตกลงเหล่านี้"),
          li("บริการนี้ให้ใช้ตามสภาพที่เป็นอยู่ โดยไม่มีการรับประกันใด ๆ")
        )
      ),
      frag(
        p("By using Limakhos you agree to the following:"),
        ul(
          li("Be respectful to other players; no abusive or harassing language."),
          li("Do not use computer assistance in games against other people."),
          li("Do not lose games on purpose to manipulate ratings, and do not create multiple accounts to gain an advantage."),
          li("Moderators may close accounts that violate these terms."),
          li("The service is provided as is, without any warranty.")
        )
      )
    )
  }

  def privacy()(implicit ctx: Context) = page("privacy", trans.privacy.txt()) {
    tx(
      frag(
        p("Limakhos เก็บเฉพาะข้อมูลที่จำเป็นต่อการให้บริการ: ชื่อผู้ใช้ รหัสผ่าน (เข้ารหัสแบบแฮช) อีเมล (ถ้ามี) เกมที่เล่น และข้อมูลการเชื่อมต่อเพื่อความปลอดภัย"),
        p("ไม่มีโฆษณา ไม่มีตัวติดตามจากบุคคลที่สาม และเราไม่ขายข้อมูลของคุณ"),
        p("หากต้องการลบบัญชี ใช้เมนูบัญชีของคุณ หรือแจ้งผ่าน ", a(href := s"$limakhosSourceUrl/issues")("GitHub issues"), ".")
      ),
      frag(
        p("Limakhos only stores the data needed to run the service: your username, password (hashed), email (if given), the games you play, and connection data used for security."),
        p("There are no ads and no third-party trackers, and we do not sell your data."),
        p("To delete your account, use your account menu or get in touch through ", a(href := s"$limakhosSourceUrl/issues")("GitHub issues"), ".")
      )
    )
  }
}
