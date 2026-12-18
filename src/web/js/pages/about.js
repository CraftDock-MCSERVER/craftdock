import { request } from "../api.js";
import { h, L, fmtBytes } from "../ui.js";

const LINKS = [
  {
    name: "CraftDock",
    desc: L("项目主页与文档", "Project home and documentation"),
    url: "https://server-core-mananger.github.io/projects/craftdock/"
  },
  {
    name: "GitHub",
    desc: L("源码、问题反馈与更新", "Source code, issues and updates"),
    url: "https://github.com/CraftDock-MCSERVER/craftdock"
  },
  {
    name: "UI Moments",
    desc: L("网页面板的视觉与交互参考", "Visual and motion reference for this panel"),
    url: "https://github.com/guanmo-ai/ui-moments"
  }
];

const CREDITS = [
  {
    name: "MCSManager",
    desc: L("守护进程内核与功能参考", "Daemon core and feature reference"),
    url: "https://github.com/MCSManager/MCSManager"
  },
  {
    name: "MCSManager / PTY",
    desc: L("伪终端组件", "Pseudo-terminal component"),
    url: "https://github.com/MCSManager/PTY"
  },
  {
    name: "MSL",
    desc: L("服务端镜像与下载服务", "Server mirror and download service"),
    url: "https://www.mslmc.cn"
  },
  {
    name: "MSLX",
    desc: L("资源下载与镜像加速参考", "Resource download and mirror reference"),
    url: "https://github.com/MSLTeam/MSLX"
  },
  {
    name: "mcimirror",
    desc: L("Modrinth / CurseForge API 镜像", "Modrinth / CurseForge API mirror"),
    url: "https://mod.mcimirror.top"
  },
  {
    name: "BMCLAPI",
    desc: L("原版服务端镜像", "Vanilla server mirror"),
    url: "https://bmclapi.bangbang93.com"
  },
  {
    name: "Modrinth",
    desc: L("模组 / 插件搜索与下载", "Mod and plugin search"),
    url: "https://modrinth.com"
  },
  {
    name: "CurseForge",
    desc: L("模组 / 插件搜索与下载", "Mod and plugin search"),
    url: "https://www.curseforge.com"
  },
  {
    name: "Adoptium",
    desc: L("Java 运行时下载", "Java runtime downloads"),
    url: "https://adoptium.net"
  },
  {
    name: "清华 TUNA",
    desc: L("Java 下载备用源", "Fallback mirror for Java downloads"),
    url: "https://mirrors.tuna.tsinghua.edu.cn"
  },
  {
    name: "Sakura Frp",
    desc: L("内网穿透", "Tunnel service"),
    url: "https://www.natfrp.com"
  },
  {
    name: "OpenFrp",
    desc: L("内网穿透（含一键建隧道）", "Tunnel service with one-click setup"),
    url: "https://www.openfrp.net"
  },
  {
    name: "ChmlFrp",
    desc: L("内网穿透", "Tunnel service"),
    url: "https://www.chmlfrp.com"
  },
  {
    name: "blessed",
    desc: L("终端界面渲染", "Terminal UI renderer"),
    url: "https://github.com/chjj/blessed"
  },
  {
    name: "Node.js SEA",
    desc: L("单文件可执行程序打包", "Single executable application packaging"),
    url: "https://nodejs.org/api/single-executable-applications.html"
  }
];

function kvRow(label, value) {
  return [h("dt", null, label), h("dd", null, value)];
}

