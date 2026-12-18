// Socket.IO client for the CraftDock daemon protocol.
//
// Every request is sent as { uuid, status, event, data } and answered on the
// same event name; the uuid lets concurrent requests share one socket.

const pending = new Map();
const listeners = new Map();
let socket = null;
let connected = false;
let reconnectHandler = null;

/** Called after socket.io reconnects; the server session must be re-authed. */
export function setReconnectHandler(fn) {
  reconnectHandler = fn;
}

/** Directory the panel is mounted under, e.g. "/" or "/mcs/". */
export const basePath = (() => {
  const path = location.pathname;
  return path.endsWith("/") ? path : path.replace(/[^/]+$/, "");
})();

export const socketPath = basePath.replace(/\/$/, "") + "/socket.io";

export function httpUrl(relative) {
  return basePath + String(relative).replace(/^\/+/, "");
}

function randomKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function dispatchLocal(event, data) {
  for (const cb of listeners.get(event) ?? []) {
    try {
      cb(data);
    } catch (error) {
      console.error(`[panel] listener error for ${event}`, error);
    }
  }
}

export function on(event, cb) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(cb);
  return () => {
    listeners.get(event)?.delete(cb);
  };
}

export function isConnected() {
  return connected;
}

export function connect() {
  if (socket && connected) return Promise.resolve();
  if (!socket) {
    socket = io({
      path: socketPath,
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
      timeout: 12000
    });

    socket.on("disconnect", () => {
      connected = false;
      // Reject everything in flight so the UI never hangs on a lost socket.
      for (const [uuid, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("Socket disconnected"));
        pending.delete(uuid);
      }
    });
    socket.io.on("reconnect", () => {
      connected = true;
      reconnectHandler?.();
    });

    socket.onAny((event, packet) => {
      if (!packet || typeof packet !== "object" || typeof event !== "string") return;
      if (packet.uuid && pending.has(packet.uuid)) {
        const entry = pending.get(packet.uuid);
        pending.delete(packet.uuid);
        clearTimeout(entry.timer);
        if (packet.status === 200) entry.resolve(packet.data);
        else entry.reject(new Error(errorText(packet.data)));
        return;
      }
      dispatchLocal(event, packet.data);
    });
    socket.on("connect", () => {
      connected = true;
    });
  }

  return new Promise((resolve, reject) => {
    if (connected) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Connection timeout"));
    }, 12000);
    const onConnect = () => {
      cleanup();
      resolve();
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("connect", onConnect);
      socket.off("connect_error", onError);
    };
    socket.once("connect", onConnect);
    socket.once("connect_error", onError);
  });
}

function errorText(data) {
  if (data == null) return "Request failed";
  if (typeof data === "string") return data;
  return data.err || data.message || JSON.stringify(data);
}

/** Send a protocol request and resolve with its `data`. */
export function request(event, data = {}, timeout = 30000) {
  return new Promise((resolve, reject) => {
    if (!socket || !connected) {
      reject(new Error("Not connected"));
      return;
    }
    const uuid = randomKey();
    const timer = setTimeout(() => {
      pending.delete(uuid);
      reject(new Error(`Timeout: ${event}`));
    }, timeout);
    pending.set(uuid, { resolve, reject, timer });
    socket.emit(event, { uuid, status: 200, event, data });
  });
}

export async function authenticate(key) {
  const ok = await request("auth", key, 10000);
  return ok === true;
}

/** Register a one-hour task passport (upload / download / stream). */
export async function registerPassport(name, parameter, password = randomKey()) {
  await request("passport/register", { name, password, parameter, count: 1 });
  return password;
}

export function openDownload(instanceUuid, fileName, onDone) {
  registerPassport("download", { instanceUuid, fileName })
    .then((password) => {
      const anchor = document.createElement("a");
      const base = fileName.split(/[\\/]/).pop();
      anchor.href = httpUrl(`download/${password}/${encodeURIComponent(base)}`);
      anchor.download = base;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      onDone?.(null);
    })
    .catch((error) => onDone?.(error));
}

/**
 * Bind a Java runtime before starting an instance whose command uses
 * `{mcsm_java}` (the daemon only expands it when `java.id` is set).
 * Uses the MCSManager java_manager routes, so it also works on older builds.
 */
export async function ensureJavaBound(instanceUuid, config = {}) {
  const command = String(config?.startCommand ?? "");
  if (!command.includes("{mcsm_java}")) return undefined;
  const current = String(config?.java?.id ?? "");
  const flat = (list) => (list ?? []).map((runtime) => runtime.info ?? runtime);
  let runtimes = flat(await request("java_manager/list"));
  if (current && runtimes.some((runtime) => runtime.fullname === current && !runtime.downloading)) {
    return undefined;
  }
  if (!runtimes.length) {
    await request("java_manager/scan", {}, 120000);
    runtimes = flat(await request("java_manager/list"));
  }
  const usable = runtimes.filter((runtime) => !runtime.downloading);
  const pick = usable
    .slice()
    .sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0))[0];
  if (!pick) throw new Error("没有可用的 Java 运行时，请先在 Java 页添加或下载");
  await request("java_manager/using", { instanceId: instanceUuid, id: pick.fullname });
  try {
    config.java = { ...(config.java ?? {}), id: pick.fullname };
  } catch (error) {
    // callers may pass a frozen/plain object
  }
  return pick.fullname;
}

/** Upload one file into `targetDir` (relative to the instance working dir). */
export function uploadFile(instanceUuid, targetDir, file, onProgress) {
  return registerPassport("upload", { instanceUuid, uploadDir: targetDir }).then(
    (password) =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", httpUrl(`upload/${password}?overwrite=true`));
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText);
          else reject(new Error(xhr.responseText || `Upload failed (${xhr.status})`));
        };
        xhr.onerror = () => reject(new Error("Upload failed"));
        const form = new FormData();
        form.append("file", file, file.name);
        xhr.send(form);
      })
  );
}
