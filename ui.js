/**
 * Solve Anything — UI overlay
 *
 * Black retro-modern panel (shadow DOM, so site CSS can't touch it).
 * Two panes: AUTO (solve the current question) and CHAT (ask the model
 * about the question, options and figures on screen).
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
    tab: "auto",
  };

  const chat = {
    messages: [],
    busy: false,
  };

  const version = (() => {
    try {
      return chrome.runtime.getManifest().version;
    } catch {
      return "";
    }
  })();

  /* ------------------------------------------------------------------ *
   * Markup
   * ------------------------------------------------------------------ */

  const host = document.createElement("div");
  host.id = "nc-ai-host";
  host.style.cssText =
    "all: initial; position: fixed; inset: 0; width: 0; height: 0; z-index: 2147483647;";

  const shadow = host.attachShadow({ mode: "open" });

  /**
   * Static panel markup.
   *
   * SECURITY: this is a literal constant. It is never built from page text,
   * AI output, settings, storage or any other untrusted value. Everything
   * dynamic (answer, chat transcript, status, version) is written with
   * `textContent` / `.value`, so untrusted strings can never become HTML.
   * `test/static-markup.test.js` fails the build if an interpolation or an
   * inline event handler is ever added to this constant.
   */
  const PANEL_HTML = `
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      [hidden] { display: none !important; }

      .panel {
        --accent: #f5c451;
        --accent-soft: rgba(245, 196, 81, 0.16);
        --ink: #ece7dc;
        --muted: #8b877c;
        --line: rgba(255, 255, 255, 0.08);

        position: fixed; top: var(--nc-top, 72px); left: var(--nc-left, 50%);
        transform: translateX(-50%);
        width: min(600px, calc(100vw - 24px));
        max-height: calc(100vh - 96px);
        display: flex; flex-direction: column;

        color: var(--ink);
        background:
          radial-gradient(120% 70% at 50% -10%, rgba(245, 196, 81, 0.09), transparent 58%),
          radial-gradient(90% 60% at 100% 0%, rgba(255, 255, 255, 0.05), transparent 62%),
          linear-gradient(180deg, #101012 0%, #0a0a0c 48%, #070708 100%);
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: 16px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px; line-height: 1.5;
        box-shadow:
          inset 0 1px 0 rgba(255, 255, 255, 0.10),
          inset 0 -1px 0 rgba(0, 0, 0, 0.75),
          0 26px 64px -16px rgba(0, 0, 0, 0.88),
          0 0 90px -40px rgba(245, 196, 81, 0.55);
        overflow: hidden; user-select: text;
        animation: drop 0.18s ease-out;
      }
      /* Subtle CRT scanlines: texture without washing out the text. */
      .panel::after {
        content: ""; position: absolute; inset: 0; pointer-events: none;
        border-radius: inherit; opacity: 0.5;
        background: repeating-linear-gradient(
          0deg,
          rgba(255, 255, 255, 0.022) 0 1px,
          transparent 1px 4px
        );
      }
      .panel.dragging { animation: none; }

      .head {
        display: flex; align-items: center; gap: 10px;
        padding: 10px 12px 9px;
        border-bottom: 1px solid var(--line);
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.035), transparent);
        cursor: move; touch-action: none; flex-shrink: 0;
      }
      .brand { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
      .logo {
        width: 20px; height: 20px; display: grid; place-items: center;
        border: 1px solid rgba(245, 196, 81, 0.55); border-radius: 6px;
        color: var(--accent); font-size: 11px; line-height: 1;
        background: rgba(245, 196, 81, 0.08);
        box-shadow: 0 0 14px -4px rgba(245, 196, 81, 0.6),
                    inset 0 0 10px -6px rgba(245, 196, 81, 0.9);
      }
      .brand-text {
        font-size: 9.5px; letter-spacing: 0.16em; color: #f6f2e8;
        white-space: nowrap;
      }
      .brand-text .sep { color: rgba(245, 196, 81, 0.75); margin: 0 1px; }
      .head-mid {
        flex: 1; min-width: 0; display: flex; align-items: center;
        justify-content: center; gap: 7px;
      }
      .dot {
        width: 6px; height: 6px; border-radius: 50%;
        background: #4a4a4e; flex-shrink: 0; transition: background 0.2s, box-shadow 0.2s;
      }
      .dot.on {
        background: var(--accent);
        box-shadow: 0 0 0 3px rgba(245, 196, 81, 0.12), 0 0 12px rgba(245, 196, 81, 0.7);
        animation: breathe 1.6s ease-in-out infinite;
      }
      .status-text {
        color: #bfbaad; font-size: 10px; white-space: nowrap;
        overflow: hidden; text-overflow: ellipsis;
      }
      .elapsed { color: #6d6a63; font-variant-numeric: tabular-nums; font-size: 10px; flex-shrink: 0; }
      .ver { color: #57554f; font-size: 9px; letter-spacing: 0.08em; flex-shrink: 0; }
      .head-actions { display: flex; gap: 6px; flex-shrink: 0; }
      .icon {
        width: 22px; height: 22px; line-height: 1; cursor: pointer;
        background: rgba(255, 255, 255, 0.02); color: #93908a;
        border: 1px solid rgba(255, 255, 255, 0.09); border-radius: 6px; font-size: 12px;
        transition: color 0.15s, border-color 0.15s, background 0.15s;
      }
      .icon:hover { color: #fff; border-color: rgba(245, 196, 81, 0.45); background: rgba(245, 196, 81, 0.06); }

      .tabs {
        display: flex; gap: 4px; margin: 10px 12px 0; padding: 3px;
        background: rgba(0, 0, 0, 0.55);
        border: 1px solid rgba(255, 255, 255, 0.06);
        border-radius: 9px; flex-shrink: 0;
      }
      .tab {
        flex: 0 0 auto; min-width: 86px; padding: 6px 14px;
        border: 1px solid transparent; border-radius: 6px; cursor: pointer;
        background: transparent; color: #7c786f; font-family: inherit;
        font-size: 9px; letter-spacing: 0.16em;
        transition: color 0.15s, background 0.15s, border-color 0.15s, box-shadow 0.15s;
      }
      .tab:hover { color: #d8d2c5; }
      .tab.active {
        color: #ffd98a;
        background: linear-gradient(180deg, rgba(245, 196, 81, 0.16), rgba(245, 196, 81, 0.05));
        border-color: rgba(245, 196, 81, 0.3);
        box-shadow: inset 0 0 16px -8px rgba(245, 196, 81, 0.9),
                    0 0 14px -8px rgba(245, 196, 81, 0.8);
      }

      .body {
        display: flex; flex-direction: column; gap: 9px;
        padding: 10px 12px 12px; overflow-y: auto; min-height: 0;
      }
      .pane { display: flex; flex-direction: column; gap: 9px; min-height: 0; }

      .answer {
        position: relative;
        border: 1px solid rgba(255, 255, 255, 0.09);
        border-left: 2px solid var(--accent);
        border-radius: 10px; padding: 9px 12px 10px;
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.035), rgba(255, 255, 255, 0.012));
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
      }
      .answer-label {
        margin-bottom: 5px; color: #8a867b; font-size: 8.5px; letter-spacing: 0.2em;
      }
      .answer-text {
        color: #faf7ee; font-size: 13px; line-height: 1.55;
        white-space: pre-wrap; word-break: break-word;
        max-height: 34vh; overflow: auto;
      }
      .answer-text:empty::before {
        content: "belum ada jawaban — tekan SOLVE";
        color: #625f58; font-size: 11px;
      }

      .thinking {
        position: relative; overflow: hidden;
        display: flex; align-items: center; gap: 10px;
        padding: 8px 10px; border: 1px solid rgba(255, 255, 255, 0.05);
        border-radius: 8px;
        background: linear-gradient(180deg, rgba(245, 196, 81, 0.05), rgba(0, 0, 0, 0.25));
      }
      .thinking::after {
        content: ""; position: absolute; left: 0; top: 0; height: 1px; width: 40%;
        background: linear-gradient(90deg, transparent, var(--accent), transparent);
        animation: scan 1.4s linear infinite;
      }
      .bars { display: flex; align-items: flex-end; gap: 3px; height: 14px; }
      .bars i {
        display: block; width: 3px; height: 5px; border-radius: 1px;
        background: var(--accent); opacity: 0.85;
        box-shadow: 0 0 8px -1px rgba(245, 196, 81, 0.8);
        animation: bar 1s infinite ease-in-out;
      }
      .bars i:nth-child(2) { animation-delay: 0.12s; }
      .bars i:nth-child(3) { animation-delay: 0.24s; }
      .bars i:nth-child(4) { animation-delay: 0.36s; }
      .think-label { color: #e9e4d8; font-size: 10px; letter-spacing: 0.1em; }
      .dots b { animation: blink 1.2s infinite; }
      .dots b:nth-child(2) { animation-delay: 0.2s; }
      .dots b:nth-child(3) { animation-delay: 0.4s; }

      .actions { display: flex; gap: 8px; }
      .btn {
        flex: 1; padding: 8px 10px; cursor: pointer;
        background: rgba(255, 255, 255, 0.025); color: #e7e2d6;
        border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px;
        font-family: inherit; font-size: 9.5px; letter-spacing: 0.1em;
        transition: background 0.15s, border-color 0.15s, transform 0.1s;
      }
      .btn:hover { background: rgba(255, 255, 255, 0.06); border-color: rgba(255, 255, 255, 0.26); }
      .btn:active { transform: translateY(1px); }
      .btn.primary {
        background: linear-gradient(180deg, #ffe3a6 0%, #f5c451 100%);
        color: #0b0b0c; border-color: #f5c451; font-weight: 700;
        box-shadow: 0 6px 18px -8px rgba(245, 196, 81, 0.75),
                    inset 0 1px 0 rgba(255, 255, 255, 0.55);
      }
      .btn.primary:hover { background: linear-gradient(180deg, #ffeec4 0%, #f8cf6c 100%); }
      kbd {
        margin-left: 4px; padding: 0 3px; font-size: 8.5px; opacity: 0.65;
        border: 1px solid currentColor; border-radius: 3px;
      }

      /* Chat */
      .messages {
        display: flex; flex-direction: column; gap: 7px;
        min-height: 96px; max-height: 34vh; overflow-y: auto;
        padding: 2px 2px 4px;
        scrollbar-width: thin;
      }
      .messages:empty::before {
        content: "tanya apa saja soal ini — AI bisa melihat teks, opsi, dan gambarnya.";
        color: #625f58; font-size: 10.5px; line-height: 1.6;
        padding: 10px 2px;
      }
      .msg {
        max-width: 88%; padding: 7px 10px; border-radius: 10px;
        font-size: 11px; line-height: 1.55; white-space: pre-wrap;
        word-break: break-word; animation: rise 0.16s ease-out;
      }
      .msg.user {
        align-self: flex-end; color: #0b0b0c;
        background: linear-gradient(180deg, #fbf6ea, #ece5d6);
        border-bottom-right-radius: 3px;
        box-shadow: 0 4px 14px -8px rgba(0, 0, 0, 0.9);
      }
      .msg.assistant {
        align-self: flex-start; color: #e9e4d8;
        background: linear-gradient(180deg, #141417, #0e0e11);
        border: 1px solid rgba(255, 255, 255, 0.09);
        border-bottom-left-radius: 3px;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
      }
      .msg.error {
        align-self: stretch; max-width: 100%;
        color: #ffd0c2; background: rgba(180, 46, 20, 0.12);
        border: 1px solid rgba(255, 120, 90, 0.35);
      }
      .msg.typing { display: flex; gap: 4px; align-items: center; padding: 10px 12px; }
      .msg.typing i {
        width: 4px; height: 4px; border-radius: 50%; background: var(--accent);
        animation: blink 1.1s infinite;
      }
      .msg.typing i:nth-child(2) { animation-delay: 0.15s; }
      .msg.typing i:nth-child(3) { animation-delay: 0.3s; }

      .chat-form { display: flex; gap: 6px; align-items: flex-end; }
      .chat-input {
        flex: 1; min-height: 36px; max-height: 104px; resize: none;
        padding: 8px 10px; outline: none;
        background: rgba(0, 0, 0, 0.55); color: #f2eee3;
        border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 9px;
        font-family: inherit; font-size: 11px; line-height: 1.5;
        transition: border-color 0.15s, box-shadow 0.15s;
      }
      .chat-input::placeholder { color: #615e57; }
      .chat-input:focus {
        border-color: rgba(245, 196, 81, 0.55);
        box-shadow: 0 0 0 3px rgba(245, 196, 81, 0.1);
      }
      .send {
        width: 36px; height: 36px; flex-shrink: 0; cursor: pointer;
        border-radius: 9px; border: 1px solid #f5c451;
        background: linear-gradient(180deg, #ffe3a6, #f5c451);
        color: #0b0b0c; font-size: 15px; line-height: 1;
        box-shadow: 0 6px 18px -8px rgba(245, 196, 81, 0.75);
      }
      .send:hover { background: linear-gradient(180deg, #ffeec4, #f8cf6c); }
      .send:disabled { opacity: 0.45; cursor: default; box-shadow: none; }
      .chat-foot {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        color: #5f5c55; font-size: 9px;
      }
      .link {
        background: none; border: 0; padding: 0; cursor: pointer;
        color: #7b776e; font-family: inherit; font-size: 9px;
        text-decoration: underline; text-underline-offset: 2px;
      }
      .link:hover { color: var(--accent); }

      /* Settings */
      .settings {
        display: flex; flex-direction: column; gap: 6px;
        padding: 11px; border-radius: 10px;
        background: rgba(0, 0, 0, 0.4);
        border: 1px solid rgba(255, 255, 255, 0.07);
      }
      .settings label {
        color: #8a867b; font-size: 8.5px;
        letter-spacing: 0.16em; text-transform: uppercase;
      }
      .settings input, .settings select {
        width: 100%; padding: 6px 8px; outline: none;
        background: rgba(0, 0, 0, 0.6); color: #f2eee3;
        border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 6px;
        font-family: inherit; font-size: 11px;
      }
      .settings input:focus, .settings select:focus {
        border-color: rgba(245, 196, 81, 0.55);
        box-shadow: 0 0 0 3px rgba(245, 196, 81, 0.08);
      }
      .settings .row { display: flex; gap: 6px; margin-top: 2px; }
      .settings .check {
        display: flex; align-items: center; gap: 7px; cursor: pointer;
        color: #bdb7aa; font-size: 10px; letter-spacing: 0; text-transform: none;
      }
      .settings .check input { width: auto; margin: 0; accent-color: #f5c451; }
      .hint { color: #5f5c55; text-transform: none; letter-spacing: 0; }

      @keyframes pulse { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }
      @keyframes bar { 0%, 100% { height: 5px; opacity: 0.45; } 50% { height: 14px; opacity: 1; } }
      @keyframes scan { 0% { transform: translateX(-100%); } 100% { transform: translateX(300%); } }
      @keyframes blink { 0%, 100% { opacity: 0.2; } 50% { opacity: 1; } }
      @keyframes breathe {
        0%, 100% { box-shadow: 0 0 0 3px rgba(245, 196, 81, 0.12), 0 0 10px rgba(245, 196, 81, 0.55); }
        50% { box-shadow: 0 0 0 5px rgba(245, 196, 81, 0.08), 0 0 18px rgba(245, 196, 81, 0.85); }
      }
      @keyframes drop {
        from { opacity: 0; transform: translate(-50%, -8px); }
        to { opacity: 1; transform: translate(-50%, 0); }
      }
      @keyframes rise {
        from { opacity: 0; transform: translateY(4px); }
        to { opacity: 1; transform: translateY(0); }
      }
    </style>

    <div class="panel">
      <div class="head">
        <div class="brand">
          <span class="logo">&#10003;</span>
          <span class="brand-text">SOLVE<span class="sep">/</span>ANYTHING</span>
        </div>
        <div class="head-mid">
          <span class="dot"></span>
          <span class="status-text">siap</span>
          <span class="elapsed"></span>
        </div>
        <span class="ver"></span>
        <div class="head-actions">
          <button class="icon" data-act="settings" title="Settings">&#9881;</button>
          <button class="icon" data-act="hide" title="Hide (Alt+S)">&#8211;</button>
        </div>
      </div>

      <div class="tabs">
        <button class="tab active" data-tab="auto">AUTO</button>
        <button class="tab" data-tab="chat">CHAT</button>
      </div>

      <div class="body">
        <section class="pane pane-auto">
          <div class="answer">
            <div class="answer-label">JAWABAN</div>
            <div class="answer-text"></div>
          </div>

          <div class="thinking" hidden>
            <div class="bars"><i></i><i></i><i></i><i></i></div>
            <div class="think-label">thinking<span class="dots"><b>.</b><b>.</b><b>.</b></span></div>
          </div>

          <div class="actions">
            <button class="btn primary" data-act="solve">SOLVE <kbd>S</kbd></button>
            <button class="btn" data-act="all">ALL <kbd>A</kbd></button>
            <button class="btn" data-act="settings">SETTINGS</button>
          </div>
        </section>

        <section class="pane pane-chat" hidden>
          <div class="messages" role="log" aria-live="polite"></div>
          <form class="chat-form">
            <textarea class="chat-input" rows="1" placeholder="tanya soal ini&hellip;"></textarea>
            <button class="send" type="submit" title="Kirim">&#8629;</button>
          </form>
          <div class="chat-foot">
            <span>Enter kirim &middot; Shift+Enter baris baru</span>
            <button class="link" type="button" data-act="clear">clear</button>
          </div>
        </section>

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
      </div>
    </div>
  `;

  // Parse into an inert <template>: static markup only, then move the fragment
  // into the shadow root. No script, handler or network side effect can run
  // during parsing, and no untrusted value is ever part of PANEL_HTML.
  const panelTemplate = document.createElement("template");
  panelTemplate.innerHTML = PANEL_HTML;
  shadow.append(panelTemplate.content);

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

  if (version) $(".ver").textContent = `v${version}`;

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
   * Tabs
   * ------------------------------------------------------------------ */

  const showTab = (tab) => {
    state.tab = tab;
    $(".pane-auto").hidden = tab !== "auto";
    $(".pane-chat").hidden = tab !== "chat";
    for (const button of shadow.querySelectorAll("[data-tab]")) {
      button.classList.toggle("active", button.dataset.tab === tab);
    }
    if (tab === "chat") {
      setTimeout(() => $(".chat-input")?.focus(), 30);
      scrollChat();
    }
  };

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
   * Chat pane
   * ------------------------------------------------------------------ */

  const messagesBox = $(".messages");

  const scrollChat = () => {
    if (!messagesBox) return;
    messagesBox.scrollTop = messagesBox.scrollHeight;
  };

  const renderChat = () => {
    if (!messagesBox) return;
    messagesBox.textContent = "";

    for (const message of chat.messages) {
      if (message.typing) {
        const bubble = document.createElement("div");
        bubble.className = "msg assistant typing";
        for (let i = 0; i < 3; i++) bubble.appendChild(document.createElement("i"));
        messagesBox.appendChild(bubble);
        continue;
      }

      const bubble = document.createElement("div");
      bubble.className = `msg ${message.role}${message.error ? " error" : ""}`;
      bubble.textContent = message.text;
      messagesBox.appendChild(bubble);
    }

    scrollChat();
  };

  const autoSize = () => {
    const input = $(".chat-input");
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(104, input.scrollHeight)}px`;
  };

  const setChatBusy = (busy) => {
    chat.busy = busy;
    const send = $(".send");
    if (send) send.disabled = busy;
  };

  const sendChat = async () => {
    if (chat.busy) return;

    const input = $(".chat-input");
    const text = (input?.value || "").trim();
    if (!text) return;

    if (input) {
      input.value = "";
      autoSize();
    }

    chat.messages.push({ role: "user", text });
    chat.messages.push({ role: "assistant", typing: true });
    renderChat();
    setChatBusy(true);
    setState("thinking", "AI mengetik");

    // History sent to the model: everything before the pending question.
    const history = chat.messages
      .slice(0, -2)
      .filter((message) => !message.typing)
      .slice(-10);

    let result = null;
    try {
      result = await AI.chat(text, history);
    } catch (error) {
      result = { error: String(error?.message || error) };
    }

    chat.messages.pop(); // typing bubble
    if (result?.error) {
      chat.messages.push({
        role: "assistant",
        text: `⚠ ${result.error}`,
        error: true,
      });
    } else {
      chat.messages.push({
        role: "assistant",
        text: String(result?.reply || "").trim() || "(kosong)",
      });
    }

    renderChat();
    setChatBusy(false);
    setState(result?.error ? "error" : "idle", result?.error ? "chat gagal" : "siap");
  };

  $(".chat-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    sendChat();
  });

  const chatInput = $(".chat-input");
  chatInput?.addEventListener("input", autoSize);
  chatInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendChat();
    }
  });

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

    $(".pane-auto").hidden = true;
    $(".pane-chat").hidden = true;
    $(".settings").hidden = false;
  };

  const closeSettings = () => {
    $(".settings").hidden = true;
    showTab(state.tab === "chat" ? "chat" : "auto");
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
    const tab = event.target.closest("[data-tab]");
    if (tab) {
      if (!$(".settings").hidden) $(".settings").hidden = true;
      showTab(tab.dataset.tab);
      return;
    }

    const button = event.target.closest("[data-act]");
    if (!button) return;

    const action = button.dataset.act;
    if (action === "solve") AI.solve();
    else if (action === "all") AI.solveAll?.();
    else if (action === "settings") openSettings();
    else if (action === "close") closeSettings();
    else if (action === "save") saveSettings();
    else if (action === "hide") setHidden(true);
    else if (action === "clear") {
      chat.messages = [];
      renderChat();
    }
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
