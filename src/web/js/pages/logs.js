import { request } from "../api.js";
import { h, L, toast, loadingBlock, paperFold, fmtDate } from "../ui.js";
import { createLeafTabs, createInkSwitch } from "../components.js";

export function renderLogs(ctx) {
  const view = document.getElementById("view");
  view.innerHTML = "";
  let mode = "runtime";
  let raw = [];
  let errorsOnly = false;
  let playersOnly = false;
  let filter = "";
  let visible = [];
  let disposed = false;
  let loading = false;

  const out = h("pre", {
    class: "console__out",
    style: { height: "min(64vh, 640px)", margin: 0 }
  });
  const tabs = createLeafTabs({
    tabs: [
      { key: "runtime", label: L("运行日志", "Runtime") },
      { key: "ops", label: L("操作日志", "Operations") },
      { key: "alerts", label: L("告警", "Alerts") }
    ],
    onChange: (tab) => {
      mode = tab.key;
      load();
    }
  });
  const errorSwitch = createInkSwitch({
    checked: false,
    label: "errors",
    onChange: (on) => {
      errorsOnly = on;
      render();
    }
  });
  const playersSwitch = createInkSwitch({
    checked: false,
    label: "players",
    onChange: (on) => {
      playersOnly = on;
      render();
    }
  });

  const head = h(
    "div",
    { class: "page-head page-enter" },
    h(
      "div",
      null,
      h("h2", { class: "page-title" }, L("日志", "Logs")),
      h("p", { class: "page-sub" }, L("daemon 运行日志与操作记录", "Daemon runtime and operation logs"))
    ),
    h(
      "div",
      { class: "toolbar" },
      h("input", {
        class: "input",
        placeholder: L("关键字过滤", "Filter"),
        oninput: (event) => {
          filter = event.target.value.trim().toLowerCase();
          render();
        }
      }),
      h("span", { class: "stat" }, L("仅错误", "Errors only"), errorSwitch.el),
      h("span", { class: "stat" }, L("仅玩家", "Players only"), playersSwitch.el),
      h("button", { class: "btn btn--sm", onclick: () => exportLog() }, L("导出", "Export")),
      h("button", { class: "btn btn--sm", onclick: () => load() }, L("刷新", "Refresh"))
    )
  );

  view.append(head, h("div", { style: { margin: "12px 0" } }, tabs.el), h("div", { class: "console" }, out));

  async function load() {
    if (loading || disposed) return;
    loading = true;
    out.textContent = "";
    out.append(paperFold({ size: 36 }));
    try {
      const event = mode === "runtime" ? "log/runtime" : mode === "ops" ? "log/ops" : "log/alerts";
      raw = (await request(event, {})) ?? [];
      if (disposed) return;
      render();
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    } finally {
      loading = false;
    }
  }

  function render() {
    let lines = raw;
    if (filter) lines = lines.filter((line) => line.toLowerCase().includes(filter));
    if (errorsOnly) lines = lines.filter((line) => /\b(error|exception|fatal|severe)\b/i.test(line));
    if (playersOnly) {
      lines = lines.filter((line) =>
        /joined the game|left the game|lost connection|Player .* (joined|left)/i.test(line)
      );
    }
    visible = lines;
    out.innerHTML = "";
    if (!lines.length) {
      out.append(h("div", { class: "empty", style: { border: "none" } }, L("没有匹配的日志行", "No matching lines")));
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const line of lines) {
      const cls = /\b(error|exception|fatal|severe)\b/i.test(line)
        ? "line--error"
        : /\bwarn(ing)?\b/i.test(line)
        ? "line--warn"
        : "";
      fragment.append(h("div", { class: cls }, line));
    }
    out.append(fragment);
    out.scrollTop = out.scrollHeight;
  }

  async function exportLog() {
    try {
      const result = await request("log/export", { mode, lines: visible }, 60000);
      toast(
        L(`已导出 ${result.count} 行到 ${result.path}`, `Exported ${result.count} lines to ${result.path}`),
        "success"
      );
    } catch (error) {
      toast(error.message, "error");
    }
  }

  load();
  const timer = setInterval(() => {
    if (!disposed && !document.hidden) load();
  }, 5000);

  return {
    dispose() {
      disposed = true;
      clearInterval(timer);
      tabs.dispose();
    }
  };
}
