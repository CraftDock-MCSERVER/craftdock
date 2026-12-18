import { systemInfo } from "@craftdock-mcserver/craftdock-common";
import InstanceSubsystem from "../service/system_instance";
import logger from "../service/log";
import type { AppLike, IView, MessageLevel } from "./base";
import { formatBytes, formatClock } from "./format";
import { t } from "./lang";
import { instanceService } from "./service/instance_service";
import { frpcManager } from "./service/frpc_manager";
import { getWebPanelInfo, startWebPanel, stopWebPanel } from "../service/web_panel";
import { copyToClipboard } from "./service/clipboard";
import javaManager from "../service/java_manager";
import { MenuView } from "./views/menu_view";
import { blessed, c, displayWidth, escapeTags, formatHints, PAL, padDisplay, pill, plain, sectionCaption, sectionIcon, truncateDisplay, type UiKey } from "./ui";
import { Ui } from "./ui";

export interface SectionDef {
  key: string;
  /** Lang key (not the translated text) so a runtime language switch applies. */
  labelKey: string;
  icon: string;
  descKey?: string;
  factory: () => IView;
}

interface AppOptions {
  sections: SectionDef[];
}

const SIDEBAR_WIDTH = 26;
/** Content rows used by the sidebar brand block before the first nav item. */
const SIDEBAR_ITEMS_TOP = 5;

/**
 * Application shell for the card layout:
 * a left navigation rail (wide terminals), a slim status top bar, a borderless
 * content area and the message/help footer. Navigation stays menu driven; the
 * rail adds direct access with Left/Enter or the mouse.
 */
export class App implements AppLike {
  public readonly ui: Ui;
  private readonly sections: SectionDef[];
  private readonly sidebar: any;
  private readonly separator: any;
  private readonly topBar: any;
  private readonly messageBar: any;
  private readonly footer: any;
  public readonly content: any;

  private currentView?: IView;
  private activeSection = -1;
  private backStack: (() => IView)[] = [];
  private messageText = "";
  private messageLevel: MessageLevel = "info";
  private tickTimer?: NodeJS.Timeout;
  private lastEnterAt = 0;
  private quitting = false;
  private sidebarShown = false;
  private sidebarWidth = 0;
  private navFocused = false;
  private navCursor = 0;
  private footerHeight = 1;

  constructor(options: AppOptions) {
    this.sections = options.sections;
    this.ui = new Ui();
    this.ui.messageSink = (text, level) => this.message(text, level);
    const screen = this.ui.screen;

    this.sidebar = blessed.box({
      parent: screen,
      top: 0,
      left: 0,
      width: SIDEBAR_WIDTH,
      bottom: 2,
      tags: true,
      style: { bg: PAL.panel, fg: PAL.text },
      padding: { left: 2, right: 1 }
    });

    this.separator = blessed.box({
      parent: screen,
      top: 0,
      left: SIDEBAR_WIDTH,
      width: 1,
      bottom: 2,
      style: { bg: PAL.border, fg: PAL.border }
    });

    this.topBar = blessed.box({
      parent: screen,
      top: 0,
      left: 0,
      right: 0,
      height: 1,
      tags: true,
      style: { bg: PAL.bg, fg: PAL.muted },
      padding: { left: 2, right: 2 }
    });

    this.content = blessed.box({
      parent: screen,
      top: 2,
      left: 0,
      right: 0,
      bottom: 2,
      style: { bg: PAL.bg }
    });

    this.messageBar = blessed.box({
      parent: screen,
      bottom: 1,
      left: 0,
      right: 0,
      height: 1,
      tags: true,
      style: { bg: PAL.panel, fg: PAL.muted },
      padding: { left: 2, right: 2 }
    });

    this.footer = blessed.box({
      parent: screen,
      bottom: 0,
      left: 0,
      right: 0,
      height: 1,
      tags: true,
      style: { bg: PAL.panelAlt, fg: PAL.muted },
      padding: { left: 2, right: 2 }
    });

    screen.on("keypress", (ch: string, key: UiKey) => this.routeKey(ch, key));
    screen.enableMouse?.(this.content);
    screen.enableMouse?.(this.sidebar);
    this.content.on("click", (data: any) => this.dispatchMouse(data, "click"));
    this.content.on("wheelup", (data: any) => this.dispatchMouse(data, "wheelup"));
    this.content.on("wheeldown", (data: any) => this.dispatchMouse(data, "wheeldown"));
    this.sidebar.on("click", (data: any) => this.dispatchSidebarClick(data));
    screen.on("resize", () => {
      this.applyLayout();
      this.renderSidebar();
      this.renderTopBar();
      this.renderChrome();
      this.ui.render();
    });
    process.on("SIGINT", () => void this.quit());
    process.on("SIGTERM", () => void this.quit());

    this.applyLayout();
    this.renderSidebar();
    this.renderTopBar();
    this.message(t("app.ready"), "info");

    this.tickTimer = setInterval(() => {
      this.renderChrome();
      try {
        this.currentView?.onTick?.();
      } catch (error: any) {
        logger.error(`[TUI] onTick error: ${error?.stack ?? error?.message ?? error}`);
      }
      this.ui.render();
    }, 1000);
  }

