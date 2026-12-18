import archiver from "archiver";
import fs from "fs-extra";
import { promises as fsp } from "fs";
import path from "path";
import Instance from "../entity/instance/instance";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import InstanceSubsystem from "../service/system_instance";
import { backupService } from "../service/backup_service";

function requireInstance(instanceUuid: string): Instance {
  const instance = InstanceSubsystem.getInstance(instanceUuid);
  if (!instance) throw new Error("Instance not found");
  return instance;
}

async function readLevelName(cwd: string): Promise<string> {
  try {
    const text = await fsp.readFile(path.join(cwd, "server.properties"), "utf-8");
    const match = /^\s*level-name\s*=\s*(.+)$/m.exec(text);
    return match ? match[1].trim() : "world";
  } catch (error) {
    return "world";
  }
}

async function dirSize(target: string, depth = 0): Promise<number> {
  if (depth > 12) return 0;
  let entries: any[] = [];
  try {
    entries = await fsp.readdir(target, { withFileTypes: true });
  } catch (error) {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const child = path.join(target, entry.name);
    if (entry.isDirectory()) total += await dirSize(child, depth + 1);
    else if (entry.isFile()) {
      try {
        total += (await fsp.stat(child)).size;
      } catch (error) {}
    }
  }
  return total;
}

// World folders of an instance (level.dat or classic world* names).
routerApp.on("world/list", async (ctx, data) => {
  try {
    const instance = requireInstance(String(data.instanceUuid));
    const cwd = instance.absoluteCwdPath();
    const active = await readLevelName(cwd);
    const entries = await fsp.readdir(cwd, { withFileTypes: true });
    const worlds = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(cwd, entry.name);
      const hasLevel = await fsp
        .stat(path.join(dir, "level.dat"))
        .then(() => true)
        .catch(() => false);
      if (!hasLevel && !/^world/i.test(entry.name)) continue;
      const stat = await fsp.stat(dir).catch(() => undefined);
      worlds.push({
        name: entry.name,
        size: await dirSize(dir),
        time: stat?.mtimeMs ?? 0,
        active: entry.name === active
      });
    }
    worlds.sort((a, b) => (a.active ? -1 : b.active ? 1 : a.name.localeCompare(b.name)));
    protocol.response(ctx, worlds);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Make `name` the active world (rewrites level-name in server.properties).
routerApp.on("world/setLevel", async (ctx, data) => {
  try {
    const instance = requireInstance(String(data.instanceUuid));
    if (instance.status() !== Instance.STATUS_STOP) throw new Error("Stop the instance first");
    const cwd = instance.absoluteCwdPath();
    const file = path.join(cwd, "server.properties");
    const text = await fsp.readFile(file, "utf-8");
    const name = String(data.name ?? "");
    const next = /^\s*level-name\s*=.*$/m.test(text)
      ? text.replace(/^\s*level-name\s*=.*$/m, `level-name=${name}`)
      : `${text.replace(/\s*$/, "")}\nlevel-name=${name}\n`;
    await fsp.writeFile(file, next, "utf-8");
    protocol.response(ctx, true);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Delete a world folder (stopped instance, never the active one).
routerApp.on("world/delete", async (ctx, data) => {
  try {
    const instance = requireInstance(String(data.instanceUuid));
    if (instance.status() !== Instance.STATUS_STOP) throw new Error("Stop the instance first");
    const cwd = instance.absoluteCwdPath();
    const name = String(data.name ?? "");
    if (!name || name.includes("..") || name.includes("/") || name.includes("\\")) {
      throw new Error("Invalid world name");
    }
    const active = await readLevelName(cwd);
    if (name === active) throw new Error("The active world cannot be deleted");
    await fs.remove(path.join(cwd, name));
    protocol.response(ctx, true);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Zip one world into data/Backups/<uuid>/world-<name>-<timestamp>.zip.
routerApp.on("world/backup", async (ctx, data) => {
  try {
    const instance = requireInstance(String(data.instanceUuid));
    const cwd = instance.absoluteCwdPath();
    const name = String(data.name ?? "");
    if (!name || name.includes("..") || name.includes("/") || name.includes("\\")) {
      throw new Error("Invalid world name");
    }
    const source = path.join(cwd, name);
    const stat = await fsp.stat(source);
    if (!stat.isDirectory()) throw new Error("World not found");

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const fileName = `world-${name}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
      now.getDate()
    )}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.zip`;
    const dir = backupService.dir(instance.instanceUuid);
    await fsp.mkdir(dir, { recursive: true });
    const target = path.join(dir, fileName);

    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(target);
      const archive = archiver("zip", { zlib: { level: 6 } });
      output.on("close", () => resolve());
      output.on("error", reject);
      archive.on("error", reject);
      archive.pipe(output);
      archive.directory(source, name);
      void archive.finalize();
    });
    const info = await fsp.stat(target);
    protocol.response(ctx, { name: fileName, size: info.size, time: info.mtimeMs });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
