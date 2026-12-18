import { request, ensureJavaBound } from "../api.js";
import {
  h,
  L,
  statusPill,
  toast,
  openModal,
  confirmDialog,
  withBusy,
  loadingBlock,
  fmtBytes
} from "../ui.js";
import { createHoldButton, createTide } from "../components.js";

const TYPES = [
  { value: "minecraft/java", label: "Minecraft · Java (universal)" },
  { value: "minecraft/java/paper", label: "Minecraft · Paper" },
  { value: "minecraft/java/fabric", label: "Minecraft · Fabric" },
  { value: "minecraft/java/forge", label: "Minecraft · Forge" },
  { value: "minecraft/bedrock", label: "Minecraft · Bedrock" },
  { value: "minecraft/bedrock/bds", label: "Minecraft · Bedrock BDS" },
  { value: "universal", label: L("通用命令实例", "Universal command") }
];

// Paperclip cores download the vanilla server jar on first start.
const PAPERCLIP_SERVERS = new Set([
  "paper",
  "purpur",
  "folia",
  "leaves",
  "leaf",
  "pufferfish",
  "pufferfish_purpur"
]);

// Cores whose downloaded file is a launcher/installer that must be prepared
// before the server can start.
const POST_INSTALL_SERVERS = new Set(["fabric", "forge", "neoforge"]);

