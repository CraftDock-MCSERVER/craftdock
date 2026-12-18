// Tiny DOM + feedback helpers shared by every page.

export const lang = (navigator.language || "en").toLowerCase().startsWith("zh") ? "zh" : "en";

/** Inline bilingual string. */
export function L(zh, en) {
  return lang === "zh" ? zh : en;
}

/** Create an element: h("div", { class: "x", onclick: fn }, "text", childEl). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
    else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "html") el.innerHTML = value;
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (value === true) el.setAttribute(key, "");
    else el.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function fmtBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = n;
  let unit = "B";
  for (const next of units) {
    if (value < 1024) break;
    value /= 1024;
    unit = next;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${unit}`;
}

export function fmtDate(ts) {
  if (!ts) return "-";
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "-";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function fmtDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function stripAnsi(text) {
  return String(text ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

export const STATUS = {
  "-1": { text: L("忙碌", "Busy"), cls: "status--busy" },
  0: { text: L("已停止", "Stopped"), cls: "status--stopped" },
  1: { text: L("停止中", "Stopping"), cls: "status--busy" },
  2: { text: L("启动中", "Starting"), cls: "status--busy" },
  3: { text: L("运行中", "Running"), cls: "status--running" }
};

export function statusPill(status) {
  const meta = STATUS[String(status)] ?? { text: String(status), cls: "" };
  return h("span", { class: `status ${meta.cls}` }, meta.text);
}

/** Paper Fold loader from UI Moments (gallery/loaders/originals.mjs). */
export function paperFold({ size = 44, period = 2.4 } = {}) {
  return h(
    "div",
    {
      class: "paper-fold",
      style: { "--size": `${size}px`, "--period": `${period}s` },
      "aria-hidden": "true"
    },
    h("span", { class: "leaf leaf-back" }),
    h("span", { class: "leaf leaf-middle" }),
    h("span", { class: "leaf leaf-front" })
  );
}

/* ------------------------------------------------------------------ toast */

const ICONS = { success: "✓", error: "✕", warn: "!", info: "›" };

export function toast(message, type = "info", timeout = 3800) {
  const root = document.getElementById("toasts");
  if (!root) return { close: () => undefined };
  const el = h(
    "div",
    { class: `toast toast--${type}` },
    h("span", { class: "toast__icon" }, ICONS[type] ?? "›"),
    h("div", null, message)
  );
  root.append(el);
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 240);
  };
  const timer = setTimeout(remove, timeout);
  el.addEventListener("click", () => {
    clearTimeout(timer);
    remove();
  });
  return {
    close() {
      clearTimeout(timer);
      remove();
    }
  };
}

/* ------------------------------------------------------------------ modal */

export function openModal({ title, body, footer, wide = false, onClose }) {
  const root = document.getElementById("modalRoot");
  const closeBtn = h("button", { class: "icon-btn", title: "Close", onclick: () => close() }, "✕");
  const modal = h(
    "div",
    { class: `modal ${wide ? "modal--wide" : ""}` },
    h("div", { class: "modal__head" }, h("h3", { class: "modal__title" }, title), closeBtn),
    h("div", { class: "modal__body" }, body),
    footer ? h("div", { class: "modal__foot" }, footer) : null
  );
  const mask = h("div", { class: "modal-mask" }, modal);
  mask.addEventListener("mousedown", (event) => {
    if (event.target === mask) close();
  });
  root.append(mask);

  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey);
    mask.remove();
    onClose?.();
  }
  return { close, modal };
}

export function confirmDialog(title, message, { danger = false, okText, cancelText, hold = false } = {}) {
  return new Promise((resolve) => {
    let result = false;
    let ok;
    if (hold) {
      ok = h(
        "button",
        {
          class: "hold",
          type: "button",
          "data-hold-trigger": "",
          onclick: () => {
            result = true;
            handle.close();
          }
        },
        h("span", { class: "hold-fill", "aria-hidden": "true" }),
        h("span", { class: "hold-label" }, okText ?? L("按住确认", "Hold to confirm")),
        h("svg", {
          class: "hold-check",
          viewBox: "0 0 24 24",
          "aria-hidden": "true",
          html: '<path d="M5 12.5l4.5 4.5L19 7.5"/>'
        })
      );
      bindHold(ok);
    } else {
      ok = h(
        "button",
        {
          class: `btn ${danger ? "btn--danger" : "btn--primary"}`,
          onclick: () => {
            result = true;
            handle.close();
          }
        },
        okText ?? L("确认", "Confirm")
      );
    }
    const cancel = h(
      "button",
      { class: "btn", onclick: () => handle.close() },
      cancelText ?? L("取消", "Cancel")
    );
    const handle = openModal({
      title,
      body: h("p", null, message),
      footer: [cancel, ok],
      onClose: () => resolve(result)
    });
  });
}

