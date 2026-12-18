import { connect, authenticate, request, basePath, setReconnectHandler } from "./api.js";
import { h, L, fmtBytes, paperFold } from "./ui.js";
import { createInkSwitch } from "./components.js";
import { renderInstances } from "./pages/instances.js";
import { renderInstance } from "./pages/instance.js";
import { renderAbout } from "./pages/about.js";
import { renderLogs } from "./pages/logs.js";
import { renderSettings } from "./pages/settings.js";
import { renderDiagnostics } from "./pages/diagnostics.js";
import { renderBackups } from "./pages/backups.js";
import { renderJava } from "./pages/java.js";

const KEY_STORAGE = "craftdock.key";
const THEME_STORAGE = "craftdock.theme";

const loginView = document.getElementById("login");
const appView = document.getElementById("app");
const loginKey = document.getElementById("loginKey");
const loginBtn = document.getElementById("loginBtn");
const loginError = document.getElementById("loginError");

let authenticated = false;
let currentKey = "";
let current = null;
let overview = null;
let overviewTimer = null;

/* ------------------------------------------------------------------- i18n */

function applyStaticText() {
  const labels = {
    "login.sub": L("Minecraft 服务端终端管理器 · 网页面板", "Minecraft server manager · Web panel"),
    "login.keyLabel": L("访问密钥（daemon key）", "Access key (daemon key)"),
    "login.remember": L("记住本机密钥", "Remember the key on this device"),
    "login.connect": L("连接面板", "Connect"),
    "login.hint": L(
      "密码即 daemon key，可在 TUI 的「网页面板」页修改（F6 打开面板后进入）。",
      "The password is the daemon key; change it on the TUI Web panel page."
    ),
    "nav.instances": L("实例", "Instances"),
    "nav.backups": L("备份", "Backups"),
    "nav.java": "Java",
    "nav.logs": L("日志", "Logs"),
    "nav.diagnostics": L("诊断", "Diagnostics"),
    "nav.settings": L("设置", "Settings"),
    "nav.about": L("关于", "About"),
    "nav.hint": "CraftDock 2.0 · Web Panel"
  };
  for (const el of document.querySelectorAll("[data-i18n]")) {
    const value = labels[el.dataset.i18n];
    if (value) el.textContent = value;
  }
}

/* ------------------------------------------------------------------ theme */

const themeSwitch = createInkSwitch({
  checked: currentTheme() === "dark",
  label: "Theme",
  onChange: (dark) => applyTheme(dark ? "dark" : "light")
});

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === "light" ? "light" : "dark";
  localStorage.setItem(THEME_STORAGE, theme);
  themeSwitch.set(theme !== "light");
}

function currentTheme() {
  return localStorage.getItem(THEME_STORAGE) || "dark";
}

/* ------------------------------------------------------------------ login */

function showLogin(message = "") {
  authenticated = false;
  appView.hidden = true;
  loginView.hidden = false;
  loginError.hidden = !message;
  loginError.textContent = message;
  loginBtn.disabled = false;
  loginBtn.innerHTML = "";
  loginBtn.append(h("span", { class: "btn__label" }, L("连接面板", "Connect")));
  clearInterval(overviewTimer);
  setTimeout(() => loginKey.focus(), 40);
}

async function tryLogin(key, silent = false) {
  loginBtn.disabled = true;
  loginBtn.innerHTML = "";
  loginBtn.append(paperFold({ size: 16, period: 1.6 }), h("span", null, L("连接中…", "Connecting…")));
  try {
    await connect();
    const ok = await authenticate(key);
    if (!ok) throw new Error(L("密钥不正确", "Invalid access key"));
    currentKey = key;
    authenticated = true;
    if (rememberSwitch.value) localStorage.setItem(KEY_STORAGE, key);
    else localStorage.removeItem(KEY_STORAGE);
    loginView.hidden = true;
    appView.hidden = false;
    loginError.hidden = true;
    if (!overviewTimer) overviewTimer = setInterval(refreshOverview, 5000);
    refreshOverview();
    if (!location.hash) location.hash = "#/";
    route();
  } catch (error) {
    if (!silent) {
      loginError.hidden = false;
      loginError.textContent =
        error?.message === "Invalid access key" || error?.message?.includes("密钥")
          ? error.message
          : L("无法连接面板服务：", "Cannot reach the panel service: ") + (error?.message ?? error);
    }
    showLogin(loginError.textContent);
  }
}

