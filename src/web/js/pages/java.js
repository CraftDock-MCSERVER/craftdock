import { request } from "../api.js";
import { h, L, toast, withBusy, openModal, confirmDialog } from "../ui.js";

export function renderJava(ctx) {
  const view = document.getElementById("view");
  view.innerHTML = "";
  let disposed = false;
  let runtimes = [];

  const list = h("div");
  const head = h(
    "div",
    { class: "page-head page-enter" },
    h(
      "div",
      null,
      h("h2", { class: "page-title" }, "Java"),
      h("p", { class: "page-sub" }, L("管理 Java 运行时并绑定到实例", "Manage Java runtimes and bind them to instances"))
    ),
    h(
      "div",
      { class: "toolbar" },
      h("button", { class: "btn btn--sm", onclick: () => addLocal() }, L("添加本地 Java", "Add local Java")),
      h("button", { class: "btn btn--sm", onclick: () => downloadJava() }, L("下载 JDK", "Download JDK")),
      h("button", { class: "btn btn--sm", onclick: (event) => scan(event.currentTarget) }, L("扫描系统 Java", "Scan system Java")),
      h("button", { class: "btn btn--sm", onclick: () => load() }, L("刷新", "Refresh"))
    )
  );
  view.append(head, list);

  async function load() {
    try {
      runtimes = (await request("java_manager/list")) ?? [];
      if (disposed) return;
      render();
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    }
  }

  async function scan(button) {
    try {
      const added = await withBusy(button, () => request("java_manager/scan", {}, 120000));
      toast(
        added
          ? L(`已添加 ${added} 个 Java 运行时`, `Added ${added} Java runtime(s)`)
          : L("没有发现新的 Java 运行时", "No new Java runtime found"),
        added ? "success" : "info"
      );
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function render() {
    list.innerHTML = "";
    if (!runtimes.length) {
      list.append(h("div", { class: "empty" }, L("未检测到 Java 运行时", "No Java runtime found")));
      return;
    }
    const tbody = h("tbody");
    for (const runtime of runtimes) {
      const java = runtime.info ?? runtime;
      tbody.append(
        h(
          "tr",
          null,
          h("td", null, java.fullname),
          h("td", null, java.version || "-"),
          h("td", { class: "col-size" }, java.path || runtime.path || "-"),
          h(
            "td",
            { class: "col-actions" },
            h(
              "button",
              { class: "btn btn--sm", onclick: () => bind(java) },
              L("绑定实例", "Bind")
            ),
            h(
              "button",
              {
                class: "btn btn--sm btn--danger",
                style: { marginLeft: "6px" },
                onclick: async () => {
                  if (!(await confirmDialog(L("删除 Java", "Delete Java"), java.fullname, { hold: true, okText: L("按住删除", "Hold to delete") }))) return;
                  try {
                    await request("java_manager/delete", { id: java.fullname });
                    load();
                  } catch (error) {
                    toast(error.message, "error");
                  }
                }
              },
              L("删除", "Delete")
            )
          )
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
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", null, L("运行时", "Runtime")),
              h("th", null, L("版本", "Version")),
              h("th", null, L("路径", "Path")),
              h("th", { class: "col-actions" }, "")
            )
          ),
          tbody
        )
      )
    );
  }

  async function bind(runtime) {
    try {
      const result = await request("instance/select", { page: 1, pageSize: 200, condition: { instanceName: "", tag: [] } });
      const instances = result?.data ?? [];
      if (!instances.length) {
        toast(L("暂无实例", "No instances"), "warn");
        return;
      }
      const select = h(
        "select",
        { class: "select" },
        instances.map((instance) => h("option", { value: instance.instanceUuid }, instance.config?.nickname ?? instance.instanceUuid))
      );
      const submit = h(
        "button",
        {
          class: "btn btn--primary",
          onclick: async () => {
            try {
              await request("java_manager/using", { instanceId: select.value, id: runtime.fullname });
              toast(L("已绑定", "Bound"), "success");
              handle.close();
            } catch (error) {
              toast(error.message, "error");
            }
          }
        },
        L("绑定", "Bind")
      );
      const handle = openModal({
        title: `${L("绑定到实例", "Bind to instance")} · ${runtime.fullname}`,
        body: h("label", { class: "field" }, h("span", { class: "field__label" }, L("实例", "Instance")), select),
        footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
      });
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function addLocal() {
    const name = h("input", { class: "input", placeholder: "system_21" });
    const path = h("input", { class: "input", placeholder: "C:\\Java\\bin\\java.exe" });
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          try {
            await withBusy(submit, () => request("java_manager/add", { name: name.value.trim(), path: path.value.trim() }));
            toast(L("已添加", "Added"), "success");
            handle.close();
            load();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("添加", "Add")
    );
    const handle = openModal({
      title: L("添加本地 Java", "Add local Java"),
      body: [
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("名称", "Name")), name),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("java 可执行文件路径", "Path to java executable")), path),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
    });
  }

  function downloadJava() {
    const version = h(
      "select",
      { class: "select" },
      ["21", "17", "11", "8"].map((value) => h("option", { value }, `Temurin ${value}`))
    );
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          try {
            await withBusy(submit, () => request("java_manager/download", { name: "temurin", version: version.value }));
            toast(L("已开始后台下载", "Download started"), "success");
            handle.close();
            setTimeout(load, 4000);
          } catch (error) {
            toast(error.message, "error");
          }
        }
      },
      L("下载", "Download")
    );
    const handle = openModal({
      title: L("下载 Java", "Download Java"),
      body: h("label", { class: "field" }, h("span", { class: "field__label" }, L("版本", "Version")), version),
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
