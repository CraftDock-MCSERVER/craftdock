import { spawn } from "child_process";

/**
 * Copy text to the Windows clipboard without blocking the TUI.
 *
 * `clip.exe` is available on Server Core and consumes UTF-8 bytes; PowerShell's
 * Set-Clipboard is used as a fallback because it handles unicode reliably.
 */
export function copyToClipboard(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      resolve(false);
      return;
    }
    try {
      const child = spawn("clip", [], { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      child.on("error", () => finish(false));
      child.on("close", (code) => finish(code === 0));
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(text, "utf8");
    } catch (error) {
      resolve(false);
    }
  }).then((ok) => (ok ? true : copyWithPowerShell(text)));
}

function copyWithPowerShell(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const value = text.replace(/'/g, "''");
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", `Set-Clipboard -Value '${value}'`],
        { windowsHide: true, stdio: "ignore" }
      );
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      child.on("error", () => finish(false));
      child.on("close", (code) => finish(code === 0));
    } catch (error) {
      resolve(false);
    }
  });
}