loginBtn.addEventListener("click", () => {
  const key = loginKey.value.trim();
  if (!key) {
    showLogin(L("请输入访问密钥", "Enter the access key"));
    return;
  }
  tryLogin(key);
});
loginKey.addEventListener("keydown", (event) => {
  if (event.key === "Enter") loginBtn.click();
});

document.getElementById("logoutBtn").addEventListener("click", () => {
  localStorage.removeItem(KEY_STORAGE);
  location.reload();
});

/* ------------------------------------------------------------------ stats */

async function refreshOverview() {
  if (!authenticated) return;
  try {
    overview = await request("info/overview", {});
    renderStats();
  } catch (error) {
    // The socket may be reconnecting; the next tick retries.
  }
}

function renderStats() {
  const box = document.getElementById("topStats");
  box.innerHTML = "";
  if (!overview) return;
  const system = overview.system ?? {};
  const cpu = Math.round((Number(system.cpuUsage) || 0) * 100);
  const used = Math.max(0, (system.totalmem || 0) - (system.freemem || 0));
  const instances = overview.instance ?? {};
  const version = document.getElementById("appVersion");
  if (version) version.textContent = overview.version ? `daemon ${overview.version}` : "";
  box.append(
    h("span", { class: "stat" }, h("span", { class: "stat__dot" }), h("b", null, instances.running ?? 0), ` / ${instances.total ?? 0}`, ` ${L("运行中", "running")}`),
    h("span", { class: "stat" }, "CPU ", h("b", null, `${cpu}%`)),
    h("span", { class: "stat" }, L("内存", "Mem"), " ", h("b", null, fmtBytes(used)), ` / ${fmtBytes(system.totalmem || 0)}`)
  );
}

/* ----------------------------------------------------------------- router */

const ctx = {
  navigate(hash, options = {}) {
    if (options.replace) {
      history.replaceState(null, "", hash);
      return;
    }
    if (location.hash === hash) return;
    location.hash = hash;
  },
  info: () => overview
};

function setNav(hash) {
  const route = hash.startsWith("#/i/")
    ? "instances"
    : hash.startsWith("#/about")
    ? "about"
    : hash.startsWith("#/backups")
    ? "backups"
    : hash.startsWith("#/java")
    ? "java"
    : hash.startsWith("#/logs")
    ? "logs"
    : hash.startsWith("#/diagnostics")
    ? "diagnostics"
    : hash.startsWith("#/settings")
    ? "settings"
    : "instances";
  for (const item of document.querySelectorAll(".nav__item")) {
    item.classList.toggle("is-active", item.dataset.route === route);
  }
}

function route() {
  if (!authenticated) return;
  const hash = location.hash || "#/";
  current?.dispose?.();
  current = null;
  setNav(hash);
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "i" && parts[1]) {
    current = renderInstance(ctx, parts[1], parts[2] || "console");
  } else if (parts[0] === "about") {
    current = renderAbout(ctx);
  } else if (parts[0] === "logs") {
    current = renderLogs(ctx);
  } else if (parts[0] === "settings") {
    current = renderSettings(ctx);
  } else if (parts[0] === "diagnostics") {
    current = renderDiagnostics(ctx);
  } else if (parts[0] === "backups") {
    current = renderBackups(ctx);
  } else if (parts[0] === "java") {
    current = renderJava(ctx);
  } else {
    current = renderInstances(ctx);
  }
  window.scrollTo({ top: 0 });
}

window.addEventListener("hashchange", route);

/* ------------------------------------------------------------------- boot */

setReconnectHandler(async () => {
  if (!currentKey) return;
  try {
    const ok = await authenticate(currentKey);
    if (!ok) showLogin(L("连接已断开，请重新登录", "Disconnected, please sign in again"));
    else refreshOverview();
  } catch (error) {
    showLogin(L("连接已断开，请重新登录", "Disconnected, please sign in again"));
  }
});

applyStaticText();
const rememberSwitch = createInkSwitch({ checked: true, label: "Remember key" });
document.getElementById("loginRememberSwitch").append(rememberSwitch.el);
document.getElementById("themeSwitch").append(themeSwitch.el);
applyTheme(currentTheme());

const savedKey = localStorage.getItem(KEY_STORAGE);
if (savedKey) {
  loginKey.value = savedKey;
  tryLogin(savedKey, true);
} else {
  showLogin();
}

// Keep the panel base path visible for debugging in the console.
console.info(`[panel] base ${basePath || "/"}`);
