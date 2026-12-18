import { globalConfiguration } from "../entity/config";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";

function snapshot() {
  const config = globalConfiguration.config;
  return {
    language: config.language,
    tuiLanguage: config.tuiLanguage,
    tuiTheme: config.tuiTheme,
    tuiBackground: config.tuiBackground,
    defaultInstancePath: config.defaultInstancePath,
    defaultJavaDataPath: config.defaultJavaDataPath,
    outputBufferSize: config.outputBufferSize,
    enableSoftShutdown: config.enableSoftShutdown,
    softShutdownWaitSeconds: config.softShutdownWaitSeconds,
    port: config.port,
    ip: config.ip,
    prefix: config.prefix,
    allocatablePortRange: config.allocatablePortRange,
    portAssignInterval: config.portAssignInterval,
    maxDownloadFromUrlFileCount: config.maxDownloadFromUrlFileCount,
    uploadSpeedRate: config.uploadSpeedRate,
    downloadSpeedRate: config.downloadSpeedRate,
    keySet: Boolean(config.key),
    keyLength: String(config.key ?? "").length
  };
}

const clampNumber = (value: unknown, min: number, max: number): number | undefined => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return undefined;
  return Math.floor(number);
};

routerApp.on("config/get", async (ctx) => {
  protocol.response(ctx, snapshot());
});

// Update the subset of daemon settings the browser panel exposes.
routerApp.on("config/set", async (ctx, data) => {
  try {
    const config = globalConfiguration.config;
    if (typeof data.tuiLanguage === "string" && data.tuiLanguage) {
      config.tuiLanguage = data.tuiLanguage.startsWith("en") ? "en_us" : "zh_cn";
    }
    if (typeof data.language === "string" && data.language) config.language = data.language;
    if (typeof data.tuiTheme === "string" && data.tuiTheme) config.tuiTheme = data.tuiTheme;
    if (typeof data.tuiBackground === "string") config.tuiBackground = data.tuiBackground;
    if (typeof data.defaultInstancePath === "string") config.defaultInstancePath = data.defaultInstancePath;
    if (typeof data.defaultJavaDataPath === "string") config.defaultJavaDataPath = data.defaultJavaDataPath;

    const buffer = clampNumber(data.outputBufferSize, 16, 4096);
    if (buffer !== undefined) config.outputBufferSize = buffer;
    if (typeof data.enableSoftShutdown === "boolean") config.enableSoftShutdown = data.enableSoftShutdown;
    const softWait = clampNumber(data.softShutdownWaitSeconds, 1, 600);
    if (softWait !== undefined) config.softShutdownWaitSeconds = softWait;

    const port = clampNumber(data.port, 1, 65534);
    if (port !== undefined) config.port = port;
    if (typeof data.ip === "string") config.ip = data.ip;
    if (typeof data.prefix === "string") config.prefix = data.prefix;

    if (Array.isArray(data.allocatablePortRange) && data.allocatablePortRange.length === 2) {
      const start = clampNumber(data.allocatablePortRange[0], 1024, 65534);
      const end = clampNumber(data.allocatablePortRange[1], 1025, 65535);
      if (start !== undefined && end !== undefined && start < end) {
        config.allocatablePortRange = [start, end];
        config.currentAllocatablePort = Math.max(start, Number(config.currentAllocatablePort) || start);
      }
    }
    const interval = clampNumber(data.portAssignInterval, 1, 3600);
    if (interval !== undefined) config.portAssignInterval = interval;
    const maxDownloads = clampNumber(data.maxDownloadFromUrlFileCount, 0, 100);
    if (maxDownloads !== undefined) config.maxDownloadFromUrlFileCount = maxDownloads;
    const uploadRate = clampNumber(data.uploadSpeedRate, 0, 1000000);
    if (uploadRate !== undefined) config.uploadSpeedRate = uploadRate;
    const downloadRate = clampNumber(data.downloadSpeedRate, 0, 1000000);
    if (downloadRate !== undefined) config.downloadSpeedRate = downloadRate;

    globalConfiguration.store();
    protocol.response(ctx, snapshot());
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
