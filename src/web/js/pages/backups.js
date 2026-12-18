import { request } from "../api.js";
import { h, L, toast, withBusy, openModal, confirmDialog, fmtDate, fmtBytes } from "../ui.js";

export function renderBackups(ctx) {
  const view = document.getElementById("view");
  view.innerHTML = "";
  let disposed = false;
  let rows = [];

  const list = h("div");
  const head = h(
    "div",
    { class: "page-head page-enter" },
    h(
      "div",
      null,
      h("h2", { class: "page-title" }, L("备份", "Backups")),
      h("p", { class: "page-sub" }, L("所有实例的备份与自动备份计划", "Backups and auto-backup schedules for every instance"))
    ),
    h("div", { class: "toolbar" }, h("button", { class: "btn btn--sm", onclick: () => load() }, L("刷新", "Refresh")))
  );
  view.append(head, list);

  async function load() {
    try {
      rows = (await request("backup/listAll", {})) ?? [];
      const autos = await Promise.all(
        rows.map((row) =>
          request("backup/auto/get", { instanceUuid: row.instanceUuid }).catch(() => ({
            intervalHours: 0,
            keep: 5,
            lastRun: 0
          }))
        )
      );
      if (disposed) return;
      render(autos);
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    }
  }

  function render(autos) {
    list.innerHTML = "";
    if (!rows.length) {
      list.append(h("div", { class: "empty" }, L("暂无实例", "No instances")));
      return;
    }
    const tbody = h("tbody");
    rows.forEach((row, index) => {
      const auto = autos[index] ?? { intervalHours: 0, keep: 5 };
      tbody.append(
        h(
          "tr",
          null,
          h("td", null, row.nickname),
          h("td", { class: "col-size" }, String(row.count)),
          h("td", { class: "col-time" }, row.latest ? fmtDate(row.latest) : "-"),
          h(
            "td",
            { class: "col-size" },
            auto.intervalHours > 0
              ? L(`每 ${auto.intervalHours}h · 保留 ${auto.keep}`, `Every ${auto.intervalHours}h · keep ${auto.keep}`)
              : L("未开启", "Off")
          ),
          h(
            "td",
            { class: "col-actions" },
            h(
              "button",
              {
                class: "btn btn--sm btn--primary",
                onclick: (event) =>
                  withBusy(event.currentTarget, () =>
                    request("backup/create", { instanceUuid: row.instanceUuid }, 300000)
                  )
                    .then(() => {
                      toast(L("备份完成", "Backup created"), "success");
                      load();
                    })
                    .catch((error) => toast(error.message, "error"))
              },
              L("立即备份", "Backup now")
            ),
            h(
              "button",
              {
                class: "btn btn--sm",
                style: { marginLeft: "6px" },
                onclick: () => ctx.navigate(`#/i/${row.instanceUuid}/backups`)
              },
              L("查看", "Open")
            ),
            h(
              "button",
              {
                class: "btn btn--sm",
                style: { marginLeft: "6px" },
                onclick: () => editAuto(row, auto)
              },
              L("自动备份", "Schedule")
            )
          )
        )
      );
    });
    list.append(
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "table" },
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", null, L("实例", "Instance")),
              h("th", null, L("备份数", "Count")),
              h("th", null, L("最近", "Latest")),
              h("th", null, L("自动备份", "Auto")),
              h("th", { class: "col-actions" }, "")
            )
          ),
          tbody
        )
      )
    );
  }

  function editAuto(row, auto) {
    const hours = h("input", { class: "input", type: "number", value: auto.intervalHours || 0 });
    const keep = h("input", { class: "input", type: "number", value: auto.keep || 5 });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          try {
            await withBusy(submit, () =>
              request("backup/auto/set", {
                instanceUuid: row.instanceUuid,
                intervalHours: Number(hours.value),
                keep: Number(keep.value)
              })
            );
            toast(L("自动备份已更新", "Schedule updated"), "success");
            handle.close();
            load();
          } catch (error) {
            toast(error.message, "error");
          }
        }
      },
      L("保存", "Save")
    );
    const handle = openModal({
      title: L("自动备份", "Auto backup"),
      body: [
        h("p", null, row.nickname),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("间隔小时（0 关闭）", "Interval hours (0 = off)")), hours),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("保留数量", "Keep count")), keep)
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
    });
  }

  load();
  return {
    dispose() {
      disposed = true;
    }
  };
}
