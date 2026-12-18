import fs from "fs-extra";
import http from "http";
import https from "https";
import os from "os";
import path from "path";
import { Server, Socket } from "socket.io";
import { removeTrail } from "@craftdock-mcserver/craftdock-common";
import { globalConfiguration } from "../entity/config";
import * as koa from "./http";
import logger from "./log";
import * as protocol from "./protocol";
import * as router from "./router";
import InstanceSubsystem from "./system_instance";
import { webPanelAvailable, webRoot } from "./web_root";

export interface WebPanelInfo {
  port: number;
  ip: string;
  prefix: string;
  https: boolean;
  /** Browser URL using a reachable host (LAN address when listening on all). */
  url: string;
}

let httpServer: http.Server | https.Server | undefined;
let io: Server | undefined;
let info: WebPanelInfo | undefined;
let starting: Promise<WebPanelInfo | undefined> | undefined;

export function getWebPanelInfo(): WebPanelInfo | undefined {
  return info;
}

export function isWebPanelRunning(): boolean {
  return Boolean(info);
}

/** Preferred LAN address so the URL printed on Server Core is usable remotely. */
function reachableHost(bindIp: string): string {
  if (bindIp && bindIp !== "0.0.0.0" && bindIp !== "::") return bindIp;
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const item of list ?? []) {
        if (item.family === "IPv4" && !item.internal) return item.address;
      }
    }
  } catch (error) {
    // fall through
  }
  return "127.0.0.1";
}

/**
 * Start the browser panel (Koa + socket.io) on the configured daemon port.
 *
 * Returns undefined when the port is already taken: the TUI must keep working
 * even if another CraftDock/MCSManager instance owns the port.
 */
export function startWebPanel(): Promise<WebPanelInfo | undefined> {
  if (info) return Promise.resolve(info);
  if (starting) return starting;
  starting = boot().finally(() => {
    starting = undefined;
  });
  return starting;
}

async function boot(): Promise<WebPanelInfo | undefined> {
  const config = globalConfiguration.config;
  const hasPanel = await webPanelAvailable();
  if (!hasPanel) {
    logger.warn(
      `[WEB] Browser panel not found at ${path.join(webRoot(), "index.html")}; ` +
        "the daemon API and the landing page stay available."
    );
  }

  const koaApp = koa.initKoa();
  koaApp.on("error", () => undefined);

  try {
    if (config.ssl) {
      const options = {
        cert: fs.readFileSync(path.join(config.sslPemPath)),
        key: fs.readFileSync(path.join(config.sslKeyPath))
      };
      httpServer = https.createServer(options, koaApp.callback());
    } else {
      httpServer = http.createServer(koaApp.callback());
    }
  } catch (error: any) {
    logger.error(`[WEB] Cannot create the HTTP server: ${error?.message ?? error}`);
    return undefined;
  }

  const server = httpServer;
  const port = Number(config.port) || 24444;
  const bindIp = config.ip ?? "";

  const listening = new Promise<boolean>((resolve) => {
    server.once("error", (error: any) => {
      if (error?.code === "EADDRINUSE") {
        logger.warn(`[WEB] Port ${port} is already in use, the browser panel was not started.`);
      } else {
        logger.error(`[WEB] HTTP server error: ${error?.message ?? error}`);
      }
      resolve(false);
    });
    server.listen(port, bindIp, () => resolve(true));
  });

  if (!(await listening)) {
    try {
      server.close();
    } catch (error) {}
    httpServer = undefined;
    return undefined;
  }

  server.on("error", (error: any) => {
    logger.error(`[WEB] HTTP server error: ${error?.message ?? error}`);
  });

  io = new Server(server, {
    serveClient: false,
    pingInterval: 1000 * 20,
    pingTimeout: 1000 * 10,
    cookie: false,
    path: removeTrail(config.prefix, "/") + "/socket.io",
    cors: {
      origin: "*",
      methods: ["GET", "POST", "PUT", "DELETE"]
    },
    maxHttpBufferSize: 1e7
  });

  io.on("connection", (socket: Socket) => {
    protocol.addGlobalSocket(socket);
    router.navigation(socket);

    socket.on("error", (error) => {
      logger.error("[WEB] Socket error:", error);
    });
    socket.on("disconnect", () => {
      protocol.delGlobalSocket(socket);
      dropSocketState(socket);
      for (const name of socket.eventNames()) socket.removeAllListeners(name);
    });
  });

  const prefix = removeTrail(config.prefix, "/");
  info = {
    port,
    ip: bindIp,
    prefix,
    https: Boolean(config.ssl),
    url: `${config.ssl ? "https" : "http"}://${reachableHost(bindIp)}:${port}${prefix}/`
  };
  logger.info(`[WEB] Browser panel ready at ${info.url}`);
  // The TUI runs headless on Server Core; the console banner is the only hint.
  // eslint-disable-next-line no-console
  console.log(`[WEB] Browser panel: ${info.url}`);
  return info;
}

export async function stopWebPanel(): Promise<void> {
  try {
    io?.close();
  } catch (error) {}
  io = undefined;
  try {
    httpServer?.close();
  } catch (error) {}
  httpServer = undefined;
  info = undefined;
}

/**
 * Forget a closed socket in the instance stream / watcher tables so repeated
 * F6 start/stop cycles do not leak dead Socket objects.
 */
function dropSocketState(socket: Socket) {
  try {
    for (const [, sockets] of InstanceSubsystem.instanceStream.listenMap) {
      const index = sockets.findIndex((item) => item.id === socket.id);
      if (index >= 0) sockets.splice(index, 1);
    }
  } catch (error) {}
  try {
    for (const instance of InstanceSubsystem.getInstances()) {
      instance.watchers.delete(socket.id);
    }
  } catch (error) {}
}
