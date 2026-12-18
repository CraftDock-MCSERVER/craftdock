import { mslService } from "../tui/service/msl_service";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";

// MSL mirror metadata for the browser panel's "install server" flow.
routerApp.on("msl/servers", async (ctx) => {
  try {
    protocol.response(ctx, await mslService.getServerList());
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("msl/versions", async (ctx, data) => {
  try {
    protocol.response(ctx, await mslService.getVersions(String(data.server)));
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("msl/builds", async (ctx, data) => {
  try {
    protocol.response(ctx, await mslService.getServerBuilds(String(data.server), String(data.version)));
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

routerApp.on("msl/url", async (ctx, data) => {
  try {
    protocol.response(
      ctx,
      await mslService.getDownloadUrl(
        String(data.server),
        String(data.version),
        String(data.build ?? "latest")
      )
    );
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