  // ------------------------------------------------------------------ layout

  private applyLayout() {
    const width = Number(this.ui.screen.width) || 120;
    const height = Number(this.ui.screen.height) || 24;
    const show = width >= 100 && height >= 22;
    this.sidebarShown = show;
    this.sidebarWidth = show ? SIDEBAR_WIDTH : 0;
    if (!show) this.navFocused = false;

    const left = show ? SIDEBAR_WIDTH + 2 : 0;
    const bottom = this.footerHeight + 1;

    this.sidebar.width = SIDEBAR_WIDTH;
    this.sidebar.top = 0;
    this.sidebar.bottom = bottom;
    this.separator.left = SIDEBAR_WIDTH;
    this.separator.top = 0;
    this.separator.bottom = bottom;
    this.topBar.left = left;
    this.topBar.top = 0;
    this.content.left = left;
    this.content.top = 2;
    this.content.bottom = bottom;
    this.messageBar.left = left;
    this.messageBar.bottom = this.footerHeight;
    this.footer.bottom = 0;

    if (show) {
      this.sidebar.show();
      this.separator.show();
    } else {
      this.sidebar.hide();
      this.separator.hide();
    }
    for (const widget of [this.sidebar, this.separator, this.topBar, this.content, this.messageBar, this.footer]) {
      widget.lpos = null;
    }
  }

  // --------------------------------------------------------------- navigation

  home() {
    this.activeSection = -1;
    this.backStack = [];
    this.navCursor = 0;
    this.navFocused = false;
    this.replaceView(new MenuView(this, this.sections));
  }

  get isHome() {
    return this.activeSection < 0;
  }

  openSection(key: string) {
    const index = this.sections.findIndex((section) => section.key === key);
    if (index >= 0) this.openSectionByIndex(index);
  }

  openSectionByIndex(index: number) {
    const section = this.sections[index];
    if (!section) return;
    this.activeSection = index;
    this.backStack = [];
    this.navCursor = index + 1;
    this.navFocused = false;
    this.replaceView(section.factory());
  }

  push(view: IView, backFactory?: () => IView) {
    if (backFactory) this.backStack.push(backFactory);
    this.replaceView(view);
  }

  replace(view: IView) {
    this.backStack = [];
    this.replaceView(view);
  }

  back() {
    const factory = this.backStack.pop();
    if (factory) {
      this.replaceView(factory());
      return;
    }
    if (this.activeSection >= 0) {
      this.openSectionByIndex(this.activeSection);
      return;
    }
    this.home();
  }

  private replaceView(view: IView) {
    const previous = this.currentView;
    this.currentView = undefined;
    previous?.destroy();
    this.currentView = view;
    view.mount(this.content);
    this.renderChrome();
    this.ui.render();
  }

  get view(): IView | undefined {
    return this.currentView;
  }

  /** Kept for compatibility: top-level pages stay borderless in the card layout. */
  get framed(): boolean {
    return false;
  }

  // ------------------------------------------------------ AppLike compatibility

  /** Esc from a section returns to the overview page. */
  focusSidebar() {
    this.home();
  }

  rebuildSidebar() {
    this.renderSidebar();
    this.renderTopBar();
    if (this.isHome) this.home();
  }

  /** Re-apply the active palette to the persistent shell and repaint the page. */
  restyle() {
    const screen = this.ui.screen;
    if (screen.style) screen.style.bg = PAL.bg;
    this.sidebar.style.bg = PAL.panel;
    this.sidebar.style.fg = PAL.text;
    this.separator.style.bg = PAL.border;
    this.topBar.style.bg = PAL.bg;
    this.topBar.style.fg = PAL.muted;
    this.content.style.bg = PAL.bg;
    this.messageBar.style.bg = PAL.panel;
    this.messageBar.style.fg = PAL.muted;
    this.footer.style.bg = PAL.panelAlt;
    this.footer.style.fg = PAL.muted;

    this.renderSidebar();
    this.renderTopBar();
    // Recreate the active page so every widget is built with the new colors.
    if (this.activeSection >= 0) this.openSectionByIndex(this.activeSection);
    else this.home();
    this.renderChrome();
    this.ui.render();
  }

