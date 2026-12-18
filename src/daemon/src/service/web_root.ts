import path from "path";
import { promises as fsp } from "fs";

/**
 * Directory that holds the built browser panel (index.html + assets).
 *
 * The release ships it next to the executable as `./web`; CRAFTDOCK_WEB_ROOT
 * overrides it for development.
 */
export function webRoot(): string {
  const custom = process.env.CRAFTDOCK_WEB_ROOT;
  if (custom) return path.resolve(custom);
  return path.join(process.cwd(), "web");
}

export async function webPanelAvailable(): Promise<boolean> {
  try {
    const stat = await fsp.stat(path.join(webRoot(), "index.html"));
    return stat.isFile();
  } catch (error) {
    return false;
  }
}

/**
 * True when the request path must be handled by the API/router layer instead of
 * the static panel (socket.io handshake, upload/download endpoints).
 */
export function isReservedPath(urlPath: string): boolean {
  return (
    urlPath.startsWith("/socket.io") ||
    urlPath.startsWith("/download") ||
    urlPath.startsWith("/upload") ||
    urlPath.startsWith("/upload-new") ||
    urlPath.startsWith("/upload-piece")
  );
}
