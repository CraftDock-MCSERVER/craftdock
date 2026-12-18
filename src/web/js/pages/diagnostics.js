import { request } from "../api.js";
import { h, L, toast, confirmDialog, fmtBytes, paperFold } from "../ui.js";

export function renderDiagnostics(ctx) {
  const view = document.getElementById("view");
  view.innerHTML = "";
  let disposed = false;
  let scanning = false;

  const list = h("div");
  const head = h(
    "div",
    { class: "page-head page-enter" },
    h(
      "div",
      null,
      h("h2", { class: "page-title" }, L("诊断", "Diagnostics")),
      h("p", { class: "page-sub" }, L("环境自检与磁盘清理", "Environment checks and disk cleanup"))
    ),
    h(
      "div",
      { class: "toolbar" },
      h("button", { class: "btn btn--sm", onclick: () => run() }, L("重新检测", "Re-check"))
    )
  );
  view.append(head, list);

  async function run() {
    if (scanning || disposed) return;
    scanning = true;
    list.innerHTML = "";
    list.append(h("div", { class: "loading-block" }, paperFold({ size: 44 })));
    try {
      const rows = (await request("diag/check", {})) ?? [];
      if (disposed) return;
      render(rows);
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    } finally {
      scanning = false;
    }
  }

  function render(rows) {
    list.innerHTML = "";
    const tbody = h("tbody");
    for (const row of rows) {
      const icon = row.level === "ok" ? "✓" : row.level === "warn" ? "!" : "✗";
      tbody.append(
        h(
          "tr",
          null,
          h("td", { style: { width: "34px" } }, icon),
          h("td", null, row.name),
          h("td", { class: "col-size" }, row.value)
        )
      );
    }
    list.append(
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "table" },
          h("thead", null, h("tr", null, h("th", null, ""), h("th", null, L("项目", "Item")), h("th", null, L("结果", "Result")))),
          tbody
        )
      ),
      h("h3", { class: "section-title" }, L("磁盘清理", "Disk cleanup")),
      h(
        "div",
        { class: "toolbar" },
        cleanupButton(L("实例日志", "Instance logs"), "logs"),
        cleanupButton(L("实例 logs/ 与崩溃报告", "Instance logs/ and crash reports"), "instance"),
        cleanupButton(L("旧备份（每个实例保留 3 个）", "Old backups (keep 3 per instance)"), "backups"),
        cleanupButton(L("全部清理", "Clean everything"), "all")
      )
    );
  }

  function cleanupButton(label, target) {
    return h(
      "button",
      {
        class: "btn btn--sm",
        onclick: async () => {
          const ok = await confirmDialog(
            L("磁盘清理", "Disk cleanup"),
            L(`确定清理 “${label}” 吗？此操作不可撤销。`, `Clean “${label}”? This cannot be undone.`),
            { hold: true, okText: L("按住清理", "Hold to clean") }
          );
          if (!ok) return;
          try {
            let freed = 0;
            for (const item of target === "all" ? ["logs", "instance", "backups"] : [target]) {
              freed += (await request("diag/cleanup", { target: item }, 300000)) ?? 0;
            }
            toast(L(`已释放 ${fmtBytes(freed)}`, `Freed ${fmtBytes(freed)}`), "success");
            run();
          } catch (error) {
            toast(error.message, "error");
          }
        }
      },
      label
    );
  }

  run();
  const timer = setInterval(() => {
    if (!disposed && !document.hidden) run();
  }, 15000);

  return {
    dispose() {
      disposed = true;
      clearInterval(timer);
    }
  };
}
