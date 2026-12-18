import Rcon from "rcon-srcds";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import InstanceSubsystem from "../service/system_instance";

// Send one command through RCON (the TUI console page uses the same protocol).
routerApp.on("rcon/send", async (ctx, data) => {
  const instance = InstanceSubsystem.getInstance(String(data.instanceUuid));
  if (!instance) {
    protocol.responseError(ctx, new Error("Instance not found"));
    return;
  }
  const config = instance.config;
  if (!config.enableRcon || !config.rconPassword) {
    protocol.responseError(ctx, new Error("RCON is not configured for this instance"));
    return;
  }
  const client = new Rcon({
    host: config.rconIp || "127.0.0.1",
    port: Number(config.rconPort) || 25575,
    timeout: 5000,
    encoding: "utf8"
  });
  try {
    const authenticated = await client.authenticate(config.rconPassword);
    if (!authenticated && !client.isAuthenticated()) throw new Error("RCON authentication failed");
    const reply = await client.execute(String(data.command ?? ""));
    protocol.response(ctx, typeof reply === "string" ? reply : String(reply ?? ""));
  } catch (error: any) {
    protocol.responseError(ctx, error);
  } finally {
    try {
      await client.disconnect();
    } catch (error) {}
  }
});