export function renderAbout(ctx) {
  const view = document.getElementById("view");
  view.innerHTML = "";
  const info = ctx.info?.() ?? {};
  const system = info.system ?? {};
  const instance = info.instance ?? {};
  const memUsed = Math.max(0, (system.totalmem || 0) - (system.freemem || 0));
  const platform = navigator.userAgentData?.platform ?? navigator.platform ?? "-";
  const cpu = Math.round((Number(system.cpuUsage) || 0) * 100);
  const javaCount = h("span", null, "-");

  // Filled in asynchronously so the page renders instantly.
  request("java_manager/list")
    .then((list) => {
      javaCount.textContent = String(Array.isArray(list) ? list.length : 0);
    })
    .catch(() => {
      javaCount.textContent = "-";
    });

  const page = h(
    "div",
    { class: "page-enter" },
    h(
      "div",
      { class: "page-head" },
      h(
        "div",
        null,
        h("h2", { class: "page-title" }, L("关于", "About")),
        h("p", { class: "page-sub" }, L("CraftDock 网页面板", "CraftDock web panel"))
      )
    ),
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { style: { display: "flex", alignItems: "baseline", gap: "12px", flexWrap: "wrap" } },
        h("h3", { class: "card__name", style: { fontSize: "20px" } }, "CraftDock"),
        h("span", { class: "card__meta" }, "v2.0.0"),
        h("span", { class: "card__meta" }, `daemon ${info.version || "-"}`),
        h("span", { class: "card__meta" }, L("自定义许可（见 LICENSE）", "Custom license (see LICENSE)"))
      ),
      h(
        "p",
        { class: "page-sub", style: { marginTop: "8px" } },
        L(
          "原创终端 Minecraft 服务端管理器（借鉴 MCSManager 思路），网页面板与 TUI 共用同一 daemon 内核，所有操作实时同步。",
          "An original terminal Minecraft server manager inspired by MCSManager. The web panel and TUI share one daemon core, so every change is live."
        )
      )
    ),
    h("h3", { class: "section-title" }, L("基础信息", "Details")),
    h(
      "div",
      { class: "card" },
      h(
        "dl",
        { class: "kv" },
        kvRow(L("产品", "Product"), "CraftDock"),
        kvRow(L("网页面板版本", "Panel version"), "2.0.0"),
        kvRow(L("Daemon", "Daemon"), info.version || "-"),
        kvRow(L("作者", "Authors"), "mmm, OrangeArc655743, OrangeArtc0915"),
        kvRow(
          L("官网", "Website"),
          h(
            "a",
            { href: "https://server-core-mananger.github.io/projects/craftdock/", target: "_blank", rel: "noreferrer" },
            "server-core-mananger.github.io/projects/craftdock"
          )
        ),
        kvRow(
          L("源码", "Source"),
          h(
            "a",
            { href: "https://github.com/CraftDock-MCSERVER/craftdock", target: "_blank", rel: "noreferrer" },
            "github.com/CraftDock-MCSERVER/craftdock"
          )
        )
      )
    ),
    h("h3", { class: "section-title" }, L("运行环境与统计", "Runtime & stats")),
    h(
      "div",
      { class: "card" },
      h(
        "dl",
        { class: "kv" },
        kvRow(L("操作系统", "OS"), `${system.type || "-"} ${system.release || ""}`.trim()),
        kvRow(L("主机名", "Hostname"), system.hostname || "-"),
        kvRow(L("平台", "Platform"), platform),
        kvRow(L("数据目录", "Data directory"), info.process?.cwd || system.cwd || "-"),
        kvRow(
          L("实例", "Instances"),
          `${instance.total ?? 0} ${L("个", "total")} · ${instance.running ?? 0} ${L("运行中", "running")}`
        ),
        kvRow(L("Java 运行时", "Java runtimes"), javaCount),
        kvRow(L("CPU", "CPU"), `${cpu}%`),
        kvRow(
          L("内存", "Memory"),
          `${fmtBytes(memUsed)} / ${fmtBytes(system.totalmem || 0)}`
        )
      )
    ),
    h("h3", { class: "section-title" }, L("链接", "Links")),
    h(
      "div",
      { class: "grid" },
      LINKS.map((link) =>
        h(
          "a",
          { class: "card card--interactive", href: link.url, target: "_blank", rel: "noreferrer" },
          h("h3", { class: "card__name" }, link.name),
          h("p", { class: "card__meta" }, link.desc),
          h("p", { class: "card__meta" }, link.url)
        )
      )
    ),
    h("h3", { class: "section-title" }, L("依赖与致谢", "Dependencies & credits")),
    h(
      "p",
      { class: "page-sub" },
      L(
        "本软件基于以下开源项目、镜像与平台构建，感谢所有作者与服务提供者。",
        "Built with the open-source projects, mirrors and platforms below. Thanks to every author and provider."
      )
    ),
    h(
      "div",
      { class: "grid" },
      CREDITS.map((link) =>
        h(
          "a",
          { class: "card card--interactive", href: link.url, target: "_blank", rel: "noreferrer" },
          h("h3", { class: "card__name" }, link.name),
          h("p", { class: "card__meta" }, link.desc)
        )
      )
    )
  );
  view.append(page);
  return { dispose() {} };
}
