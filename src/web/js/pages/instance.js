import { request, on, uploadFile, openDownload, ensureJavaBound } from "../api.js";
import {
  h,
  L,
  statusPill,
  toast,
  openModal,
  confirmDialog,
  promptDialog,
  withBusy,
  loadingBlock,
  fmtBytes,
  fmtDate,
  stripAnsi
} from "../ui.js";
import {
  createLeafTabs,
  createInkSwitch,
  createStepper,
  createTide,
  createHoldButton,
  createCopyButton
} from "../components.js";

const TABS = [
  { key: "console", label: L("终端", "Console") },
  { key: "files", label: L("文件", "Files") },
  { key: "config", label: L("配置", "Config") },
  { key: "players", label: L("玩家", "Players") },
  { key: "schedules", label: L("计划任务", "Schedules") },
  { key: "backups", label: L("备份", "Backups") },
  { key: "mods", label: L("模组", "Mods") },
  { key: "java", label: L("Java", "Java") },
  { key: "frp", label: L("内网穿透", "FRP") },
  { key: "overview", label: L("概览", "Overview") },
  { key: "world", label: L("世界", "Worlds") },
  { key: "rcon", label: L("RCON", "RCON") }
];

export function renderInstance(ctx, instanceUuid, initialTab = "console") {
  const view = document.getElementById("view");
  view.innerHTML = "";

  const state = {
    uuid: instanceUuid,
    detail: null,
    tab: TABS.some((item) => item.key === initialTab) ? initialTab : "console",
    disposed: false,
    tabHandle: null,
    timer: null
  };

  const header = h("div", { class: "page-head page-enter" });
  const tabsBar = h("div", { style: { marginBottom: "16px" } });
  const content = h("div");
  view.append(header, tabsBar, content);
  const tabIndex = () => Math.max(0, TABS.findIndex((item) => item.key === state.tab));
  const leafTabs = createLeafTabs({
    tabs: TABS,
    active: tabIndex(),
    onChange: (tab) => {
      if (tab.key !== state.tab) switchTab(tab.key);
    }
  });
  tabsBar.append(leafTabs.el);

  function renderHeader() {
    const detail = state.detail;
    const config = detail?.config ?? {};
    const process = detail?.processInfo ?? {};
    header.innerHTML = "";
    header.append(
      h(
        "div",
        null,
        h(
          "div",
          { class: "toolbar", style: { marginBottom: "6px" } },
          h(
            "button",
            { class: "btn btn--sm btn--ghost", onclick: () => ctx.navigate("#/") },
            L("← 实例列表", "← Instances")
          ),
          detail ? statusPill(detail.status) : null,
          createCopyButton(instanceUuid, L("复制 ID", "Copy ID"))
        ),
        h("h2", { class: "page-title" }, config.nickname || instanceUuid.slice(0, 8)),
        h(
          "p",
          { class: "page-sub" },
          `${config.type || "-"} · ${L("端口", "Port")} ${config.basePort || "-"}` +
            (process.pid ? ` · PID ${process.pid}` : "") +
            (detail?.status === 3
              ? ` · CPU ${Math.round(process.cpu || 0)}% · ${L("内存", "Mem")} ${fmtBytes(process.memory || 0)}`
              : "")
        )
      ),
      h(
        "div",
        { class: "toolbar" },
        detail?.status === 3
          ? h("button", { class: "btn", onclick: () => act("stop") }, L("停止", "Stop"))
          : h("button", { class: "btn btn--primary", onclick: () => act("open") }, L("启动", "Start")),
        h("button", { class: "btn", onclick: () => act("restart") }, L("重启", "Restart")),
        h(
          "button",
          {
            class: "btn",
            onclick: async () => {
              if (
                await confirmDialog(
                  L("强制结束", "Kill"),
                  L("确定强制结束该实例？", "Kill this instance?"),
                  { hold: true, okText: L("按住强杀", "Hold to kill") }
                )
              ) {
                act("kill");
              }
            }
          },
          L("强杀", "Kill")
        ),
        h("button", { class: "btn", onclick: () => cloneInstance() }, L("克隆", "Clone")),
        h(
          "button",
          {
            class: "btn",
            onclick: async (event) => {
              try {
                const result = await withBusy(event.currentTarget, () =>
                  request("instance/export", { instanceUuid }, 600000)
                );
                const copy = createCopyButton(result.path, L("复制路径", "Copy path"));
                const handle = openModal({
                  title: L("导出完成", "Export finished"),
                  body: h(
                    "div",
                    null,
                    h("p", { class: "page-sub" }, `${result.name} · ${fmtBytes(result.size)}`),
                    h("p", null, result.path),
                    h("div", { class: "toolbar", style: { marginTop: "12px" } }, copy)
                  ),
                  footer: [
                    h("button", { class: "btn", onclick: () => handle.close() }, L("关闭", "Close"))
                  ]
                });
              } catch (error) {
                toast(error.message, "error");
              }
            }
          },
          L("导出", "Export")
        )
      )
    );
  }

  async function cloneInstance() {
    const nickname = await promptDialog({
      title: L("克隆实例", "Clone instance"),
      label: L("新实例名称", "New instance name"),
      value: `${state.detail?.config?.nickname ?? "clone"}-copy`
    });
    if (!nickname) return;
    try {
      const result = await request("instance/clone", { instanceUuid, nickname: nickname.trim() }, 300000);
      toast(L("实例已克隆", "Instance cloned"), "success");
      ctx.navigate(`#/i/${result.instanceUuid}/overview`);
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function act(action) {
    try {
      if (action === "open") {
        const config = state.detail?.config ?? {};
        if (!config.java?.id && config.startCommand?.includes("{mcsm_java}")) {
          toast(L("正在检查 Java 运行时…", "Checking Java runtime…"), "info");
        }
        await ensureJavaBound(instanceUuid, config);
      }
      await request(`instance/${action}`, { instanceUuids: [instanceUuid] });
      toast(`${L("已发送", "Sent")} ${action}`, "success");
    } catch (error) {
      toast(error.message, "error");
    }
    await loadDetail();
    // Keep the existing console subscription; remounting here would drop the
    // first output lines emitted right after the process starts.
  }

  async function loadDetail() {
    try {
      const detail = await request("instance/detail", { instanceUuid });
      if (state.disposed) return;
      state.detail = detail;
      renderHeader();
    } catch (error) {
      if (state.disposed) return;
      toast(error.message, "error");
    }
  }

  function switchTab(key, force = false) {
    if (!force && state.tab === key) return;
    state.tab = key;
    state.tabHandle?.dispose?.();
    state.tabHandle = null;
    leafTabs.select(tabIndex());
    content.innerHTML = "";
    ctx.navigate(`#/i/${instanceUuid}/${key}`, { replace: true });
    if (key === "overview") state.tabHandle = mountOverview(content, state);
    if (key === "console") state.tabHandle = mountConsole(content, state);
    if (key === "files") state.tabHandle = mountFiles(content, state);
    if (key === "config") state.tabHandle = mountConfig(content, state);
    if (key === "players") state.tabHandle = mountPlayers(content, state);
    if (key === "schedules") state.tabHandle = mountSchedules(content, state);
    if (key === "backups") state.tabHandle = mountBackups(content, state);
    if (key === "mods") state.tabHandle = mountMods(content, state);
    if (key === "world") state.tabHandle = mountWorld(content, state);
    if (key === "rcon") state.tabHandle = mountRcon(content, state);
    if (key === "java") state.tabHandle = mountJava(content, state);
    if (key === "frp") state.tabHandle = mountFrp(content, state);
  }

  content.append(loadingBlock());
  loadDetail().then(() => {
    if (!state.disposed) switchTab(state.tab, true);
  });
  state.timer = setInterval(() => {
    if (!state.disposed && !document.hidden) loadDetail();
  }, 5000);

  return {
    dispose() {
      state.disposed = true;
      clearInterval(state.timer);
      state.tabHandle?.dispose?.();
      leafTabs.dispose();
    }
  };
}

/* ------------------------------------------------------------------ console */

function mountConsole(root, state) {
  const output = h("div", { class: "console__out" });
  const input = h("input", {
    placeholder: L("输入命令后回车（如 say hello）", "Type a command and press Enter")
  });
  const sendBtn = h("button", { class: "btn btn--primary btn--sm" }, L("发送", "Send"));
  const box = h(
    "div",
    { class: "console" },
    output,
    h("div", { class: "console__input" }, input, sendBtn)
  );
  root.append(box);

  const MAX_LINES = 2500;
  const lines = [];

  function append(text) {
    const clean = stripAnsi(text).replace(/\r\n/g, "\n");
    if (!clean) return;
    for (const raw of clean.split("\n")) {
      if (raw === "" && lines.length && lines[lines.length - 1] === "") continue;
      const cls = /\b(error|exception|fatal|severe)\b/i.test(raw)
        ? "line--error"
        : /\bwarn(ing)?\b/i.test(raw)
        ? "line--warn"
        : "";
      lines.push({ text: raw, cls });
    }
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
    const stick = output.scrollTop + output.clientHeight >= output.scrollHeight - 40;
    output.innerHTML = "";
    const fragment = document.createDocumentFragment();
    for (const line of lines) {
      const el = h("div", { class: line.cls }, line.text || " ");
      fragment.append(el);
    }
    output.append(fragment);
    if (stick) output.scrollTop = output.scrollHeight;
  }

  const offStdout = on("instance/stdout", (data) => {
    if (data?.instanceUuid !== state.uuid) return;
    append(data.text);
  });
  const offStopped = on("instance/stopped", (data) => {
    if (data?.instanceUuid !== state.uuid) return;
    append(`\n[${L("实例已停止", "Instance stopped")}]\n`);
    toast(L("实例已停止", "Instance stopped"), "warn");
  });
  const offOpened = on("instance/opened", (data) => {
    if (data?.instanceUuid !== state.uuid) return;
    append(`\n[${L("实例已启动", "Instance started")}]\n`);
    toast(L("实例已启动", "Instance started"), "success");
  });
  const offFailure = on("instance/failure", (data) => {
    if (data?.instanceUuid !== state.uuid) return;
    append(`\n[${L("实例启动失败", "Instance failed to start")}]\n`);
    toast(L("实例启动失败", "Instance failed to start"), "error");
  });

  request("instance/outputlog", { instanceUuid: state.uuid })
    .then((text) => append(String(text ?? "")))
    .catch(() => append(L("[暂无历史输出]\n", "[No output history]\n")));
  request("instance/forward", { instanceUuid: state.uuid, forward: true }).catch((error) =>
    toast(error.message, "error")
  );

  const send = async () => {
    const command = input.value.trim();
    if (!command) return;
    input.value = "";
    try {
      await request("instance/command", { instanceUuid: state.uuid, command });
    } catch (error) {
      toast(error.message, "error");
    }
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") send();
  });
  sendBtn.addEventListener("click", send);
  setTimeout(() => input.focus(), 60);
  output.scrollTop = output.scrollHeight;

  return {
    dispose() {
      offStdout();
      offStopped();
      offOpened();
      offFailure();
      request("instance/forward", { instanceUuid: state.uuid, forward: false }).catch(() => undefined);
    }
  };
}

/* -------------------------------------------------------------------- files */

function joinPath(dir, name) {
  return dir ? `${dir}/${name}` : name;
}

function mountFiles(root, state) {
  let path = "";
  let entries = [];
  let search = "";
  let page = 0;
  let total = 0;
  let lastPath = "";
  let searchTimer = null;
  let disposed = false;
  const PAGE_SIZE = 100;

  const crumbs = h("div", { class: "crumbs" });
  const tableWrap = h("div", { class: "table-wrap" });
  const pager = h("div", { class: "toolbar", style: { marginTop: "10px" } });
  const uploadInput = h("input", { type: "file", multiple: true, hidden: true });
  const toolbar = h(
    "div",
    { class: "toolbar", style: { marginBottom: "12px" } },
    h("button", { class: "btn btn--sm btn--primary", onclick: () => uploadInput.click() }, L("上传", "Upload")),
    h("button", { class: "btn btn--sm", onclick: () => newEntry(false) }, L("新建文件", "New file")),
    h("button", { class: "btn btn--sm", onclick: () => newEntry(true) }, L("新建文件夹", "New folder")),
    h("button", { class: "btn btn--sm", onclick: () => downloadFromUrl() }, L("从 URL 下载", "From URL")),
    h("button", { class: "btn btn--sm", onclick: () => load() }, L("刷新", "Refresh")),
    h("input", {
      class: "input",
      placeholder: L("按名称搜索", "Search by name"),
      oninput: (event) => {
        search = event.target.value.trim();
        page = 0;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => load(), 250);
      }
    }),
    uploadInput
  );
  root.append(toolbar, crumbs, tableWrap, pager);

  uploadInput.addEventListener("change", async () => {
    const files = Array.from(uploadInput.files ?? []);
    uploadInput.value = "";
    if (!files.length) return;

    // Tide Progress from UI Moments shows the transfer level.
    const tide = createTide({ value: 0 });
    const caption = h("p", { class: "page-sub", style: { textAlign: "center" } }, "");
    const handle = openModal({
      title: L("上传文件", "Upload"),
      body: h(
        "div",
        { style: { display: "grid", placeItems: "center", gap: "14px" } },
        tide.el,
        caption
      ),
      footer: [
        h("button", { class: "btn", onclick: () => handle.close() }, L("关闭", "Close"))
      ],
      onClose: () => tide.dispose()
    });
    for (const file of files) {
      caption.textContent = `${file.name} · ${fmtBytes(file.size)}`;
      tide.set(0);
      try {
        await uploadFile(state.uuid, path || ".", file, (percent) => tide.set(percent / 100));
        toast(`${file.name} ${L("上传完成", "uploaded")}`, "success");
      } catch (error) {
        toast(`${file.name}: ${error.message}`, "error");
      }
    }
    handle.close();
    load();
  });

  function renderCrumbs() {
    crumbs.innerHTML = "";
    crumbs.append(
      h(
        "button",
        {
          onclick: () => {
            path = "";
            load();
          }
        },
        L("根目录", "Root")
      )
    );
    const parts = path ? path.split("/").filter(Boolean) : [];
    let accumulated = "";
    parts.forEach((part) => {
      accumulated = joinPath(accumulated, part);
      const target = accumulated;
      crumbs.append(
        h("span", null, " / "),
        h(
          "button",
          {
            onclick: () => {
              path = target;
              load();
            }
          },
          part
        )
      );
    });
  }

  function render() {
    renderCrumbs();
    const visible = entries;
    const tbody = h("tbody");
    for (const entry of visible) {
      const isDir = entry.type === 0;
      const rel = joinPath(path, entry.name);
      tbody.append(
        h(
          "tr",
          {
            ondblclick: () => (isDir ? ((path = rel), load()) : editFile(rel, entry.name))
          },
          h(
            "td",
            { class: "col-name" },
            h("span", { style: { opacity: 0.7, marginRight: "7px" } }, isDir ? "▸" : "·"),
            h("span", null, entry.name)
          ),
          h("td", { class: "col-size" }, isDir ? "-" : fmtBytes(entry.size)),
          h("td", { class: "col-time" }, fmtDate(entry.time)),
          h(
            "td",
            { class: "col-actions" },
            isDir
              ? h(
                  "button",
                  {
                    class: "btn btn--sm",
                    onclick: () => {
                      path = rel;
                      load();
                    }
                  },
                  L("打开", "Open")
                )
              : h(
                  "button",
                  { class: "btn btn--sm", onclick: () => editFile(rel, entry.name) },
                  L("编辑", "Edit")
                ),
            isDir
              ? null
              : h(
                  "button",
                  {
                    class: "btn btn--sm",
                    style: { marginLeft: "6px" },
                    onclick: () => openDownload(state.uuid, rel, (error) => error && toast(error.message, "error"))
                  },
                  L("下载", "Download")
                ),
            /\.zip$/i.test(entry.name) && !isDir
              ? h(
                  "button",
                  {
                    class: "btn btn--sm",
                    style: { marginLeft: "6px" },
                    onclick: () => unzip(rel, entry.name)
                  },
                  L("解压", "Unzip")
                )
              : null,
            h(
              "button",
              {
                class: "btn btn--sm",
                style: { marginLeft: "6px" },
                onclick: () => compressEntry(rel, entry.name, isDir)
              },
              L("压缩", "Zip")
            ),
            h(
              "button",
              {
                class: "btn btn--sm",
                style: { marginLeft: "6px" },
                onclick: () => renameEntry(rel, entry.name)
              },
              L("重命名", "Rename")
            ),
            h(
              "button",
              {
                class: "btn btn--sm btn--danger",
                style: { marginLeft: "6px" },
                onclick: () => removeEntry(rel, entry.name)
              },
              L("删除", "Delete")
            )
          )
        )
      );
    }
    if (!visible.length) {
      tbody.append(
        h("tr", null, h("td", { colspan: "4" }, h("div", { class: "empty" }, L("目录为空", "Directory is empty"))))
      );
    }
    tableWrap.innerHTML = "";
    tableWrap.append(
      h(
        "table",
        { class: "table" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", null, L("名称", "Name")),
            h("th", { class: "col-size" }, L("大小", "Size")),
            h("th", { class: "col-time" }, L("修改时间", "Modified")),
            h("th", { class: "col-actions" }, L("操作", "Actions"))
          )
        ),
        tbody
      )
    );
    renderPager();
  }

  function renderPager() {
    pager.innerHTML = "";
    const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    pager.append(
      h(
        "button",
        {
          class: "btn btn--sm",
          disabled: page <= 0,
          onclick: () => {
            if (page <= 0) return;
            page -= 1;
            load();
          }
        },
        L("上一页", "Prev")
      ),
      h(
        "span",
        { class: "page-sub", style: { margin: 0 } },
        L(
          `第 ${page + 1} / ${maxPage} 页 · 共 ${total} 项`,
          `Page ${page + 1} / ${maxPage} · ${total} item(s)`
        )
      ),
      h(
        "button",
        {
          class: "btn btn--sm",
          disabled: page >= maxPage - 1,
          onclick: () => {
            if (page >= maxPage - 1) return;
            page += 1;
            load();
          }
        },
        L("下一页", "Next")
      )
    );
  }

  async function load() {
    if (path !== lastPath) {
      lastPath = path;
      page = 0;
    }
    try {
      const result = await request("file/list", {
        instanceUuid: state.uuid,
        target: path || ".",
        page,
        pageSize: PAGE_SIZE,
        fileName: search
      });
      if (disposed) return;
      entries = result?.items ?? [];
      total = Number(result?.total) || 0;
      const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
      if (page > 0 && page >= maxPage) {
        page = maxPage - 1;
        return load();
      }
      render();
    } catch (error) {
      if (disposed) return;
      toast(error.message, "error");
      render();
    }
  }

  async function editFile(rel, name) {
    try {
      const text = await request("file/edit", { instanceUuid: state.uuid, target: rel });
      const area = h("textarea", { class: "textarea", style: { minHeight: "46vh" } });
      area.value = String(text ?? "");
      const save = h(
        "button",
        {
          class: "btn btn--primary",
          onclick: async () => {
            try {
              await withBusy(save, () =>
                request("file/edit", { instanceUuid: state.uuid, target: rel, text: area.value })
              );
              toast(L("已保存", "Saved"), "success");
              handle.close();
            } catch (error) {
              toast(error.message, "error");
            }
          }
        },
        L("保存", "Save")
      );
      const handle = openModal({
        title: name,
        wide: true,
        body: area,
        footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("关闭", "Close")), save]
      });
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function unzip(rel) {
    const target = await promptDialog({
      title: L("解压", "Unzip"),
      label: L("解压到目录（相对实例根目录）", "Extract into (relative to instance root)"),
      value: path || "."
    });
    if (target == null) return;
    try {
      toast(L("正在解压…", "Extracting…"), "info");
      await request(
        "file/compress",
        { instanceUuid: state.uuid, source: rel, targets: target || ".", type: 2, code: "utf-8" },
        120000
      );
      toast(L("解压完成", "Extracted"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function downloadFromUrl() {
    const url = h("input", { class: "input", placeholder: "https://.../file.zip" });
    const fileName = h("input", { class: "input", placeholder: "file.zip" });
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          try {
            await request("file/download_from_url", {
              instanceUuid: state.uuid,
              url: url.value.trim(),
              fileName: joinPath(path, fileName.value.trim())
            });
            toast(L("已开始后台下载", "Download started"), "success");
            handle.close();
            setTimeout(load, 2500);
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("下载", "Download")
    );
    const handle = openModal({
      title: L("从 URL 下载", "Download from URL"),
      body: [
        h("label", { class: "field" }, h("span", { class: "field__label" }, "URL"), url),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("保存文件名", "File name")), fileName),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
    });
  }

  async function compressEntry(rel, name, isDir) {
    const zipName = await promptDialog({
      title: L("压缩", "Compress"),
      label: L("压缩包名称（相对当前目录）", "Archive name (relative to current dir)"),
      value: `${name}.zip`
    });
    if (!zipName) return;
    const pending = toast(L("正在压缩…", "Compressing…"), "info", 60000);
    try {
      await request(
        "file/compress",
        {
          instanceUuid: state.uuid,
          source: joinPath(path, zipName),
          targets: [rel],
          type: 1,
          code: "utf-8"
        },
        300000
      );
      toast(L("压缩完成", "Compressed"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    } finally {
      pending.close();
    }
  }

  function newEntry(isDir) {
    promptDialog({
      title: isDir ? L("新建文件夹", "New folder") : L("新建文件", "New file"),
      label: L("名称", "Name"),
      value: ""
    }).then(async (name) => {
      if (!name) return;
      try {
        await request(isDir ? "file/mkdir" : "file/touch", {
          instanceUuid: state.uuid,
          target: joinPath(path, name)
        });
        load();
      } catch (error) {
        toast(error.message, "error");
      }
    });
  }

  function renameEntry(rel, name) {
    promptDialog({ title: L("重命名", "Rename"), label: L("新名称", "New name"), value: name }).then(
      async (next) => {
        if (!next || next === name) return;
        try {
          await request("file/move", {
            instanceUuid: state.uuid,
            targets: [[rel, joinPath(path, next)]]
          });
          load();
        } catch (error) {
          toast(error.message, "error");
        }
      }
    );
  }

  function removeEntry(rel, name) {
    confirmDialog(
      L("删除", "Delete"),
      L(`确定删除 “${name}” 吗？目录会递归删除。`, `Delete “${name}”? Directories are removed recursively.`),
      { hold: true, okText: L("按住删除", "Hold to delete") }
    ).then(async (ok) => {
      if (!ok) return;
      try {
        await request("file/delete", { instanceUuid: state.uuid, targets: [rel] });
        toast(L("已删除", "Deleted"), "success");
        load();
      } catch (error) {
        toast(error.message, "error");
      }
    });
  }

  load();
  return {
    dispose() {
      disposed = true;
    }
  };
}

/* ----------------------------------------------------------------- overview */

function mountOverview(root, state) {
  let disposed = false;
  const wrap = h("div");
  root.append(wrap);

  async function render() {
    try {
      const detail = await request("instance/detail", { instanceUuid: state.uuid });
      if (disposed) return;
      state.detail = detail;
      const config = detail.config ?? {};
      const process = detail.processInfo ?? {};
      const rows = [
        [L("状态", "Status"), statusPill(detail.status)],
        [L("类型", "Type"), config.type || "-"],
        [L("端口", "Port"), String(config.basePort || "-")],
        ["PID", process.pid ? String(process.pid) : "-"],
        ["CPU", `${Math.round(process.cpu || 0)}%`],
        [L("内存", "Memory"), fmtBytes(process.memory || 0)],
        [L("工作目录", "Working dir"), config.cwd || "-"],
        [L("启动次数", "Starts"), String(detail.started ?? 0)],
        [L("自动重启", "Auto restarts"), String(detail.autoRestarted ?? 0)],
        [
          "RCON",
          config.enableRcon ? `${config.rconIp || "127.0.0.1"}:${config.rconPort}` : L("未启用", "Off")
        ],
        ["Java", config.java?.id || L("未绑定", "Not bound")]
      ];
      wrap.innerHTML = "";
      wrap.append(
        h(
          "div",
          { class: "card" },
          h(
            "dl",
            { class: "kv" },
            rows.map(([key, value]) => [h("dt", null, key), h("dd", null, value)])
          )
        )
      );
    } catch (error) {
      // transient socket hiccups are retried by the timer
    }
  }

  render();
  const timer = setInterval(() => {
    if (!disposed && !document.hidden) render();
  }, 4000);
  return {
    dispose() {
      disposed = true;
      clearInterval(timer);
    }
  };
}

/* ------------------------------------------------------------------ players */

function mountPlayers(root, state) {
  let disposed = false;
  const wrap = h("div");
  const toolbar = h(
    "div",
    { class: "toolbar", style: { marginBottom: "12px" } },
    h("button", { class: "btn btn--sm btn--primary", onclick: () => addPlayer("whitelist") }, L("添加白名单", "Add whitelist")),
    h("button", { class: "btn btn--sm", onclick: () => addPlayer("op") }, L("添加 OP", "Add OP")),
    h("button", { class: "btn btn--sm", onclick: () => load() }, L("刷新", "Refresh"))
  );
  root.append(toolbar, wrap);

  const running = () => state.detail?.status === 3;

  async function readJson(file) {
    try {
      const text = await request("file/edit", { instanceUuid: state.uuid, target: file });
      const data = JSON.parse(String(text ?? "[]"));
      return Array.isArray(data) ? data : [];
    } catch (error) {
      return [];
    }
  }

  async function writeJson(file, list) {
    await request("file/edit", {
      instanceUuid: state.uuid,
      target: file,
      text: JSON.stringify(list, null, 2)
    });
  }

  async function send(command) {
    try {
      await request("instance/command", { instanceUuid: state.uuid, command });
      toast(L("指令已发送", "Command sent"), "success");
      setTimeout(load, 600);
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function removePlayer(name) {
    if (running()) {
      await send(`whitelist remove ${name}`);
      return;
    }
    try {
      for (const file of ["whitelist.json", "ops.json"]) {
        const list = await readJson(file);
        const next = list.filter(
          (item) => String(item.name ?? "").toLowerCase() !== String(name).toLowerCase()
        );
        await writeJson(file, next);
      }
      toast(L("已移除", "Removed"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function toggleOp(player) {
    const isOp = Boolean(player.op);
    if (running()) {
      await send(`${isOp ? "deop" : "op"} ${player.name}`);
      return;
    }
    try {
      const ops = await readJson("ops.json");
      if (isOp) {
        await writeJson(
          "ops.json",
          ops.filter((item) => String(item.name ?? "").toLowerCase() !== player.name.toLowerCase())
        );
      } else {
        ops.push({ uuid: player.uuid, name: player.name, level: 4, bypassesPlayerLimit: false });
        await writeJson("ops.json", ops);
      }
      toast(L("已更新", "Updated"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function load() {
    try {
      const [whitelist, ops, banned] = await Promise.all([
        readJson("whitelist.json"),
        readJson("ops.json"),
        readJson("banned-players.json")
      ]);
      if (disposed) return;
      const map = new Map();
      for (const item of whitelist) {
        const name = String(item.name ?? "-");
        map.set(name.toLowerCase(), {
          name,
          uuid: String(item.uuid ?? "-"),
          whitelisted: true,
          op: false,
          banned: false
        });
      }
      for (const item of ops) {
        const name = String(item.name ?? "-");
        const key = name.toLowerCase();
        const existing = map.get(key);
        if (existing) existing.op = true;
        else map.set(key, { name, uuid: String(item.uuid ?? "-"), whitelisted: false, op: true, banned: false });
      }
      for (const item of banned) {
        const name = String(item.name ?? "-");
        const key = name.toLowerCase();
        const existing = map.get(key);
        if (existing) existing.banned = true;
        else map.set(key, { name, uuid: String(item.uuid ?? "-"), whitelisted: false, op: false, banned: true });
      }
      render(Array.from(map.values()));
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    }
  }

  function render(players) {
    wrap.innerHTML = "";
    if (!players.length) {
      wrap.append(h("div", { class: "empty" }, L("白名单与 OP 列表为空", "Whitelist and OP list are empty")));
      return;
    }
    const tbody = h("tbody");
    for (const player of players) {
      tbody.append(
        h(
          "tr",
          null,
          h("td", null, player.name),
          h("td", { class: "col-size" }, player.uuid),
          h(
            "td",
            null,
            [player.whitelisted ? L("白名单", "Whitelist") : "", player.op ? "OP" : "", player.banned ? L("已封禁", "Banned") : ""]
              .filter(Boolean)
              .join(" · ") || "-"
          ),
          h(
            "td",
            { class: "col-actions" },
            h(
              "button",
              {
                class: "btn btn--sm",
                onclick: () =>
                  player.whitelisted
                    ? removePlayer(player.name)
                    : send(`whitelist add ${player.name}`)
              },
              player.whitelisted ? L("移出白名单", "Unwhitelist") : L("加白名单", "Whitelist")
            ),
            h(
              "button",
              {
                class: "btn btn--sm",
                style: { marginLeft: "6px" },
                onclick: () => toggleOp(player)
              },
              player.op ? L("取消 OP", "Deop") : L("设为 OP", "Op")
            ),
            h(
              "button",
              {
                class: "btn btn--sm",
                style: { marginLeft: "6px" },
                onclick: () => send(`kick ${player.name}`)
              },
              L("踢出", "Kick")
            ),
            player.banned
              ? h(
                  "button",
                  {
                    class: "btn btn--sm",
                    style: { marginLeft: "6px" },
                    onclick: async () => {
                      if (running()) {
                        await send(`pardon ${player.name}`);
                        return;
                      }
                      try {
                        const list = await readJson("banned-players.json");
                        await writeJson(
                          "banned-players.json",
                          list.filter(
                            (item) => String(item.name ?? "").toLowerCase() !== player.name.toLowerCase()
                          )
                        );
                        toast(L("已解封", "Unbanned"), "success");
                        load();
                      } catch (error) {
                        toast(error.message, "error");
                      }
                    }
                  },
                  L("解封", "Unban")
                )
              : null,
            h(
              "button",
              {
                class: "btn btn--sm btn--danger",
                style: { marginLeft: "6px" },
                onclick: async () => {
                  if (await confirmDialog(L("封禁", "Ban"), `${player.name}?`, { hold: true, okText: L("按住封禁", "Hold to ban") })) {
                    send(`ban ${player.name}`);
                  }
                }
              },
              L("封禁", "Ban")
            )
          )
        )
      );
    }
    wrap.append(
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
              h("th", null, L("玩家", "Player")),
              h("th", null, "UUID"),
              h("th", null, L("状态", "Roles")),
              h("th", { class: "col-actions" }, "")
            )
          ),
          tbody
        )
      ),
      h(
        "p",
        { class: "page-sub", style: { marginTop: "10px" } },
        running()
          ? L("服务器运行中：操作通过控制台指令完成。", "Server is running: actions use console commands.")
          : L("服务器已停止：移除/OP 操作会直接改写 whitelist.json / ops.json。", "Server stopped: removals edit whitelist.json / ops.json directly.")
      )
    );
  }

  function addPlayer(kind) {
    const name = h("input", { class: "input", placeholder: "Steve" });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          const value = name.value.trim();
          if (!value) return;
          handle.close();
          if (kind === "whitelist") await send(`whitelist add ${value}`);
          else await send(`op ${value}`);
        }
      },
      L("添加", "Add")
    );
    const handle = openModal({
      title: kind === "whitelist" ? L("添加白名单", "Add whitelist") : L("添加 OP", "Add OP"),
      body: h("label", { class: "field" }, h("span", { class: "field__label" }, L("玩家名", "Player name")), name),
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

/* --------------------------------------------------------------------- mods */

function mountMods(root, state) {
  let disposed = false;
  let mods = [];
  const wrap = h("div");
  const toolbar = h(
    "div",
    { class: "toolbar", style: { marginBottom: "12px" } },
    h("button", { class: "btn btn--sm btn--primary", onclick: () => openMarket() }, L("模组市场", "Marketplace")),
    h("button", { class: "btn btn--sm", onclick: () => installFromUrl() }, L("从 URL 安装", "Install from URL")),
    h("button", { class: "btn btn--sm", onclick: () => load() }, L("刷新", "Refresh"))
  );
  root.append(toolbar, wrap);

  async function load() {
    try {
      const result = await request("instance/mods/list", {
        instanceUuid: state.uuid,
        page: 1,
        pageSize: 50
      });
      mods = result?.mods ?? [];
      if (!disposed) render();
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    }
  }

  function render() {
    wrap.innerHTML = "";
    if (!mods.length) {
      wrap.append(h("div", { class: "empty" }, L("mods / plugins 目录为空", "mods/ and plugins/ are empty")));
      return;
    }
    const tbody = h("tbody");
    for (const mod of mods) {
      tbody.append(
        h(
          "tr",
          null,
          h("td", null, mod.file),
          h("td", null, mod.name || "-"),
          h("td", null, mod.version || "-"),
          h("td", null, mod.type || "-"),
          h("td", null, mod.folder || "-"),
          h("td", null, mod.enabled ? L("启用", "Enabled") : L("禁用", "Disabled")),
          h(
            "td",
            { class: "col-actions" },
            h(
              "button",
              {
                class: "btn btn--sm",
                onclick: async () => {
                  try {
                    const rel = `${mod.folder || "mods"}/${mod.file}`;
                    const next = mod.file.endsWith(".disabled")
                      ? rel.slice(0, -".disabled".length)
                      : `${rel}.disabled`;
                    await request("file/move", {
                      instanceUuid: state.uuid,
                      targets: [[rel, next]]
                    });
                    load();
                  } catch (error) {
                    toast(error.message, "error");
                  }
                }
              },
              mod.enabled ? L("禁用", "Disable") : L("启用", "Enable")
            ),
            h(
              "button",
              {
                class: "btn btn--sm btn--danger",
                style: { marginLeft: "6px" },
                onclick: async () => {
                  if (!(await confirmDialog(L("删除模组", "Delete mod"), `${mod.folder}/${mod.file}`, { hold: true, okText: L("按住删除", "Hold to delete") }))) return;
                  try {
                    await request("file/delete", {
                      instanceUuid: state.uuid,
                      targets: [`${mod.folder || "mods"}/${mod.file}`]
                    });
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
    wrap.append(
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
              h("th", null, L("文件", "File")),
              h("th", null, L("名称", "Name")),
              h("th", null, L("版本", "Version")),
              h("th", null, L("类型", "Type")),
              h("th", null, L("目录", "Folder")),
              h("th", null, L("状态", "State")),
              h("th", { class: "col-actions" }, "")
            )
          ),
          tbody
        )
      )
    );
  }

  function installFromUrl() {
    const url = h("input", { class: "input", placeholder: "https://.../mod.jar" });
    const fileName = h("input", { class: "input", placeholder: "example-mod.jar" });
    const type = h(
      "select",
      { class: "select" },
      h("option", { value: "mod" }, L("模组 mod", "Mod")),
      h("option", { value: "plugin" }, L("插件 plugin", "Plugin"))
    );
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          try {
            await request("instance/mods/install", {
              instanceUuid: state.uuid,
              url: url.value.trim(),
              fileName: fileName.value.trim(),
              type: type.value
            });
            toast(L("已开始安装", "Install started"), "success");
            handle.close();
            setTimeout(load, 2500);
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("安装", "Install")
    );
    const handle = openModal({
      title: L("从 URL 安装", "Install from URL"),
      body: [
        h("label", { class: "field" }, h("span", { class: "field__label" }, "URL"), url),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("文件名", "File name")), fileName),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("类型", "Type")), type),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
    });
  }

  function openMarket() {
    const source = h(
      "select",
      { class: "select" },
      h("option", { value: "modrinth" }, "Modrinth"),
      h("option", { value: "curseforge" }, "CurseForge"),
      h("option", { value: "spigot" }, "SpigotMC")
    );
    const type = h(
      "select",
      { class: "select" },
      h("option", { value: "mod" }, L("模组 mod", "Mod")),
      h("option", { value: "plugin" }, L("插件 plugin", "Plugin"))
    );
    const query = h("input", { class: "input", placeholder: L("搜索名称或关键字", "Search by name or keyword") });
    const results = h("div", { style: { marginTop: "12px", maxHeight: "48vh", overflow: "auto" } });

    source.addEventListener("change", () => {
      type.disabled = source.value === "spigot";
      if (source.value === "spigot") type.value = "plugin";
    });

    const searchBtn = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          results.innerHTML = "";
          results.append(loadingBlock());
          try {
            const hits = await withBusy(searchBtn, () =>
              request(
                "mods/market/search",
                { source: source.value, type: type.value, query: query.value.trim() },
                60000
              )
            );
            paintResults(hits ?? []);
          } catch (error) {
            results.innerHTML = "";
            results.append(h("p", { class: "form-error" }, error.message));
          }
        }
      },
      L("搜索", "Search")
    );

    async function showFiles(hit) {
      results.innerHTML = "";
      results.append(loadingBlock());
      try {
        const files = await request(
          "mods/market/files",
          { source: source.value, id: hit.id, name: hit.name },
          60000
        );
        paintFiles(hit, files ?? []);
      } catch (error) {
        results.innerHTML = "";
        results.append(h("p", { class: "form-error" }, error.message));
      }
    }

    function paintResults(hits) {
      state.marketHits = hits;
      results.innerHTML = "";
      if (!hits.length) {
        results.append(h("div", { class: "empty" }, L("没有搜索结果", "No results")));
        return;
      }
      for (const hit of hits) {
        results.append(
          h(
            "div",
            { class: "card", style: { marginBottom: "10px" } },
            h(
              "div",
              { class: "card__top" },
              h(
                "div",
                null,
                h("h3", { class: "card__name" }, hit.name),
                h("p", { class: "page-sub", style: { margin: "4px 0 0" } }, hit.description || "-")
              ),
              h("span", { class: "stat" }, `↓ ${hit.downloads ?? 0}`)
            ),
            h(
              "div",
              { class: "toolbar", style: { marginTop: "10px" } },
              hit.external
                ? h(
                    "a",
                    { class: "btn btn--sm", href: hit.externalUrl, target: "_blank", rel: "noreferrer" },
                    L("外部页面", "External page")
                  )
                : h(
                    "button",
                    { class: "btn btn--sm btn--primary", onclick: () => showFiles(hit) },
                    L("选择版本", "Choose version")
                  )
            )
          )
        );
      }
    }

    function paintFiles(hit, files) {
      results.innerHTML = "";
      results.append(
        h(
          "div",
          { class: "toolbar", style: { marginBottom: "10px" } },
          h(
            "button",
            { class: "btn btn--sm", onclick: () => paintResults(state.marketHits ?? []) },
            L("← 返回结果", "← Back")
          ),
          h("span", { class: "page-sub", style: { margin: 0 } }, hit.name)
        )
      );
      if (!files.length) {
        results.append(h("div", { class: "empty" }, L("没有可下载文件", "No downloadable files")));
        return;
      }
      for (const file of files) {
        results.append(
          h(
            "div",
            { class: "card", style: { marginBottom: "8px" } },
            h(
              "div",
              { class: "card__top" },
              h(
                "div",
                null,
                h("b", null, file.versionName || file.name),
                h(
                  "p",
                  { class: "page-sub", style: { margin: "4px 0 0" } },
                  [file.name, ...(file.gameVersions ?? []).slice(0, 6), ...(file.loaders ?? [])]
                    .filter(Boolean)
                    .join(" · ")
                )
              ),
              h(
                "button",
                {
                  class: "btn btn--sm btn--primary",
                  onclick: async (event) => {
                    const installType = source.value === "spigot" ? "plugin" : type.value;
                    try {
                      await withBusy(event.currentTarget, () =>
                        request("instance/mods/install", {
                          instanceUuid: state.uuid,
                          url: file.url,
                          fileName: file.name,
                          type: installType
                        })
                      );
                      toast(`${file.name} ${L("开始安装", "install started")}`, "success");
                      handle.close();
                      setTimeout(load, 2500);
                    } catch (error) {
                      toast(error.message, "error");
                    }
                  }
                },
                L("安装", "Install")
              )
            )
          )
        );
      }
    }

    const handle = openModal({
      title: L("模组市场", "Marketplace"),
      wide: true,
      body: [
        h(
          "div",
          { class: "row" },
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("来源", "Source")), source),
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("类型", "Type")), type),
          h(
            "label",
            { class: "field" },
            h("span", { class: "field__label" }, L("搜索", "Search")),
            h("div", { class: "toolbar", style: { gap: "8px" } }, query, searchBtn)
          )
        ),
        results
      ],
      onClose: () => {
        state.marketHits = null;
      }
    });
    query.addEventListener("keydown", (event) => {
      if (event.key === "Enter") searchBtn.click();
    });
    setTimeout(() => query.focus(), 40);
  }

  load();
  return {
    dispose() {
      disposed = true;
    }
  };
}

/* -------------------------------------------------------------------- worlds */

function mountWorld(root, state) {
  let disposed = false;
  let worlds = [];
  const wrap = h("div");
  const toolbar = h(
    "div",
    { class: "toolbar", style: { marginBottom: "12px" } },
    h("button", { class: "btn btn--sm", onclick: () => load() }, L("刷新", "Refresh"))
  );
  root.append(toolbar, wrap);

  async function load() {
    try {
      worlds = (await request("world/list", { instanceUuid: state.uuid })) ?? [];
      if (!disposed) render();
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    }
  }

  function render() {
    wrap.innerHTML = "";
    if (!worlds.length) {
      wrap.append(h("div", { class: "empty" }, L("没有世界目录", "No worlds")));
      return;
    }
    const tbody = h("tbody");
    for (const world of worlds) {
      tbody.append(
        h(
          "tr",
          null,
          h("td", null, `${world.active ? "● " : ""}${world.name}`),
          h("td", { class: "col-size" }, fmtBytes(world.size)),
          h("td", { class: "col-time" }, fmtDate(world.time)),
          h(
            "td",
            { class: "col-actions" },
            h(
              "button",
              {
                class: "btn btn--sm",
                onclick: async (event) => {
                  try {
                    await withBusy(event.currentTarget, () =>
                      request("world/backup", { instanceUuid: state.uuid, name: world.name }, 300000)
                    );
                    toast(L("世界备份完成", "World backed up"), "success");
                  } catch (error) {
                    toast(error.message, "error");
                  }
                }
              },
              L("备份", "Backup")
            ),
            h(
              "button",
              {
                class: "btn btn--sm",
                style: { marginLeft: "6px" },
                onclick: async () => {
                  if (!(await confirmDialog(L("切换世界", "Switch world"), L(`level-name → ${world.name}（需先停止实例）`, `level-name → ${world.name} (stop the instance first)`))) ) return;
                  try {
                    await request("world/setLevel", { instanceUuid: state.uuid, name: world.name });
                    toast(L("已切换", "Switched"), "success");
                    load();
                  } catch (error) {
                    toast(error.message, "error");
                  }
                }
              },
              L("设为当前", "Make active")
            ),
            h(
              "button",
              {
                class: "btn btn--sm btn--danger",
                style: { marginLeft: "6px" },
                onclick: async () => {
                  if (!(await confirmDialog(L("删除世界", "Delete world"), world.name, { hold: true, okText: L("按住删除", "Hold to delete") }))) return;
                  try {
                    await request("world/delete", { instanceUuid: state.uuid, name: world.name });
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
    wrap.append(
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
              h("th", null, L("世界", "World")),
              h("th", null, L("大小", "Size")),
              h("th", null, L("修改时间", "Modified")),
              h("th", { class: "col-actions" }, "")
            )
          ),
          tbody
        )
      )
    );
  }

  load();
  return {
    dispose() {
      disposed = true;
    }
  };
}

/* ---------------------------------------------------------------------- rcon */

function mountRcon(root, state) {
  let disposed = false;
  const history = [];
  const out = h("div", { class: "console__out", style: { height: "42vh" } });
  const input = h("input", { placeholder: "list / say hello" });
  const sendBtn = h("button", { class: "btn btn--primary btn--sm" }, L("发送", "Send"));
  const box = h("div", { class: "console" }, out, h("div", { class: "console__input" }, input, sendBtn));
  const note = h("p", { class: "page-sub" }, "");
  root.append(note, box);

  function paint() {
    out.innerHTML = "";
    if (!history.length) {
      out.append(h("div", { style: { opacity: 0.6 } }, L("RCON 历史为空", "RCON history is empty")));
      return;
    }
    for (const entry of history) {
      out.append(h("div", null, `> ${entry.command}`));
      out.append(
        h(
          "div",
          { class: entry.error ? "line--error" : "", style: { opacity: 0.9, marginBottom: "6px" } },
          entry.reply || L("(无回复)", "(no reply)")
        )
      );
    }
    out.scrollTop = out.scrollHeight;
  }

  async function send() {
    const command = input.value.trim();
    if (!command) return;
    input.value = "";
    try {
      const reply = await request("rcon/send", { instanceUuid: state.uuid, command });
      history.push({ command, reply: String(reply ?? ""), error: false });
    } catch (error) {
      history.push({ command, reply: error.message, error: true });
    }
    if (disposed) return;
    paint();
  }

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") send();
  });
  sendBtn.addEventListener("click", send);
  const config = state.detail?.config ?? {};
  note.textContent =
    config.enableRcon && config.rconPassword
      ? `RCON ${config.rconIp || "127.0.0.1"}:${config.rconPort}`
      : L("实例未启用 RCON，请先在配置中填写端口与密码并重启服务器。", "RCON is disabled; configure the port/password and restart the server.");
  paint();
  return {
    dispose() {
      disposed = true;
    }
  };
}

function mountConfig(root, state) {
  const detail = state.detail;
  if (!detail) {
    root.append(loadingBlock());
    return { dispose() {} };
  }
  const config = detail.config ?? {};
  const fields = {};
  const toggles = {};

  function field(key, label, value, type = "text") {
    const input = h("input", { class: "input", type, value: value ?? "" });
    fields[key] = { input };
    return h("label", { class: "field" }, h("span", { class: "field__label" }, label), input);
  }

  /** Boolean row using the UI Moments Ink Switch. */
  function toggle(key, label, checked) {
    const control = createInkSwitch({ checked: Boolean(checked), label });
    toggles[key] = control;
    return h(
      "div",
      {
        class: "field switch-row",
        style: {
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          minHeight: "38px"
        }
      },
      h("span", { class: "field__label", style: { margin: 0 } }, label),
      control.el
    );
  }

  // Odometer Stepper from UI Moments for the numeric port field.
  const portStepper = createStepper({
    value: Number(config.basePort) || 25565,
    min: 1,
    max: 65535
  });

  const form = h(
    "div",
    null,
    h(
      "div",
      { class: "row" },
      field("nickname", L("名称", "Name"), config.nickname),
      field("type", L("实例类型", "Instance type"), config.type)
    ),
    field("cwd", L("工作目录", "Working directory"), config.cwd),
    h(
      "div",
      { class: "row" },
      field("startCommand", L("启动命令", "Start command"), config.startCommand),
      field("stopCommand", L("停止命令", "Stop command"), config.stopCommand)
    ),
    h(
      "div",
      { class: "row" },
      field("updateCommand", L("更新命令", "Update command"), config.updateCommand),
      field("stopTimeout", L("停止超时（秒）", "Stop timeout (s)"), config.stopTimeout ?? 0, "number")
    ),
    h(
      "div",
      { class: "row" },
      field("ie", L("输入编码", "Input encoding"), config.ie || "utf8"),
      field("oe", L("输出编码", "Output encoding"), config.oe || "utf8")
    ),
    h(
      "div",
      { class: "row" },
      field("fileCode", L("文件编码", "File encoding"), config.fileCode || "utf8"),
      field("crlf", L("换行模式（1=CRLF）", "Line endings (1=CRLF)"), config.crlf ?? 1, "number")
    ),
    h(
      "div",
      { class: "row" },
      h(
        "label",
        { class: "field" },
        h("span", { class: "field__label" }, L("端口", "Port")),
        portStepper.el
      ),
      field("runAs", L("运行用户", "Run as"), config.runAs)
    ),
    h(
      "div",
      { class: "row" },
      toggle("pty", L("PTY 终端", "PTY terminal"), config.terminalOption?.pty),
      field("ptyWindowCol", L("PTY 列", "PTY columns"), config.terminalOption?.ptyWindowCol ?? 164, "number"),
      field("ptyWindowRow", L("PTY 行", "PTY rows"), config.terminalOption?.ptyWindowRow ?? 40, "number")
    ),
    h(
      "div",
      { class: "row" },
      toggle("autoStart", L("随程序自动启动", "Auto start"), config.eventTask?.autoStart),
      toggle("autoRestart", L("崩溃自动重启", "Auto restart on crash"), config.eventTask?.autoRestart),
      field(
        "autoRestartMaxTimes",
        L("最大重启次数（-1 不限）", "Max restarts (-1 unlimited)"),
        config.eventTask?.autoRestartMaxTimes ?? -1,
        "number"
      )
    ),
    h(
      "div",
      { class: "row" },
      toggle("enableRcon", L("启用 RCON", "Enable RCON"), config.enableRcon),
      field("rconIp", L("RCON 地址", "RCON host"), config.rconIp),
      field("rconPort", L("RCON 端口", "RCON port"), config.rconPort, "number"),
      field("rconPassword", L("RCON 密码", "RCON password"), config.rconPassword)
    ),
    h(
      "div",
      { class: "row" },
      field("pingIp", L("Ping 地址", "Ping host"), config.pingConfig?.ip),
      field("pingPort", L("Ping 端口", "Ping port"), config.pingConfig?.port ?? 25565, "number"),
      field("pingType", L("Ping 类型", "Ping type"), config.pingConfig?.type ?? 1, "number")
    ),
    h(
      "div",
      { class: "row" },
      field("javaId", L("Java 运行时 ID", "Java runtime id"), config.java?.id),
      field("tags", L("标签（逗号分隔）", "Tags (comma separated)"), (config.tag ?? []).join(","))
    ),
    h(
      "div",
      { class: "row" },
      field(
        "frpToken",
        L("Sakura 访问密钥", "Sakura secret key"),
        config.extraServiceConfig?.sakuraFrpToken ?? ""
      ),
      field(
        "frpTunnels",
        L("Sakura 隧道 ID（逗号分隔）", "Sakura tunnel ids (comma separated)"),
        config.extraServiceConfig?.sakuraFrpTunnelIds ?? ""
      )
    )
  );

  const numberValue = (key, fallback) => {
    const raw = fields[key].input.value.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  };

  const save = h(
    "button",
    {
      class: "btn btn--primary",
      onclick: async () => {
        const next = {
          nickname: fields.nickname.input.value.trim(),
          cwd: fields.cwd.input.value.trim(),
          startCommand: fields.startCommand.input.value,
          stopCommand: fields.stopCommand.input.value,
          updateCommand: fields.updateCommand.input.value,
          type: fields.type.input.value.trim(),
          stopTimeout: numberValue("stopTimeout", 0),
          ie: fields.ie.input.value.trim() || "utf8",
          oe: fields.oe.input.value.trim() || "utf8",
          fileCode: fields.fileCode.input.value.trim() || "utf8",
          crlf: numberValue("crlf", 1),
          runAs: fields.runAs.input.value.trim(),
          basePort: portStepper.value,
          enableRcon: toggles.enableRcon.value,
          rconIp: fields.rconIp.input.value.trim(),
          rconPort: numberValue("rconPort", 0),
          rconPassword: fields.rconPassword.input.value,
          terminalOption: {
            pty: toggles.pty.value,
            ptyWindowCol: numberValue("ptyWindowCol", 164),
            ptyWindowRow: numberValue("ptyWindowRow", 40)
          },
          eventTask: {
            autoStart: toggles.autoStart.value,
            autoRestart: toggles.autoRestart.value,
            autoRestartMaxTimes: numberValue("autoRestartMaxTimes", -1)
          },
          pingConfig: {
            ip: fields.pingIp.input.value.trim(),
            port: numberValue("pingPort", 25565),
            type: numberValue("pingType", 1)
          },
          java: { id: fields.javaId.input.value.trim() },
          tag: fields.tags.input.value
            .split(/[,，]/)
            .map((value) => value.trim())
            .filter(Boolean),
          extraServiceConfig: {
            sakuraFrpToken: fields.frpToken.input.value.trim(),
            sakuraFrpTunnelIds: fields.frpTunnels.input.value.trim()
          }
        };
        try {
          await withBusy(save, () => request("instance/update", { instanceUuid: state.uuid, config: next }));
          toast(L("配置已保存", "Configuration saved"), "success");
        } catch (error) {
          toast(error.message, "error");
        }
      }
    },
    L("保存配置", "Save")
  );

  function editTextFile(target) {
    request("file/edit", { instanceUuid: state.uuid, target })
      .then((text) => {
        const area = h("textarea", { class: "textarea", style: { minHeight: "46vh" } });
        area.value = String(text ?? "");
        const saveProps = h(
          "button",
          {
            class: "btn btn--primary",
            onclick: async () => {
              try {
                await withBusy(saveProps, () =>
                  request("file/edit", { instanceUuid: state.uuid, target, text: area.value })
                );
                toast(L("已保存", "Saved"), "success");
                handle.close();
              } catch (error) {
                toast(error.message, "error");
              }
            }
          },
          L("保存", "Save")
        );
        const handle = openModal({
          title: target,
          wide: true,
          body: area,
          footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("关闭", "Close")), saveProps]
        });
      })
      .catch((error) => toast(error.message, "error"));
  }

  const COMMON_FILES = [
    "server.properties",
    "eula.txt",
    "bukkit.yml",
    "spigot.yml",
    "paper.yml",
    "paper-global.yml",
    "config/paper-global.yml",
    "purpur.yml",
    "pufferfish.yml",
    "leaves.yml",
    "fabric-server-launch.properties",
    "ops.json",
    "whitelist.json",
    "banned-players.json",
    "banned-ips.json"
  ];

  function openCommonFiles() {
    const select = h(
      "select",
      { class: "select" },
      COMMON_FILES.map((file) => h("option", { value: file }, file))
    );
    const open = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: () => {
          handle.close();
          editTextFile(select.value);
        }
      },
      L("打开", "Open")
    );
    const handle = openModal({
      title: L("常用配置文件", "Common config files"),
      body: h("label", { class: "field" }, h("span", { class: "field__label" }, L("文件", "File")), select),
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), open]
    });
  }

  root.append(
    h(
      "div",
      { class: "card" },
      form,
      h(
        "div",
        { class: "toolbar", style: { marginTop: "16px" } },
        save,
        h("button", { class: "btn", onclick: () => editTextFile("server.properties") }, "server.properties"),
        h("button", { class: "btn", onclick: () => openCommonFiles() }, L("常用配置文件", "Common files"))
      )
    )
  );
  return { dispose() {} };
}

/* ---------------------------------------------------------------- schedules */

function mountSchedules(root, state) {
  let jobs = [];
  let disposed = false;
  const wrap = h("div");
  const toolbar = h(
    "div",
    { class: "toolbar", style: { marginBottom: "12px" } },
    h("button", { class: "btn btn--sm btn--primary", onclick: () => openTaskForm() }, L("新建任务", "New task")),
    h("button", { class: "btn btn--sm", onclick: () => dailyRestart() }, L("每天重启", "Daily restart")),
    h("button", { class: "btn btn--sm", onclick: load }, L("刷新", "Refresh"))
  );
  root.append(toolbar, wrap);

  async function load() {
    try {
      jobs = (await request("schedule/list", { instanceUuid: state.uuid })) ?? [];
      if (!disposed) render();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function render() {
    wrap.innerHTML = "";
    if (!jobs.length) {
      wrap.append(h("div", { class: "empty" }, L("暂无计划任务", "No scheduled tasks")));
      return;
    }
    const tbody = h("tbody");
    for (const job of jobs) {
      const actions = (job.actions ?? [])
        .map((action) => `${action.type}${action.payload ? `: ${action.payload}` : ""}`)
        .join(" | ");
      tbody.append(
        h(
          "tr",
          null,
          h("td", null, job.name),
          h(
            "td",
            null,
            job.type === 1 ? L("间隔", "Interval") : job.type === 2 ? "Cron" : L("指定时间", "Specify")
          ),
          h("td", null, job.time),
          h("td", null, job.count === -1 ? L("无限", "Unlimited") : String(job.count)),
          h("td", { class: "col-size" }, actions || "-"),
          h(
            "td",
            { class: "col-actions" },
            h(
              "button",
              {
                class: "btn btn--sm",
                onclick: async (event) => {
                  try {
                    await withBusy(event.currentTarget, () =>
                      request("schedule/run", { instanceUuid: state.uuid, name: job.name }, 120000)
                    );
                    toast(L("任务已执行", "Task executed"), "success");
                  } catch (error) {
                    toast(error.message, "error");
                  }
                }
              },
              L("立即运行", "Run now")
            ),
            h(
              "button",
              {
                class: "btn btn--sm",
                style: { marginLeft: "6px" },
                onclick: () => openTaskForm(job)
              },
              L("编辑", "Edit")
            ),
            h(
              "button",
              {
                class: "btn btn--sm btn--danger",
                style: { marginLeft: "6px" },
                onclick: async () => {
                  if (!(await confirmDialog(L("删除任务", "Delete task"), job.name, { hold: true, okText: L("按住删除", "Hold to delete") }))) return;
                  try {
                    await request("schedule/delete", { instanceUuid: state.uuid, name: job.name });
                    toast(L("已删除", "Deleted"), "success");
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
    wrap.append(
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
              h("th", null, L("名称", "Name")),
              h("th", null, L("类型", "Type")),
              h("th", null, L("时间", "Time")),
              h("th", null, L("次数", "Count")),
              h("th", null, L("动作", "Actions")),
              h("th", { class: "col-actions" }, "")
            )
          ),
          tbody
        )
      )
    );
  }

  function openTaskForm(task) {
    const firstAction = task?.actions?.[0];
    const name = h("input", { class: "input", value: task?.name ?? `task-${jobs.length + 1}` });
    const type = h(
      "select",
      { class: "select" },
      h("option", { value: "1", selected: task?.type === 1 }, L("固定间隔（秒）", "Interval (seconds)")),
      h("option", { value: "2", selected: task?.type === 2 }, "Cron"),
      h("option", { value: "3", selected: task?.type === 3 }, L("指定时间", "Specify"))
    );
    const time = h("input", { class: "input", value: String(task?.time ?? "3600") });
    const actionType = h(
      "select",
      { class: "select" },
      ["start", "stop", "restart", "kill", "command", "delay"].map((value) =>
        h("option", { value, selected: value === (firstAction?.type ?? "restart") }, value)
      )
    );
    const payload = h("input", {
      class: "input",
      value: String(firstAction?.payload ?? ""),
      placeholder: "say Server restarting soon"
    });
    const count = h("input", { class: "input", type: "number", value: String(task?.count ?? -1) });
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          if (!name.value.trim()) {
            error.textContent = L("请填写任务名称", "Task name is required");
            error.hidden = false;
            return;
          }
          if (actionType.value === "command" && !payload.value.trim()) {
            error.textContent = L("命令内容不能为空", "Command payload is required");
            error.hidden = false;
            return;
          }
          try {
            await withBusy(submit, async () => {
              if (task) {
                await request("schedule/delete", { instanceUuid: state.uuid, name: task.name });
              }
              await request("schedule/register", {
                instanceUuid: state.uuid,
                name: name.value.trim(),
                count: Number(count.value) || -1,
                time: time.value.trim(),
                type: Number(type.value),
                actions: [{ type: actionType.value, payload: payload.value }]
              });
            });
            toast(task ? L("任务已更新", "Task updated") : L("任务已创建", "Task created"), "success");
            handle.close();
            load();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      task ? L("保存", "Save") : L("创建", "Create")
    );
    const handle = openModal({
      title: task ? L("编辑计划任务", "Edit scheduled task") : L("新建计划任务", "New scheduled task"),
      body: [
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("名称", "Name")), name),
        h(
          "div",
          { class: "row" },
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("触发类型", "Trigger")), type),
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("时间 / Cron", "Time / Cron")), time)
        ),
        h(
          "div",
          { class: "row" },
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("执行次数", "Count")), count),
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("动作", "Action")), actionType)
        ),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("命令内容 / 延迟毫秒", "Payload / delay ms")), payload),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
    });
  }

  function dailyRestart() {
    const hour = h("input", { class: "input", type: "number", value: "4" });
    const keep = h("input", { class: "input", type: "number", value: "5" });
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          const hourValue = Number(hour.value);
          const keepValue = Number(keep.value);
          if (!Number.isInteger(hourValue) || hourValue < 0 || hourValue > 23) {
            error.textContent = L("小时需在 0-23 之间", "Hour must be between 0 and 23");
            error.hidden = false;
            return;
          }
          if (!Number.isInteger(keepValue) || keepValue < 1) {
            error.textContent = L("保留数量至少为 1", "Keep at least one backup");
            error.hidden = false;
            return;
          }
          try {
            await withBusy(submit, async () => {
              if (jobs.some((job) => job.name === "daily-restart")) {
                await request("schedule/delete", { instanceUuid: state.uuid, name: "daily-restart" });
              }
              await request("schedule/register", {
                instanceUuid: state.uuid,
                name: "daily-restart",
                count: -1,
                time: `0 ${hourValue} * * *`,
                type: 2,
                actions: [
                  { type: "command", payload: "save-all" },
                  { type: "delay", payload: "3000" },
                  { type: "restart", payload: "" }
                ]
              });
              await request("backup/auto/set", {
                instanceUuid: state.uuid,
                intervalHours: 24,
                keep: keepValue
              });
            });
            toast(
              L(`已设置每天 ${hourValue} 点重启并保留 ${keepValue} 份备份`, `Daily restart at ${hourValue}:00 with ${keepValue} backups`),
              "success"
            );
            handle.close();
            load();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("启用", "Enable")
    );
    const handle = openModal({
      title: L("每天重启 + 自动备份", "Daily restart + auto backup"),
      body: [
        h(
          "p",
          { class: "page-sub" },
          L(
            "将创建 cron 任务：save-all → 等待 3 秒 → restart，并开启每 24 小时自动备份。",
            "Creates a cron task: save-all → wait 3s → restart, and enables a 24h auto backup."
          )
        ),
        h(
          "div",
          { class: "row" },
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("小时（0-23）", "Hour (0-23)")), hour),
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("保留备份数", "Backups to keep")), keep)
        ),
        error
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