export function renderInstances(ctx) {
  const view = document.getElementById("view");
  view.innerHTML = "";

  let instances = [];
  let search = "";
  let statusFilter = "";
  let tagFilter = "";
  let allTags = [];
  let installs = new Map();
  let disposed = false;

  const tagSelect = h(
    "select",
    {
      class: "select",
      onchange: (event) => {
        tagFilter = event.target.value;
        refresh();
      }
    },
    h("option", { value: "" }, L("全部标签", "All tags"))
  );

  const head = h(
    "div",
    { class: "page-head page-enter" },
    h(
      "div",
      null,
      h("h2", { class: "page-title" }, L("实例", "Instances")),
      h("p", { class: "page-sub" }, L("启动、停止与管理所有服务端实例", "Start, stop and manage every server instance"))
    ),
    h(
      "div",
      { class: "toolbar" },
      h("input", {
        class: "input",
        placeholder: L("搜索实例名称", "Search instances"),
        oninput: (event) => {
          search = event.target.value.trim();
          scheduleRefresh();
        }
      }),
      tagSelect,
      h(
        "select",
        {
          class: "select",
          onchange: (event) => {
            statusFilter = event.target.value;
            refresh();
          }
        },
        h("option", { value: "" }, L("全部状态", "All status")),
        h("option", { value: "3" }, L("运行中", "Running")),
        h("option", { value: "0" }, L("已停止", "Stopped"))
      ),
      h("button", { class: "btn btn--sm", onclick: () => planPorts() }, L("分配端口", "Ports")),
      h("button", { class: "btn btn--sm", onclick: () => importArchive() }, L("导入", "Import")),
      h(
        "button",
        { class: "btn btn--primary", onclick: () => chooseCreateMode() },
        L("＋ 新建实例", "＋ New instance")
      )
    )
  );

  const grid = h("div", { class: "grid" });
  view.append(head, grid);

  async function load() {
    const condition = { instanceName: search, tag: tagFilter ? [tagFilter] : [] };
    if (statusFilter !== "") condition.status = Number(statusFilter);
    const [result, progress] = await Promise.all([
      request("instance/select", {
        page: 1,
        pageSize: 200,
        condition
      }),
      request("instance/install_progress", {}).catch(() => [])
    ]);
    instances = result?.data ?? [];
    allTags = result?.allTags ?? [];
    installs = new Map((progress ?? []).map((item) => [item.instanceUuid, item]));
  }

  function renderTags() {
    const current = tagSelect.value;
    tagSelect.innerHTML = "";
    tagSelect.append(h("option", { value: "" }, L("全部标签", "All tags")));
    for (const tag of allTags) {
      tagSelect.append(h("option", { value: tag, selected: tag === current }, `#${tag}`));
    }
    tagSelect.value = current;
  }

  function actionsFor(instance) {
    const status = instance.status;
    const uuid = instance.instanceUuid;
    const act = (action, confirmFirst = false) => (event) => {
      event.stopPropagation();
      const run = async () => {
        try {
          await withBusy(event.currentTarget, async () => {
            if (action === "open") {
              await ensureJavaBound(uuid, instance.config ?? {});
            }
            return request(`instance/${action}`, { instanceUuids: [uuid] });
          });
          toast(
            `${L("已发送", "Sent")} ${action}`,
            "success"
          );
        } catch (error) {
          toast(error.message, "error");
        }
        refresh();
      };
      if (confirmFirst) confirmDialog(L("强制结束", "Kill"), L("确定强制结束该实例？", "Kill this instance?"), { hold: true, okText: L("按住强杀", "Hold to kill") }).then((ok) => ok && run());
      else run();
    };
    const buttons = [];
    if (status === 3) {
      buttons.push(h("button", { class: "btn btn--sm", onclick: act("stop") }, L("停止", "Stop")));
      buttons.push(h("button", { class: "btn btn--sm", onclick: act("restart") }, L("重启", "Restart")));
      buttons.push(
        h("button", { class: "btn btn--sm btn--danger", onclick: act("kill", true) }, L("强杀", "Kill"))
      );
    } else if (status === 0) {
      buttons.push(
        h("button", { class: "btn btn--sm btn--primary", onclick: act("open") }, L("启动", "Start"))
      );
    } else {
      buttons.push(h("button", { class: "btn btn--sm", disabled: true }, L("处理中", "Busy")));
    }
    buttons.push(
      h(
        "button",
        {
          class: "btn btn--sm btn--danger",
          onclick: (event) => {
            event.stopPropagation();
            openDelete(instance);
          }
        },
        L("删除", "Delete")
      )
    );
    return buttons;
  }

  function render() {
    grid.innerHTML = "";
    if (!instances.length) {
      grid.append(
        h(
          "div",
          { class: "empty" },
          h("div", { class: "empty__icon" }, "▦"),
          h("div", null, L("还没有实例，点击右上角新建一个。", "No instances yet. Create one to get started."))
        )
      );
      return;
    }
    for (const instance of instances) {
      const info = instance.info ?? {};
      const players =
        info.mcPingOnline || info.currentPlayers != null
          ? `${info.currentPlayers ?? 0}/${info.maxPlayers ?? "-"}`
          : "-";
      const install = installs.get(instance.instanceUuid);
      const card = h(
        "div",
        {
          class: "card card--interactive",
          onclick: () => ctx.navigate(`#/i/${instance.instanceUuid}/console`)
        },
        h(
          "div",
          { class: "card__top" },
          h(
            "div",
            null,
            h("h3", { class: "card__name" }, instance.config?.nickname || instance.instanceUuid.slice(0, 8)),
            h("p", { class: "card__meta" }, instance.config?.type || "-")
          ),
          install
            ? h(
                "span",
                { class: "status status--busy" },
                install.phase === "extract"
                  ? `${L("解压", "Extract")} ${install.percentage}%`
                  : `↓ ${install.percentage}%`
              )
            : statusPill(instance.status)
        ),
        h(
          "div",
          { class: "card__rows" },
          h("div", { class: "card__row" }, h("span", null, L("端口", "Port")), h("b", null, instance.config?.basePort || "-")),
          h("div", { class: "card__row" }, h("span", null, L("玩家", "Players")), h("b", null, players)),
          h(
            "div",
            { class: "card__row" },
            h("span", null, L("启动次数", "Starts")),
            h("b", null, instance.started ?? 0)
          ),
          h(
            "div",
            { class: "card__row" },
            h("span", null, L("自动重启", "Auto restarts")),
            h("b", null, instance.autoRestarted ?? 0)
          )
        ),
        h("div", { class: "card__actions" }, actionsFor(instance))
      );
      grid.append(card);
    }
  }

  async function refresh() {
    try {
      await load();
      if (disposed) return;
      renderTags();
      render();
    } catch (error) {
      if (disposed) return;
      grid.innerHTML = "";
      grid.append(h("div", { class: "empty" }, h("div", null, error.message)));
    }
  }

  let refreshTimer = null;
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 250);
  }

  /** Entry point of "new instance": pick a creation mode like the TUI does. */
  function chooseCreateMode() {
    const option = (title, description, run) => {
      const card = h(
        "div",
        {
          class: "card card--interactive",
          role: "button",
          tabindex: "0",
          style: { textAlign: "left", width: "100%", marginBottom: "10px" },
          onclick: () => {
            handle.close();
            run();
          }
        },
        h("h3", { class: "card__name" }, title),
        h("p", { class: "page-sub", style: { margin: "6px 0 0" } }, description)
      );
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          card.click();
        }
      });
      return card;
    };
    const handle = openModal({
      title: L("创建方式", "Creation mode"),
      body: [
        option(
          L("空白实例（自定义启动命令）", "Blank instance (custom start command)"),
          L("手动填写启动命令与工作目录。", "Fill in the start command and working directory yourself."),
          () => openCreate()
        ),
        option(
          L("从镜像下载服务端核心", "Download a server core from the mirror"),
          L("选择服务端、版本，后台下载完成后自动识别启动命令。", "Pick a server and version; the start command is detected after the download."),
          () => installFromMsl()
        )
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel"))]
    });
  }

  function openCreate() {
    const nickname = h("input", { class: "input", value: `mc-${instances.length + 1}` });
    const typeListId = "create-instance-types";
    const type = h("input", { class: "input", value: "minecraft/java", list: typeListId });
    const typeOptions = h(
      "datalist",
      { id: typeListId },
      TYPES.map((item) => h("option", { value: item.value }, item.label))
    );
    const startCommand = h("input", {
      class: "input",
      value: "{mcsm_java} -Xmx4G -jar server.jar nogui"
    });
    const stopCommand = h("input", { class: "input", value: "stop" });
    const cwd = h("input", { class: "input", placeholder: L("留空自动分配 data/InstanceData/<uuid>", "Auto under data/InstanceData/<uuid>") });

    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          if (!nickname.value.trim() || !startCommand.value.trim()) {
            error.textContent = L("实例名称与启动命令不能为空", "Instance name and start command are required");
            error.hidden = false;
            return;
          }
          try {
            await withBusy(submit, () =>
              request("instance/new", {
                nickname: nickname.value.trim(),
                type: type.value.trim() || "universal",
                startCommand: startCommand.value.trim(),
                stopCommand: stopCommand.value.trim() || "stop",
                cwd: cwd.value.trim() || undefined
              })
            );
            toast(L("实例已创建", "Instance created"), "success");
            handle.close();
            refresh();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("创建", "Create")
    );
    const handle = openModal({
      title: L("新建实例", "New instance"),
      body: [
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("实例名称", "Instance name")), nickname),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("实例类型", "Instance type")), type),
        typeOptions,
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("工作目录（留空自动创建）", "Working directory (leave empty for auto)")), cwd),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("启动命令", "Start command")), startCommand),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("停止命令（默认 stop）", "Stop command (default stop)")), stopCommand),
        h(
          "p",
          { class: "page-sub" },
          L(
            "示例：{mcsm_java} -Xmx4G -jar server.jar nogui；基岩版：bedrock_server.exe",
            "Example: {mcsm_java} -Xmx4G -jar server.jar nogui; Bedrock: bedrock_server.exe"
          )
        ),
        error
      ],
      footer: [
        h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")),
        submit
      ]
    });
    setTimeout(() => nickname.focus(), 40);
  }

  function openDelete(instance) {
    const withFiles = h("input", { type: "checkbox" });
    const submit = createHoldButton({
      label: L("按住删除实例", "Hold to delete"),
      onConfirm: async () => {
        try {
          await request("instance/delete", {
            instanceUuids: [instance.instanceUuid],
            deleteFile: withFiles.checked
          });
          toast(L("实例已删除", "Instance deleted"), "success");
          handle.close();
          refresh();
        } catch (error) {
          toast(error.message, "error");
        }
      }
    });
    const handle = openModal({
      title: L("删除实例", "Delete instance"),
      body: [
        h(
          "p",
          null,
          L(
            `确定删除 “${instance.config?.nickname ?? instance.instanceUuid}” 吗？`,
            `Delete “${instance.config?.nickname ?? instance.instanceUuid}”?`
          )
        ),
        h(
          "label",
          { class: "check" },
          withFiles,
          h("span", null, L("同时删除工作目录中的文件", "Also delete the working directory"))
        )
      ],
      footer: [
        h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")),
        submit.el
      ]
    });
  }

  /** Give every instance a unique port inside the allocatable range. */
  async function planPorts() {
    try {
      const plan = await request("instance/port_plan", {}, 60000);
      const updates = plan?.updates ?? [];
      if (!updates.length) {
        toast(L("所有实例端口都有效且唯一", "All instance ports are valid and unique"), "success");
        return;
      }
      const tbody = h("tbody");
      for (const item of updates) {
        tbody.append(
          h(
            "tr",
            null,
            h("td", null, item.name || item.instanceUuid.slice(0, 8)),
            h("td", { class: "col-size" }, item.from ? String(item.from) : "-"),
            h("td", { class: "col-size" }, `→ ${item.to}`)
          )
        );
      }
      const apply = h(
        "button",
        {
          class: "btn btn--primary",
          onclick: async () => {
            try {
              await withBusy(apply, () =>
                request("instance/port_apply", { updates, next: plan.next }, 120000)
              );
              toast(L(`已更新 ${updates.length} 个实例端口`, `Updated ports for ${updates.length} instance(s)`), "success");
              handle.close();
              refresh();
            } catch (error) {
              toast(error.message, "error");
            }
          }
        },
        L("应用分配", "Apply")
      );
      const handle = openModal({
        title: L("分配端口", "Allocate ports"),
        body: [
          h(
            "p",
            { class: "page-sub" },
            L("以下实例的端口无效或冲突，将被重新分配：", "These instances have invalid or conflicting ports:")
          ),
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
                  h("th", null, L("当前", "Current")),
                  h("th", null, L("新端口", "New port"))
                )
              ),
              tbody
            )
          )
        ],
        footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), apply]
      });
    } catch (error) {
      toast(error.message, "error");
    }
  }

  /** Import an exported instance archive (zip / 7z) as a new instance. */
  function importArchive() {
    const file = h("input", { class: "input", placeholder: "C:\\backup\\server.zip" });
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          const value = file.value.trim().replace(/^"(.*)"$/, "$1");
          if (!value) {
            error.textContent = L("请填写压缩包路径", "Archive path is required");
            error.hidden = false;
            return;
          }
          try {
            const result = await withBusy(submit, () =>
              request("instance/import", { file: value }, 600000)
            );
            toast(
              result?.command
                ? L(`已导入 ${result.nickname}，启动命令已自动识别`, `Imported ${result.nickname}; start command detected`)
                : L(`已导入 ${result?.nickname ?? ""}，请手动填写启动命令`, `Imported ${result?.nickname ?? ""}; set the start command manually`),
              "success"
            );
            handle.close();
            refresh();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("导入", "Import")
    );
    const handle = openModal({
      title: L("导入实例", "Import instance"),
      body: [
        h(
          "p",
          { class: "page-sub" },
          L(
            "填写服务器上的实例压缩包（zip / 7z）路径，将解压为新的实例。",
            "Enter an instance archive (zip / 7z) path on the server to unpack as a new instance."
          )
        ),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("压缩包路径", "Archive path")), file),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
    });
    setTimeout(() => file.focus(), 40);
  }

  /** Mirror install, step by step like the TUI: core → version → build → name. */
  async function installFromMsl() {
    const loading = openModal({
      title: L("加载服务端列表", "Loading server list"),
      body: loadingBlock(L("正在获取镜像服务端列表…", "Fetching mirror servers…"))
    });
    let servers;
    try {
      servers = await request("msl/servers", {}, 60000);
    } catch (error) {
      loading.close();
      toast(error.message, "error");
      return;
    }
    loading.close();
    const options = [];
    for (const category of Object.keys(servers ?? {})) {
      for (const server of servers[category] ?? []) {
        options.push({ category, server, label: `${category} / ${server}` });
      }
    }
    if (!options.length) {
      toast(L("镜像服务未返回服务端列表", "The mirror returned no servers"), "error");
      return;
    }

    const select = h(
      "select",
      { class: "select" },
      options.map((item, index) => h("option", { value: String(index) }, item.label))
    );
    const error = h("p", { class: "form-error", hidden: true });
    const next = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          const choice = options[Number(select.value)];
          try {
            const info = await withBusy(next, () =>
              request("msl/versions", { server: choice.server }, 60000)
            );
            const versions = info?.versions ?? [];
            if (!versions.length) {
              error.textContent = L("没有可用版本", "No versions available");
              error.hidden = false;
              return;
            }
            handle.close();
            pickVersion(choice, versions);
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("下一步", "Next")
    );
    const handle = openModal({
      title: L("选择服务端核心", "Select a server core"),
      wide: true,
      body: [
        h(
          "p",
          { class: "page-sub" },
          L("选择服务端核心 → 版本 → 构建 → 实例名", "Server core → version → build → instance name")
        ),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("服务端核心", "Server core")), select),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), next]
    });
  }

  function pickVersion(choice, versions) {
    const select = h(
      "select",
      { class: "select" },
      versions.map((version) => h("option", { value: version }, version))
    );
    const error = h("p", { class: "form-error", hidden: true });
    const next = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          const version = select.value;
          let builds = [];
          try {
            builds = await withBusy(next, () =>
              request("msl/builds", { server: choice.server, version }, 60000)
            );
          } catch (err) {
            // Builds are optional; fall back to "latest".
          }
          handle.close();
          const list = Array.isArray(builds) ? builds : [];
          if (list.length > 1) pickBuild(choice, version, list);
          else askInstanceName(choice, version, list[0] ?? "latest");
        }
      },
      L("下一步", "Next")
    );
    const handle = openModal({
      title: L("选择版本 - {server}", "Select a version - {server}").replace("{server}", choice.server),
      body: [
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("版本", "Version")), select),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), next]
    });
  }

  function pickBuild(choice, version, builds) {
    const select = h(
      "select",
      { class: "select" },
      builds.map((build) => h("option", { value: build }, build))
    );
    const next = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: () => {
          const build = select.value;
          handle.close();
          askInstanceName(choice, version, build);
        }
      },
      L("下一步", "Next")
    );
    const handle = openModal({
      title: L("选择构建 - {server} {version}", "Select a build - {server} {version}")
        .replace("{server}", choice.server)
        .replace("{version}", version),
      body: h("label", { class: "field" }, h("span", { class: "field__label" }, L("构建", "Build")), select),
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), next]
    });
  }

  async function askInstanceName(choice, version, build) {
    const loading = openModal({
      title: L("获取下载地址", "Resolving download URL"),
      body: loadingBlock(L("正在向镜像服务获取下载地址…", "Asking the mirror for the download URL…"))
    });
    let url = "";
    try {
      const download = await request(
        "msl/url",
        { server: choice.server, version, build: build || "latest" },
        60000
      );
      url = typeof download === "string" ? download : download?.url;
    } catch (error) {
      loading.close();
      toast(error.message, "error");
      return;
    }
    loading.close();
    if (!url) {
      toast(L("镜像服务未返回下载地址", "The mirror returned no download URL"), "error");
      return;
    }
    openMcQuickInstall(choice, version, url);
  }

  /** MCS-style quick install form: name + download URL (+ optional start command). */
  function openMcQuickInstall(choice, version, url) {
    const defaultName = `${choice.server}-${version}`.replace(/[\\/:*?"<>|\s]+/g, "-");
    const name = h("input", { class: "input", value: defaultName });
    const link = h("input", { class: "input", value: url });
    const startCommand = h("input", {
      class: "input",
      placeholder: L("留空则在下载完成后自动识别", "Leave empty to detect after download")
    });
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          if (!name.value.trim() || !link.value.trim()) {
            error.textContent = L("实例名称与下载地址不能为空", "Instance name and download URL are required");
            error.hidden = false;
            return;
          }
          try {
            const task = await withBusy(submit, () =>
              request(
                "instance/asynchronous",
                {
                  taskName: "quick_install",
                  role: 10,
                  parameter: {
                    newInstanceName: name.value.trim(),
                    targetLink: link.value.trim(),
                    setupInfo: {
                      type: /bedrock|基岩/i.test(choice.category)
                        ? "minecraft/bedrock/bds"
                        : "minecraft/java",
                      startCommand: startCommand.value.trim(),
                      stopCommand: "stop"
                    }
                  }
                },
                60000
              )
            );
            handle.close();
            // Paper-family cores (paperclip) also need the official vanilla
            // server jar; fetch it in parallel so the first start won't stall.
            const prefetch = PAPERCLIP_SERVERS.has(choice.server)
              ? request(
                  "instance/prefetch_vanilla",
                  { instanceUuid: task.instanceUuid, server: choice.server, version },
                  900000
                ).catch((error) => ({ error: error.message }))
              : null;
            trackMcInstall(task, name.value.trim(), startCommand.value.trim(), {
              server: choice.server,
              version,
              prefetch
            });
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("下载并创建", "Download & create")
    );
    const handle = openModal({
      title: L("从镜像安装服务端", "Install from mirror"),
      wide: true,
      body: [
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("实例名称", "Instance name")), name),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("下载地址", "Download URL")), link),
        h(
          "label",
          { class: "field" },
          h("span", { class: "field__label" }, L("启动命令（可选）", "Start command (optional)")),
          startCommand
        ),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
    });
  }

  /** Persistent progress dialog for an MCS quick_install task. */
  function trackMcInstall(task, name, startCommand, options = {}) {
    const { prefetch = null, server = "", version = "" } = options;
    const taskId = task?.taskId;
    const instanceUuid = task?.instanceUuid;
    if (!taskId) {
      toast(L("创建安装任务失败", "Failed to start the install task"), "error");
      refresh();
      return;
    }
    const tide = createTide({ value: 0 });
    const caption = h("p", { class: "page-sub", style: { textAlign: "center", margin: 0 } }, name);
    const detail = h(
      "p",
      { class: "page-sub", style: { textAlign: "center", margin: 0 } },
      L("准备下载…", "Preparing download…")
    );
    let handle = null;
    let timer = null;
    let cancelled = false;
    const cancel = h(
      "button",
      {
        class: "btn btn--sm btn--danger",
        onclick: async () => {
          cancelled = true;
          clearInterval(timer);
          try {
            await request("instance/stop_asynchronous", {
              instanceUuid,
              parameter: { taskId }
            });
          } catch (error) {
            // the task may have finished already
          }
          toast(L("已取消安装", "Install cancelled"), "warn");
          handle?.close();
          refresh();
        }
      },
      L("取消安装", "Cancel install")
    );
    handle = openModal({
      title: L("正在下载并安装", "Downloading & installing"),
      body: h(
        "div",
        { style: { display: "grid", placeItems: "center", gap: "14px" } },
        tide.el,
        caption,
        detail
      ),
      footer: [
        h(
          "button",
          { class: "btn btn--sm", onclick: () => handle?.close() },
          L("后台运行", "Run in background")
        ),
        cancel
      ],
      onClose: () => {
        clearInterval(timer);
        tide.dispose?.();
      }
    });

    const poll = async () => {
      let result;
      try {
        result = await request(
          "instance/query_asynchronous",
          { taskName: "quick_install", parameter: { taskId } },
          15000
        );
      } catch (error) {
        return; // transient; retry on the next tick
      }
      if (!result) return;
      const taskDetail = result.detail ?? {};
      const progress = taskDetail.downloadProgress ?? {};
      const percent = Math.max(0, Math.min(100, Number(progress.percentage) || 0));
      const downloaded = Number(progress.downloadedBytes) || 0;
      const total = Number(progress.totalBytes) || 0;
      const speed = Number(progress.speed) || 0;
      tide.set(percent / 100);
      caption.textContent = `${name} · ${percent}%`;
      detail.textContent = `${fmtBytes(downloaded)} / ${fmtBytes(total)} · ${(speed / 1024 / 1024).toFixed(2)} MB/s`;
      if (result.status === 1) return;

      clearInterval(timer);
      if (cancelled) return;
      if (result.status === -1) {
        toast(
          L("安装失败，请查看实例终端输出", "Install failed; check the instance console"),
          "error",
          8000
        );
      } else if (POST_INSTALL_SERVERS.has(server)) {
        // Fabric/Forge/NeoForge ship launchers or installers that must run
        // before the server can start; keep the dialog open while they run.
        caption.textContent = `${name} · ${L("正在安装服务端", "Installing server")}`;
        detail.textContent = L(
          "正在下载运行库并执行安装器，首次可能需要几分钟…",
          "Downloading libraries and running the installer; this may take a few minutes…"
        );
        tide.set(1);
        let result;
        try {
          result = await request(
            "instance/post_install",
            {
              instanceUuid: taskDetail.instanceUuid ?? instanceUuid,
              server,
              version,
              keepStartCommand: Boolean(startCommand)
            },
            1800000
          );
        } catch (error) {
          result = { ok: false, error: error.message };
        }
        if (result?.error) {
          toast(`${L("服务端安装失败", "Server install failed")}: ${result.error}`, "error", 10000);
        } else if (result?.note) {
          toast(`${L("安装器提示", "Installer note")}: ${result.note}`, result.ok ? "warn" : "error", 10000);
        } else if (result?.command && !startCommand) {
          toast(`${L("启动命令已识别", "Start command detected")}: ${result.command}`, "success", 6000);
        }
        toast(L("实例已创建并完成安装", "Instance created and installed"), "success");
      } else {
        if (prefetch) {
          caption.textContent = `${name} · ${L("预下载官方服务端", "Fetching vanilla server")}`;
          detail.textContent = L(
            "Paper 系核心启动前还需要官方服务端 jar，正在一并下载…",
            "Paperclip also needs the vanilla server jar; downloading it now…"
          );
          tide.set(1);
          const prefetched = await prefetch;
          if (prefetched?.error) {
            toast(
              L(
                `官方服务端预下载失败：${prefetched.error}，首次启动时会自动下载`,
                `Vanilla prefetch failed: ${prefetched.error}; it will download on first start`
              ),
              "warn",
              8000
            );
          }
        }
        let detectedCommand = startCommand;
        if (!startCommand) {
          try {
            const detected = await request("instance/detect_start", {
              instanceUuid: taskDetail.instanceUuid ?? instanceUuid
            });
            detectedCommand = detected?.command ?? "";
            if (detected?.command) {
              toast(`${L("启动命令已识别", "Start command detected")}: ${detected.command}`, "success", 6000);
            }
          } catch (error) {
            // detection is best-effort
          }
        }
        try {
          const javaId = await ensureJavaBound(taskDetail.instanceUuid ?? instanceUuid, {
            startCommand: detectedCommand,
            java: {}
          });
          if (javaId) {
            toast(`${L("已自动绑定 Java 运行时", "Java runtime bound")}: ${javaId}`, "success", 6000);
          }
        } catch (error) {
          toast(error.message, "warn", 8000);
        }
        toast(L("实例已创建并完成安装", "Instance created and installed"), "success");
      }
      handle.close();
      refresh();
    };

    timer = setInterval(poll, 800);
    poll();
  }

  refresh();
  const timer = setInterval(() => {
    if (!disposed && !document.hidden) refresh();
  }, 4000);

  return {
    dispose() {
      disposed = true;
      clearInterval(timer);
      clearTimeout(refreshTimer);
    }
  };
}
