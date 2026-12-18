import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import { modrinthService } from "../tui/service/modrinth_service";
import { curseForgeService } from "../tui/service/curseforge_service";
import { spigotService } from "../tui/service/spigot_service";

// Mod / plugin marketplace used by the browser panel's mods tab.
routerApp.on("mods/market/search", async (ctx, data) => {
  try {
    const source = String(data.source ?? "modrinth");
    const query = String(data.query ?? "").trim();
    const type = data.type === "plugin" ? "plugin" : "mod";
    if (source === "spigot") {
      const hits = await spigotService.search(query);
      protocol.response(
        ctx,
        hits.map((hit) => ({
          id: String(hit.id),
          name: hit.name,
          description: hit.tag,
          downloads: hit.downloads,
          external: hit.external,
          externalUrl: hit.externalUrl ?? ""
        }))
      );
      return;
    }
    if (source === "curseforge") {
      const hits = await curseForgeService.search(query, type);
      protocol.response(
        ctx,
        hits.map((hit) => ({
          id: hit.id,
          name: hit.name,
          description: hit.summary,
          downloads: hit.downloads
        }))
      );
      return;
    }
    const hits = await modrinthService.search(query, type, { sort: "relevance" });
    protocol.response(
      ctx,
      hits.map((hit) => ({
        id: hit.projectId,
        name: hit.title,
        description: hit.description,
        downloads: hit.downloads
      }))
    );
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});

// Downloadable files of a project; Spigot resources expose a single file URL.
routerApp.on("mods/market/files", async (ctx, data) => {
  try {
    const source = String(data.source ?? "modrinth");
    const id = String(data.id ?? "");
    if (source === "spigot") {
      const resourceId = Number(id);
      if (!resourceId) throw new Error("Invalid resource id");
      protocol.response(ctx, [
        {
          name: `spigot-${resourceId}.jar`,
          versionName: String(data.name ?? resourceId),
          url: spigotService.downloadUrl(resourceId),
          gameVersions: [],
          loaders: ["spigot"]
        }
      ]);
      return;
    }
    if (source === "curseforge") {
      const files = await curseForgeService.files(id, {
        gameVersion: data.gameVersion ? String(data.gameVersion) : undefined
      });
      protocol.response(
        ctx,
        files.map((file) => ({
          name: file.name,
          versionName: String(file.id),
          url: file.url,
          gameVersions: file.gameVersions,
          loaders: []
        }))
      );
      return;
    }
    const files = await modrinthService.versions(id);
    protocol.response(
      ctx,
      files.map((file) => ({
        name: file.name,
        versionName: file.versionName,
        url: file.url,
        gameVersions: file.gameVersions,
        loaders: file.loaders
      }))
    );
  } catch (error: any) {
    protocol.responseError(ctx, error);
  }
});