/** Press-and-hold behaviour for the Hold to Confirm control (UI Moments). */
export function bindHold(button, { duration = 1000, onFired } = {}) {
  const fill = button.querySelector(".hold-fill");
  const label = button.querySelector(".hold-label");
  const check = button.querySelector(".hold-check");
  let timer = null;
  let animation = null;
  let started = 0;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const reset = () => {
    delete button.dataset.holding;
    clearTimeout(timer);
    timer = null;
    animation?.cancel();
    animation = null;
    if (fill) fill.style.scale = "0 1";
  };

  const start = () => {
    if (button.hasAttribute("data-done") || button.hasAttribute("data-holding")) return;
    started = performance.now();
    button.dataset.holding = "";
    if (fill) {
      if (reduced) fill.style.scale = "1 1";
      else {
        animation = fill.animate([{ scale: "0 1" }, { scale: "1 1" }], {
          duration,
          easing: "cubic-bezier(.45,0,.6,1)",
          fill: "forwards"
        });
      }
    }
    timer = setTimeout(() => {
      if (!button.hasAttribute("data-holding")) return;
      delete button.dataset.holding;
      animation?.cancel();
      animation = null;
      if (fill) fill.style.scale = "1 1";
      button.dataset.done = "";
      if (label) label.style.opacity = "0";
      if (check) check.style.strokeDashoffset = "0";
      onFired?.();
      button.click();
      setTimeout(() => {
        delete button.dataset.done;
        if (label) label.style.opacity = "";
        if (check) check.style.strokeDashoffset = "24";
        if (fill) fill.style.scale = "0 1";
      }, 1200);
    }, duration);
  };

  button.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    start();
  });
  for (const type of ["pointerup", "pointerleave", "pointercancel"]) {
    button.addEventListener(type, reset);
  }
  button.addEventListener("contextmenu", (event) => event.preventDefault());
  button.addEventListener("keydown", (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    start();
  });
  button.addEventListener("keyup", (event) => {
    if (event.key === " " || event.key === "Enter") reset();
  });
  return button;
}

export function promptDialog({
  title,
  label,
  value = "",
  placeholder = "",
  type = "text",
  multiline = false,
  okText
} = {}) {
  return new Promise((resolve) => {
    let result = null;
    const input = multiline
      ? h("textarea", { class: "textarea", placeholder, value: value })
      : h("input", { class: "input", type, placeholder, value: value, autocomplete: "off" });
    if (multiline) input.value = value;
    const submit = () => {
      result = input.value;
      handle.close();
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !multiline) {
        event.preventDefault();
        submit();
      }
    });
    const handle = openModal({
      title,
      body: [label ? h("label", { class: "field" }, h("span", { class: "field__label" }, label), input) : input],
      footer: [
        h("button", { class: "btn", onclick: () => handle.close() }, L("取消", "Cancel")),
        h("button", { class: "btn btn--primary", onclick: submit }, okText ?? L("确定", "OK"))
      ],
      onClose: () => resolve(result)
    });
    setTimeout(() => input.focus(), 40);
  });
}

/** Run an async action with a loader inside `button`, disabling it meanwhile. */
export async function withBusy(button, task) {
  const original = button.innerHTML;
  button.disabled = true;
  button.innerHTML = "";
  button.append(paperFold({ size: 16, period: 1.6 }));
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
}

export function loadingBlock(text = L("加载中…", "Loading…")) {
  return h("div", { class: "loading-block" }, paperFold({ size: 52 }), h("span", null, text));
}