  // ------------------------------------------------------------------- messaging

  message(text: string, level: MessageLevel = "info") {
    this.messageText = text;
    this.messageLevel = level;
    this.renderChrome();
    this.ui.render();
  }

  error(error: unknown) {
    this.message(error instanceof Error ? error.message : String(error), "error");
  }

  // ----------------------------------------------------------------------- keys

  private routeKey(ch: string, key: UiKey) {
    if (this.quitting) return;
    // blessed reports a single Enter as both "enter" and "return"; without a
    // guard one keypress would activate two menu levels.
    if (key.name === "enter" || key.name === "return") {
      const now = Date.now();
      if (now - this.lastEnterAt < 40) return;
      this.lastEnterAt = now;
    }
    if (this.ui.isModalOpen) {
      this.ui.routeModalKey(ch, key);
      return;
    }
    if (key.name === "C-c") {
      void this.quit();
      return;
    }
    if (key.name === "f6") {
      void this.toggleWebPanel();
      return;
    }
    if (key.name === "f7") {
      void this.copyWebPanelUrl();
      return;
    }
    if (ch === "?" && !this.currentView?.acceptsText) {
      this.showHelp();
      return;
    }
    if (this.sidebarShown) {
      if (this.navFocused) {
        this.handleNavKey(key);
        return;
      }
      // Left opens the rail, except in editors/terminals that use arrow keys.
      if (
        key.name === "left" &&
        !this.currentView?.acceptsText &&
        !this.currentView?.capturesArrows
      ) {
        this.navFocused = true;
        this.navCursor = this.isHome ? 0 : Math.max(0, this.activeSection + 1);
        this.renderSidebar();
        this.ui.render();
        return;
      }
    }
    try {
      this.currentView?.onKey?.(ch, key);
    } catch (error: any) {
      logger.error(`[TUI] key handler error: ${error?.stack ?? error?.message ?? error}`);
      this.message(error?.message ?? String(error), "error");
    }
  }

  private handleNavKey(key: UiKey) {
    const items = this.sections.length + 1;
    if (key.name === "up") {
      this.navCursor = (this.navCursor - 1 + items) % items;
      this.renderSidebar();
      this.ui.render();
      return;
    }
    if (key.name === "down") {
      this.navCursor = (this.navCursor + 1) % items;
      this.renderSidebar();
      this.ui.render();
      return;
    }
    if (key.name === "enter" || key.name === "return") {
      const target = this.navCursor;
      this.navFocused = false;
      if (target <= 0) this.home();
      else this.openSectionByIndex(target - 1);
      return;
    }
    if (key.name === "right" || key.name === "escape") {
      this.navFocused = false;
      this.renderSidebar();
      this.ui.render();
      this.currentView?.focusMain?.();
    }
  }

  /** `?` overlay: global keys plus the current page's own shortcuts. */
  private showHelp() {
    const view = this.currentView;
    const body = [
      c(PAL.accent, t("help.global")),
      t("help.quit"),
      t("help.webPanel"),
      t("help.webPanelCopy"),
      t("help.back"),
      t("help.help"),
      "",
      c(PAL.accent, t("help.current", { title: view?.title ?? t("menu.title") })),
      view?.hints || t("help.none"),
      "",
      c(PAL.dim, t("help.footer"))
    ].join("\n");
    this.ui.alert(t("help.title"), body);
  }

  // ---------------------------------------------------------------------- mouse

  private dispatchMouse(data: any, action: "click" | "wheelup" | "wheeldown") {
    if (this.quitting || this.ui.isModalOpen) return;
    const pos = this.content?.lpos;
    if (!pos) return;
    const row = Number(data?.y ?? 0) - pos.yi;
    const col = Number(data?.x ?? 0) - pos.xi;
    try {
      this.currentView?.onMouse?.(row, col, action);
    } catch (error: any) {
      logger.error(`[TUI] mouse handler error: ${error?.stack ?? error?.message ?? error}`);
    }
  }

  /** Click a rail item to switch sections directly. */
  private dispatchSidebarClick(data: any) {
    if (this.quitting || this.ui.isModalOpen || !this.sidebarShown) return;
    const pos = this.sidebar?.lpos;
    if (!pos) return;
    const row = Number(data?.y ?? 0) - pos.yi;
    const index = row - SIDEBAR_ITEMS_TOP;
    const count = this.sections.length + 1;
    if (index < 0 || index >= count) return;
    this.navCursor = index;
    if (index <= 0) this.home();
    else this.openSectionByIndex(index - 1);
  }

