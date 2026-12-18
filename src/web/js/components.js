// Components copied from UI Moments (MIT, https://github.com/guanmo-ai/ui-moments).
// Each factory builds the same markup the gallery demos use, so the panel looks
// and behaves like the library instead of generic dashboard widgets.

import { h, L, bindHold, toast } from "./ui.js";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const motionEnabled = () => !reducedMotion.matches;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* ---------------------------------------------------------------- Ink Switch */

export function createInkSwitch({ checked = false, label = "", onChange } = {}) {
  const fill = h("span", { class: "ink-fill", "aria-hidden": "true" });
  const splash = h(
    "span",
    { class: "ink-splash", "aria-hidden": "true" },
    h("i"),
    h("i"),
    h("i")
  );
  const knob = h("span", { class: "ink-knob", "aria-hidden": "true" });
  const button = h(
    "button",
    { class: "ink", type: "button", role: "switch", "aria-checked": String(checked), "aria-label": label },
    fill,
    splash,
    knob
  );
  let motions = [];

  function cancel() {
    motions.forEach((motion) => motion.cancel());
    motions = [];
  }

  button.addEventListener("click", () => {
    const on = button.getAttribute("aria-checked") !== "true";
    button.setAttribute("aria-checked", String(on));
    cancel();
    if (motionEnabled()) {
      const easing = "cubic-bezier(.2,.75,.25,1)";
      motions.push(
        knob.animate(
          [
            { scale: "1 1" },
            { scale: "1.3 .84", offset: 0.32 },
            { scale: ".94 1.06", offset: 0.68 },
            { scale: "1 1" }
          ],
          { duration: 520, easing: "cubic-bezier(.3,.7,.4,1)" }
        )
      );
      if (on) {
        motions.push(
          fill.animate(
            [
              { clipPath: "circle(0px at 15px 50%)" },
              { clipPath: "circle(10px at 15px 50%)", offset: 0.18 },
              { clipPath: "circle(56px at 15px 50%)" }
            ],
            { duration: 640, easing }
          )
        );
        splash.querySelectorAll("i").forEach((drop, index) => {
          const angle = ((-60 + index * 60) * Math.PI) / 180;
          const x = Math.cos(angle) * (16 + index * 4);
          const y = Math.sin(angle) * 12;
          motions.push(
            drop.animate(
              [
                { opacity: 1, transform: "translate(0,0) scale(1)" },
                { opacity: 1, transform: `translate(${x}px,${y}px) scale(.9)`, offset: 0.55 },
                { opacity: 0, transform: `translate(${x * 1.25}px,${y * 1.25}px) scale(0)` }
              ],
              { duration: 460, delay: 40 + index * 30, easing: "cubic-bezier(.2,.8,.3,1)" }
            )
          );
        });
      } else {
        motions.push(
          fill.animate(
            [
              { clipPath: "circle(56px at 41px 50%)" },
              { clipPath: "circle(14px at 41px 50%)", offset: 0.7 },
              { clipPath: "circle(0px at 41px 50%)" }
            ],
            { duration: 460, easing: "cubic-bezier(.5,0,.3,1)" }
          )
        );
      }
    } else {
      fill.style.clipPath = on ? "circle(56px at 41px 50%)" : "circle(0 at 15px 50%)";
    }
    onChange?.(on);
  });

  return {
    el: button,
    get value() {
      return button.getAttribute("aria-checked") === "true";
    },
    set(value) {
      button.setAttribute("aria-checked", String(Boolean(value)));
    }
  };
}

