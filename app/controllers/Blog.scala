package controllers

import play.api.mvc._

import lidraughts.app._

// Limakhos: lidraughts' Prismic blog is not ours (prismic.api_url points at an unresolvable host), so every
// blog route sends visitors to the home page instead of failing with a 500. The routes and reverse routes
// stay in conf/routes so existing links (forum, views) keep compiling. Restore the upstream controller from
// git history to bring the blog back with a Prismic repository of our own.
object Blog extends LidraughtsController {

  private def home = Action(Redirect(routes.Lobby.home))

  def index(page: Int, ref: Option[String]) = home

  def show(id: String, slug: String, ref: Option[String]) = home

  def preview(token: String) = home

  def atom = Action(NotFound("No blog"))

  def all = home

  def year(year: Int) = home

  def discuss(id: String) = home
}
