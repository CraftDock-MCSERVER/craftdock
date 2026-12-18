import fs from "fs-extra";
import { promises as fsp } from "fs";
import os from "os";
import path from "path";
import { systemInfo } from "@craftdock-mcserver/craftdock-common";
import { PTY_PATH } from "../const";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import InstanceSubsystem from "../service/system_instance";
import javaManager from "../service/java_manager";
import { backupService } from "../service/backup_service";
import { sevenZipBinaryPath } from "../tui/service/embedded_assets";

async function pathSize(target: string, depth = 0): Promise<number> {
  if (depth > 10) return 0;
  let total = 0;
  let entries: any[] = [];
  try {
    entries = await fsp.readdir(target, { withFileTypes: true });
  } catch (error) {
    return 0;
  }
  for (const entry of entries) {
    const child = path.join(target, entry.name);
    if (entry.isDirectory()) total += await pathSize(child, depth + 1);
    else {
      try {
        total += (await fsp.stat(child)).size;
      } catch (error) {}
    }
  }
  return total;
}

routerApp.on("diag/check", async (ctx) => {
  const rows: Array<{ level: "ok" | "warn" | "bad"; name: string; value: string }> = [];
  rows.push({
    level: "ok",
    name: "Platform",
    value: `${os.platform()} ${os.arch()} · Node ${process.version}`
  });

  const ptyOk = await fsp
    .stat(PTY_PATH)
    .then((stat) => stat.size > 1024 * 1024)
    .catch(() => false);
  rows.push({ level: ptyOk ? "ok" : "bad", name: "PTY", value: ptyOk ? path.basename(PTY_PATH) : "missing" });

  const sevenZip = sevenZipBinaryPath();
  rows.push({
    level: sevenZip ? "ok" : "warn",
    name: "7-Zip",
    value: sevenZip ? path.basename(sevenZip) : "missing"
  });

  const javas = javaManager.list();
  rows.push({
    level: javas.length ? "ok" : "warn",
    name: "Java",
    value: javas.length ? `${javas.length} runtime(s)` : "none detected"
  });

  const instances = InstanceSubsystem.getInstances();
  const running = instances.filter((instance) => instance.status() === 3).length;
  rows.push({ level: "ok", name: "Instances", value: `${instances.length} total · ${running} running` });

  const dataDir = InstanceSubsystem.getInstanceDataDir();
  let writable = false;
  try {
    await fs.ensureDir(dataDir);
    await fsp.access(dataDir, fs.constants.W_OK);
    writable = true;
  } catch (error) {}
  rows.push({ level: writable ? "ok" : "bad", name: "Data dir", value: `${dataDir}${writable ? "" : " (read-only)"}` });

  try {
    const stat = await fsp.statfs(dataDir);
    const free = stat.bavail * stat.bsize;
    const total = stat.blocks * stat.bsize;
    const ratio = total > 0 ? free / total : 0;
    rows.push({
      level: ratio < 0.05 ? "bad" : ratio < 0.15 ? "warn" : "ok",
      name: "Disk",
      value: `${Math.round(free / 1024 / 1024)} MB free of ${Math.round(total / 1024 / 1024)} MB`
    });
  } catch (error) {
    rows.push({ level: "warn", name: "Disk", value: "unavailable" });
  }

  const info = systemInfo();
  const used = Math.max(0, info.totalmem - info.freemem);
  const ratio = info.totalmem > 0 ? used / info.totalmem : 0;
  rows.push({
    level: ratio > 0.95 ? "bad" : ratio > 0.85 ? "warn" : "ok",
    name: "Memory",
    value: `${Math.round(used / 1024 / 1024)} MB / ${Math.round(info.totalmem / 1024 / 1024)} MB · CPU ${Math.round(
      info.cpuUsage * 100
    )}%`
  });

  protocol.response(ctx, rows);
});

routerApp.on("diag/cleanup", async (ctx, data) => {
  try {
    const target = String(data.target ?? "logs");
    let freed = 0;
    const removePath = async (file: string) => {
      freed += await pathSize(file);
      await fs.remove(file).catch(() => undefined);
    };
    if (target === "logs") {
      let names: string[] = [];
      try {
        names = await fsp.readdir(InstanceSubsystem.LOG_DIR);
      } catch (error) {}
      for (const name of names) {
        if (/\.log$/i.test(name)) await removePath(path.join(InstanceSubsystem.LOG_DIR, name));
      }
    }
    if (target === "instance") {
      for (const instance of InstanceSubsystem.getInstances()) {
        const cwd = instance.absoluteCwdPath();
        await removePath(path.join(cwd, "logs"));
        await removePath(path.join(cwd, "crash-reports"));
      }
    }
    if (target === "backups") {
      for (const instance of InstanceSubsystem.getInstances()) {
        const backups = await backupService.list(instance.instanceUuid);
        for (const backup of backups.slice(3)) {
          freed += backup.size;
          await backupService.remove(instance.instanceUuid, [backup.name]);
        }
      }
    }
    protocol.response(ctx, freed);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