/** Label + Ink Switch row used by config forms. */
export function switchRow(label, checked, onChange) {
  const control = createInkSwitch({ checked, label, onChange });
  return {
    control,
    el: h(
      "div",
      { class: "switch-row", style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", marginBottom: "14px" } },
      h("span", { style: { color: "var(--muted)", fontSize: "12px" } }, label),
      control.el
    )
  };
}

/* ------------------------------------------------------------ Hold to Confirm */

export function createHoldButton({ label, onConfirm } = {}) {
  const fill = h("span", { class: "hold-fill", "aria-hidden": "true" });
  const labelEl = h(
    "span",
    { class: "hold-label" },
    h("span", {
      html: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2m-6.5 0 .7 10h7.6l.7-10M8.5 9v4.5m3-4.5v4.5"/></svg>'
    }),
    h("span", null, label || L("按住确认", "Hold to confirm"))
  );
  const check = h("svg", {
    class: "hold-check",
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
    html: '<path d="M5 12.5l4.5 4.5L19 7.5"/>'
  });
  const button = h("button", { class: "hold", type: "button" }, fill, labelEl, check);
  bindHold(button, { onFired: onConfirm });
  return { el: h("span", { class: "hold-wrap" }, button), button };
}

/* ---------------------------------------------------------------- Leaf Tabs */

export function createLeafTabs({ tabs, active = 0, onChange } = {}) {
  const leaf = h("span", { class: "tab-leaf", "aria-hidden": "true" });
  const root = h("div", { class: "tabs", role: "tablist" }, leaf);
  const buttons = tabs.map((tab, index) =>
    h(
      "button",
      {
        type: "button",
        role: "tab",
        "aria-selected": String(index === active),
        tabindex: index === active ? "0" : "-1"
      },
      tab.label
    )
  );
  buttons.forEach((button) => root.append(button));

  let index = active;

  function place(animate = false) {
    const button = buttons[index];
    if (!button || !button.offsetWidth) return;
    const left = button.offsetLeft - 3;
    const width = button.offsetWidth;
    const from = leaf.getBoundingClientRect().left - root.getBoundingClientRect().left - 3;
    leaf.style.width = `${width}px`;
    leaf.style.transform = `translateX(${left}px)`;
    if (animate && motionEnabled()) {
      const to = left;
      const direction = to >= from ? -180 : 180;
      leaf.animate(
        [
          { transform: `translateX(${from}px) rotateY(0deg)`, filter: "brightness(1)" },
          {
            transform: `translateX(${(from + to) / 2}px) translateZ(14px) rotateY(${direction / 2}deg) scaleY(1.06)`,
            filter: "brightness(.86)",
            offset: 0.5
          },
          { transform: `translateX(${to}px) rotateY(${direction}deg)`, filter: "brightness(1)" }
        ],
        { duration: 460, easing: "cubic-bezier(.45,.05,.25,1)" }
      );
    }
  }

  function select(next, focus = false) {
    next = clamp(next, 0, buttons.length - 1);
    if (next === index) return;
    const previous = index;
    index = next;
    buttons.forEach((button, position) => {
      button.setAttribute("aria-selected", String(position === index));
      button.tabIndex = position === index ? 0 : -1;
    });
    if (focus) buttons[index].focus();
    place(true);
    onChange?.(tabs[index], index, previous);
  }

  root.addEventListener("click", (event) => {
    const button = event.target.closest('[role="tab"]');
    if (button) select(buttons.indexOf(button));
  });
  root.addEventListener("keydown", (event) => {
    const last = buttons.length - 1;
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select((next + buttons.length) % buttons.length, true);
  });

  const observer = new ResizeObserver(() => place(false));
  observer.observe(root);
  requestAnimationFrame(() => place(false));

  return {
    el: root,
    select,
    place,
    dispose() {
      observer.disconnect();
    }
  };
}

/* ------------------------------------------------------------ Odometer Stepper */

export function createStepper({ value = 0, min = 0, max = 65535, onChange } = {}) {
  const digits = Math.max(1, String(max).length);
  const columns = [];
  const reels = h("div", {
    class: "reels",
    role: "spinbutton",
    tabindex: "0",
    "aria-valuemin": String(min),
    "aria-valuemax": String(max),
    "aria-valuenow": String(value)
  });
  for (let i = 0; i < digits; i++) {
    const strip = h("span", { class: "strip" });
    for (let digit = 0; digit <= 9; digit++) strip.append(h("span", null, String(digit)));
    const reel = h("span", { class: "reel", "aria-hidden": "true" }, strip);
    reels.append(reel);
    columns.push({ strip, reel });
  }

  let current = clamp(Number(value) || 0, min, max);

  function render() {
    const text = String(current).padStart(digits, "0");
    reels.setAttribute("aria-valuenow", String(current));
    columns.forEach((column, index) => {
      const digit = Number(text[index]);
      column.strip.style.transform = `translateY(-${digit * 10}%)`;
      column.reel.toggleAttribute("data-zero", digit === 0 && index < text.length - String(current).length);
    });
  }

  function set(next) {
    const clamped = clamp(Number(next) || 0, min, max);
    if (clamped === current) return;
    current = clamped;
    render();
    onChange?.(current);
  }

  const minus = h(
    "button",
    { class: "step", type: "button", "aria-label": "Decrease", html: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg>' }
  );
  const plus = h(
    "button",
    { class: "step", type: "button", "aria-label": "Increase", html: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9M8 3.5v9"/></svg>' }
  );

  function bindRepeat(button, delta) {
    let timer = null;
    let interval = null;
    const stop = () => {
      clearTimeout(timer);
      clearInterval(interval);
      timer = interval = null;
    };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      set(current + delta);
      timer = setTimeout(() => {
        interval = setInterval(() => set(current + delta), 80);
      }, 380);
    });
    for (const type of ["pointerup", "pointerleave", "pointercancel"]) {
      button.addEventListener(type, stop);
    }
  }
  bindRepeat(minus, -1);
  bindRepeat(plus, 1);
  reels.addEventListener("keydown", (event) => {
    const delta = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    set(current + delta);
  });

  const el = h("div", { class: "stepper" }, minus, reels, plus);
  render();

  return {
    el,
    get value() {
      return current;
    },
    set
  };
}

/* -------------------------------------------------------------- Tide Progress */

export function createTide({ value = 0 } = {}) {
  const canvas = h("canvas", { "aria-hidden": "true" });
  const button = h("button", { class: "tide", type: "button", "aria-label": "Progress" }, canvas);
  const context = canvas.getContext("2d");
  let target = clamp(value, 0, 1);
  let level = target;
  let velocity = 0;
  let slosh = 0.02;
  let phase = 0;
  let frame = 0;
  let last = 0;
  let size = 0;
  let ratio = 1;
  let colors = null;
  let running = false;

  function readColors() {
    const style = getComputedStyle(document.documentElement);
    colors = Object.fromEntries(
      ["accent", "on-accent", "ink", "accent-soft"].map((name) => [
        name,
        style.getPropertyValue("--" + name).trim()
      ])
    );
  }

  function resize() {
    ratio = Math.min(devicePixelRatio || 1, 2);
    size = button.clientWidth || 116;
    canvas.width = Math.round(size * ratio);
    canvas.height = Math.round(size * ratio);
    draw();
  }

  function surface(offset, amplitude, tilt) {
    const base = size * (1 - level);
    context.beginPath();
    context.moveTo(0, size);
    for (let x = 0; x <= size; x += 2) {
      const t = x / size;
      context.lineTo(
        x,
        base +
          Math.sin(t * Math.PI * 2.2 + phase + offset) * amplitude * size +
          (t - 0.5) * tilt * size
      );
    }
    context.lineTo(size, size);
    context.closePath();
  }

  function label(color) {
    context.fillStyle = color;
    context.font = `650 ${Math.round(size * 0.2)}px Geist, system-ui, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(Math.round(level * 100) + "%", size / 2, size / 2 + 1);
  }

  function draw() {
    if (!size || !colors) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size, size);
    const amplitude = level <= 0.002 || level >= 0.998 ? 0 : slosh;
    const tilt = clamp(velocity * 0.5, -0.25, 0.25);
    surface(1.6, amplitude * 0.8, -tilt * 0.6);
    context.fillStyle = colors["accent-soft"];
    context.fill();
    label(colors.ink);
    context.save();
    surface(0, amplitude, tilt);
    context.fillStyle = colors.accent;
    context.fill();
    context.clip();
    label(colors["on-accent"]);
    context.restore();
  }

  function step(now) {
    const dt = Math.min(0.034, (now - last) / 1000 || 0.016);
    last = now;
    const acceleration = 46 * (target - level) - 10.5 * velocity;
    velocity += acceleration * dt;
    level = clamp(level + velocity * dt, 0, 1);
    slosh += (0.016 + Math.min(0.09, Math.abs(velocity) * 0.22) - slosh) * Math.min(1, dt * 3.2);
    phase += dt * (2.2 + Math.abs(velocity) * 6);
    draw();
    if (running) frame = requestAnimationFrame(step);
  }

  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  const observer = new ResizeObserver(() => resize());
  observer.observe(button);
  readColors();
  resize();
  start();

  return {
    el: button,
    set(next) {
      target = clamp(Number(next) || 0, 0, 1);
      button.setAttribute("aria-label", `Progress ${Math.round(target * 100)}%`);
      start();
    },
    dispose() {
      running = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
    }
  };
}

/* --------------------------------------------------------------- Paper Fold moved to ui.js */

/* ---------------------------------------------------------------- Copy Button */

export function createCopyButton(text, label = L("复制", "Copy")) {
  const icon = h(
    "span",
    { class: "copy-icon", "aria-hidden": "true" },
    h("svg", {
      class: "clip",
      viewBox: "0 0 20 20",
      html: '<rect x="6.5" y="6.5" width="10" height="10" rx="2.5"/><path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5"/>'
    }),
    h("svg", { class: "check", viewBox: "0 0 20 20", html: '<path d="M4.5 10.5l3.5 3.5 7.5-8"/>' })
  );
  async function copy(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        // plain http on a LAN address blocks the async clipboard API
      }
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (error) {
      return false;
    }
  }
  const button = h(
    "button",
    {
      class: "btn copy",
      type: "button",
      onclick: async () => {
        const ok = await copy(text);
        if (!ok) {
          toast(L("复制失败，请手动选择复制", "Copy failed; select and copy manually"), "error");
          return;
        }
        button.dataset.done = "";
        clearTimeout(button.__timer);
        button.__timer = setTimeout(() => delete button.dataset.done, 1600);
      }
    },
    icon,
    h("span", null, label)
  );
  return button;
}
