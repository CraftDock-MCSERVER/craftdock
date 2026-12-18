import { promises as fsp } from "fs";
import fs from "fs-extra";
import path from "path";
import Instance from "../entity/instance/instance";
import { globalConfiguration } from "../entity/config";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import InstanceSubsystem from "../service/system_instance";
import { instanceService } from "../tui/service/instance_service";
import { serverInstallService } from "../tui/service/server_install_service";
import { extractArchive, zipEntries } from "../tui/service/zip_service";
import { vanillaService } from "../tui/service/vanilla_service";
import { TaskCenter } from "../service/async_task_service";
import { QuickInstallTask } from "../service/async_task_service/quick_install";

// Paperclip-based cores download the vanilla server jar on first start.
const PAPERCLIP_SERVERS = new Set([
  "paper",
  "purpur",
  "folia",
  "leaves",
  "leaf",
  "pufferfish",
  "pufferfish_purpur"
]);

async function declaredPort(instance: Instance): Promise<number | undefined> {
  try {
    const text = await fsp.readFile(path.join(instance.absoluteCwdPath(), "server.properties"), "utf-8");
    const match = /^\s*server-port\s*=\s*(\d+)/m.exec(text);
    return match ? Number(match[1]) : undefined;
  } catch (error) {
    return undefined;
  }
}

async function writeServerPort(instance: Instance, port: number): Promise<void> {
  try {
    const file = path.join(instance.absoluteCwdPath(), "server.properties");
    const text = await fsp.readFile(file, "utf-8");
    const next = /^\s*server-port\s*=.*$/m.test(text)
      ? text.replace(/^\s*server-port\s*=.*$/m, `server-port=${port}`)
      : `${text.replace(/\s*$/, "")}\nserver-port=${port}\n`;
    await fsp.writeFile(file, next, "utf-8");
  } catch (error) {
    // missing server.properties is fine
  }
}

