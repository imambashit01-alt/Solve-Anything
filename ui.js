/**
 * Solve Anything — UI overlay
 *
 * Black/white minimalist panel (shadow DOM, so site CSS can't touch it).
 * Shortcuts: `S` = solve, `A` = solve all, `Alt+S` = show/hide UI.
 */
(() => {
  const NC = (window.NC = window.NC || {});
  const AI = NC.ai;
  if (!AI) return;

  const PRESETS = AI.presets;
  const ACTIVE_STATES = new Set(["reading", "capturing", "thinking", "clicking"]);

  const state = {
    hidden: false,
    status: "idle",
    startedAt: 0,
    timer: null,
  };

  /* ------------------------------------------------------------------ *
   * Markup
   * ------------------------------------------------------------------ */

  const host = document.createElement("div");
  host.id = "nc-ai-host";
  host.style.cssText =
    "all: initial; position: fixed; inset: 0; width: 0; height: 0; z-index: 2147483647;";

  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      [hidden] { display: none !important; }

      .panel {
        position: fixed; top: var(--nc-top, 72px); left: var(--nc-left, 50%); transform: translateX(-50%);
        width: min(560px, calc(100vw - 24px));
        background: #050505; color: #f2f2f2;
        border: 1px solid #262626; border-radius: 12px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px; line-height: 1.45;
        box-shadow: 0 18px 50px rgba(0, 0, 0, 0.65);
        overflow: hidden; user-select: text;
        animation: drop 0.18s ease-out;
      }
      .panel.dragging { animation: none; }
      .head {
        display: flex; align-items: center; gap: 10px;
        padding: 9px 12px; border-bottom: 1px solid #1c1c1c;
        cursor: move; touch-action: none;
      }
      .head .icon { cursor: pointer; }
      .head .brand { cursor: move; }
      .brand {
        display: flex; align-items: center; gap: 8px; flex-shrink: 0;
        font-size: 10px; letter-spacing: 0.14em; color: #fff;
      }
      .brand .sep { color: #555; }
      .dot {
        width: 6px; height: 6px; border-radius: 50%;
        background: #6b6b6b; transition: background 0.2s;
      }
      .dot.on { background: #fff; box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.1); }
      .head-mid {
        flex: 1; min-width: 0; display: flex; align-items: center;
        justify-content: center; gap: 8px;
      }
      .status-text {
        color: #bdbdbd; font-size: 10px; white-space: nowrap;
        overflow: hidden; text-overflow: ellipsis;
      }
      .elapsed { color: #666; font-variant-numeric: tabular-nums; flex-shrink: 0; }
      .head-actions { display: flex; gap: 6px; flex-shrink: 0; }
      .icon {
        width: 22px; height: 22px; line-height: 1; cursor: pointer;
        background: transparent; color: #8a8a8a;
        border: 1px solid #222; border-radius: 5px; font-size: 12px;
      }
      .icon:hover { color: #fff; border-color: #555; }

      .body { display: flex; flex-direction: column; gap: 9px; padding: 10px 12px 12px; }

      .answer {
        border: 1px solid #2a2a2a; border-left: 3px solid #fff;
        border-radius: 8px; padding: 9px 12px; background: #0b0b0b;
      }
      .answer-label {
        margin-bottom: 4px; color: #777; font-size: 9px;
        letter-spacing: 0.16em;
      }
      .answer-text {
        color: #fff; font-size: 13px; line-height: 1.5;
        white-space: pre-wrap; word-break: break-word;
        max-height: 38vh; overflow: auto;
      }

      .thinking {
        position: relative; overflow: hidden;
        display: flex; align-items: center; gap: 10px;
        padding: 8px 10px; border: 1px solid #1e1e1e; border-radius: 7px;
        background: #0b0b0b;
      }
      .thinking::after {
        content: ""; position: absolute; left: 0; top: 0; height: 1px; width: 40%;
        background: linear-gradient(90deg, transparent, #fff, transparent);
        animation: scan 1.4s linear infinite;
      }
      .bars { display: flex; align-items: flex-end; gap: 3px; height: 14px; }
      .bars i {
        display: block; width: 3px; height: 5px; background: #fff;
        animation: bar 1s infinite ease-in-out;
      }
      .bars i:nth-child(2) { animation-delay: 0.12s; }
      .bars i:nth-child(3) { animation-delay: 0.24s; }
      .bars i:nth-child(4) { animation-delay: 0.36s; }
      .think-label { color: #fff; font-size: 10px; letter-spacing: 0.08em; }
      .dots b { animation: blink 1.2s infinite; }
      .dots b:nth-child(2) { animation-delay: 0.2s; }
      .dots b:nth-child(3) { animation-delay: 0.4s; }

      .answer-text:empty::before {
        content: "belum ada jawaban — tekan SOLVE";
        color: #555; font-size: 11px;
      }

      .actions { display: flex; gap: 8px; }
      .btn {
        flex: 1; padding: 8px 10px; cursor: pointer;
        background: #0d0d0d; color: #eaeaea;
        border: 1px solid #2a2a2a; border-radius: 6px;
        font-family: inherit; font-size: 10px; letter-spacing: 0.08em;
      }
      .btn:hover { background: #141414; border-color: #666; }
      .btn.primary { background: #fff; color: #000; border-color: #fff; font-weight: 600; }
      .btn.primary:hover { background: #d9d9d9; }
      kbd {
        margin-left: 4px; padding: 0 3px; font-size: 9px; opacity: 0.7;
        border: 1px solid currentColor; border-radius: 3px;
      }

      .settings {
        display: flex; flex-direction: column; gap: 6px;
        padding: 10px; background: #080808;
        border: 1px solid #1c1c1c; border-radius: 7px;
      }
      .settings label {
        color: #7a7a7a; font-size: 9px;
        letter-spacing: 0.1em; text-transform: uppercase;
      }
      .settings input, .settings select {
        width: 100%; padding: 6px 8px; outline: none;
        background: #000; color: #fff;
        border: 1px solid #262626; border-radius: 5px;
        font-family: inherit; font-size: 11px;
      }
      .settings input:focus, .settings select:focus { border-color: #777; }
      .settings .row { display: flex; gap: 6px; }
      .settings .check {
        display: flex; align-items: center; gap: 7px; cursor: pointer;
        color: #bdbdbd; font-size: 10px; letter-spacing: 0; text-transform: none;
      }
      .settings .check input { width: auto; margin: 0; accent-color: #fff; }
      .hint { color: #555; text-transform: none; letter-spacing: 0; }

      @keyframes pulse { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }
      @keyframes bar { 0%, 100% { height: 5px; opacity: 0.4; } 50% { height: 14px; opacity: 1; } }
      @keyframes scan { 0% { transform: translateX(-100%); } 100% { transform: translateX(300%); } }
      @keyframes blink { 0%, 100% { opacity: 0.2; } 50% { opacity: 1; } }
      @keyframes drop {
        from { opacity: 0; transform: translate(-50%, -8px); }
        to { opacity: 1; transform: translate(-50%, 0); }
      }
    </style>

    <div class="panel">
      <div class="head">
        <div class="brand"><span class="dot"></span>SOLVE<span class="sep">/</span>ANYTHING</div>
        <div class="head-mid">
          <span class="status-text">siap</span>
          <span class="elapsed"></span>
        </div>
        <div class="head-actions">
          <button class="icon" data-act="settings" title="Settings">&#9881;</button>
          <button class="icon" data-act="hide" title="Hide (Alt+S)">&#8211;</button>
        </div>
      </div>

      <div class="body">
        <div class="answer">
          <div class="answer-label">JAWABAN</div>
          <div class="answer-text"></div>
        </div>

        <div class="thinking" hidden>
          <div class="bars"><i></i><i></i><i></i><i></i></div>
          <div class="think-label">thinking<span class="dots"><b>.</b><b>.</b><b>.</b></span></div>
        </div>

        <div class="settings" hidden>
          <label>provider</label>
          <select class="preset"></select>
          <label>model</label>
          <input class="model" placeholder="gemini-2.5-flash" spellcheck="false">
          <label>base url <span class="hint">(openai-compatible)</span></label>
          <input class="baseUrl" placeholder="https://..." spellcheck="false">
          <label>api key</label>
          <input class="apiKey" type="password" placeholder="..." spellcheck="false">
          <label class="check">
            <input class="autoNext" type="checkbox">
            auto lanjut ke soal berikutnya
          </label>
          <label class="check">
            <input class="autoSubmit" type="checkbox">
            auto submit lalu lanjut soal baru
          </label>
          <div class="row">
            <button class="btn primary" data-act="save">SAVE</button>
            <button class="btn" data-act="close">CLOSE</button>
          </div>
        </div>

        <div class="actions">
          <button class="btn primary" data-act="solve">SOLVE <kbd>S</kbd></button>
          <button class="btn" data-act="all">ALL <kbd>A</kbd></button>
          <button class="btn" data-act="settings">SETTINGS</button>
        </div>
      </div>
    </div>
  `;

  const mount = document.documentElement || document.body;
  if (mount) {
    mount.appendChild(host);
  } else {
    document.addEventListener(
      "DOMContentLoaded",
      () => (document.documentElement || document.body)?.appendChild(host),
      { once: true }
    );
  }

  const $ = (selector) => shadow.querySelector(selector);

  /* ------------------------------------------------------------------ *
   * Panel position — draggable, starts below the quiz header so the
   * question-number tabs stay visible.
   * ------------------------------------------------------------------ */

  const panel = $(".panel");
  const POS_KEY = "nc-ai-panel-pos";

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

  const applyPosition = (left, top) => {
    if (!panel) return;
    panel.style.transform = "none";
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  };

  try {
    const saved = JSON.parse(localStorage.getItem(POS_KEY) || "null");
    if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
      applyPosition(
        clamp(saved.left, 4, Math.max(4, window.innerWidth - 80)),
        clamp(saved.top, 4, Math.max(4, window.innerHeight - 60))
      );
    }
  } catch {
    /* storage unavailable */
  }

  let dragState = null;

  const head = $(".head");
  head?.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (event.target.closest("[data-act]")) return;
    const rect = panel.getBoundingClientRect();
    dragState = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    panel.classList.add("dragging");
    event.preventDefault();
  });

  window.addEventListener(
    "pointermove",
    (event) => {
      if (!dragState) return;
      applyPosition(
        clamp(event.clientX - dragState.dx, 4, Math.max(4, window.innerWidth - 80)),
        clamp(event.clientY - dragState.dy, 4, Math.max(4, window.innerHeight - 60))
      );
    },
    true
  );

  window.addEventListener(
    "pointerup",
    () => {
      if (!dragState) return;
      dragState = null;
      panel.classList.remove("dragging");
      try {
        const rect = panel.getBoundingClientRect();
        localStorage.setItem(
          POS_KEY,
          JSON.stringify({ left: rect.left, top: rect.top })
        );
      } catch {
        /* storage unavailable */
      }
    },
    true
  );

  /* ------------------------------------------------------------------ *
   * Preset dropdown
   * ------------------------------------------------------------------ */

  const presetSelect = $(".preset");
  for (const [key, preset] of Object.entries(PRESETS)) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = preset.label;
    presetSelect.appendChild(option);
  }

  /* ------------------------------------------------------------------ *
   * State / log
   * ------------------------------------------------------------------ */

  const setState = (status, message) => {
    state.status = status;
    const isActive = ACTIVE_STATES.has(status);

    $(".status-text").textContent =
      status === "error" ? `! ${message || "error"}` : message || status;
    $(".thinking").hidden = !isActive;
    $(".dot").classList.toggle("on", isActive);

    if (isActive) {
      if (!state.timer) startTimer();
    } else {
      stopTimer();
      if (status === "done" || status === "error") $(".elapsed").textContent = "";
    }
  };

  const setAnswer = (value) => {
    const box = $(".answer-text");
    if (!box) return;
    if (Array.isArray(value)) value = value.filter(Boolean).join("\n");
    box.textContent = value ? String(value) : "";
  };

  /** Debug trace only — the visible panel shows the answer, not log noise. */
  const log = (message) => {
    if (window.NC_DEBUG) console.debug("[Solve Anything]", message);
  };

  const startTimer = () => {
    stopTimer();
    state.startedAt = Date.now();
    state.timer = setInterval(() => {
      const seconds = ((Date.now() - state.startedAt) / 1000).toFixed(1);
      $(".elapsed").textContent = `${seconds}s`;
    }, 100);
  };

  const stopTimer = () => {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
  };

  /* ------------------------------------------------------------------ *
   * Settings
   * ------------------------------------------------------------------ */

  const openSettings = async () => {
    const settings = await AI.getSettings();
    presetSelect.value = settings.preset;
    $(".model").value = settings.model || "";
    $(".baseUrl").value = settings.baseUrl || "";
    $(".apiKey").value = settings.apiKey || "";
    $(".autoNext").checked = Boolean(settings.autoNext);
    $(".autoSubmit").checked = Boolean(settings.autoSubmit);
    $(".settings").hidden = false;
  };

  const closeSettings = () => {
    $(".settings").hidden = true;
  };

  const saveSettings = async () => {
    const presetKey = presetSelect.value;
    const preset = PRESETS[presetKey] || PRESETS.custom;

    await AI.saveSettings({
      preset: presetKey,
      provider: preset.provider,
      model: $(".model").value.trim(),
      baseUrl: $(".baseUrl").value.trim(),
      apiKey: $(".apiKey").value.trim(),
      autoNext: $(".autoNext").checked,
      autoSubmit: $(".autoSubmit").checked,
    });

    log("settings disimpan");
    closeSettings();
    setState("idle", "siap");
  };

  presetSelect.addEventListener("change", () => {
    const preset = PRESETS[presetSelect.value] || PRESETS.custom;
    $(".model").value = preset.model || "";
    $(".baseUrl").value = preset.baseUrl || "";
  });

  /* ------------------------------------------------------------------ *
   * Visibility
   * ------------------------------------------------------------------ */

  const setHidden = (hidden) => {
    state.hidden = hidden;
    $(".panel").hidden = hidden;
  };

  /**
   * Viewport rectangle of the panel (CSS pixels).
   *
   * ai.js uses it to paint over the panel in the screenshot instead of
   * hiding the panel while capturing — hiding caused a visible flicker on
   * every solve.
   */
  const panelRect = () => {
    const panel = $(".panel");
    if (!panel || panel.hidden) return null;
    try {
      const rect = panel.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    } catch {
      return null;
    }
  };

  /* ------------------------------------------------------------------ *
   * Events
   * ------------------------------------------------------------------ */

  shadow.addEventListener("click", (event) => {
    const button = event.target.closest("[data-act]");
    if (!button) return;

    const action = button.dataset.act;
    if (action === "solve") AI.solve();
    else if (action === "all") AI.solveAll?.();
    else if (action === "settings") openSettings();
    else if (action === "close") closeSettings();
    else if (action === "save") saveSettings();
    else if (action === "hide") setHidden(true);
  });

  window.addEventListener(
    "keydown",
    (event) => {
      const path = event.composedPath ? event.composedPath() : [];
      const target = path[0] || event.target;
      const nonTextInputs = [
        "radio",
        "checkbox",
        "button",
        "submit",
        "reset",
        "range",
        "color",
        "file",
      ];
      const typing =
        target &&
        (target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          (target.tagName === "INPUT" && !nonTextInputs.includes(target.type)));

      if (event.altKey && event.code === "KeyS") {
        event.preventDefault();
        event.stopPropagation();
        setHidden(!state.hidden);
        return;
      }

      if (
        (event.key === "s" || event.key === "S") &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !typing
      ) {
        event.preventDefault();
        AI.solve();
        return;
      }

      if (
        (event.key === "a" || event.key === "A") &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !typing
      ) {
        event.preventDefault();
        AI.solveAll?.();
      }
    },
    true
  );

  /* Keys forwarded from quiz iframes (see keys.js). */
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.__ncKey === "solve") AI.solve();
    else if (data.__ncKey === "all") AI.solveAll?.();
    else if (data.__ncKey === "toggle") setHidden(!state.hidden);
  });

  /* ------------------------------------------------------------------ *
   * Public API for ai.js
   * ------------------------------------------------------------------ */

  NC.ui = { setState, setAnswer, log, openSettings, panelRect };

  /* ------------------------------------------------------------------ *
   * Boot
   * ------------------------------------------------------------------ */

  (async () => {
    const settings = await AI.getSettings();
    const preset = PRESETS[settings.preset] || PRESETS.custom;

    if (preset.needKey && !settings.apiKey) {
      setState("idle", "isi API key dulu");
      log("buka SETTINGS untuk API key");
    } else {
      setState("idle", "siap");
    }
  })();
})();
