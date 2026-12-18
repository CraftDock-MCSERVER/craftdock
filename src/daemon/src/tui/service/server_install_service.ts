import { spawn } from "child_process";
import { Dirent } from "fs";
import fs from "fs-extra";
import iconv from "iconv-lite";
import StreamZip from "node-stream-zip";
import path from "path";
import type Instance from "../../entity/instance/instance";
import type { JavaInfo } from "../../entity/commands/java/java_manager";
import javaManager from "../../service/java_manager";
import logger from "../../service/log";
import { javaService } from "./java_service";
import { vanillaService } from "./vanilla_service";

export interface ServerInstallResult {
  command?: string;
  javaId?: string;
  failed?: boolean;
  note?: string;
}

interface JavaSelection {
  id: string;
  command: string;
  major: number;
}

const INSTALL_TIMEOUT = 20 * 60 * 1000;

/**
 * Post-install helpers for cores whose mirror file is not directly runnable:
 * - Fabric ships a launcher jar that installs loader libraries on first start.
 * - Forge/NeoForge ship an installer jar and need `--installServer` first.
 *
 * Everything runs headless from the daemon so the first start does not stall on
 * large downloads.
 */
class ServerInstallService {
  async installFabric(instance: Instance, version: string): Promise<ServerInstallResult> {
    const cwd = instance.absoluteCwdPath();
    const java = await this.pickJava(version);
    const entries = await fs.readdir(cwd, { withFileTypes: true });

    let launcher: string | undefined;
    const launchJar = "fabric-server-launch.jar";
    const alreadyInstalled = entries.some(
      (entry) => entry.isFile() && entry.name.toLowerCase() === launchJar
    );

    if (!alreadyInstalled) {
      // The MSL URL ends with "/server/jar", so quick install saves it as a
      // file literally named "jar" without an extension.
      const raw = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === "jar");
      if (raw) {
        const renamed = "fabric-server-installer.jar";
        await fs.move(path.join(cwd, raw.name), path.join(cwd, renamed), { overwrite: true });
        launcher = renamed;
      } else {
        const candidate = entries.find(
          (entry) => entry.isFile() && /^fabric.*\.jar$/i.test(entry.name)
        );
        launcher = candidate?.name;
      }
      if (!launcher) {
        return {
          javaId: java.id,
          failed: true,
          note: `Fabric launcher jar not found in ${cwd}`
        };
      }
    }

    // Seed the vanilla server jar so the installer does not fetch it from
    // Mojang (`MinecraftServerDownloader` skips a valid server.jar).
    let vanillaNote = "";
    try {
      const cached = await vanillaService.prefetch(instance.instanceUuid, version);
      const serverJar = path.join(cwd, "server.jar");
      const valid = await this.isValidJar(serverJar);
      if (cached && !valid) await fs.copy(cached, serverJar, { overwrite: true });
    } catch (error: any) {
      vanillaNote = `vanilla prefetch failed: ${error?.message ?? error}`;
      logger.warn(`[install] Fabric ${vanillaNote}`);
    }

    if (alreadyInstalled) {
      return {
        command: `{mcsm_java} -Xmx4G -jar ${launchJar} nogui`,
        javaId: java.id,
        note: vanillaNote || undefined
      };
    }

    const loader = await this.fabricLoaderVersion(path.join(cwd, launcher!));
    const args = [
      "-cp",
      path.join(cwd, launcher!),
      "net.fabricmc.installer.Main",
      "server",
      "-dir",
      cwd,
      "-mcversion",
      version,
      "-downloadMinecraft"
    ];
    if (loader) args.push("-loader", loader);

    logger.info(`[install] Fabric installer: ${java.command} ${args.join(" ")}`);
    const run = await this.run(java.command, args, cwd, INSTALL_TIMEOUT);
    // The generated launch jar is tiny (it only carries a Class-Path manifest).
    const installed = await this.existsNonEmpty(path.join(cwd, launchJar));
    if (run.code === 0 && installed) {
      return {
        command: `{mcsm_java} -Xmx4G -jar ${launchJar} nogui`,
        javaId: java.id,
        note: vanillaNote || undefined
      };
    }

