import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import InstanceSubsystem from "../service/system_instance";
import { instanceService } from "../tui/service/instance_service";
import { frpService } from "../tui/service/frp_service";
import { frpStore, type FrpBinding, type FrpProvider } from "../tui/service/frp_store";
import { frpcManager } from "../tui/service/frpc_manager";
import { openFrpService } from "../tui/service/openfrp_service";
import { chmlFrpService } from "../tui/service/chmlfrp_service";

function requireInstance(instanceUuid: string) {
  const instance = InstanceSubsystem.getInstance(instanceUuid);
  if (!instance) throw new Error("Instance not found");
  return instance;
}

function tokenOf(instanceUuid: string, provider: FrpProvider): string {
  const instance = requireInstance(instanceUuid);
  if (provider === "sakura") {
    return (instance.config as any).extraServiceConfig?.sakuraFrpToken ?? "";
  }
  return frpStore.getToken(provider);
}

function sakuraTunnelIds(instanceUuid: string): string {
  const instance = requireInstance(instanceUuid);
  return (instance.config as any).extraServiceConfig?.sakuraFrpTunnelIds ?? "";
}

function clearSakura(instanceUuid: string) {
  instanceService.updateConfig(instanceUuid, {
    extraServiceConfig: { sakuraFrpToken: "", sakuraFrpTunnelIds: "" }
  } as any);
}

