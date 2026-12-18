import { request } from "../api.js";
import { h, L, toast, withBusy, loadingBlock } from "../ui.js";
import { createInkSwitch } from "../components.js";

export function renderSettings(ctx) {
  const view = document.getElementById("view");
  view.innerHTML = "";
  let disposed = false;
  const body = h("div");
  const head = h(
    "div",
    { class: "page-head page-enter" },
    h(
      "div",
      null,
      h("h2", { class: "page-title" }, L("设置", "Settings")),
      h("p", { class: "page-sub" }, L("daemon 与面板的全局配置", "Daemon and panel settings"))
    )
  );
  view.append(head, body);

  function field(label, input, hint) {
    return h(
      "label",
      { class: "field" },
      h("span", { class: "field__label" }, label),
      input,
      hint ? h("span", { class: "page-sub", style: { fontSize: "11.5px" } }, hint) : null
    );
  }

  async function load() {
    try {
      const config = await request("config/get", {});
      if (disposed) return;
      render(config);
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    }
  }

  function render(config) {
    body.innerHTML = "";
    const inputs = {};

    const text = (key, label, hint, type = "text") => {
      const input = h("input", { class: "input", type, value: config[key] ?? "" });
      inputs[key] = input;
      return field(label, input, hint);
    };

    const softShutdown = createInkSwitch({
      checked: Boolean(config.enableSoftShutdown),
      label: "soft shutdown"
    });

    const form = h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "row" },
        field(
          L("TUI / 网页语言", "TUI / panel language"),
          h(
            "select",
            { class: "select" },
            h("option", { value: "zh_cn", selected: config.tuiLanguage === "zh_cn" }, "简体中文"),
            h("option", { value: "en_us", selected: config.tuiLanguage === "en_us" }, "English")
          )
        ),
        text("port", L("面板端口（重启生效）", "Panel port (restart to apply)"), "", "number"),
        text("ip", L("监听地址（留空 = 全部）", "Bind address (empty = all)"), "")
      ),
      h(
        "div",
        { class: "row" },
        text("prefix", L("URL 前缀", "URL prefix"), "e.g. /mcs"),
        text("defaultInstancePath", L("默认实例目录", "Default instance dir"), ""),
        text("defaultJavaDataPath", L("默认 Java 目录", "Default Java dir"), "")
      ),
      h(
        "div",
        { class: "row" },
        text("outputBufferSize", L("终端输出缓冲（16-4096）", "Output buffer (16-4096)"), "", "number"),
        text("portAssignInterval", L("端口分配间隔", "Port assign interval"), "", "number"),
        text("maxDownloadFromUrlFileCount", L("URL 下载并发（0 不限）", "URL downloads (0 unlimited)"), "", "number")
      ),
      h(
        "div",
        { class: "row" },
        text("uploadSpeedRate", L("上传限速（0 不限）", "Upload limit (0 = off)"), "", "number"),
        text("downloadSpeedRate", L("下载限速（0 不限）", "Download limit (0 = off)"), "", "number"),
        field(
          L("端口分配范围", "Allocatable port range"),
          h(
            "div",
            { class: "row", style: { gap: "6px" } },
            (inputs.portStart = h("input", {
              class: "input",
              type: "number",
              value: config.allocatablePortRange?.[0] ?? 10010
            })),
            (inputs.portEnd = h("input", {
              class: "input",
              type: "number",
              value: config.allocatablePortRange?.[1] ?? 65500
            }))
          )
        )
      ),
      h(
        "div",
        { class: "row" },
        h(
          "div",
          { class: "field" },
          h(
            "div",
            { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" } },
            h("span", { class: "field__label", style: { margin: 0 } }, L("优雅关机", "Soft shutdown")),
            softShutdown.el
          )
        ),
        text("softShutdownWaitSeconds", L("关机等待秒数", "Shutdown wait seconds"), "", "number")
      )
    );

    const save = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          try {
            await withBusy(save, () =>
              request("config/set", {
                tuiLanguage: form.querySelector("select").value,
                port: Number(inputs.port.value),
                ip: inputs.ip.value.trim(),
                prefix: inputs.prefix.value.trim(),
                defaultInstancePath: inputs.defaultInstancePath.value.trim(),
                defaultJavaDataPath: inputs.defaultJavaDataPath.value.trim(),
                outputBufferSize: Number(inputs.outputBufferSize.value),
                portAssignInterval: Number(inputs.portAssignInterval.value),
                maxDownloadFromUrlFileCount: Number(inputs.maxDownloadFromUrlFileCount.value),
                uploadSpeedRate: Number(inputs.uploadSpeedRate.value),
                downloadSpeedRate: Number(inputs.downloadSpeedRate.value),
                allocatablePortRange: [Number(inputs.portStart.value), Number(inputs.portEnd.value)],
                enableSoftShutdown: softShutdown.value,
                softShutdownWaitSeconds: Number(inputs.softShutdownWaitSeconds.value)
              })
            );
            toast(L("设置已保存", "Settings saved"), "success");
            load();
          } catch (error) {
            toast(error.message, "error");
          }
        }
      },
      L("保存设置", "Save settings")
    );

    body.append(
      form,
      h("p", { class: "page-sub", style: { marginTop: "10px" } },
        L("提示：端口 / 前缀修改后需要重新启动面板（F6 关闭再开启）。", "Port and prefix changes apply after restarting the panel (F6 off/on).")
      ),
      h("div", { class: "toolbar", style: { marginTop: "14px" } }, save)
    );
  }

  load();
  return {
    dispose() {
      disposed = true;
    }
  };
}