  // --------------------------------------------------------------------- chrome

  private renderChrome() {
    this.renderSidebar();
    this.renderTopBar();
    this.renderMessage();
    this.renderFooter();
  }

  private navItems(): Array<{ icon: string; label: string; key: string }> {
    const items = [
      { icon: "⌂", label: t("menu.home"), key: "home" },
      ...this.sections.map((section) => ({
        icon: sectionIcon(section.key, section.icon),
        label: t(section.labelKey),
        key: section.key
      }))
    ];
    return items;
  }

  private renderSidebar() {
    if (!this.sidebar) return;
    if (!this.sidebarShown) return;
    const width = Math.max(12, SIDEBAR_WIDTH - 3);
    const items = this.navItems();
    const activeItem = this.isHome ? 0 : this.activeSection + 1;
    const instances = InstanceSubsystem.getInstances();
    const running = instances.filter((instance) => instance.status() === 3).length;
    const info = systemInfo();
    const memUsed = Math.max(0, info.totalmem - info.freemem);

    const lines: string[] = [];
    lines.push("");
    lines.push(`${c(PAL.accent, "◆")} ${c(PAL.bright, `{bold}CraftDock{/bold}`)}`);
    lines.push(`${c(PAL.dim, `v${__CRAFTDOCK_VERSION__}`)} ${c(PAL.dim, "·")} ${c(PAL.dim, "mmm")}`);
    lines.push("");
    lines.push(sectionCaption(t("nav.label")));
    items.forEach((item, index) => {
      const focused = this.navFocused && index === this.navCursor;
      const active = !this.navFocused && index === activeItem;
      const marker = focused || active ? c(PAL.accent, "▌") : " ";
      const labelColor = focused || active ? PAL.bright : PAL.muted;
      let extra = "";
      if (item.key === "instances") extra = String(instances.length);
      else if (item.key === "java") extra = String(javaManager.list().length);
      let row = `${marker} ${c(focused || active ? PAL.accent : PAL.dim, item.icon)} ${c(
        labelColor,
        item.label
      )}`;
      if (extra) {
        const gap = Math.max(1, width - displayWidth(plain(row)) - extra.length - 1);
        row += " ".repeat(gap) + c(PAL.dim, extra);
      }
      row = padDisplay(row, width);
      if (focused) row = `{${PAL.selectBg}-bg}${row}{/}`;
      else if (active) row = `{${PAL.panelAlt}-bg}${row}{/}`;
      lines.push(row);
    });
    lines.push("");
    lines.push(sectionCaption(t("nav.status")));
    lines.push(
      `${c(PAL.muted, t("common.instance"))} ${c(PAL.bright, String(instances.length))} ${c(
        PAL.dim,
        "·"
      )} ${c(PAL.green, String(running))} ${c(PAL.dim, t("common.running"))}`
    );
    lines.push(
      `${c(PAL.muted, "CPU")} ${c(PAL.yellow, `${Math.round(info.cpuUsage * 100)}%`)}  ${c(
        PAL.muted,
        t("common.mem")
      )} ${c(PAL.yellow, formatBytes(memUsed))}`
    );
    lines.push(c(PAL.dim, formatClock()));
    this.sidebar.setContent(lines.join("\n"));
  }

  private renderTopBar() {
    const screenWidth = Number(this.ui.screen.width) || 120;
    const offset = this.sidebarShown ? SIDEBAR_WIDTH + 2 : 0;
    const width = Math.max(20, screenWidth - offset - 4);
    const info = systemInfo();
    const instances = InstanceSubsystem.getInstances();
    const running = instances.filter((instance) => instance.status() === 3).length;
    const memUsed = Math.max(0, info.totalmem - info.freemem);
    const downloads = instanceService.getActiveInstalls();
    const alerts = instanceService.getAlertCount();

    const sectionLabel =
      this.activeSection >= 0 ? t(this.sections[this.activeSection].labelKey) : t("menu.home");
    const pageTitle = this.isHome ? t("menu.title") : this.currentView?.title ?? "";
    let left = `${c(PAL.accent, "◆")} ${c(PAL.dim, "CraftDock")}`;
    left += c(PAL.border, "  ›  ") + c(PAL.dim, sectionLabel);
    if (!this.isHome && pageTitle && pageTitle !== sectionLabel) {
      left += c(PAL.border, "  ›  ") + c(PAL.bright, pageTitle);
    }

    const chips = [
      pill(`${running}/${instances.length}`, PAL.green, PAL.panelAlt),
      pill(`CPU ${Math.round(info.cpuUsage * 100)}%`, PAL.yellow, PAL.panelAlt),
      pill(`MEM ${formatBytes(memUsed)}`, PAL.cyan, PAL.panelAlt)
    ];
    if (downloads.length) chips.push(pill(`↓ ${downloads.length}`, PAL.cyan, PAL.panelAlt));
    if (alerts) chips.push(pill(`⚠ ${alerts}`, PAL.red, PAL.panelAlt));
    chips.push(c(PAL.dim, formatClock()));
    const right = chips.join(" ");

    const leftWidth = displayWidth(plain(left));
    const rightWidth = displayWidth(plain(right));
    const gap = Math.max(1, width - leftWidth - rightWidth);
    this.topBar.setContent(left + " ".repeat(gap) + right);
  }

