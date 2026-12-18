import fs from "fs-extra";
import { promises as fsp } from "fs";
import path from "path";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import { formatDateTime } from "../tui/format";
import { instanceService } from "../tui/service/instance_service";

/** Read the last part of a log file without loading a huge file into memory. */
async function tailLines(file: string, maxBytes = 2 * 1024 * 1024, maxLines = 2000): Promise<string[]> {
  try {
    const stat = await fsp.stat(file);
    if (!stat.isFile()) return [];
    const start = Math.max(0, stat.size - maxBytes);
    const handle = await fsp.open(file, "r");
    try {
      const length = stat.size - start;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, start);
      let text = buffer.toString("utf-8");
      if (start > 0) {
        const index = text.indexOf("\n");
        if (index >= 0) text = text.slice(index + 1);
      }
      return text.split(/\r?\n/).slice(-maxLines);
    } finally {
      await handle.close();
    }
  } catch (error) {
    return [];
  }
}

routerApp.on("log/runtime", async (ctx) => {
  protocol.response(ctx, await tailLines("logs/current.log"));
});

routerApp.on("log/ops", async (ctx) => {
  protocol.response(ctx, await tailLines("logs/operations.log"));
});

// In-memory error alerts collected from every instance's console output.
routerApp.on("log/alerts", async (ctx) => {
  protocol.response(
    ctx,
    instanceService.getAlertHistory().map((alert) => {
      const name =
        instanceService.get(alert.instanceUuid)?.config.nickname ?? alert.instanceUuid.slice(0, 8);
      return `${formatDateTime(alert.time)} [${name}] ${alert.line}`;
    })
  );
});

// Save the lines currently visible in the panel into data/Exports.
routerApp.on("log/export", async (ctx, data) => {
  try {
    const lines = Array.isArray(data.lines) ? data.lines.map((line: unknown) => String(line)) : [];
    const mode = String(data.mode ?? "runtime").replace(/[^a-z0-9_-]/gi, "");
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const name = `log-${mode}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
      now.getHours()
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}.txt`;
    const dir = path.join(process.cwd(), "data", "Exports");
    await fs.ensureDir(dir);
    const target = path.join(dir, name);
    await fsp.writeFile(target, lines.join("\n"), "utf-8");
    protocol.response(ctx, { path: target, count: lines.length });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
