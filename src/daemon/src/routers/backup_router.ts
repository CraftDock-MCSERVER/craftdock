import fs from "fs-extra";
import path from "path";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import { backupService } from "../service/backup_service";
import InstanceSubsystem from "../service/system_instance";

const AUTO_FILE = () => path.join(process.cwd(), "data", "auto-backup.json");

// Instance backup management for the browser panel (data/Backups/<uuid>).
routerApp.on("backup/list", async (ctx, data) => {
  try {
    protocol.response(ctx, await backupService.list(String(data.instanceUuid)));
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("backup/listAll", async (ctx) => {
  try {
    const result = [];
    for (const instance of InstanceSubsystem.getInstances()) {
      const backups = await backupService.list(instance.instanceUuid);
      result.push({
        instanceUuid: instance.instanceUuid,
        nickname: instance.config.nickname,
        count: backups.length,
        latest: backups[0]?.time ?? 0
      });
    }
    protocol.response(ctx, result);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("backup/auto/get", async (ctx, data) => {
  try {
    const store = (await fs.readJson(AUTO_FILE()).catch(() => ({}))) as Record<string, any>;
    const entry = store[String(data.instanceUuid)];
    protocol.response(
      ctx,
      entry
        ? {
            intervalHours: Number(entry.intervalHours) || 0,
            keep: Number(entry.keep) || 5,
            lastRun: Number(entry.lastRun) || 0
          }
        : { intervalHours: 0, keep: 5, lastRun: 0 }
    );
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("backup/auto/set", async (ctx, data) => {
  try {
    const file = AUTO_FILE();
    const store = (await fs.readJson(file).catch(() => ({}))) as Record<string, any>;
    const instanceUuid = String(data.instanceUuid);
    const intervalHours = Math.max(0, Number(data.intervalHours) || 0);
    const keep = Math.max(1, Number(data.keep) || 5);
    if (intervalHours <= 0) delete store[instanceUuid];
    else store[instanceUuid] = { intervalHours, keep, lastRun: store[instanceUuid]?.lastRun ?? 0 };
    await fs.ensureDir(path.dirname(file));
    await fs.writeJson(file, store, { spaces: 2 });
    protocol.response(ctx, true);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("backup/create", async (ctx, data) => {
  try {
    protocol.response(ctx, await backupService.create(String(data.instanceUuid)));
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("backup/restore", async (ctx, data) => {
  try {
    await backupService.restore(String(data.instanceUuid), String(data.name));
    protocol.response(ctx, true);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("backup/delete", async (ctx, data) => {
  try {
    const names: string[] = Array.isArray(data.names) ? data.names : [data.name];
    protocol.response(ctx, await backupService.remove(String(data.instanceUuid), names));
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