  private renderMessage() {
    const color =
      this.messageLevel === "error"
        ? PAL.red
        : this.messageLevel === "success"
        ? PAL.green
        : this.messageLevel === "warn"
        ? PAL.yellow
        : PAL.accent;
    const icon =
      this.messageLevel === "error"
        ? "✗"
        : this.messageLevel === "success"
        ? "✓"
        : this.messageLevel === "warn"
        ? "!"
        : "›";
    // Messages carry long paths and English text; clip them so the single-row
    // bar cannot wrap and break the layout below.
    const barWidth = Math.max(
      20,
      (Number(this.messageBar.width) || Number(this.ui.screen.width) || 120) - 6
    );
    const text = escapeTags(truncateDisplay(plain(this.messageText || t("app.ready")), barWidth));
    this.messageBar.setContent(`${c(color, icon)} ${c(PAL.muted, text)}`);
  }

  private renderFooter() {
    const hints = this.currentView?.hints ?? "";
    this.syncFooterHeight(hints);
    this.footer.setContent(` ${formatHints(hints)} `);
  }

  /**
   * English hint lines are roughly twice as wide as the Chinese ones, so a
   * single row would clip the trailing shortcuts. Grow the footer to two rows
   * only when the text does not fit.
   */
  private syncFooterHeight(hints: string) {
    const width = Number(this.ui.screen.width) || 120;
    const height = displayWidth(hints) + 4 > width ? 2 : 1;
    if (this.footerHeight === height) return;
    this.footerHeight = height;
    this.footer.height = height;
    this.messageBar.bottom = height;
    this.content.bottom = height + 1;
    this.sidebar.bottom = height + 1;
    this.separator.bottom = height + 1;
    this.content.lpos = null;
    this.sidebar.lpos = null;
    this.separator.lpos = null;
  }

  /** F6: start the browser panel, or ask before stopping it. */
  private async toggleWebPanel() {
    const running = getWebPanelInfo();
    if (!running) {
      this.message(t("msg.webPanelStarting"), "info");
      const info = await startWebPanel();
      if (info) {
        // Copy the URL right away: Server Core has no browser to type it into.
        const copied = await copyToClipboard(info.url);
        this.message(
          copied
            ? t("msg.webPanelCopied", { url: info.url })
            : t("msg.webPanel", { url: info.url }),
          copied ? "success" : "info"
        );
      } else {
        this.message(t("msg.webPanelFailed"), "warn");
      }
      return;
    }
    this.ui.confirm(
      t("msg.webPanelTitle"),
      t("msg.webPanelConfirm", { url: running.url }),
      () => {
        void stopWebPanel().then(() => this.message(t("msg.webPanelStopped"), "info"));
      }
    );
  }

  /** F7: copy the running panel URL again (e.g. after clearing the clipboard). */
  private async copyWebPanelUrl() {
    const info = getWebPanelInfo();
    if (!info) {
      this.message(t("panel.notRunning"), "warn");
      return;
    }
    const ok = await copyToClipboard(info.url);
    this.message(
      ok ? t("msg.webPanelUrlCopied", { url: info.url }) : t("msg.webPanelCopyFailed"),
      ok ? "success" : "warn"
    );
  }

  quit() {
    if (this.quitting) return;
    this.ui.confirm(t("app.title"), t("app.quit"), () => void this.doQuit());
  }

  private async doQuit() {
    if (this.quitting) return;
    this.quitting = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    frpcManager.stopAll();
    const close = this.ui.busy(t("app.quitting"));
    await stopWebPanel().catch(() => undefined);
    try {
      await InstanceSubsystem.exit(false);
    } catch (error: any) {
      logger.error(`[TUI] Failed to stop instances: ${error?.message ?? error}`);
    }
    close();
    this.ui.destroy();
    process.exit(0);
  }
}
