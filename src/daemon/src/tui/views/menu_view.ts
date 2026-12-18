import { systemInfo } from "@craftdock-mcserver/craftdock-common";
import Instance from "../../entity/instance/instance";
import { BaseView, type AppLike } from "../base";
import { blessed, c, displayWidth, dot, PAL, padDisplay, pill, plain, sectionCaption, truncateDisplay, type UiKey } from "../ui";
import { formatBytes, formatDuration } from "../format";
import { t } from "../lang";
import { instanceService } from "../service/instance_service";
import javaManager from "../../service/java_manager";
import type { SectionDef } from "../app";

/** Rows the overview occupies before the live instance cards. */
const LIST_TOP = 3;
const CARD_HEIGHT = 2;

/**
 * Overview page in the card layout. Section switching lives exclusively in the
 * navigation rail, so this page only shows live status and running instances.
 */
export class MenuView extends BaseView {
  private box: any;

  constructor(app: AppLike, _sections: SectionDef[]) {
    super(app);
  }

  get title(): string {
    return t("menu.title");
  }

  get hints(): string {
    return t("menu.hint");
  }

  protected build() {
    this.page(t("menu.title"), t("menu.subtitle"));
    this.box = blessed.box({
      parent: this.root,
      top: 2,
      left: 0,
      right: 0,
      bottom: 0,
      tags: true,
      style: { bg: PAL.bg, fg: PAL.text },
      padding: { left: 2, right: 2 }
    });
    this.main = this.box;
    this.refresh();
  }

  private rowsPerPage(): number {
    const available = Math.max(1, this.contentHeight(20) - 2 - LIST_TOP);
    return Math.max(1, Math.floor(available / CARD_HEIGHT));
  }

  refresh() {
    if (!this.box) return;
    const width = this.contentWidth(120);
    const inner = Math.max(20, width - 4);
    const rows = this.rowsPerPage();

    const instances = instanceService.list();
    const running = instances.filter((instance) => instance.status() === Instance.STATUS_RUNNING);
    const info = systemInfo();
    const memUsed = Math.max(0, info.totalmem - info.freemem);
    const downloads = instanceService.getActiveInstalls().length;
    const javaCount = javaManager.list().length;

    const stats = [
      pill(`${t("common.instance")} ${instances.length}`, PAL.bright),
      pill(`${t("common.running")} ${running.length}`, running.length ? PAL.green : PAL.muted),
      pill(`CPU ${Math.round(info.cpuUsage * 100)}%`, PAL.yellow),
      pill(`${t("common.mem")} ${formatBytes(memUsed)}`, PAL.cyan),
      pill(`Java ${javaCount}`, PAL.magenta)
    ];
    if (downloads) stats.push(pill(`↓ ${downloads}`, PAL.cyan));
    while (stats.length > 1 && this.statsWidth(stats) > inner) stats.pop();

    const lines: string[] = [stats.join(" "), ""];
    lines.push(sectionCaption(t("menu.runningInstances")));
    if (!running.length) {
      lines.push("");
      lines.push(c(PAL.dim, truncateDisplay(t("menu.noRunning"), inner)));
    } else {
      running.slice(0, rows).forEach((instance) => this.appendCard(lines, instance, inner));
    }
    lines.push("");
    lines.push(c(PAL.dim, `← ${t("menu.navHint")}`));

    this.box.setContent(lines.join("\n"));

    const meta = [
      t("inst.meta.total", { n: instances.length }),
      t("inst.meta.running", { n: running.length })
    ];
    this.updatePage(t("menu.title"), meta.join("  ·  "));
    this.app.ui.render();
  }

  private statsWidth(stats: string[]): number {
    return stats.reduce(
      (total, chip, index) => total + displayWidth(plain(chip)) + (index ? 1 : 0),
      0
    );
  }

  /** Read-only two-line card for a running instance. */
  private appendCard(lines: string[], instance: Instance, inner: number) {
    const stats = instanceService.getStats(instance.instanceUuid);
    const cpu = stats ? Math.round(stats.cpu) : 0;
    const memory = stats ? formatBytes(stats.memory) : "-";
    const uptime =
      instance.startTimestamp > 0
        ? formatDuration((Date.now() - instance.startTimestamp) / 1000)
        : "-";
    const badge = pill(`:${instance.config.basePort || "-"}`, PAL.muted);
    const badgeWidth = displayWidth(plain(badge));
    const name = truncateDisplay(instance.config.nickname, Math.max(8, inner - badgeWidth - 10));
    const dotPrefix = `${c(PAL.green, dot())} `;
    const prefixWidth = displayWidth(plain(dotPrefix));
    const gap = Math.max(1, inner - prefixWidth - displayWidth(name) - badgeWidth - 1);
    const head = `${dotPrefix}${c(PAL.bright, `{bold}${name}{/bold}`)}${" ".repeat(gap)}${badge}`;
    const desc = `   ${c(
      PAL.dim,
      `CPU ${cpu}%  ·  ${t("common.mem")} ${memory}  ·  ${uptime}`
    )}`;
    lines.push(padDisplay(head, inner));
    lines.push(padDisplay(desc, inner));
  }

  onTick() {
    this.refresh();
  }

  onKey(_ch: string, key: UiKey) {
    if (key.name === "escape") {
      this.app.quit();
      return;
    }
  }

  onMouse() {
    // Section switching is handled by the navigation rail.
  }
}
