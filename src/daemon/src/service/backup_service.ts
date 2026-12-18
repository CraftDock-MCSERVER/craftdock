import archiver from "archiver";
import fs from "fs-extra";
import { promises as fsp } from "fs";
import path from "path";
import StreamZip from "node-stream-zip";
import InstanceSubsystem from "./system_instance";

export interface BackupEntry {
  name: string;
  size: number;
  time: number;
}

const BACKUP_ROOT = () => path.join(process.cwd(), "data", "Backups");

/**
 * Instance backups for the browser panel.
 *
 * Archives live in `data/Backups/<instanceUuid>/` (the same layout the TUI
 * uses) and contain the whole working directory except server-side logs and
 * old backups. Creation streams through archiver so the daemon event loop is
 * never blocked by a large world.
 */
class BackupService {
  dir(instanceUuid: string): string {
    return path.join(BACKUP_ROOT(), instanceUuid);
  }

  async list(instanceUuid: string): Promise<BackupEntry[]> {
    const dir = this.dir(instanceUuid);
    let names: string[] = [];
    try {
      names = await fsp.readdir(dir);
    } catch (error) {
      return [];
    }
    const entries = await Promise.all(
      names
        .filter((name) => name.toLowerCase().endsWith(".zip"))
        .map(async (name) => {
          try {
            const stat = await fsp.stat(path.join(dir, name));
            return { name, size: stat.size, time: stat.mtimeMs };
          } catch (error) {
            return undefined;
          }
        })
    );
    return entries
      .filter((entry): entry is BackupEntry => Boolean(entry))
      .sort((a, b) => b.time - a.time);
  }

  async create(instanceUuid: string): Promise<BackupEntry> {
    const instance = InstanceSubsystem.getInstance(instanceUuid);
    if (!instance) throw new Error("Instance not found");
    const cwd = instance.absoluteCwdPath();
    let names: string[] = [];
    try {
      names = await fsp.readdir(cwd);
    } catch (error) {
      throw new Error(`Working directory not found: ${cwd}`);
    }
    const entries = names
      .filter((name) => name !== "backups" && name !== "logs")
      .filter((name) => !/^mcsm_install_package\./i.test(name));
    if (!entries.length) throw new Error("Instance directory is empty");

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const name = `backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
      now.getHours()
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}.zip`;
    const dir = this.dir(instanceUuid);
    const target = path.join(dir, name);
    await fsp.mkdir(dir, { recursive: true });
    await this.zip(cwd, entries, target);
    const stat = await fsp.stat(target);
    return { name, size: stat.size, time: stat.mtimeMs };
  }

  async restore(instanceUuid: string, name: string): Promise<void> {
    const instance = InstanceSubsystem.getInstance(instanceUuid);
    if (!instance) throw new Error("Instance not found");
    const zipFile = path.join(this.dir(instanceUuid), path.basename(name));
    await fsp.access(zipFile);
    const cwd = instance.absoluteCwdPath();
    const zip = new StreamZip.async({ file: zipFile });
    try {
      const entries = await zip.entries();
      for (const entryName of Object.keys(entries)) {
        const target = path.resolve(cwd, entryName);
        const rel = path.relative(cwd, target);
        if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
          throw new Error("Archive contains an unsafe path");
        }
      }
      await zip.extract(null, cwd);
    } finally {
      await zip.close().catch(() => undefined);
    }
  }

  async remove(instanceUuid: string, names: string[]): Promise<number> {
    let removed = 0;
    for (const name of names) {
      const file = path.join(this.dir(instanceUuid), path.basename(name));
      try {
        await fsp.rm(file, { force: true });
        removed++;
      } catch (error) {
        // ignore missing files
      }
    }
    return removed;
  }

  private async zip(baseDir: string, entries: string[], outFile: string): Promise<void> {
    const output = fs.createWriteStream(outFile);
    const archive = archiver("zip", { zlib: { level: 6 } });
    const done = new Promise<void>((resolve, reject) => {
      output.on("close", () => resolve());
      output.on("error", (error) => reject(error));
      archive.on("warning", (error) => {
        if ((error as any).code !== "ENOENT") reject(error);
      });
      archive.on("error", (error) => reject(error));
    });
    archive.pipe(output);
    for (const entry of entries) {
      const abs = path.join(baseDir, entry);
      const stat = await fsp.stat(abs).catch(() => undefined);
      if (!stat) continue;
      if (stat.isDirectory()) archive.directory(abs, entry);
      else archive.file(abs, { name: entry });
    }
    void archive.finalize();
    return done;
  }
}

export const backupService = new BackupService();