    // The pre-built launcher jar can finish the install on first start, so use
    // it as a fallback command instead of leaving the instance unrunnable.
    return {
      command: `{mcsm_java} -Xmx4G -jar "${launcher}" nogui`,
      javaId: java.id,
      failed: true,
      note: `Fabric installer exited with ${run.code}: ${this.tail(run.output)}`
    };
  }

  async installForge(
    instance: Instance,
    version: string,
    flavor: "forge" | "neoforge"
  ): Promise<ServerInstallResult> {
    const cwd = instance.absoluteCwdPath();
    const java = await this.pickJava(version);
    const entries = await fs.readdir(cwd, { withFileTypes: true });
    const installer = entries.find(
      (entry) => entry.isFile() && new RegExp(`^${flavor}-.*installer\\.jar$`, "i").test(entry.name)
    );
    if (!installer) {
      return {
        javaId: java.id,
        failed: true,
        note: `Installer jar not found for ${flavor}`
      };
    }

    const installerPath = path.join(cwd, installer.name);
    const args = ["-jar", installerPath, "--installServer", cwd];
    logger.info(`[install] ${flavor} installer: ${java.command} ${args.join(" ")}`);
    const run = await this.run(java.command, args, cwd, INSTALL_TIMEOUT);

    const argsFile = await this.findWinArgs(cwd);
    if (argsFile) {
      const userJvmPath = path.join(cwd, "user_jvm_args.txt");
      const hasUserJvm = await fs.pathExists(userJvmPath);
      let memory = "-Xmx4G ";
      if (hasUserJvm) {
        const text = await fs.readFile(userJvmPath, "utf-8").catch(() => "");
        // Respect an explicit -Xmx in the generated JVM args file.
        if (/^\s*-Xmx/m.test(text)) memory = "";
      }
      return {
        command: `{mcsm_java} ${memory}${hasUserJvm ? "@user_jvm_args.txt " : ""}@${argsFile} nogui`,
        javaId: java.id,
        note: run.code === 0 ? undefined : this.tail(run.output)
      };
    }

    const serverJar = entries.find(
      (entry) =>
        entry.isFile() &&
        /^(forge|neoforge)-.*\.jar$/i.test(entry.name) &&
        !/installer/i.test(entry.name)
    );
    if (serverJar) {
      return {
        command: `{mcsm_java} -Xmx4G -jar "${serverJar.name}" nogui`,
        javaId: java.id,
        note: run.code === 0 ? undefined : this.tail(run.output)
      };
    }

    return {
      javaId: java.id,
      failed: true,
      note: `${flavor} installer exited with ${run.code}: ${this.tail(run.output)}`
    };
  }

  /** Read the loader version pinned inside the Fabric launcher jar. */
  private async fabricLoaderVersion(jarPath: string): Promise<string | undefined> {
    try {
      const zip = new StreamZip.async({ file: jarPath });
      const data = await zip.entryData("install.properties");
      await zip.close();
      const match = /fabric-loader-version\s*=\s*(\S+)/i.exec(data.toString());
      return match?.[1];
    } catch (error) {
      return undefined;
    }
  }

  /** Relative path of the generated win_args.txt (libraries/...), if any. */
  private async findWinArgs(cwd: string): Promise<string | undefined> {
    const libraries = path.join(cwd, "libraries");
    if (!(await fs.pathExists(libraries))) return undefined;
    const found: string[] = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 10) return;
      let entries: Dirent[] = [];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (error) {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(full, depth + 1);
        else if (entry.name.toLowerCase() === "win_args.txt") found.push(full);
      }
    };
    await walk(libraries, 0);
    if (!found.length) return undefined;
    const preferred =
      found.find((file) => /net[\\/](minecraftforge|neoforged)[\\/]/i.test(file)) ?? found[0];
    return path.relative(cwd, preferred).replace(/\\/g, "/");
  }

  /** Pick the Java major version the installer (and the game) needs. */
  private async pickJava(mcVersion: string): Promise<JavaSelection> {
    const required = this.requiredJava(mcVersion);
    // Stale Java records (moved/deleted runtimes) must not break the install:
    // walk the preferred order and use the first executable that really exists.
    for (let attempt = 0; attempt < 2; attempt++) {
      const runtimes = this.usableRuntimes();
      if (runtimes.length) {
        for (const candidate of this.javaPreference(runtimes, required)) {
          const command = (await javaManager.getJavaRuntimeCommand(candidate.id)).replace(/^"|"$/g, "");
          if (fs.existsSync(command)) {
            return { id: candidate.id, command, major: candidate.major };
          }
        }
      }
      try {
        await javaService.scanSystem();
      } catch (error) {
        // scanning is best-effort
      }
    }
    throw new Error("No usable Java runtime found; check the Java page");
  }

  private javaPreference(
    runtimes: Array<{ id: string; major: number }>,
    required: number
  ): Array<{ id: string; major: number }> {
    const sorted = [...runtimes].sort((a, b) => a.major - b.major);
    if (required <= 8) {
      const exact = sorted.find((runtime) => runtime.major === required);
      return exact ? [exact, ...sorted.filter((runtime) => runtime !== exact)] : sorted;
    }
    return [
      ...sorted.filter((runtime) => runtime.major >= required),
      ...sorted.filter((runtime) => runtime.major < required).reverse()
    ];
  }

  private usableRuntimes(): Array<{ id: string; major: number }> {
    return javaManager
      .list()
      .map((runtime) => runtime.info as JavaInfo)
      .filter((info) => !info.downloading && Number.isFinite(Number(info.version)))
      .map((info) => ({ id: info.fullname, major: Number(info.version) }));
  }

  private requiredJava(mcVersion: string): number {
    const version = String(mcVersion).trim();
    // Year-based versions (e.g. 26.3) all target modern Java.
    if (!/^1\./.test(version)) return 21;
    const parts = version.split(".").map((part) => Number(part) || 0);
    const minor = parts[1] ?? 0;
    const patch = parts[2] ?? 0;
    if (minor >= 21) return 21;
    if (minor === 20) return patch >= 5 ? 21 : 17;
    if (minor >= 18) return 17;
    if (minor === 17) return 16;
    return 8;
  }

  private async isValidJar(file: string): Promise<boolean> {
    try {
      const stat = await fs.stat(file);
      return stat.isFile() && stat.size > 1024 * 1024;
    } catch (error) {
      return false;
    }
  }

  private async existsNonEmpty(file: string): Promise<boolean> {
    try {
      const stat = await fs.stat(file);
      return stat.isFile() && stat.size > 0;
    } catch (error) {
      return false;
    }
  }

  private tail(output: string, max = 400): string {
    const text = output.trim().replace(/\s+/g, " ");
    return text.length > max ? text.slice(-max) : text;
  }

  private run(
    command: string,
    args: string[],
    cwd: string,
    timeout: number
  ): Promise<{ code: number; output: string }> {
    return new Promise((resolve) => {
      let output = "";
      let settled = false;
      const finish = (code: number) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ code, output });
      };
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(command, args, { cwd, windowsHide: true });
      } catch (error: any) {
        resolve({ code: -1, output: `spawn failed: ${error?.message ?? error}` });
        return;
      }
      const append = (chunk: Buffer) => {
        output += iconv.decode(chunk, process.platform === "win32" ? "gbk" : "utf-8");
        if (output.length > 200_000) output = output.slice(-100_000);
      };
      child.stdout?.on("data", append);
      child.stderr?.on("data", append);
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch (error) {
          // ignore
        }
        finish(-2);
      }, timeout);
      child.on("error", (error) => {
        output += `\n${error.message}`;
        finish(-1);
      });
      child.on("close", (code) => finish(code ?? -1));
    });
  }
}

export const serverInstallService = new ServerInstallService();