// Compute a unique, valid port for every instance that needs one.
routerApp.on("instance/port_plan", async (ctx) => {
  try {
    const instances = InstanceSubsystem.getInstances();
    const range = (globalConfiguration.config.allocatablePortRange ?? [10010, 65500]) as number[];
    const start = Math.max(1024, Number(range[0]) || 10010);
    const end = Math.max(start + 1, Number(range[1]) || 65500);
    let next = Math.max(start, Number(globalConfiguration.config.currentAllocatablePort) || start);
    const seen = new Set<number>();
    const updates: Array<{ instanceUuid: string; name: string; from: number; to: number }> = [];

    for (const instance of instances) {
      const declared = (await declaredPort(instance)) ?? (Number(instance.config.basePort) || 0);
      const invalid = !declared || declared < 1024 || declared > 65535 || seen.has(declared);
      if (!invalid) {
        seen.add(declared);
        continue;
      }
      while (next <= end && seen.has(next)) next++;
      if (next > end) break;
      updates.push({
        instanceUuid: instance.instanceUuid,
        name: instance.config.nickname,
        from: declared,
        to: next
      });
      seen.add(next);
      next++;
    }
    protocol.response(ctx, { updates, next });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("instance/port_apply", async (ctx, data) => {
  try {
    const updates = Array.isArray(data.updates) ? data.updates : [];
    for (const item of updates) {
      const instance = InstanceSubsystem.getInstance(String(item.instanceUuid));
      if (!instance) continue;
      const port = Number(item.to);
      if (!port || port < 1024 || port > 65535) continue;
      instance.parameters(
        {
          basePort: port,
          pingConfig: {
            ip: instance.config.pingConfig?.ip ?? "",
            port,
            type: instance.config.pingConfig?.type ?? 1
          }
        } as any,
        true
      );
      await writeServerPort(instance, port);
    }
    const next = Number(data.next);
    if (next > 0) {
      globalConfiguration.config.currentAllocatablePort = next;
      globalConfiguration.store();
    }
    protocol.response(ctx, updates.length);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Detect a usable start command after a server archive has been unpacked.
async function detectStartCommand(cwd: string): Promise<{ command?: string; type: string }> {
  try {
    const files = await fsp.readdir(cwd, { withFileTypes: true });
    const bedrock = files.find(
      (file) => file.isFile() && /^bedrock_server(\.exe)?$/i.test(file.name)
    );
    if (bedrock) return { command: `"${bedrock.name}"`, type: "minecraft/bedrock" };
    const jars = files.filter((file) => file.isFile() && file.name.toLowerCase().endsWith(".jar")).map((file) => file.name);
    if (!jars.length) return { type: "minecraft/java" };
    const jar =
      jars.find((name) => /^(server|paper|purpur|spigot|bukkit|forge|fabric|velocity|bungeecord).*\.jar$/i.test(name)) ??
      jars[0];
    return { command: `{mcsm_java} -Xmx4G -jar "${jar}" nogui`, type: "minecraft/java" };
  } catch (error) {
    return { type: "minecraft/java" };
  }
}

// Import an exported instance archive (zip / 7z) as a new instance.
routerApp.on("instance/import", async (ctx, data) => {
  let created: Instance | undefined;
  try {
    const file = String(data.file ?? "").trim().replace(/^"(.*)"$/, "$1");
    if (!file) throw new Error("Archive path is required");
    const stat = await fsp.stat(file);
    if (!stat.isFile()) throw new Error(`Not a file: ${file}`);
    const nickname = path.basename(file).replace(/\.(zip|7z)$/i, "") || "imported";
    created = instanceService.createBlank({ nickname, startCommand: "", type: "minecraft/java" });
    await extractArchive(file, created.absoluteCwdPath());
    const detected = await detectStartCommand(created.absoluteCwdPath());
    instanceService.updateConfig(created.instanceUuid, {
      type: detected.type,
      startCommand: detected.command ?? ""
    } as any);
    protocol.response(ctx, {
      instanceUuid: created.instanceUuid,
      nickname,
      command: detected.command ?? ""
    });
  } catch (error: any) {
    if (created) {
      try {
        instanceService.remove(created.instanceUuid, true);
      } catch (cleanupError) {}
    }
    protocol.responseError(ctx, error);
  }
});

// Detect a start command from the files of a freshly installed instance.
routerApp.on("instance/detect_start", async (ctx, data) => {
  try {
    const instance = InstanceSubsystem.getInstance(String(data.instanceUuid));
    if (!instance) throw new Error("Instance not found");
    if (instance.config.startCommand?.trim()) {
      protocol.response(ctx, {
        type: instance.config.type,
        command: instance.config.startCommand
      });
      return;
    }
    const detected = await detectStartCommand(instance.absoluteCwdPath());
    instanceService.updateConfig(instance.instanceUuid, {
      type: detected.type,
      startCommand: detected.command ?? ""
    } as any);
    protocol.response(ctx, { type: detected.type, command: detected.command ?? "" });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Pre-fetch the vanilla server jar that Paperclip needs on first start.
routerApp.on("instance/prefetch_vanilla", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const instance = InstanceSubsystem.getInstance(instanceUuid);
    if (!instance) throw new Error("Instance not found");
    const server = String(data.server ?? "").toLowerCase();
    const version = String(data.version ?? "");
    if (!PAPERCLIP_SERVERS.has(server) || !version) {
      protocol.response(ctx, { ok: false, skipped: true });
      return;
    }
    const target = await vanillaService.prefetch(instanceUuid, version);
    protocol.response(ctx, { ok: Boolean(target), path: target ?? "" });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Post-install step for cores that need more than a downloaded file:
// Fabric launcher (libraries + vanilla) and Forge/NeoForge installers.
routerApp.on("instance/post_install", async (ctx, data) => {
  try {
    const instance = InstanceSubsystem.getInstance(String(data.instanceUuid ?? ""));
    if (!instance) throw new Error("Instance not found");
    const server = String(data.server ?? "").toLowerCase();
    const version = String(data.version ?? "");
    const keepStartCommand = Boolean(data.keepStartCommand);

    let result;
    if (server === "fabric") {
      result = await serverInstallService.installFabric(instance, version);
    } else if (server === "forge" || server === "neoforge") {
      result = await serverInstallService.installForge(instance, version, server);
    } else {
      protocol.response(ctx, { ok: false, skipped: true });
      return;
    }

    const patch: any = { type: "minecraft/java" };
    if (!keepStartCommand && result.command) patch.startCommand = result.command;
    if (result.javaId) patch.java = { id: result.javaId };
    instanceService.updateConfig(instance.instanceUuid, patch);
    protocol.response(ctx, { ...result, ok: !result.failed });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Live progress of every MCS quick-install task (TaskCenter is the source of truth).
routerApp.on("instance/install_progress", async (ctx) => {
  try {
    const result = [];
    for (const task of TaskCenter.getTasks(QuickInstallTask.TYPE)) {
      if (task.status() !== 1) continue;
      const detail: any = task.toObject();
      const progress = detail.downloadProgress ?? {};
      const totalBytes = Number(progress.totalBytes) || 0;
      const downloadedBytes = Number(progress.downloadedBytes) || 0;
      result.push({
        instanceUuid: detail.instanceUuid,
        nickname: detail.instanceConfig?.nickname ?? "",
        phase:
          downloadedBytes > 0 && (progress.percentage >= 100 || (totalBytes > 0 && downloadedBytes >= totalBytes))
            ? "extract"
            : "download",
        percentage: Number(progress.percentage) || 0,
        speed: Number(progress.speed) || 0,
        downloadedBytes,
        totalBytes,
        elapsed: 0
      });
    }
    protocol.response(ctx, result);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Copy an instance config + working directory into a new instance.
routerApp.on("instance/clone", async (ctx, data) => {
  try {
    const source = String(data.instanceUuid ?? "");
    const nickname = String(data.nickname ?? "").trim();
    if (!nickname) throw new Error("Instance name is required");
    const clone = await instanceService.cloneInstance(source, nickname);
    protocol.response(ctx, {
      instanceUuid: clone.instanceUuid,
      nickname: clone.config.nickname
    });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Export the instance working directory into data/Exports as a zip.
routerApp.on("instance/export", async (ctx, data) => {
  try {
    const instance = InstanceSubsystem.getInstance(String(data.instanceUuid));
    if (!instance) throw new Error("Instance not found");
    const cwd = instance.absoluteCwdPath();
    const stat = await fsp.stat(cwd).catch(() => undefined);
    if (!stat?.isDirectory()) throw new Error(`Working directory not found: ${cwd}`);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const safe = instance.config.nickname.replace(/[\\/:*?"<>|]/g, "_");
    const name = `${safe}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
      now.getHours()
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}.zip`;
    const dir = path.join(process.cwd(), "data", "Exports");
    await fsp.mkdir(dir, { recursive: true });
    const target = path.join(dir, name);
    const entries = (await fsp.readdir(cwd)).filter((entry) => entry !== "backups" && entry !== "logs");
    if (!entries.length) throw new Error("Working directory is empty");
    await zipEntries(cwd, entries, target);
    const info = await fsp.stat(target);
    protocol.response(ctx, { name, path: target, size: info.size });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