/* ------------------------------------------------------------------ backups */

function mountBackups(root, state) {
  let backups = [];
  let disposed = false;
  const wrap = h("div");
  const autoWrap = h("div");
  const createBtn = h(
    "button",
    {
      class: "btn btn--sm btn--primary",
      onclick: async () => {
        const pending = toast(L("正在创建备份…", "Creating backup…"), "info", 60000);
        try {
          await withBusy(createBtn, () => request("backup/create", { instanceUuid: state.uuid }, 300000));
          toast(L("备份完成", "Backup created"), "success");
          load();
        } catch (error) {
          toast(error.message, "error");
        } finally {
          pending.close();
        }
      }
    },
    L("创建备份", "Create backup")
  );
  root.append(
    h(
      "div",
      { class: "toolbar", style: { marginBottom: "12px" } },
      createBtn,
      h("button", { class: "btn btn--sm", onclick: load }, L("刷新", "Refresh"))
    ),
    autoWrap,
    wrap
  );

  async function load() {
    try {
      backups = (await request("backup/list", { instanceUuid: state.uuid })) ?? [];
      const auto = await request("backup/auto/get", { instanceUuid: state.uuid }).catch(() => ({
        intervalHours: 0,
        keep: 5,
        lastRun: 0
      }));
      if (disposed) return;
      render();
      renderAuto(auto);
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function renderAuto(auto) {
    autoWrap.innerHTML = "";
    const hours = h("input", { class: "input", type: "number", value: auto.intervalHours || 0, style: { width: "110px" } });
    const keep = h("input", { class: "input", type: "number", value: auto.keep || 5, style: { width: "90px" } });
    const saveAuto = h(
      "button",
      {
        class: "btn btn--sm btn--primary",
        onclick: async () => {
          try {
            await withBusy(saveAuto, () =>
              request("backup/auto/set", {
                instanceUuid: state.uuid,
                intervalHours: Number(hours.value),
                keep: Number(keep.value)
              })
            );
            toast(L("自动备份已更新", "Auto backup updated"), "success");
            load();
          } catch (error) {
            toast(error.message, "error");
          }
        }
      },
      L("保存", "Save")
    );
    autoWrap.append(
      h(
        "div",
        { class: "card", style: { marginBottom: "14px" } },
        h(
          "div",
          { class: "toolbar" },
          h("span", { class: "page-sub", style: { margin: 0 } }, L("自动备份", "Auto backup")),
          hours,
          h("span", { class: "page-sub", style: { margin: 0 } }, L("小时", "hours")),
          keep,
          h("span", { class: "page-sub", style: { margin: 0 } }, L("份", "copies")),
          saveAuto,
          auto.lastRun
            ? h("span", { class: "page-sub", style: { margin: 0 } }, `${L("上次", "Last")} ${fmtDate(auto.lastRun)}`)
            : null
        )
      )
    );
  }

  function render() {
    wrap.innerHTML = "";
    if (!backups.length) {
      wrap.append(h("div", { class: "empty" }, L("还没有备份", "No backups yet")));
      return;
    }
    const tbody = h("tbody");
    for (const backup of backups) {
      tbody.append(
        h(
          "tr",
          null,
          h("td", null, backup.name),
          h("td", { class: "col-size" }, fmtBytes(backup.size)),
          h("td", { class: "col-time" }, fmtDate(backup.time)),
          h(
            "td",
            { class: "col-actions" },
            h(
              "button",
              {
                class: "btn btn--sm",
                onclick: async () => {
                  const ok = await confirmDialog(
                    L("恢复备份", "Restore backup"),
                    L(
                      `备份内容将覆盖实例文件：${backup.name}。建议先停止实例。`,
                      `This overwrites instance files from ${backup.name}. Stop the instance first.`
                    ),
                    { hold: true, okText: L("按住恢复", "Hold to restore") }
                  );
                  if (!ok) return;
                  const pending = toast(L("正在恢复…", "Restoring…"), "info", 60000);
                  try {
                    await request("backup/restore", { instanceUuid: state.uuid, name: backup.name }, 300000);
                    toast(L("恢复完成", "Restored"), "success");
                  } catch (error) {
                    toast(error.message, "error");
                  } finally {
                    pending.close();
                  }
                }
              },
              L("恢复", "Restore")
            ),
            h(
              "button",
              {
                class: "btn btn--sm btn--danger",
                style: { marginLeft: "6px" },
                onclick: async () => {
                  if (!(await confirmDialog(L("删除备份", "Delete backup"), backup.name, { hold: true, okText: L("按住删除", "Hold to delete") }))) return;
                  try {
                    await request("backup/delete", { instanceUuid: state.uuid, names: [backup.name] });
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
    wrap.append(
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
              h("th", null, L("文件名", "File")),
              h("th", { class: "col-size" }, L("大小", "Size")),
              h("th", { class: "col-time" }, L("时间", "Time")),
              h("th", { class: "col-actions" }, "")
            )
          ),
          tbody
        )
      )
    );
  }

  load();
  return {
    dispose() {
      disposed = true;
    }
  };
}

/* ---------------------------------------------------------------------- frp */

const FRP_PROVIDERS = [
  { value: "sakura", label: L("Sakura Frp（随实例启动）", "Sakura Frp (lifecycle)") },
  { value: "openfrp", label: "OpenFrp" },
  { value: "chmlfrp", label: "ChmlFrp" }
];

function mountFrp(root, state) {
  let disposed = false;
  let info = null;
  const wrap = h("div");
  root.append(wrap);

  async function load() {
    try {
      info = await request("frp/state", { instanceUuid: state.uuid });
      if (!disposed) render();
    } catch (error) {
      if (!disposed) toast(error.message, "error");
    }
  }

  async function setProvider(provider) {
    try {
      await request("frp/provider", { instanceUuid: state.uuid, provider });
      toast(L("已切换服务商", "Provider switched"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function saveToken(button, input) {
    if (!input.value.trim()) {
      toast(L("请填写访问令牌", "Enter the access token"), "warn");
      return;
    }
    try {
      await withBusy(button, () =>
        request("frp/token", { instanceUuid: state.uuid, token: input.value.trim() })
      );
      toast(L("令牌已保存", "Token saved"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function selectTunnel() {
    try {
      const tunnels = (await request("frp/tunnels", { instanceUuid: state.uuid }, 60000)) ?? [];
      if (!tunnels.length) {
        toast(L("没有可用的隧道", "No tunnels available"), "info");
        return;
      }
      const select = h(
        "select",
        { class: "select" },
        tunnels.map((tunnel, index) =>
          h(
            "option",
            { value: String(index) },
            `#${tunnel.id} ${tunnel.name}` +
              (tunnel.type ? ` · ${tunnel.type}` : "") +
              (tunnel.localPort ? ` · ${tunnel.localPort}→${tunnel.remotePort ?? "-"}` : "")
          )
        )
      );
      const submit = h(
        "button",
        {
          class: "btn btn--primary",
          onclick: async () => {
            try {
              await withBusy(submit, () =>
                request("frp/bind", {
                  instanceUuid: state.uuid,
                  tunnel: tunnels[Number(select.value)]
                })
              );
              toast(L("已绑定隧道", "Tunnel bound"), "success");
              handle.close();
              load();
            } catch (error) {
              toast(error.message, "error");
            }
          }
        },
        L("绑定", "Bind")
      );
      const handle = openModal({
        title: L("选择隧道", "Pick a tunnel"),
        body: h("label", { class: "field" }, h("span", { class: "field__label" }, L("隧道", "Tunnel")), select),
        footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
      });
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function createTunnel() {
    let nodes = [];
    try {
      nodes = (await request("frp/nodes", { instanceUuid: state.uuid }, 60000)) ?? [];
    } catch (error) {
      toast(error.message, "error");
      return;
    }
    if (!nodes.length) {
      toast(L("没有可用节点", "No nodes available"), "warn");
      return;
    }
    const node = h(
      "select",
      { class: "select" },
      nodes.map((item) =>
        h(
          "option",
          { value: item.id },
          item.name + (item.area ? ` · ${item.area}` : "") + (item.bandwidth ? ` · ${item.bandwidth}` : "")
        )
      )
    );
    const name = h("input", {
      class: "input",
      value: `${state.detail?.config?.nickname ?? "tunnel"}-mc`.replace(/\s+/g, "-")
    });
    const localPort = h("input", {
      class: "input",
      type: "number",
      value: String(state.detail?.config?.basePort || 25565)
    });
    const first = nodes[0] ?? {};
    const remotePort = h("input", {
      class: "input",
      type: "number",
      value: String(
        first.minPort && first.maxPort
          ? first.minPort + Math.floor(Math.random() * Math.max(1, first.maxPort - first.minPort))
          : 10000 + Math.floor(Math.random() * 40000)
      )
    });
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          try {
            const binding = await withBusy(submit, () =>
              request(
                "frp/create",
                {
                  instanceUuid: state.uuid,
                  nodeId: node.value,
                  node: node.value,
                  name: name.value.trim(),
                  localPort: Number(localPort.value),
                  remotePort: Number(remotePort.value)
                },
                60000
              )
            );
            toast(
              binding?.tunnelName
                ? L(`已创建并绑定 ${binding.tunnelName}`, `Created and bound ${binding.tunnelName}`)
                : L("隧道已创建", "Tunnel created"),
              "success"
            );
            handle.close();
            load();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
          }
        }
      },
      L("创建", "Create")
    );
    const handle = openModal({
      title: L("创建隧道", "Create tunnel"),
      body: [
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("节点", "Node")), node),
        h("label", { class: "field" }, h("span", { class: "field__label" }, L("名称", "Name")), name),
        h(
          "div",
          { class: "row" },
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("本地端口", "Local port")), localPort),
          h("label", { class: "field" }, h("span", { class: "field__label" }, L("远程端口", "Remote port")), remotePort)
        ),
        error
      ],
      footer: [h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")), submit]
    });
  }

  async function startTunnel(button) {
    try {
      await withBusy(button, () => request("frp/start", { instanceUuid: state.uuid }, 120000));
      toast(L("穿透已启动", "Tunnel started"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function stopTunnel() {
    try {
      await request("frp/stop", { instanceUuid: state.uuid });
      toast(L("穿透已停止", "Tunnel stopped"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function clearTunnel() {
    if (
      !(await confirmDialog(
        L("清除隧道", "Clear tunnel"),
        L("确定清除该实例的隧道绑定与令牌？", "Clear this instance's tunnel binding and token?"),
        { hold: true, okText: L("按住清除", "Hold to clear") }
      ))
    ) {
      return;
    }
    try {
      await request("frp/clear", { instanceUuid: state.uuid });
      toast(L("已清除", "Cleared"), "success");
      load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function render() {
    wrap.innerHTML = "";
    if (!info) {
      wrap.append(loadingBlock());
      return;
    }
    const provider = info.provider;
    const binding = info.binding;
    const running = info.running;
    const sakura = provider === "sakura";

    const providerSelect = h(
      "select",
      {
        class: "select",
        onchange: (event) => setProvider(event.target.value)
      },
      FRP_PROVIDERS.map((item) =>
        h("option", { value: item.value, selected: item.value === provider }, item.label)
      )
    );
    const token = h("input", {
      class: "input",
      type: "password",
      autocomplete: "off",
      placeholder: info.tokenSet
        ? L("已设置，留空则不修改", "Set; leave blank to keep")
        : sakura
        ? L("Sakura 访问密钥", "Sakura secret key")
        : L("访问令牌", "Access token")
    });
    const saveTokenBtn = h(
      "button",
      { class: "btn btn--sm", onclick: (event) => saveToken(event.currentTarget, token) },
      L("保存令牌", "Save token")
    );

    const tunnelText = binding
      ? `${binding.tunnelName}  #${binding.tunnelId}`
      : sakura && info.sakuraTunnelIds
      ? `#${info.sakuraTunnelIds}`
      : L("未绑定", "Not bound");

    const startBtn = h(
      "button",
      {
        class: "btn btn--sm btn--primary",
        disabled: sakura || !binding || Boolean(running),
        onclick: (event) => startTunnel(event.currentTarget)
      },
      L("启动穿透", "Start")
    );
    const stopBtn = h(
      "button",
      { class: "btn btn--sm", disabled: !running, onclick: () => stopTunnel() },
      L("停止", "Stop")
    );

    wrap.append(
      h(
        "div",
        { class: "card" },
        h(
          "div",
          { class: "row" },
          h(
            "label",
            { class: "field" },
            h("span", { class: "field__label" }, L("服务商", "Provider")),
            providerSelect
          ),
          h(
            "label",
            { class: "field" },
            h("span", { class: "field__label" }, L("访问令牌 / 密钥", "Access token / secret")),
            h("div", { class: "toolbar", style: { gap: "8px" } }, token, saveTokenBtn)
          )
        ),
        h(
          "dl",
          { class: "kv", style: { marginTop: "10px" } },
          h("dt", null, L("隧道", "Tunnel")),
          h("dd", null, tunnelText),
          h("dt", null, L("状态", "Status")),
          h(
            "dd",
            null,
            running
              ? h(
                  "span",
                  { class: "status status--running" },
                  `${L("运行中", "Running")} · ${running.provider}`
                )
              : sakura && info.sakuraManaged
              ? h("span", { class: "status status--running" }, L("随实例启动", "Managed by instance"))
              : h("span", { class: "status status--stopped" }, L("未运行", "Stopped"))
          )
        ),
        h(
          "div",
          { class: "toolbar", style: { marginTop: "14px" } },
          h(
            "button",
            { class: "btn btn--sm", onclick: () => selectTunnel() },
            L("选择隧道", "Pick tunnel")
          ),
          h(
            "button",
            {
              class: "btn btn--sm",
              disabled: sakura,
              onclick: () => createTunnel()
            },
            L("创建隧道", "Create tunnel")
          ),
          startBtn,
          stopBtn,
          h("button", { class: "btn btn--sm", onclick: () => load() }, L("刷新", "Refresh")),
          h("button", { class: "btn btn--sm btn--danger", onclick: () => clearTunnel() }, L("清除", "Clear"))
        ),
        sakura
          ? h(
              "p",
              { class: "page-sub", style: { marginTop: "12px" } },
              L(
                "Sakura Frp 隧道由实例生命周期托管：在 Sakura 官网创建隧道后，用「选择隧道」绑定 ID。",
                "Sakura Frp tunnels are managed by the instance lifecycle: create one on the Sakura website, then bind its id."
              )
            )
          : h(
              "p",
              { class: "page-sub", style: { marginTop: "12px" } },
              L(
                "OpenFrp / ChmlFrp 需要访问令牌，启动后会以 frpc 子进程运行并显示日志。",
                "OpenFrp / ChmlFrp need an access token; the tunnel runs as an frpc child process with logs below."
              )
            )
      )
    );

    if (info.logs?.length) {
      const out = h("pre", { class: "console__out", style: { height: "220px", marginTop: "14px" } });
      out.textContent = info.logs.join("\n");
      wrap.append(out);
    }
  }

  load();
  return {
    dispose() {
      disposed = true;
    }
  };
}

/* --------------------------------------------------------------------- java */

function mountJava(root, state) {
  let runtimes = [];
  let disposed = false;
  const wrap = h("div");
  const boundId = () => state.detail?.config?.java?.id ?? "";
  const toolbar = h(
    "div",
    { class: "toolbar", style: { marginBottom: "12px" } },
    h("button", { class: "btn btn--sm", onclick: addLocal }, L("添加本地 Java", "Add local Java")),
    h("button", { class: "btn btn--sm", onclick: downloadJava }, L("下载 JDK", "Download JDK")),
    h("button", { class: "btn btn--sm", onclick: (event) => scan(event.currentTarget) }, L("扫描系统 Java", "Scan system Java")),
    h("button", { class: "btn btn--sm", onclick: load }, L("刷新", "Refresh"))
  );
  root.append(toolbar, wrap);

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

  async function load() {
    try {
      runtimes = (await request("java_manager/list")) ?? [];
      if (!disposed) render();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function render() {
    wrap.innerHTML = "";
    if (!runtimes.length) {
      wrap.append(h("div", { class: "empty" }, L("未检测到 Java 运行时", "No Java runtime found")));
      return;
    }
    const tbody = h("tbody");
    for (const runtime of runtimes) {
      const java = runtime.info ?? runtime;
      const bound = java.fullname === boundId();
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
            bound
              ? h("span", { class: "status status--running" }, L("已绑定", "Bound"))
              : h(
                  "button",
                  {
                    class: "btn btn--sm",
                    onclick: async () => {
                      try {
                        await request("java_manager/using", { instanceId: state.uuid, id: java.fullname });
                        toast(L("已绑定该运行时", "Runtime bound"), "success");
                      } catch (error) {
                        toast(error.message, "error");
                      }
                    }
                  },
                  L("绑定", "Bind")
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
    wrap.append(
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

  function addLocal() {
    const name = h("input", { class: "input", placeholder: "system_21" });
    const path = h("input", { class: "input", placeholder: "C:\\Program Files\\Java\\jdk-21\\bin\\java.exe" });
    const error = h("p", { class: "form-error", hidden: true });
    const submit = h(
      "button",
      {
        class: "btn btn--primary",
        onclick: async () => {
          try {
            await withBusy(submit, () =>
              request("java_manager/add", { name: name.value.trim(), path: path.value.trim() })
            );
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
            await withBusy(submit, () =>
              request("java_manager/download", { name: "temurin", version: version.value })
            );
            toast(L("已开始后台下载", "Download started in background"), "success");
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