// Snapshot of the instance's tunnel provider, token, binding and frpc state.
routerApp.on("frp/state", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const instance = requireInstance(instanceUuid);
    const provider = frpStore.getProvider(instanceUuid);
    const token = tokenOf(instanceUuid, provider);
    const binding = frpStore.getBinding(instanceUuid);
    const running = frpcManager.status(instanceUuid);
    protocol.response(ctx, {
      provider,
      tokenSet: Boolean(token),
      binding: binding && binding.provider === provider ? binding : null,
      running: running ?? null,
      sakuraTunnelIds: sakuraTunnelIds(instanceUuid),
      sakuraManaged: Boolean((instance.config as any).extraServiceConfig?.sakuraFrpToken),
      logs: frpcManager.logs(instanceUuid).slice(-20)
    });
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Switch the tunnel provider (cannot change while frpc is running).
routerApp.on("frp/provider", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const provider = String(data.provider ?? "") as FrpProvider;
    const instance = requireInstance(instanceUuid);
    if (!["sakura", "openfrp", "chmlfrp"].includes(provider)) throw new Error("Invalid provider");
    if (frpcManager.isRunning(instanceUuid)) throw new Error("Stop the tunnel client first");
    const sakuraToken = (instance.config as any).extraServiceConfig?.sakuraFrpToken ?? "";
    if (provider !== "sakura" && sakuraToken) clearSakura(instanceUuid);
    frpStore.setProvider(instanceUuid, provider);
    protocol.response(ctx, provider);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Save the access token / secret key of the current provider.
routerApp.on("frp/token", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const provider = frpStore.getProvider(instanceUuid);
    const token = String(data.token ?? "").trim();
    requireInstance(instanceUuid);
    if (provider === "sakura") {
      instanceService.updateConfig(instanceUuid, {
        extraServiceConfig: {
          sakuraFrpToken: token,
          sakuraFrpTunnelIds: sakuraTunnelIds(instanceUuid)
        }
      } as any);
    } else {
      frpStore.setToken(provider, token);
    }
    protocol.response(ctx, true);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// List the tunnels available on the current provider account.
routerApp.on("frp/tunnels", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const provider = frpStore.getProvider(instanceUuid);
    const token = tokenOf(instanceUuid, provider);
    if (!token) throw new Error("Set the access token first");
    if (provider === "sakura") {
      const tunnels = await frpService.getTunnels(token);
      protocol.response(
        ctx,
        tunnels.map((tunnel) => ({
          id: String(tunnel.id),
          name: tunnel.name,
          online: tunnel.online
        }))
      );
      return;
    }
    if (provider === "openfrp") {
      const proxies = await openFrpService.listProxies(token);
      protocol.response(
        ctx,
        proxies.map((proxy) => ({
          id: String(proxy.id),
          name: proxy.name,
          type: proxy.type,
          localPort: proxy.localPort,
          remotePort: proxy.remotePort,
          node: proxy.node,
          online: true
        }))
      );
      return;
    }
    const tunnels = await chmlFrpService.listTunnels(token);
    protocol.response(
      ctx,
      tunnels.map((tunnel) => ({
        id: String(tunnel.id),
        name: tunnel.name,
        type: tunnel.type,
        localPort: tunnel.localPort,
        remotePort: tunnel.remotePort,
        node: tunnel.node,
        online: tunnel.online
      }))
    );
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Online nodes used by the "create tunnel" dialog.
routerApp.on("frp/nodes", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const provider = frpStore.getProvider(instanceUuid);
    if (provider === "sakura") {
      protocol.response(ctx, []);
      return;
    }
    const token = tokenOf(instanceUuid, provider);
    if (!token) throw new Error("Set the access token first");
    if (provider === "openfrp") {
      const nodes = (await openFrpService.listNodes(token)).filter((node) => node.online);
      protocol.response(
        ctx,
        nodes.map((node) => ({
          id: String(node.id),
          name: node.name,
          minPort: node.minPort,
          maxPort: node.maxPort,
          bandwidth: node.bandwidth ?? ""
        }))
      );
      return;
    }
    const nodes = await chmlFrpService.listNodes();
    protocol.response(
      ctx,
      nodes.map((node) => ({ id: node.name, name: node.name, area: node.area, group: node.group }))
    );
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Bind a tunnel to this instance (Sakura keeps a comma-separated id list).
routerApp.on("frp/bind", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const provider = frpStore.getProvider(instanceUuid);
    requireInstance(instanceUuid);
    const tunnel = data.tunnel ?? {};
    if (provider === "sakura") {
      const id = String(tunnel.id ?? "");
      if (!id) throw new Error("Invalid tunnel");
      const ids = sakuraTunnelIds(instanceUuid)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      if (!ids.includes(id)) ids.push(id);
      instanceService.updateConfig(instanceUuid, {
        extraServiceConfig: {
          sakuraFrpToken: tokenOf(instanceUuid, "sakura"),
          sakuraFrpTunnelIds: ids.join(",")
        }
      } as any);
      protocol.response(ctx, { ids: ids.join(",") });
      return;
    }
    const binding: FrpBinding =
      provider === "openfrp"
        ? {
            provider: "openfrp",
            tunnelId: String(tunnel.id ?? ""),
            tunnelName: String(tunnel.name ?? ""),
            localPort: Number(tunnel.localPort) || undefined,
            remotePort: Number(tunnel.remotePort) || undefined
          }
        : {
            provider: "chmlfrp",
            tunnelId: String(tunnel.id ?? ""),
            tunnelName: String(tunnel.name ?? ""),
            node: String(tunnel.node ?? ""),
            localPort: Number(tunnel.localPort) || undefined,
            remotePort: Number(tunnel.remotePort) || undefined
          };
    if (!binding.tunnelId) throw new Error("Invalid tunnel");
    frpStore.setBinding(instanceUuid, binding);
    protocol.response(ctx, binding);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Create a tunnel on the provider, then bind it to the instance.
routerApp.on("frp/create", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    requireInstance(instanceUuid);
    const provider = frpStore.getProvider(instanceUuid);
    if (provider === "sakura") throw new Error("Sakura tunnels are created on the Sakura website");
    const token = tokenOf(instanceUuid, provider);
    if (!token) throw new Error("Set the access token first");
    const name = String(data.name ?? "").trim();
    const localPort = Number(data.localPort);
    const remotePort = Number(data.remotePort);
    if (!name) throw new Error("Tunnel name is required");
    if (!localPort || localPort > 65535) throw new Error("Invalid local port");
    if (!remotePort || remotePort > 65535) throw new Error("Invalid remote port");

    if (provider === "openfrp") {
      await openFrpService.createProxy(token, {
        nodeId: Number(data.nodeId),
        name,
        type: "tcp",
        localPort,
        remotePort
      });
      const proxies = await openFrpService.listProxies(token);
      const created = proxies.find((proxy) => proxy.name === name);
      if (!created) {
        protocol.response(ctx, null);
        return;
      }
      const binding: FrpBinding = {
        provider: "openfrp",
        tunnelId: String(created.id),
        tunnelName: created.name,
        localPort: created.localPort,
        remotePort: created.remotePort
      };
      frpStore.setBinding(instanceUuid, binding);
      protocol.response(ctx, binding);
      return;
    }

    await chmlFrpService.createTunnel(token, {
      name,
      node: String(data.node ?? ""),
      type: "tcp",
      localIp: "127.0.0.1",
      localPort,
      remotePort,
      encryption: false,
      compression: false
    });
    const tunnels = await chmlFrpService.listTunnels(token);
    const created = tunnels.find((tunnel) => tunnel.name === name);
    if (!created) {
      protocol.response(ctx, null);
      return;
    }
    const binding: FrpBinding = {
      provider: "chmlfrp",
      tunnelId: String(created.id),
      tunnelName: created.name,
      node: created.node,
      localPort: created.localPort,
      remotePort: Number(created.remotePort) || undefined
    };
    frpStore.setBinding(instanceUuid, binding);
    protocol.response(ctx, binding);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("frp/start", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const provider = frpStore.getProvider(instanceUuid);
    requireInstance(instanceUuid);
    if (provider === "sakura") throw new Error("Sakura tunnels start with the daemon lifecycle");
    const binding = frpStore.getBinding(instanceUuid);
    if (!binding || binding.provider !== provider) throw new Error("Select a tunnel first");
    await frpcManager.start(instanceUuid, binding, tokenOf(instanceUuid, provider));
    protocol.response(ctx, true);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("frp/stop", async (ctx, data) => {
  try {
    protocol.response(ctx, frpcManager.stop(String(data.instanceUuid ?? "")));
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("frp/clear", async (ctx, data) => {
  try {
    const instanceUuid = String(data.instanceUuid ?? "");
    const provider = frpStore.getProvider(instanceUuid);
    requireInstance(instanceUuid);
    frpcManager.stop(instanceUuid);
    if (provider === "sakura") clearSakura(instanceUuid);
    else frpStore.clearBinding(instanceUuid);
    protocol.response(ctx, true);
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
