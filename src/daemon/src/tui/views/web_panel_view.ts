import { BaseView, type AppLike } from "../base";
import { blessed, c, PAL, type UiKey } from "../ui";
import { t } from "../lang";
import { getWebPanelInfo, startWebPanel, stopWebPanel } from "../../service/web_panel";
import { webPanelAvailable, webRoot } from "../../service/web_root";
import { copyToClipboard } from "../service/clipboard";
import { globalConfiguration } from "../../entity/config";

/**
 * "Web panel" page: shows whether the browser panel is running, where it is,
 * and lets the operator copy the URL or start/stop it without remembering F6.
 */
export class WebPanelView extends BaseView {
  private box: any;

  constructor(app: AppLike) {
    super(app);
  }

  get title(): string {
    return t("nav.webPanel");
  }

  get hints(): string {
    return t("panel.hint");
  }

  protected build() {
    this.page(t("nav.webPanel"), "", undefined);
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
    this.box.focus();
    void this.refresh();
  }

  async refresh() {
    if (this.isDisposed || !this.box) return;
    const info = getWebPanelInfo();
    const available = await webPanelAvailable();
    if (this.isDisposed || !this.box) return;

    const lines: string[] = [];
    const status = info
      ? `${c(PAL.green, "●")} ${c(PAL.green, t("panel.running"))}`
      : `${c(PAL.dim, "○")} ${c(PAL.dim, t("panel.stopped"))}`;
    lines.push(`${c(PAL.muted, t("common.status"))}  ${status}`);
    lines.push("");
    if (info) {
      lines.push(`${c(PAL.muted, t("panel.url"))}     ${c(PAL.bright, info.url)}`);
      lines.push(
        `${c(PAL.muted, t("panel.address"))}  ${c(
          PAL.text,
          `${info.ip || "0.0.0.0"}:${info.port}${info.prefix}`
        )}`
      );
    } else {
      lines.push(`${c(PAL.muted, t("panel.url"))}     ${c(PAL.dim, "-")}`);
    }
    lines.push(`${c(PAL.muted, t("panel.dir"))}     ${c(PAL.text, webRoot())}`);
    const key = globalConfiguration.config.key ?? "";
    lines.push(
      `${c(PAL.muted, t("panel.password"))}  ${
        key ? c(PAL.green, t("panel.passwordSet", { n: key.length })) : c(PAL.yellow, t("panel.passwordUnset"))
      }`
    );
    if (!available) lines.push(c(PAL.yellow, `! ${t("panel.missing")}`));
    lines.push("");
    if (info) {
      lines.push(c(PAL.dim, t("panel.copyTip")));
      lines.push(c(PAL.dim, t("panel.stopTip")));
    } else {
      lines.push(c(PAL.dim, t("panel.startTip")));
    }
    lines.push(c(PAL.dim, t("panel.passwordTip")));
    lines.push("");
    lines.push(c(PAL.dim, t("panel.f6Tip")));

    this.box.setContent(lines.join("\n"));
    this.app.ui.render();
  }

  onTick() {
    void this.refresh();
  }

  onKey(ch: string, key: UiKey) {
    if (key.name === "escape") {
      this.app.focusSidebar();
      return;
    }
    if (ch === "s") {
      void this.start();
      return;
    }
    if (ch === "x") {
      this.stopWithConfirm();
      return;
    }
    if (ch === "c") {
      void this.copyUrl();
      return;
    }
    if (ch === "p") {
      this.editPassword();
      return;
    }
    if (ch === "r" || ch === "R") {
      void this.refresh();
    }
  }

  /** Panel login password = the daemon `key`; takes effect for new logins. */
  private editPassword() {
    this.app.ui.prompt({
      title: t("panel.setPasswordTitle"),
      label: t("panel.setPasswordLabel"),
      value: "",
      secret: true,
      onSubmit: (value) => {
        const next = String(value ?? "").trim();
        if (!next) {
          this.app.message(t("panel.passwordRequired"), "warn");
          return false;
        }
        globalConfiguration.config.key = next;
        globalConfiguration.store();
        this.app.message(t("panel.passwordSaved"), "success");
        void this.refresh();
        return true;
      }
    });
  }

  private async start() {
    if (getWebPanelInfo()) {
      this.app.message(t("panel.alreadyRunning"), "info");
      return;
    }
    const close = this.app.ui.busy(t("msg.webPanelStarting"));
    const info = await startWebPanel();
    close();
    if (info) this.app.message(t("msg.webPanel", { url: info.url }), "success");
    else this.app.message(t("msg.webPanelFailed"), "warn");
    void this.refresh();
  }

  private stopWithConfirm() {
    const info = getWebPanelInfo();
    if (!info) {
      this.app.message(t("panel.notRunning"), "warn");
      return;
    }
    this.app.ui.confirm(t("msg.webPanelTitle"), t("msg.webPanelConfirm", { url: info.url }), () => {
      void stopWebPanel().then(() => {
        this.app.message(t("msg.webPanelStopped"), "info");
        void this.refresh();
      });
    });
  }

  private async copyUrl() {
    const info = getWebPanelInfo();
    if (!info) {
      this.app.message(t("panel.notRunning"), "warn");
      return;
    }
    const ok = await copyToClipboard(info.url);
    if (ok) this.app.message(t("msg.webPanelUrlCopied", { url: info.url }), "success");
    else this.app.message(t("msg.webPanelCopyFailed"), "warn");
  }
}
