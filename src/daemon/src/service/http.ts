import Koa from "koa";
import koaBody from "koa-body";
import send from "koa-send";
import fs from "fs-extra";
import path from "path";
import { removeTrail } from "@craftdock-mcserver/craftdock-common";
import { globalConfiguration } from "../entity/config";
import { uploadFileCheckMiddleware, uploadSpeedLimitMiddleware } from "../middlewares/precheck";
import koaRouter from "../routers/http_router";
import logger from "./log";
import { isReservedPath, webRoot, webPanelAvailable } from "./web_root";

/**
 * Serve the browser panel (hash-routed SPA) from `./web`.
 *
 * Missing panel files fall through to the router so the built-in landing page
 * and the API still work in a source checkout that has no web build.
 */
async function staticPanelMiddleware(ctx: Koa.Context, next: () => Promise<void>) {
  if (ctx.method !== "GET" && ctx.method !== "HEAD") return next();
  const urlPath = ctx.path;
  if (isReservedPath(urlPath)) return next();
  if (!(await webPanelAvailable())) return next();

  const root = webRoot();
  if (urlPath === "/" || urlPath === "") {
    await send(ctx, "index.html", { root, maxage: 0 });
    return;
  }

  let relative = decodeURIComponent(urlPath).replace(/^\/+/, "");
  if (!relative || relative.includes("..") || relative.includes("\0")) return next();
  const target = path.join(root, relative);
  if (!(await fs.pathExists(target))) return next();
  const stat = await fs.stat(target);
  if (!stat.isFile()) return next();
  const maxage = /[\\/]assets[\\/]/.test(relative) ? 7 * 24 * 3600 * 1000 : 0;
  await send(ctx, relative, { root, maxage });
}

export function initKoa() {
  const koaApp = new Koa();
  const config = globalConfiguration.config;
  koaApp.use(uploadSpeedLimitMiddleware);
  koaApp.use(uploadFileCheckMiddleware);
  koaApp.use(
    koaBody({
      multipart: true,
      formidable: {
        maxFileSize: 1024 * 1024 * 100, // 100MB
        maxFiles: 1
      },
      jsonLimit: "10mb",
      onError(err, ctx) {
        logger.error("koaBody Lib Error:", err);
      }
    })
  );
  // Load Koa top-level middleware
  koaApp.use(async (ctx, next) => {
    await next();
    // Because all HTTP requests can only be used by creating a task passport on the panel side, cross-domain requests are allowed, and security can also be guaranteed
    ctx.response.set("Access-Control-Allow-Origin", "*");
    ctx.response.set("Access-Control-Allow-Methods", "POST, GET, PUT, DELETE, OPTIONS");
    ctx.response.set(
      "Access-Control-Allow-Headers",
      "Content-Type, Cookie, Accept-Encoding, User-Agent, Host, Referer, " +
        "X-Requested-With, Accept, Accept-Language, Cache-Control, Connection"
    );
    ctx.response.set("X-Power-by", "MCSManager");
  });

  if (config.prefix != "") {
    const prefix = config.prefix;
    koaApp.use(async (ctx, next) => {
      if (ctx.url.startsWith(prefix)) {
        const orig = ctx.url;
        ctx.url = ctx.url.slice(prefix.length);
        if (!ctx.url.startsWith("/")) {
          ctx.url = "/" + ctx.url;
        }
        await next();
        ctx.url = orig;
      } else {
        ctx.redirect(removeTrail(prefix, "/") + ctx.url);
      }
    });
  }
  koaApp.use(staticPanelMiddleware);
  koaApp.use(koaRouter.routes()).use(koaRouter.allowedMethods());
  return koaApp;
}
