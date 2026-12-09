/**
 * Solve Anything — AI solver
 *
 * Scrapes the page text, images, and candidate options, grabs a screenshot
 * through the background worker, asks the configured AI, then answers.
 */
(() => {
  const NC = (window.NC = window.NC || {});

  const STORAGE_KEY = "nc-ai-settings";

  const PRESETS = {
    gemini: {
      label: "Gemini",
      provider: "gemini",
      model: "gemini-2.5-flash",
      baseUrl: "",
      needKey: true,
    },
    openrouter: {
      label: "OpenRouter",
      provider: "openai",
      model: "google/gemini-2.5-flash",
      baseUrl: "https://openrouter.ai/api/v1",
      needKey: true,
    },
    freellmapi: {
      label: "FreeLLM API",
      provider: "openai",
      model: "",
      baseUrl: "https://freellmapi.com/v1",
      needKey: true,
    },
    opencode: {
      label: "OpenCode",
      provider: "openai",
      model: "",
      baseUrl: "https://opencode.ai/zen/v1",
      needKey: true,
    },
    custom: {
      label: "Custom (OpenAI-compatible)",
      provider: "openai",
      model: "",
      baseUrl: "http://localhost:11434/v1",
      needKey: false,
    },
  };

  const DEFAULTS = {
    preset: "gemini",
    provider: "gemini",
    model: "gemini-2.5-flash",
    baseUrl: "",
    apiKey: "",
    autoNext: false,
    autoSubmit: false,
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /* ------------------------------------------------------------------ *
   * Settings
   * ------------------------------------------------------------------ */

  const getSettings = async () => {
    try {
      const stored = await chrome.storage.local.get(STORAGE_KEY);
      return { ...DEFAULTS, ...(stored?.[STORAGE_KEY] || {}) };
    } catch {
      return { ...DEFAULTS };
    }
  };

  const saveSettings = async (settings) => {
    await chrome.storage.local.set({ [STORAGE_KEY]: settings });
  };

  /* ------------------------------------------------------------------ *
   * DOM traversal (iframes + shadow roots)
   * ------------------------------------------------------------------ */

  const norm = (value) => (value || "").replace(/\s+/g, " ").trim();

  /* Screen-reader / hidden text that must not become an answer option. */
  const JUNK_SELECTOR = [
    '[class*="screenReader"]',
    '[class*="screen-reader"]',
    '[class*="visually-hidden"]',
    '[class*="visuallyhidden"]',
    '[class*="sr-only"]',
    '[aria-hidden="true"]',
    "material-icon",
    "script",
    "style",
    "noscript",
    "template",
    "link",
    "meta",
  ].join(", ");

  /** Readable text of an element, without <style>/<script>/SR noise. */
  const cleanText = (el) => {
    if (!el) return "";
    try {
      if (el.querySelector && el.querySelector(JUNK_SELECTOR)) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll(JUNK_SELECTOR).forEach((node) => node.remove());
        return norm(clone.innerText || clone.textContent || "");
      }
      const inner = el.innerText;
      if (inner && inner.trim()) return norm(inner);
      if (!el.querySelector || !el.querySelector("*")) return norm(el.textContent || "");
    } catch {
      /* ignore */
    }
    return "";
  };

  const isVisible = (el) => {
    try {
      if (!el.getClientRects) return true;
      return el.getClientRects().length > 0;
    } catch {
      return true;
    }
  };

  /**
   * Drill through nested shadow roots (and same-origin iframes) to the real
   * topmost element at the given viewport point.
   */
  const deepElementFromPoint = (doc, x, y) => {
    let el = null;
    try {
      el = doc.elementFromPoint(x, y);
    } catch {
      /* ignore */
    }

    let guard = 0;
    while (el && guard++ < 16) {
      // Descend into shadow roots.
      if (el.shadowRoot) {
        let inner = null;
        try {
          inner = el.shadowRoot.elementFromPoint(x, y);
        } catch {
          /* ignore */
        }
        if (inner && inner !== el) {
          el = inner;
          continue;
        }
      }

      // Descend into same-origin iframes.
      if (el.tagName === "IFRAME") {
        let innerDoc = null;
        try {
          innerDoc = el.contentDocument;
        } catch {
          /* cross-origin */
        }
        if (innerDoc) {
          const rect = el.getBoundingClientRect();
          const ix = x - rect.left;
          const iy = y - rect.top;
          if (ix >= 0 && iy >= 0 && ix <= rect.width && iy <= rect.height) {
            const inner = deepElementFromPoint(innerDoc, ix, iy);
            if (inner) {
              el = inner;
              continue;
            }
          }
        }
      }
      break;
    }
    return el;
  };

  /** Walk up (across shadow boundaries) until a question host is found. */
  const findQuestionHostFrom = (node) => {
    let current = node;
    let guard = 0;

    while (current && guard++ < 40) {
      if (current.id === OWN_HOST_ID) return null;

      // Only real component hosts (they own a shadow root) count. Inner
      // divs also carry the `is-question` class, so require a shadow root
      // before accepting a class match.
      if (current.shadowRoot) {
        if (QUESTION_TAGS.has(current.tagName)) return current;
        const cls = String(current.className || "");
        if (/(^|\s)(is-question|question-view)(\s|$)/i.test(cls)) return current;
      }

      current =
        current.parentElement ||
        (current.getRootNode && current.getRootNode().host) ||
        null;
    }
    return null;
  };

  /* NetAcad assessment components render inside shadow DOM. */
  const QUESTION_TAGS = new Set([
    "MCQ-VIEW",
    "MULTI-SELECT-VIEW",
    "MATCHING-VIEW",
    "OBJECT-MATCHING-VIEW",
    "DROPDOWN-VIEW",
    "FILL-IN-THE-BLANK-VIEW",
    "FITB-VIEW",
    "TRUE-FALSE-VIEW",
    "QUESTION-VIEW",
    "ASSESSMENT-QUESTION-VIEW",
  ]);

  const looksLikeQuestion = (host) => {
    try {
      if (QUESTION_TAGS.has(host.tagName)) return true;
      const cls = String(host.className || "");
      if (/(^|\s)(is-question|question|question-view)(\s|$)/i.test(cls)) return true;
      if (host.shadowRoot?.querySelector(".is-question, .component__inner.is-question")) {
        return true;
      }
      if (host.querySelector?.(".is-question, .component__inner.is-question")) {
        return true;
      }
    } catch {
      /* ignore */
    }
    return false;
  };

  /** Candidate text -> element, filled by collectCandidates(). */
  let candidateElements = new Map();

  /** Our own overlay host must never be scraped or clicked. */
  const OWN_HOST_ID = "nc-ai-host";
  const isOwnRoot = (root) =>
    (root.id === OWN_HOST_ID) || (root.host && root.host.id === OWN_HOST_ID);

  /** Visit the document and every reachable iframe / shadow root. */
  const eachRoot = (root, callback, inQuestion = false) => {
    if (!root || isOwnRoot(root)) return;
    callback(root, inQuestion);

    let iframes = [];
    try {
      iframes = [...root.querySelectorAll("iframe")];
    } catch {
      /* ignore */
    }
    for (const iframe of iframes) {
      let doc = null;
      try {
        doc = iframe.contentDocument;
      } catch {
        /* cross-origin */
      }
      if (doc) eachRoot(doc, callback, inQuestion);
    }

    let hosts = [];
    try {
      hosts = [...root.querySelectorAll("*")].filter((el) => el.shadowRoot);
    } catch {
      /* ignore */
    }
    for (const host of hosts) {
      if (host.id === OWN_HOST_ID) continue;
      if (host.tagName === "MATERIAL-ICON" || host.tagName === "SVG") continue;
      if (host.getAttribute && host.getAttribute("aria-hidden") === "true") continue;
      eachRoot(host.shadowRoot, callback, inQuestion || looksLikeQuestion(host));
    }
  };

  /** Visible text of a shadow root without <style>/<script> source. */
  const shadowText = (root) => {
    const parts = [];
    try {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          const tag = parent.tagName;
          if (
            tag === "STYLE" ||
            tag === "SCRIPT" ||
            tag === "NOSCRIPT" ||
            tag === "TEMPLATE" ||
            tag === "LINK" ||
            tag === "META"
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          try {
            if (parent.closest(JUNK_SELECTOR)) return NodeFilter.FILTER_REJECT;
          } catch {
            /* ignore */
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      let node = walker.nextNode();
      while (node) {
        const value = (node.nodeValue || "").trim();
        if (value) parts.push(value);
        node = walker.nextNode();
      }
    } catch {
      /* ignore */
    }
    return parts.join("\n");
  };

  /**
   * Find the question that is actually under the viewport right now.
   *
   * We sample a few points and walk up from the topmost element to its
   * question host. This is far more reliable than probing every option,
   * because options can sit below the fold while their slide is active.
   */
  const ACTIVE_POINTS = [
    [0.5, 0.35],
    [0.5, 0.5],
    [0.5, 0.65],
    [0.3, 0.45],
    [0.7, 0.45],
    [0.5, 0.2],
    [0.5, 0.8],
  ];

  const findActiveRoots = () => {
    const hits = [];
    const seen = new Set();
    const view = window;

    for (const [fx, fy] of ACTIVE_POINTS) {
      const x = Math.round(view.innerWidth * fx);
      const y = Math.round(view.innerHeight * fy);

      const el = deepElementFromPoint(document, x, y);
      const host = findQuestionHostFrom(el);
      if (!host || !host.shadowRoot) continue;
      if (seen.has(host.shadowRoot)) continue;

      seen.add(host.shadowRoot);
      hits.push({
        root: host.shadowRoot,
        distance: Math.abs(y - view.innerHeight / 2),
      });
    }

    hits.sort((a, b) => a.distance - b.distance);
    return hits;
  };

  const findActiveRoot = () => {
    const hit = findActiveRoots()[0]?.root;
    if (hit) return hit;

    // Hit-testing misses when the panel, a cookie banner or a sticky header
    // covers the sampled points (common on the very first question), or when
    // the quiz iframe is shorter than the viewport. Fall back to the rendered
    // question component closest to the viewport centre.
    const hosts = visibleQuestionHosts();
    if (!hosts.length) return null;

    const viewportHeight = window.innerHeight || 0;
    let best = null;
    let bestDistance = Infinity;

    for (const host of hosts) {
      try {
        const rect = host.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > viewportHeight) continue;
        const distance = Math.abs(rect.top + rect.height / 2 - viewportHeight / 2);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = host;
        }
      } catch {
        /* ignore */
      }
    }

    const host = best || hosts[0];
    return host?.shadowRoot || null;
  };

  /** Wait until the question under the viewport stops changing. */
  const settleQuestion = async () => {
    let previous = findActiveRoot();
    for (let attempt = 0; attempt < 8; attempt++) {
      await sleep(120);
      const current = findActiveRoot();
      if (current && current === previous) return;
      previous = current;
    }
  };

  /** Does this component already hold a usable question? */
  const rootHasQuestionContent = (root) => {
    try {
      if (
        root.querySelector(
          'label, button, input, select, textarea, [role="radio"], [role="checkbox"], [role="option"], [role="combobox"]'
        )
      ) {
        return true;
      }
      return shadowText(root).trim().length >= 12;
    } catch {
      return false;
    }
  };

  /**
   * Wait for the question component to render. NetAcad loads the quiz iframe
   * (and its nested components) asynchronously, so the very first question can
   * be missing for a second or two after the page appears.
   */
  const waitForQuestion = async (timeout = 9000) => {
    const deadline = Date.now() + timeout;
    const startedAt = Date.now();
    let last = null;
    let lastCheck = 0;

    while (Date.now() < deadline) {
      const root = findActiveRoot();
      if (root) {
        last = root;
        if (rootHasQuestionContent(root)) return root;
      }

      // Plain-DOM quizzes (Checkpoint) never expose a question host. If the
      // page already shows dropdowns, stop waiting and scrape it directly.
      if (!root && Date.now() - startedAt > 700 && Date.now() - lastCheck > 900) {
        lastCheck = Date.now();
        try {
          if (collectBlankFields(null).length) return null;
        } catch {
          /* ignore */
        }
      }

      await sleep(250);
    }

    return last || findActiveRoot();
  };

  const collectVisibleText = (hosts) => {
    const chunks = [];
    const seen = new Set();

    const pushText = (root) => {
      let text = "";
      try {
        text = root.body ? root.body.innerText : shadowText(root);
      } catch {
        /* ignore */
      }
      text = (text || "").trim();
      if (!text) return;
      if (seen.has(text)) return;
      seen.add(text);
      chunks.push(text);
    };

    if (hosts && hosts.length) {
      // Several question components can make up one question (e.g. a
      // dropdown quiz where every row is its own host).
      for (const host of hosts) {
        eachRoot(host.shadowRoot, (root) => pushText(root));
      }
      return chunks.join("\n\n").slice(0, 16_000);
    }

    const activeRoot = findActiveRoot();
    if (activeRoot) {
      // Only the active question, including its nested shadow roots.
      eachRoot(activeRoot, (root) => pushText(root));
    } else {
      // Unknown layout: fall back to the whole page.
      eachRoot(document, (root) => pushText(root));
    }

    return chunks.join("\n\n").slice(0, 16_000);
  };

  const CANDIDATE_SELECTOR = [
    "label",
    '[role="option"]',
    '[role="radio"]',
    '[role="checkbox"]',
    '[role="button"]',
    "button",
    "li",
    "a",
    "option",
    ".option",
    ".choice",
    ".answer",
    ".answer-item",
    ".question-option",
    ".dropdown__item",
    ".user_selects_yes",
    ".user_selects_no",
    ".mcq__item-label",
    ".mcq__item-text-inner",
    ".matching__item",
  ].join(", ");

  /* Used only when no assessment component was detected. */
  const FALLBACK_SELECTOR = [
    ".mcq__item-label",
    ".mcq__item-text-inner",
    '[role="radio"]',
    '[role="checkbox"]',
    "label",
    "option",
    ".option",
    ".choice",
    ".answer",
    ".answer-item",
    ".question-option",
    ".dropdown__item",
  ].join(", ");

  const collectCandidates = () => {
    const out = [];
    const seen = new Set();
    candidateElements = new Map();

    const addFrom = (root, selector) => {
      let elements = [];
      try {
        elements = [...root.querySelectorAll(selector)];
      } catch {
        return;
      }

      for (const el of elements) {
        if (out.length >= 250) return;
        if (el.tagName !== "OPTION" && !isVisible(el)) continue;

        const text = cleanText(el);
        if (!text || text.length > 240) continue;
        if (seen.has(text)) continue;

        // Skip containers that hold other candidates (keep leaf options).
        try {
          if (el.querySelector(selector)) continue;
        } catch {
          /* ignore */
        }

        seen.add(text);
        out.push(text);
        candidateElements.set(text, el);
      }
    };

    const activeRoot = findActiveRoot();
    if (activeRoot) {
      eachRoot(activeRoot, (root) => addFrom(root, CANDIDATE_SELECTOR));
    }

    // Unknown question type: conservative whole-page fallback.
    if (!out.length) {
      eachRoot(document, (root) => addFrom(root, FALLBACK_SELECTOR));
    }

    return out;
  };

  /** Find the most specific element whose visible text equals `target`. */
  const findExact = (target) => {
    const targetN = norm(target);
    if (!targetN) return null;

    const searchRoot = (scope, onlyQuestions) => {
      let interactive = null;
      let fallback = null;

      eachRoot(scope, (root, inQuestion) => {
        if (interactive) return;
        if (onlyQuestions && !inQuestion) return;

        let nodes = [];
        try {
          nodes = [...root.querySelectorAll("*")];
        } catch {
          return;
        }

        for (let i = nodes.length - 1; i >= 0; i--) {
          const el = nodes[i];
          if (!el || el.tagName === "SCRIPT" || el.tagName === "STYLE") continue;
          if (el.tagName !== "OPTION" && !isVisible(el)) continue;

          let raw = "";
          try {
            raw = el.innerText || el.textContent || "";
          } catch {
            /* ignore */
          }
          if (!raw) continue;
          if (!raw.includes(targetN) && !norm(raw).includes(targetN)) continue;

          const text = cleanText(el);
          if (text !== targetN) continue;

          let isInteractive = false;
          try {
            isInteractive = el.matches(
              'label, button, a, input, option, li, [role="option"], [role="radio"], [role="checkbox"], [role="button"]'
            );
          } catch {
            /* ignore */
          }

          if (isInteractive) {
            interactive = el;
            return;
          }
          if (!fallback) fallback = el;
        }
      });

      return interactive || fallback;
    };

    // The active question first (options may be below the fold), then the
    // whole page as a fallback.
    const activeRoot = findActiveRoot();
    return (
      (activeRoot && searchRoot(activeRoot, false)) ||
      searchRoot(document, true) ||
      searchRoot(document, false)
    );
  };

  /** Resolve the actual radio/checkbox control behind an option element. */
  const controlOf = (target) => {
    if (!target) return null;

    let control = null;
    try {
      control = target.querySelector?.('input[type="radio"], input[type="checkbox"]') || null;
    } catch {
      /* ignore */
    }

    // NetAcad puts the input as a sibling of the label (label[for=id]).
    if (!control && target.tagName === "LABEL") {
      try {
        const rootNode = target.getRootNode();
        if (target.htmlFor) control = rootNode?.getElementById?.(target.htmlFor) || null;
        if (!control) {
          const item = target.closest?.(
            ".mcq__item, [class*='item'], [class*='option'], [class*='choice']"
          );
          control =
            item?.querySelector?.('input[type="radio"], input[type="checkbox"]') || null;
        }
      } catch {
        /* ignore */
      }
    }

    // Custom checkboxes (no native input) expose role/aria-checked.
    if (!control) {
      try {
        const item =
          target.closest?.(
            ".mcq__item, [class*='item'], [class*='option'], [class*='choice']"
          ) || target.parentElement;
        control =
          item?.querySelector?.('[role="checkbox"], [role="radio"]') || null;
      } catch {
        /* ignore */
      }
    }

    return control;
  };

  const isChecked = (control) => {
    if (!control) return false;
    if (typeof control.checked === "boolean") return control.checked;
    return (
      control.getAttribute?.("aria-checked") === "true" ||
      control.getAttribute?.("aria-selected") === "true"
    );
  };

  /**
   * Resolve an option to a live element. NetAcad re-renders its option list
   * after a selection, so an element cached during scraping can be detached;
   * clicking it would silently do nothing.
   */
  const resolveCandidate = (text) => {
    const key = norm(text);
    let el = candidateElements.get(key) || null;

    try {
      if (el && el.isConnected) return el;
    } catch {
      /* ignore */
    }

    el = findExact(key);
    if (el) candidateElements.set(key, el);
    return el;
  };

  /** Dispatch the full pointer/mouse sequence a real click produces. */
  const pointerSequence = (target) => {
    if (!target) return;

    let x = 0;
    let y = 0;
    try {
      const rect = target.getBoundingClientRect();
      x = Math.round(rect.left + rect.width / 2);
      y = Math.round(rect.top + rect.height / 2);
    } catch {
      /* ignore */
    }

    const base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
    };

    const pointer = (type, extra) => {
      try {
        target.dispatchEvent(
          new PointerEvent(type, { ...base, pointerId: 1, isPrimary: true, ...extra })
        );
      } catch {
        try {
          target.dispatchEvent(new MouseEvent(type, { ...base, ...extra }));
        } catch {
          /* ignore */
        }
      }
    };

    pointer("pointerover");
    pointer("pointerenter");
    try {
      target.dispatchEvent(new MouseEvent("mouseover", base));
    } catch {
      /* ignore */
    }
    pointer("pointermove");
    try {
      target.dispatchEvent(new MouseEvent("mousemove", base));
    } catch {
      /* ignore */
    }
    pointer("pointerdown", { button: 0, buttons: 1 });
    try {
      target.dispatchEvent(new MouseEvent("mousedown", { ...base, button: 0, buttons: 1 }));
    } catch {
      /* ignore */
    }
    pointer("pointerup", { button: 0, buttons: 0 });
    try {
      target.dispatchEvent(new MouseEvent("mouseup", { ...base, button: 0, buttons: 0 }));
    } catch {
      /* ignore */
    }
    try {
      target.dispatchEvent(new MouseEvent("click", { ...base, button: 0, buttons: 0 }));
    } catch {
      /* ignore */
    }
  };

  /**
   * Click an option the way a person would: full pointer sequence, then
   * direct control activation, then a forced state change, and finally a
   * focus change so the component commits the answer.
   */
  const pressOption = (target) => {
    if (!target) return false;

    try {
      const control = controlOf(target);
      const wasChecked = isChecked(control);

      // Already selected: never toggle a checkbox off again.
      if (control && wasChecked) return true;

      // 1) Full pointer sequence — several NetAcad components only react to
      // pointerdown/pointerup and ignore a bare synthetic click.
      pointerSequence(target);

      // 2) Direct control activation if the sequence did not change state.
      if (control && !wasChecked && !isChecked(control)) {
        try {
          control.click();
        } catch {
          /* ignore */
        }
      }

      // 3) Last resort: set the checked state directly.
      if (control && !wasChecked && !isChecked(control) && "checked" in control) {
        try {
          control.checked = true;
        } catch {
          /* ignore */
        }
      }

      if (control) {
        if (isChecked(control)) {
          control.dispatchEvent(new Event("input", { bubbles: true }));
          control.dispatchEvent(new Event("change", { bubbles: true }));
        }
        // Commit: components commonly flush their model on blur/focusout.
        try {
          control.blur?.();
          control.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
        } catch {
          /* ignore */
        }
        return isChecked(control) || wasChecked;
      }

      return true;
    } catch {
      return false;
    }
  };

  const clickCandidate = (text) => {
    const key = norm(text);
    const el = resolveCandidate(key);
    if (!el) return false;

    let target = el;
    try {
      const closest = el.closest(
        'label, button, a, li, option, [role="option"], [role="radio"], [role="checkbox"], [role="button"]'
      );
      if (closest) target = closest;
    } catch {
      /* ignore */
    }

    return pressOption(target);
  };

  /* ------------------------------------------------------------------ *
   * Picture answers (options that are images with no text)
   * ------------------------------------------------------------------ */

  const OPTION_BOX_SELECTOR = [
    "label",
    '[role="radio"]',
    '[role="checkbox"]',
    '[role="option"]',
    ".mcq__item",
    ".option",
    ".choice",
    ".answer",
    ".answer-item",
    ".question-option",
    "[class*='option']",
    "[class*='choice']",
    "[class*='answer']",
    "li",
  ].join(", ");

  const optionBoxOf = (img) => {
    let node = img;
    for (let depth = 0; depth < 6 && node; depth++) {
      if (node.matches?.(OPTION_BOX_SELECTOR)) return node;
      node = node.parentElement || node.getRootNode?.().host || null;
    }
    return img.parentElement;
  };

  const looksLikeAnswerBox = (box) => {
    if (!box) return false;
    if (box.tagName === "LABEL") return true;
    const role = String(box.getAttribute?.("role") || "").toLowerCase();
    if (role === "radio" || role === "checkbox" || role === "option") return true;
    if (controlOf(box)) return true;
    return /option|choice|answer/i.test(String(box.className || ""));
  };

  /** Ordered picture answers for the current question, labelled A, B, C… */
  const collectImageOptions = () => {
    const roots = [];
    const activeRoot = findActiveRoot();
    if (activeRoot) eachRoot(activeRoot, (root) => roots.push(root));
    else eachRoot(document, (root) => roots.push(root));

    const found = [];
    const seen = new Set();

    for (const root of roots) {
      let imgs = [];
      try {
        imgs = [...root.querySelectorAll("img")];
      } catch {
        continue;
      }

      for (const img of imgs) {
        if (!isVisible(img)) continue;

        const width = img.naturalWidth || img.width || 0;
        const height = img.naturalHeight || img.height || 0;
        // Tiny pictures are icons, bullets or badges — not answer artwork.
        if (!width || !height || width < 40 || height < 40) continue;

        const box = optionBoxOf(img);
        if (!box || seen.has(box)) continue;
        if (!looksLikeAnswerBox(box)) continue;

        // A picture inside a long text option is decoration, not the answer.
        const text = cleanText(box);
        if (text.length > 90) continue;

        seen.add(box);
        found.push({ box, img, text });
      }
    }

    if (found.length < 2) return [];

    const place = (item) => {
      try {
        const rect = item.box.getBoundingClientRect();
        return { top: rect.top, left: rect.left };
      } catch {
        return { top: 0, left: 0 };
      }
    };

    found.sort((a, b) => {
      const pa = place(a);
      const pb = place(b);
      return pa.top - pb.top || pa.left - pb.left;
    });

    return found.slice(0, 8).map((item, index) => ({
      box: item.box,
      img: item.img,
      text: item.text,
      label: String.fromCharCode(65 + index),
    }));
  };

  const LETTER_ONLY_RE = /^(?:option|image|answer)?\s*([A-H])(?:[).:\-]|\s*$)/i;

  const letterIndex = (value, count) => {
    const match = LETTER_ONLY_RE.exec(String(value || "").trim());
    if (!match) return -1;
    const index = match[1].toUpperCase().charCodeAt(0) - 65;
    return index >= 0 && index < count ? index : -1;
  };

  /** Click picture answer `index` (0 = A). Re-reads the DOM on every click. */
  const clickImageOption = (index) => {
    const options = collectImageOptions();
    const option = options[index];
    if (!option) return false;

    try {
      option.box.scrollIntoView({ block: "center" });
    } catch {
      /* ignore */
    }

    return pressOption(option.box);
  };

  /** Check whether the option is really selected; null when not verifiable. */
  const isOptionSelected = (text) => {
    const key = norm(text);
    const el = resolveCandidate(key);
    if (!el) return false;

    let target = el;
    try {
      const closest = el.closest(
        'label, button, a, li, option, [role="option"], [role="radio"], [role="checkbox"], [role="button"]'
      );
      if (closest) target = closest;
    } catch {
      /* ignore */
    }

    const control = controlOf(target);
    if (!control) return null;
    return isChecked(control);
  };

  /** Last resort: activate the real input behind an option. */
  const forceSelect = (text) => {
    const el = resolveCandidate(norm(text));
    if (!el) return false;

    let target = el;
    try {
      const closest = el.closest(
        'label, button, a, li, option, [role="option"], [role="radio"], [role="checkbox"], [role="button"]'
      );
      if (closest) target = closest;
    } catch {
      /* ignore */
    }

    const control = controlOf(target);
    try {
      if (control) {
        if (!isChecked(control)) {
          control.click();
          // Some components only listen to a change event.
          if (!isChecked(control) && "checked" in control) {
            control.checked = true;
          }
          control.dispatchEvent(new Event("input", { bubbles: true }));
          control.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return isChecked(control);
      }

      target.click?.();
      return true;
    } catch {
      return false;
    }
  };

  /**
   * Select every requested option.
   *
   * NetAcad components only accept option clicks after the question itself was
   * interacted with, and multi-select questions can drop a click that lands
   * while the component is re-rendering. Every miss is therefore retried with
   * the question primed again, and a final pass forces the underlying input.
   */
  const selectOptions = async (options, imageOptions = []) => {
    const unique = [];
    for (const option of options) {
      if (typeof option !== "string") continue;
      const value = option.trim();
      if (!value) continue;
      if (!unique.includes(value)) unique.push(value);
    }

    await primeQuestion();

    let clicked = 0;
    const failed = [];

    for (const option of unique) {
      // Picture answers come back as letters: A, B, C…
      const picture = imageOptions.length ? letterIndex(option, imageOptions.length) : -1;
      if (picture >= 0) {
        const ok = clickImageOption(picture);
        await sleep(190);
        if (ok) clicked++;
        else failed.push(option);
        continue;
      }

      clickCandidate(option);
      await sleep(170);
      let state = isOptionSelected(option);

      if (state === false) {
        await primeQuestion();
        clickCandidate(option);
        await sleep(260);
        state = isOptionSelected(option);
      }

      if (state === false) {
        const stripped = option.replace(/^\s*[A-Za-z0-9]+[).:\-]\s*/, "").trim();
        if (stripped && stripped !== option) {
          clickCandidate(stripped);
          await sleep(220);
          state = isOptionSelected(option);
        }
      }

      if (state === false) failed.push(option);
      else clicked++;
      await sleep(110);
    }

    // Final pass once the component has finished re-rendering.
    if (failed.length) {
      await sleep(260);
      await primeQuestion();
      for (const option of failed.slice()) {
        const picture = imageOptions.length ? letterIndex(option, imageOptions.length) : -1;
        if (picture >= 0) {
          if (clickImageOption(picture)) {
            clicked++;
            failed.splice(failed.indexOf(option), 1);
          }
          await sleep(220);
          continue;
        }

        let state = isOptionSelected(option);
        if (state !== false) {
          clicked++;
          failed.splice(failed.indexOf(option), 1);
          continue;
        }

        forceSelect(option);
        await sleep(240);
        state = isOptionSelected(option);
        if (state !== false) {
          clicked++;
          failed.splice(failed.indexOf(option), 1);
        }
      }
    }

    return { clicked, missed: failed.length, failed };
  };

  /* ------------------------------------------------------------------ *
   * Question-type helpers
   * ------------------------------------------------------------------ */

  const activeQuestionType = () => {
    const root = findActiveRoot();
    if (!root) return "unknown";

    const host = root.host;
    const tag = String(host?.tagName || "");

    try {
      if (tag.includes("MATCHING")) return "matching";
      if (tag.includes("FILL") || tag.includes("FITB") || tag.includes("DROPDOWN")) {
        return "fill";
      }
      if (tag.includes("MULTI")) return "multi";
      if (tag.includes("MCQ") || tag.includes("TRUE-FALSE") || tag.includes("QUESTION")) {
        return "mcq";
      }

      // Fall back to what the question actually renders.
      if (root.querySelector?.(".objectMatching__widget")) return "matching";
      if (root.querySelector?.('input[type="checkbox"]')) return "multi";
      if (
        root.querySelector?.(
          'input[type="text"], textarea, select, [role="combobox"], [aria-haspopup="listbox"], [contenteditable="true"]'
        )
      ) {
        return "fill";
      }
    } catch {
      /* ignore */
    }
    return "unknown";
  };

  /* ------------------------------------------------------------------ *
   * Images inside the question (diagrams, topologies, exhibits)
   * ------------------------------------------------------------------ */

  const collectQuestionImages = (excludeBoxes = null) => {
    const urls = [];
    const push = (raw) => {
      if (!raw || typeof raw !== "string") return;
      if (/^data:image\//i.test(raw)) return; // screenshot already covers inline data
      let absolute = "";
      try {
        absolute = new URL(raw, location.href).href;
      } catch {
        return;
      }
      if (!/^https?:/i.test(absolute)) return;
      if (urls.includes(absolute)) return;
      urls.push(absolute);
    };

    const scan = (root) => {
      let images = [];
      try {
        images = [...root.querySelectorAll("img")];
      } catch {
        return;
      }
      for (const img of images) {
        if (!isVisible(img)) continue;
        // Picture answers are sent separately, as labelled crops.
        if (excludeBoxes && excludeBoxes.has(optionBoxOf(img))) continue;
        const width = img.naturalWidth || img.width || 0;
        const height = img.naturalHeight || img.height || 0;
        if (width && height && width < 60 && height < 60) continue; // icons/logos
        push(img.currentSrc || img.src);
      }
    };

    const activeRoot = findActiveRoot();
    if (activeRoot) eachRoot(activeRoot, scan);
    else eachRoot(document, scan);

    return urls.slice(0, 4);
  };

  /**
   * Crop each picture answer out of the screenshot so the model sees the
   * choices at a readable size, in the same A, B, C… order used in the prompt.
   */
  const cropOptionImages = (dataUrl, options) =>
    new Promise((resolve) => {
      if (!dataUrl || !options?.length) {
        resolve([]);
        return;
      }

      const image = new Image();
      image.onload = () => {
        try {
          const width = image.naturalWidth || image.width;
          const height = image.naturalHeight || image.height;
          if (!width || !height) {
            resolve([]);
            return;
          }

          const scaleX = width / Math.max(1, window.innerWidth);
          const scaleY = height / Math.max(1, window.innerHeight);
          const out = [];

          for (const option of options.slice(0, 8)) {
            let rect = null;
            try {
              rect = option.box.getBoundingClientRect();
            } catch {
              rect = null;
            }

            if (!rect || !rect.width || !rect.height) {
              out.push(null);
              continue;
            }

            const pad = 3;
            let sx = Math.max(0, (rect.left - pad) * scaleX);
            let sy = Math.max(0, (rect.top - pad) * scaleY);
            let sw = Math.min(width - sx, (rect.width + pad * 2) * scaleX);
            let sh = Math.min(height - sy, (rect.height + pad * 2) * scaleY);

            if (sw < 8 || sh < 8) {
              out.push(null);
              continue;
            }

            // Keep the crop readable but bounded so the request stays small.
            const maxSide = 640;
            const ratio = Math.min(1, maxSide / Math.max(sw, sh));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(sw * ratio));
            canvas.height = Math.max(1, Math.round(sh * ratio));
            canvas
              .getContext("2d")
              .drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
            out.push(canvas.toDataURL("image/png"));
          }

          resolve(out);
        } catch {
          resolve([]);
        }
      };
      image.onerror = () => resolve([]);
      image.src = dataUrl;
    });

  /* ------------------------------------------------------------------ *
   * Fill-in-the-blank / dropdown fields
   * ------------------------------------------------------------------ */

  const BLANK_SELECTOR = [
    'input[type="text"]',
    'input[type="search"]',
    'input[type="number"]',
    "input:not([type])",
    "textarea",
    "select",
    '[contenteditable="true"]',
    '[role="combobox"]',
    '[aria-haspopup="listbox"]',
    '[class*="dropdown__trigger"]',
    '[class*="select__trigger"]',
    '[class*="dropdown-toggle"]',
  ].join(", ");

  /* Checkpoint-style dropdowns show this text until an option is chosen. */
  const PLACEHOLDER_RE =
    /^(please select an option|select an option|choose an option|select one|select a value|pilih opsi|pilih jawaban|pilih salah satu|--\s*select\s*--|- select -)$/i;

  const stripCaret = (text) =>
    String(text || "")
      .replace(/[\s\u25b2\u25b4\u25bc\u25be\u2304\u2306\u2307\u2191\u2193\u25b3\u25bd\u25bf\u25c1\u25b7]+$/g, "")
      .trim();

  const isPlaceholder = (text) => PLACEHOLDER_RE.test(stripCaret(norm(text)));

  const PLACEHOLDER_TRIGGER_SELECTOR = [
    "button",
    '[role="button"]',
    '[role="combobox"]',
    "[aria-haspopup]",
    "[aria-expanded]",
    '[class*="dropdown"]',
    '[class*="select"]',
    '[class*="combobox"]',
  ].join(", ");

  const isDropdownTrigger = (el) => {
    if (!el || !el.matches) return false;
    try {
      if (
        el.matches(
          'button, [role="button"], [role="combobox"], [aria-haspopup], [aria-expanded], [class*="dropdown"], [class*="select"], [class*="combobox"]'
        )
      ) {
        return true;
      }
      // Design-system dropdowns often use hashed class names; a pointer
      // cursor is the remaining reliable hint.
      const style = window.getComputedStyle?.(el);
      return Boolean(style && style.cursor === "pointer");
    } catch {
      return false;
    }
  };

  /** Climb from the placeholder text to the clickable dropdown row. */
  const clickableAncestor = (el) => {
    let node = el;
    for (let depth = 0; depth < 6 && node; depth++) {
      if (isDropdownTrigger(node)) return node;
      node = node.parentElement || node.getRootNode?.().host || null;
    }
    return el;
  };

  /** Text-node scan: finds the placeholder whatever the class names are. */
  const collectPlaceholderElements = (root) => {
    const out = [];
    let walker = null;
    try {
      const doc = root.ownerDocument || document;
      walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue || !isPlaceholder(node.nodeValue)) {
            return NodeFilter.FILTER_REJECT;
          }
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          try {
            if (parent.closest(JUNK_SELECTOR)) return NodeFilter.FILTER_REJECT;
          } catch {
            /* ignore */
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
    } catch {
      return out;
    }

    let node = walker.nextNode();
    while (node) {
      if (node.parentElement) out.push(node.parentElement);
      node = walker.nextNode();
    }
    return out;
  };

  const collectBlankFields = (hosts) => {
    const fields = [];
    const seen = new Set();

    const scan = (root) => {
      let nodes = [];
      try {
        nodes = [...root.querySelectorAll(BLANK_SELECTOR)];
      } catch {
        /* ignore */
      }
      for (const el of nodes) {
        if (seen.has(el)) continue;
        if (el.disabled || el.readOnly) continue;
        if (!isVisible(el)) continue;
        seen.add(el);
        fields.push(el);
      }

      // Checkpoint-style dropdowns are plain buttons showing
      // "Please select an option" until a choice is made.
      let candidates = [];
      try {
        candidates = [...root.querySelectorAll(PLACEHOLDER_TRIGGER_SELECTOR)];
      } catch {
        /* ignore */
      }
      for (const el of candidates) {
        if (seen.has(el)) continue;
        if (el.disabled || el.getAttribute?.("aria-disabled") === "true") continue;
        if (!isVisible(el)) continue;

        const aria = norm(el.getAttribute?.("aria-label") || "");
        const text = stripCaret(norm(el.textContent));
        if (!isPlaceholder(aria) && !isPlaceholder(text)) continue;
        if (text.length > 48) continue;

        // Skip wrappers that already contain a collected field.
        try {
          if (fields.some((field) => el.contains?.(field))) continue;
        } catch {
          /* ignore */
        }

        seen.add(el);
        fields.push(el);
      }

      // Same thing, but found through the placeholder text itself. This
      // catches design-system dropdowns with hashed class names.
      let textHits = [];
      try {
        textHits = collectPlaceholderElements(root);
      } catch {
        /* ignore */
      }
      for (const hit of textHits) {
        const el = clickableAncestor(hit);
        if (!el || seen.has(el)) continue;
        if (el.disabled || el.getAttribute?.("aria-disabled") === "true") continue;
        if (!isVisible(el)) continue;

        try {
          if (fields.some((field) => el.contains?.(field) || field.contains?.(el))) continue;
        } catch {
          /* ignore */
        }

        seen.add(el);
        fields.push(el);
      }
    };

    if (hosts && hosts.length) {
      for (const host of hosts) eachRoot(host.shadowRoot, scan);
    } else {
      const activeRoot = findActiveRoot();
      if (activeRoot) eachRoot(activeRoot, scan);
      else eachRoot(document, scan);
    }

    // Unknown layout: if the active component held no field, widen the scan.
    if (!fields.length && !(hosts && hosts.length)) {
      eachRoot(document, scan);
    }

    // Prefer a real <select> over a wrapper that contains it.
    return fields.filter((el) => {
      if (el.tagName === "SELECT") return true;
      try {
        if (el.querySelector?.("select")) return false;
      } catch {
        /* ignore */
      }
      return true;
    });
  };

  const currentValue = (field) => {
    try {
      if (field.tagName === "SELECT") {
        const option = field.options[field.selectedIndex];
        return norm(option?.textContent || field.value || "");
      }
      const value = norm(
        field.getAttribute?.("aria-valuetext") ||
          field.getAttribute?.("data-value") ||
          field.value ||
          ""
      );
      return isPlaceholder(value) ? "" : value;
    } catch {
      return "";
    }
  };

  const blankOptions = (field) => {
    if (!field) return [];
    try {
      if (field.tagName === "SELECT") {
        return [...field.options].map((option) => norm(option.textContent)).filter(Boolean);
      }

      const ids =
        field.getAttribute?.("aria-controls") || field.getAttribute?.("aria-owns") || "";
      if (ids) {
        const rootNode = field.getRootNode?.() || document;
        const out = [];
        for (const id of ids.split(/\s+/)) {
          const list = rootNode.getElementById?.(id);
          if (!list) continue;
          for (const el of list.querySelectorAll('[role="option"], li, option')) {
            const text = norm(el.textContent);
            if (text && !out.includes(text)) out.push(text);
          }
        }
        if (out.length) return out;
      }
    } catch {
      /* ignore */
    }
    return [];
  };

  const blankLabel = (field, index) => {
    // Native <label for> / aria-labelledby.
    try {
      if (field.labels && field.labels.length) {
        const text = cleanText(field.labels[0]);
        if (text) return text;
      }
    } catch {
      /* ignore */
    }

    const labelledBy = field.getAttribute?.("aria-labelledby");
    if (labelledBy) {
      try {
        const rootNode = field.getRootNode?.() || document;
        const text = norm(
          labelledBy
            .split(/\s+/)
            .map((id) => cleanText(rootNode.getElementById?.(id)))
            .filter(Boolean)
            .join(" ")
        );
        if (text) return text;
      } catch {
        /* ignore */
      }
    }

    const aria = norm(field.getAttribute?.("aria-label") || "");
    if (aria && !isPlaceholder(aria) && !/^(blank|input|field|answer|select|dropdown)$/i.test(aria)) {
      return aria;
    }

    // Nearby row / table cell text is the statement for this dropdown.
    try {
      let node = field;
      for (let depth = 0; depth < 4 && node; depth++) {
        const parent = node.parentElement || node.getRootNode?.().host || null;
        if (!parent) break;

        let text = cleanText(parent);
        for (const option of blankOptions(field)) {
          if (option) text = text.split(option).join(" ");
        }
        const current = currentValue(field);
        if (current) text = text.split(current).join(" ");

        // Drop the trigger's own placeholder text ("Please select an option").
        const own = stripCaret(norm(field.textContent));
        if (own && own.length <= 48) text = text.split(own).join(" ");

        text = norm(text);

        if (text && text.length >= 3 && text.length <= 140) return text;
        node = parent;
      }
    } catch {
      /* ignore */
    }

    const placeholder = norm(field.getAttribute?.("placeholder") || "");
    if (placeholder) return placeholder;

    const name = norm(field.getAttribute?.("name") || "");
    if (name && name.length <= 60) return name;

    return `blank ${index + 1}`;
  };

  const findOptionByText = (options, value) => {
    const target = norm(value);
    if (!target) return null;
    const lower = target.toLowerCase();
    return (
      options.find((option) => norm(option.textContent) === target) ||
      options.find((option) => norm(option.textContent).toLowerCase() === lower) ||
      options.find((option) => norm(option.textContent).includes(target)) ||
      options.find((option) => target.includes(norm(option.textContent))) ||
      null
    );
  };

  /** Find a visible option in a custom (non-native) dropdown menu. */
  const MENU_SELECTOR = [
    '[role="listbox"]',
    '[role="menu"]',
    '[class*="dropdown"][class*="open"]',
    '[class*="dropdown"][class*="show"]',
    '[class*="select"][class*="open"]',
    '[class*="select"][class*="show"]',
    '[class*="menu"]',
  ].join(", ");

  const MENU_ITEM_SELECTOR = [
    '[role="option"]',
    '[role="menuitem"]',
    '[role="menuitemradio"]',
    '[class*="option"]',
    '[class*="item"]',
    "li",
  ].join(", ");

  /** Visible entries of any open menu/listbox, leaf nodes only. */
  const collectMenuItems = () => {
    const out = [];
    const seen = new Set();

    const add = (el) => {
      if (!el || seen.has(el)) return;
      if (!isVisible(el)) return;
      const text = norm(el.textContent);
      if (!text || text.length > 120) return;
      if (isPlaceholder(text)) return;
      try {
        if (el.querySelector(MENU_ITEM_SELECTOR)) return;
      } catch {
        /* ignore */
      }
      seen.add(el);
      out.push({ el, text });
    };

    eachRoot(document, (root) => {
      let menus = [];
      try {
        menus = [...root.querySelectorAll(MENU_SELECTOR)];
      } catch {
        return;
      }
      for (const menu of menus) {
        if (!isVisible(menu)) continue;
        let items = [];
        try {
          items = [...menu.querySelectorAll(MENU_ITEM_SELECTOR)];
        } catch {
          /* ignore */
        }
        for (const item of items) add(item);
      }
    });

    if (out.length) return out;

    // No obvious menu container: fall back to option roles anywhere.
    eachRoot(document, (root) => {
      let items = [];
      try {
        items = [...root.querySelectorAll('[role="option"], [role="menuitemradio"]')];
      } catch {
        return;
      }
      for (const item of items) add(item);
    });

    return out;
  };

  const findVisibleOption = (value) => {
    const target = norm(value).toLowerCase();
    if (!target) return null;

    const items = collectMenuItems();
    const match =
      items.find((item) => item.text.toLowerCase() === target) ||
      items.find(
        (item) => item.text.toLowerCase().includes(target) || target.includes(item.text.toLowerCase())
      );
    return match ? match.el : null;
  };

  /** Does this dropdown still show its "Please select an option" placeholder? */
  const stillPlaceholder = (field) => {
    try {
      return isPlaceholder(stripCaret(norm(field.textContent)));
    } catch {
      return false;
    }
  };

  /**
   * Open a custom dropdown, read its choices, then close it again. The
   * Checkpoint UI only renders the option list after the trigger is clicked,
   * so the AI needs this to know the exact choices.
   */
  const harvestOptions = async (field) => {
    if (!field) return [];

    const known = blankOptions(field);
    if (known.length) return known;

    try {
      field.scrollIntoView({ block: "center" });
    } catch {
      /* ignore */
    }
    try {
      field.click();
    } catch {
      return [];
    }
    await sleep(420);

    let items = collectMenuItems();
    if (!items.length) {
      await sleep(340);
      items = collectMenuItems();
    }

    const options = [];
    for (const item of items) {
      if (!options.includes(item.text)) options.push(item.text);
    }

    // Close the menu again so it does not end up in the screenshot.
    try {
      field.click();
    } catch {
      /* ignore */
    }
    await sleep(140);
    if (collectMenuItems().length) {
      try {
        field.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true })
        );
        field.dispatchEvent(
          new KeyboardEvent("keyup", { key: "Escape", bubbles: true, composed: true })
        );
      } catch {
        /* ignore */
      }
      await sleep(140);
    }

    return options;
  };

  const fireChange = (field) => {
    try {
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Enter" }));
      field.blur();
    } catch {
      /* ignore */
    }
  };

  const fillBlank = async (field, value) => {
    if (!field || typeof value !== "string") return false;

    try {
      if (field.tagName === "SELECT") {
        const match = findOptionByText([...field.options], value);
        if (!match) return false;
        field.value = match.value;
        fireChange(field);
        return true;
      }

      if (field.isContentEditable) {
        field.focus();
        field.textContent = value;
        fireChange(field);
        return true;
      }

      const role = (field.getAttribute?.("role") || "").toLowerCase();
      const popup = (field.getAttribute?.("aria-haspopup") || "").toLowerCase();
      const ariaExpanded = field.hasAttribute?.("aria-expanded");
      const placeholderTrigger =
        isPlaceholder(norm(field.textContent)) ||
        isPlaceholder(norm(field.getAttribute?.("aria-label") || ""));
      const custom =
        role === "combobox" ||
        popup === "listbox" ||
        ariaExpanded ||
        placeholderTrigger ||
        /dropdown|select|combobox/i.test(String(field.className || ""));

      if (custom) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            field.scrollIntoView({ block: "center" });
          } catch {
            /* ignore */
          }
          try {
            field.click();
          } catch {
            return false;
          }
          await sleep(attempt === 0 ? 380 : 520);

          let match = findVisibleOption(value);
          if (!match) {
            await sleep(320);
            match = findVisibleOption(value);
          }

          if (match) {
            try {
              match.click();
            } catch {
              /* ignore */
            }
            await sleep(220);
            fireChange(field);

            // Success = the placeholder is gone, or the menu closed after
            // the click (some components update their label asynchronously).
            if (!stillPlaceholder(field) || !collectMenuItems().length) return true;
          } else {
            try {
              field.click(); // close the menu we opened
            } catch {
              /* ignore */
            }
            await sleep(150);
          }
        }
        return false;
      }

      field.focus();
      field.value = value;
      fireChange(field);
      return true;
    } catch {
      return false;
    }
  };

  const collectMatchingParts = () => {
    const root = findActiveRoot();
    const parts = { categories: [], options: [] };
    if (!root) return parts;

    const textOf = (button) =>
      cleanText(button.querySelector?.(".category-item-text") || button);

    try {
      parts.categories = [...root.querySelectorAll("button.objectMatching-category-item")]
        .map(textOf)
        .filter(Boolean);
      parts.options = [...root.querySelectorAll("button.objectMatching-option-item")]
        .map(textOf)
        .filter(Boolean);
    } catch {
      /* ignore */
    }

    return parts;
  };

  const findMatchingButton = (root, kind, text) => {
    if (!root) return null;
    const target = norm(text);
    if (!target) return null;

    let buttons = [];
    try {
      buttons = [...root.querySelectorAll(`button.objectMatching-${kind}-item`)];
    } catch {
      return null;
    }

    const textOf = (button) =>
      cleanText(button.querySelector?.(".category-item-text") || button);

    return (
      buttons.find((button) => textOf(button) === target) ||
      buttons.find((button) => {
        const value = textOf(button);
        return value.includes(target) || target.includes(value);
      }) ||
      null
    );
  };

  /** Click a category, then the option it should match. */
  const clickMatchingPair = async (category, option) => {
    const root = findActiveRoot();
    if (!root) return false;

    const categoryButton = findMatchingButton(root, "category", category);
    const optionButton = findMatchingButton(root, "option", option);
    if (!categoryButton || !optionButton) return false;

    try {
      categoryButton.click();
      await sleep(80);
      optionButton.click();
      await sleep(80);
      return true;
    } catch {
      return false;
    }
  };

  /* ------------------------------------------------------------------ *
   * AI plumbing
   * ------------------------------------------------------------------ */

  /**
   * Send a message to the background worker with a hard timeout.
   *
   * Without this, a sleeping/crashed service worker could leave the promise
   * pending forever — and the panel would stay hidden after a screenshot.
   */
  const sendBg = (message, timeoutMs = 15000) =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };

      const timer = setTimeout(() => finish({ error: "timeout" }), timeoutMs);

      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            finish({ error: chrome.runtime.lastError.message });
          } else {
            finish(response || {});
          }
        });
      } catch (error) {
        finish({ error: String(error?.message || error) });
      }
    });

  /**
   * Paint over our own panel in the screenshot.
   *
   * Hiding the panel while capturing made it visibly flicker on every solve.
   * Instead we keep the panel on screen and mask its rectangle in the image,
   * so the model never sees it and the page never blinks.
   */
  const maskPanel = (dataUrl) =>
    new Promise((resolve) => {
      if (!dataUrl) {
        resolve(dataUrl);
        return;
      }

      let rect = null;
      try {
        rect = NC.ui?.panelRect?.() || null;
      } catch {
        rect = null;
      }

      if (!rect || !rect.width || !rect.height) {
        resolve(dataUrl);
        return;
      }

      try {
        const image = new Image();
        image.onload = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = image.naturalWidth || image.width;
            canvas.height = image.naturalHeight || image.height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(image, 0, 0);

            const scaleX = canvas.width / Math.max(1, window.innerWidth);
            const scaleY = canvas.height / Math.max(1, window.innerHeight);

            ctx.fillStyle = "#0b0b0b";
            ctx.fillRect(
              Math.max(0, (rect.left - 6) * scaleX),
              Math.max(0, (rect.top - 6) * scaleY),
              Math.min(canvas.width, (rect.width + 12) * scaleX),
              Math.min(canvas.height, (rect.height + 12) * scaleY)
            );

            resolve(canvas.toDataURL("image/png"));
          } catch {
            resolve(dataUrl);
          }
        };
        image.onerror = () => resolve(dataUrl);
        image.src = dataUrl;
      } catch {
        resolve(dataUrl);
      }
    });

  const buildPrompt = (text, candidates, type, parts, blanks, imageOptions = []) => {
    if (type === "matching") {
      const categories = parts?.categories || [];
      const options = parts?.options || [];
      return `You are solving a Cisco NetAcad MATCHING / drag-and-drop question using a screenshot, any attached images, and the page text.

Return ONLY valid JSON (no markdown, no explanation) in exactly this shape:
{"pairs":[{"category":"<exact category text>","option":"<exact option text>"}]}

Rules:
- "category" must be copied EXACTLY from CATEGORIES.
- "option" must be copied EXACTLY from OPTIONS.
- Pair every category with the single best option.
- Never invent text. If unsure, still give your best guess.

PAGE_TEXT:
${text}

CATEGORIES:
${categories.map((item, index) => `${index + 1}. ${item}`).join("\n")}

OPTIONS:
${options.map((item, index) => `${index + 1}. ${item}`).join("\n")}
`;
    }

    if (type === "fill") {
      const fields = blanks || [];
      return `You are solving a Cisco NetAcad FILL-IN-THE-BLANK / DROPDOWN / MATCH-BY-DROPDOWN question using a screenshot, any attached images, and the page text.

Return ONLY valid JSON (no markdown, no explanation) in exactly this shape:
{"answers":[{"question":"<short question label>","fill":["<choice for blank 1>","<choice for blank 2>"]}]}

Rules:
- Provide one "fill" value per blank, in the SAME ORDER as BLANKS below.
- Every BLANK line starts with the statement/label for that dropdown. Pick the choice that correctly completes THAT statement.
- For a dropdown blank, copy the exact option text from that blank's "options" list.
- The placeholder text "Please select an option" is not an answer.
- "currently" is just the value already displayed; ignore it unless it is correct.
- For a text blank, give only the answer value (no label, no punctuation unless required).
- If a blank is not answerable, use an empty string "" for that position.
- Never invent extra blanks.

PAGE_TEXT:
${text}

BLANKS:
${fields.map((label, index) => `${index + 1}. ${label}`).join("\n")}
`;
    }

    const multiRule =
      type === "multi"
        ? `- This is a MULTI-SELECT question (checkboxes). Select EVERY correct option, usually 2-4 answers. Do not return only one unless only one is correct.`
        : `- Multiple-answer questions: include every correct option.`;

    const pictureLabels = imageOptions.map((option) => option.label).join(", ");
    const pictureBlock = imageOptions.length
      ? `
IMAGE_OPTIONS (the answer choices are PICTURES, in this order):
${imageOptions
  .map((option) => `${option.label}. ${option.text || option.img?.alt || "(picture option)"}`)
  .join("\n")}
`
      : "";
    const pictureRule = imageOptions.length
      ? `- The answer choices are IMAGES, not text. The images attached after the screenshot show them in order: ${pictureLabels}. Any further attached images are figures referenced by the question.
- For picture answers return the LETTER(S) only, e.g. "select": ["B"] or "select": ["A","C"]. Never return a description of the picture.`
      : "";

    return `You are solving a Cisco NetAcad quiz using a screenshot, any attached images, and the page text.

Return ONLY valid JSON (no markdown, no explanation) in exactly this shape:
{"answers":[{"question":"<short question label>","select":["<exact option text or option letter>"]}]}

Rules:
- "select" must contain the EXACT text of the option(s) to click, copied from CANDIDATE_OPTIONS or visible in the screenshot.
${multiRule}
- True/False: use the exact "True" or "False" text that appears on the page.
${pictureRule}
- Read the QUESTION itself as well: a question can contain a diagram, and the answer choices can be pictures of devices, topologies or screenshots.
- If you are not confident, use "select": [] for that question.
- Never invent option text.

PAGE_TEXT:
${text}

CANDIDATE_OPTIONS:
${candidates.length ? candidates.map((candidate, index) => `${index + 1}. ${candidate}`).join("\n") : "(none — the choices are images)"}
${pictureBlock}`;
  };

  const parseJson = (raw) => {
    if (!raw) return null;
    let text = String(raw).trim();
    text = text.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) text = text.slice(start, end + 1);
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  const normalizeAnswers = (parsed) => {
    let list = Array.isArray(parsed)
      ? parsed
      : parsed?.answers || parsed?.results || parsed?.questions || parsed?.data || [];

    if (!Array.isArray(list) && list && typeof list === "object") {
      list = Object.values(list);
    }

    const out = [];
    for (const item of list) {
      if (typeof item === "string") {
        out.push({ question: "", select: [item] });
        continue;
      }
      if (!item || typeof item !== "object") continue;

      const question = item.question || item.q || item.id || "";
      let select = item.select ?? item.answers ?? item.answer ?? item.a ?? [];
      if (typeof select === "string") select = [select];
      if (!Array.isArray(select)) continue;

      const cleaned = select
        .filter((value) => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean);

      out.push({ question, select: cleaned });
    }
    return out;
  };

  const normalizePairs = (parsed) => {
    const list = parsed?.pairs || parsed?.matches || parsed?.matching || [];
    if (!Array.isArray(list)) return [];

    return list
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const category = item.category ?? item.left ?? item.cat ?? item.from ?? "";
        const option = item.option ?? item.right ?? item.match ?? item.to ?? item.answer ?? "";
        if (typeof category !== "string" || typeof option !== "string") return null;
        return { category: category.trim(), option: option.trim() };
      })
      .filter((pair) => pair && pair.category && pair.option);
  };

  const normalizeFill = (parsed) => {
    const list = parsed?.answers || parsed?.results || parsed?.fill || parsed?.blanks || [];
    if (!Array.isArray(list)) return [];

    const out = [];
    for (const item of list) {
      if (typeof item === "string") {
        out.push([item.trim()]);
        continue;
      }
      if (!item || typeof item !== "object") continue;

      let fill = item.fill ?? item.values ?? item.blanks ?? item.select ?? item.answer ?? [];
      if (typeof fill === "string") fill = [fill];
      if (!Array.isArray(fill)) continue;

      out.push(
        fill.map((value) => (typeof value === "string" ? value.trim() : String(value ?? "").trim()))
      );
    }
    return out;
  };

  /* ------------------------------------------------------------------ *
   * Chained questions: find the Next / Continue button
   * ------------------------------------------------------------------ */

  const NEXT_WORDS = ["next", "continue", "berikutnya", "lanjut", "next question", "next item"];
  const NEXT_SKIP = ["submit", "finish", "selesai", "kirim", "previous", "back"];

  const findNextButton = () => {
    let found = null;

    eachRoot(document, (root) => {
      if (found) return;
      let nodes = [];
      try {
        nodes = [...root.querySelectorAll('button, [role="button"], a')];
      } catch {
        return;
      }

      for (const el of nodes) {
        if (!isVisible(el)) continue;
        if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;

        const label = norm(el.getAttribute("aria-label") || el.textContent || "").toLowerCase();
        if (!label || label.length > 40) continue;
        if (NEXT_SKIP.some((word) => label.includes(word))) continue;
        if (
          NEXT_WORDS.some(
            (word) => label === word || label.startsWith(`${word} `) || label.endsWith(` ${word}`)
          )
        ) {
          found = el;
          return;
        }
      }
    });

    return found;
  };

  const goNext = async () => {
    const button = findNextButton();
    if (!button) return false;
    try {
      button.click();
    } catch {
      return false;
    }
    await sleep(600);
    await settleQuestion();
    return true;
  };

  /* ------------------------------------------------------------------ *
   * Auto submit: click Submit, confirm the dialog, wait for the next page
   * ------------------------------------------------------------------ */

  const SUBMIT_WORDS = [
    "submit",
    "finish",
    "selesai",
    "kirim",
    "check answer",
    "check answers",
    "cek jawaban",
    "submit answer",
    "submit answers",
    "submit quiz",
    "submit assessment",
  ];
  const SUBMIT_SKIP = ["next", "continue", "berikutnya", "lanjut", "previous", "back", "cancel"];

  const labelOf = (el) =>
    norm(el.getAttribute?.("aria-label") || el.textContent || "").toLowerCase();

  const findSubmitButton = () => {
    let found = null;

    eachRoot(document, (root) => {
      if (found) return;
      let nodes = [];
      try {
        nodes = [...root.querySelectorAll('button, [role="button"], a, input[type="submit"]')];
      } catch {
        return;
      }

      for (const el of nodes) {
        if (!isVisible(el)) continue;
        if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
        if (el.id === OWN_HOST_ID) continue;

        const label = labelOf(el);
        if (!label || label.length > 48) continue;
        if (SUBMIT_SKIP.some((word) => label.includes(word))) continue;
        if (SUBMIT_WORDS.some((word) => label === word || label.includes(word))) {
          found = el;
          return;
        }
      }
    });

    return found;
  };

  /** Click the confirmation button inside a modal, if one opened. */
  const clickConfirm = async () => {
    await sleep(500);

    const isDialogish = (el) => {
      try {
        return Boolean(
          el.closest(
            '[role="dialog"], [role="alertdialog"], [class*="modal"], [class*="dialog"], [class*="popup"]'
          )
        );
      } catch {
        return false;
      }
    };

    const CONFIRM_WORDS = ["yes", "ok", "confirm", "submit", "kirim", "ya", "selesai", "continue"];

    let clicked = false;
    eachRoot(document, (root) => {
      if (clicked) return;
      let nodes = [];
      try {
        nodes = [...root.querySelectorAll('button, [role="button"], a')];
      } catch {
        return;
      }

      for (const el of nodes) {
        if (!isVisible(el) || el.disabled) continue;
        if (!isDialogish(el)) continue;
        const label = labelOf(el);
        if (!label) continue;
        if (CONFIRM_WORDS.some((word) => label === word || label.includes(word))) {
          try {
            el.click();
            clicked = true;
          } catch {
            /* ignore */
          }
          return;
        }
      }
    });

    if (clicked) await sleep(700);
    return clicked;
  };

  const RESULTS_RE =
    /^(answer submitted|submitted|correct\b|incorrect\b|feedback\b|results?\b|score\b|your answer|jawaban (benar|salah)|selesai)/i;

  const looksLikeResults = () => {
    const root = findActiveRoot();
    if (!root) return false;
    const stem = findStem(root);
    const text = norm(stem ? cleanText(stem) : "");
    return Boolean(text) && RESULTS_RE.test(text);
  };

  /** Submit can stay disabled until the component registers the selection. */
  const waitForSubmitButton = async (timeout = 3500) => {
    const deadline = Date.now() + timeout;
    let button = findSubmitButton();

    while (!button && Date.now() < deadline) {
      await sleep(200);
      button = findSubmitButton();
    }

    return button;
  };

  /** Click Submit and wait until a new question replaces the current one. */
  const submitAndWait = async () => {
    const button = await waitForSubmitButton();
    if (!button) return false;

    const stemText = () => {
      const root = findActiveRoot();
      if (!root) return "";
      const stem = findStem(root);
      return stem ? cleanText(stem) : "";
    };

    const beforeRoot = findActiveRoot();
    const beforeStem = stemText();

    const advanced = () => {
      const nowRoot = findActiveRoot();
      if (!nowRoot) return false;
      if (looksLikeResults()) return false;
      const nowStem = stemText();
      if (nowStem && nowStem !== beforeStem) return true;
      if (!beforeStem && nowRoot !== beforeRoot) return true;
      return false;
    };

    try {
      button.click();
    } catch {
      return false;
    }

    await clickConfirm();
    await sleep(800);

    if (advanced()) return true;

    let lastNextStem = null;
    let retries = 0;

    for (let attempt = 0; attempt < 20; attempt++) {
      if (looksLikeResults()) {
        // Feedback / results screen: move on with Next or Continue.
        const nowStem = stemText();
        if (nowStem !== lastNextStem) {
          const next = findNextButton();
          if (next) {
            lastNextStem = nowStem;
            try {
              next.click();
            } catch {
              /* ignore */
            }
            await sleep(900);
            await settleQuestion();
          } else {
            await sleep(400);
          }
        } else {
          await sleep(400);
        }
      } else if (retries < 2 && !findNextButton()) {
        // The click can be swallowed while the component re-renders (common
        // after selecting several checkboxes). Retry, but never when a Next
        // button means the answer already went through.
        const again = findSubmitButton();
        if (again) {
          retries++;
          try {
            again.click();
          } catch {
            /* ignore */
          }
          await clickConfirm();
          await sleep(700);
        } else {
          await sleep(400);
        }
      } else {
        await sleep(400);
      }

      if (advanced()) return true;
    }

    return false;
  };

  /* ------------------------------------------------------------------ *
   * All questions on one page
   * ------------------------------------------------------------------ */

  const collectQuestionHosts = () => {
    const hosts = [];
    const seen = new Set();

    eachRoot(document, (root) => {
      const host = root.host;
      if (!host || !QUESTION_TAGS.has(host.tagName)) return;
      if (seen.has(host)) return;
      seen.add(host);
      hosts.push(host);
    });

    return hosts;
  };

  /** Question hosts that are actually rendered (current page / current step). */
  const visibleQuestionHosts = () =>
    collectQuestionHosts().filter((host) => {
      try {
        if (!isVisible(host)) return false;
        const rect = host.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      } catch {
        return false;
      }
    });

  /* ------------------------------------------------------------------ *
   * Prime the question before answering
   * ------------------------------------------------------------------ */

  /**
   * Some NetAcad multi-select components only accept option clicks after the
   * question itself has received an interaction (the user has to click the
   * question text first). Focus the host and click its stem, never an option.
   */
  const STEM_SELECTOR = [
    ".question__title",
    ".question-title",
    ".question__text",
    ".question-text",
    ".mcq__question",
    ".mcq__question-text",
    ".component__title",
    ".component__subtitle",
    '[class*="question"][class*="title"]',
    '[class*="question"][class*="text"]',
    "h1",
    "h2",
    "h3",
    "p",
  ].join(", ");

  const findStem = (root) => {
    let nodes = [];
    try {
      nodes = [...root.querySelectorAll(STEM_SELECTOR)];
    } catch {
      return null;
    }

    for (const el of nodes) {
      if (!isVisible(el)) continue;
      if (cleanText(el).length < 8) continue;

      // Never click something that is (or contains) an answer control.
      try {
        if (
          el.closest(
            '.mcq__item, [class*="option"], [class*="choice"], label, button, a, li, option, [role="option"], [role="radio"], [role="checkbox"], [role="button"]'
          )
        ) {
          continue;
        }
        if (el.querySelector('input, select, textarea, [role="checkbox"], [role="radio"]')) {
          continue;
        }
      } catch {
        /* ignore */
      }
      return el;
    }
    return null;
  };

  const primeQuestion = async () => {
    const root = findActiveRoot();
    const host = root?.host;
    if (!root || !host) return;

    // Move focus out of any option so components flush their model.
    try {
      const active = root.activeElement;
      if (active && active !== host) {
        active.blur?.();
        active.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
      }
    } catch {
      /* ignore */
    }

    try {
      if (!host.hasAttribute("tabindex")) host.setAttribute("tabindex", "-1");
      host.focus({ preventScroll: true });
      host.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
    } catch {
      /* ignore */
    }

    const target = findStem(root) || host;
    pointerSequence(target);

    await sleep(220);
  };

  /* ------------------------------------------------------------------ *
   * Main solve
   * ------------------------------------------------------------------ */

  /** Solve whatever question is currently in view. Returns true if it did something. */
  const solveOne = async (settings) => {
    const ui = NC.ui;
    const preset = PRESETS[settings.preset] || PRESETS.custom;

    if (preset.needKey && !settings.apiKey) {
      ui?.setState("error", "API key belum diisi");
      ui?.openSettings?.();
      return false;
    }

    ui?.setState("reading", "membaca halaman");
    await waitForQuestion();
    await settleQuestion();

    let type = activeQuestionType();
    let earlyBlanks = null;

    // Plain-DOM quizzes (e.g. Checkpoint) have no question component host.
    // Look for dropdowns / inputs directly instead of relying on shadow DOM.
    if (type === "unknown") {
      earlyBlanks = collectBlankFields(null);
      if (earlyBlanks.length) {
        type = "fill";
      } else {
        const anyHost = visibleQuestionHosts().some((host) => {
          try {
            return Boolean(
              host.shadowRoot?.querySelector?.(
                'select, [role="combobox"], [aria-haspopup="listbox"], input[type="text"], textarea'
              )
            );
          } catch {
            return false;
          }
        });
        if (anyHost) type = "fill";
      }
    }
    // A dropdown quiz can render every row as its own component host;
    // collect blanks/text across all rendered hosts so one solve covers all
    // rows of the current question.
    const fillHosts = type === "fill" ? visibleQuestionHosts() : null;
    const text = collectVisibleText(fillHosts);
    const matching = type === "matching" ? collectMatchingParts() : null;
    const candidates = type === "matching" || type === "fill" ? [] : collectCandidates();

    // Choices can be pictures of devices or topologies with no text at all.
    const imageOptions = type === "matching" || type === "fill" ? [] : collectImageOptions();
    if (imageOptions.length) {
      const hasCheckbox = imageOptions.some((option) => {
        const control = controlOf(option.box);
        return control && String(control.type || "").toLowerCase() === "checkbox";
      });
      if (type === "unknown" || type === "mcq") type = hasCheckbox ? "multi" : "single";
    }
    const blanks = type === "fill" ? earlyBlanks || collectBlankFields(fillHosts) : [];

    const blankLabels = [];
    const harvested = new Map();
    for (let index = 0; index < blanks.length; index++) {
      const field = blanks[index];
      const label = blankLabel(field, index);
      let options = blankOptions(field);

      // Custom dropdowns only render their choices after being clicked;
      // harvest them once so the AI knows the exact option texts.
      if (!options.length && field.tagName !== "SELECT") {
        const signature = `${field.tagName}|${String(field.className || "")}`;
        if (harvested.has(signature)) {
          options = harvested.get(signature);
        } else {
          ui?.setState("reading", `membuka dropdown ${index + 1}/${blanks.length}`);
          options = await harvestOptions(field);
          if (options.length >= 2 && options.length <= 20) harvested.set(signature, options);
        }
      }

      const current = currentValue(field);
      const bits = [];
      if (options.length) bits.push(`options: ${options.join(" | ")}`);
      if (current) bits.push(`currently: ${current}`);
      blankLabels.push(bits.length ? `${label} (${bits.join("; ")})` : label);
    }

    if (type === "matching") {
      ui?.log(
        `matching · ${matching.categories.length} kategori · ${matching.options.length} opsi`
      );
    } else if (type === "fill") {
      ui?.log(`fill · ${blanks.length} isian`);
    } else {
      const imageNote = imageOptions.length ? ` · ${imageOptions.length} opsi gambar` : "";
      ui?.log(`${type} · teks ${text.length} char · ${candidates.length} opsi${imageNote}`);
    }

    ui?.setState("capturing", "screenshot");
    const shot = await sendBg({ type: "nc-capture" }, 8000);
    if (shot?.dataUrl) shot.dataUrl = await maskPanel(shot.dataUrl);
    if (shot?.error) ui?.log(`screenshot gagal: ${shot.error}`);

    // Crop every picture answer so the model can compare them closely.
    let optionImages = [];
    if (imageOptions.length && shot?.dataUrl) {
      ui?.setState("capturing", `memotong ${imageOptions.length} opsi gambar`);
      optionImages = await cropOptionImages(shot.dataUrl, imageOptions);
    }

    // Picture answers are already attached as labelled crops; only fall back
    // to their image URLs when the screenshot could not be cropped.
    const cropped = optionImages.filter(Boolean).length;
    const imageUrls = collectQuestionImages(
      cropped ? new Set(imageOptions.map((option) => option.box)) : null
    );

    ui?.setState("thinking", `bertanya ke ${preset.label}`);
    const response = await sendBg(
      {
        type: "nc-ai",
        payload: {
          provider: settings.provider,
          apiKey: settings.apiKey,
          baseUrl: settings.baseUrl,
          model: settings.model,
          prompt: buildPrompt(text, candidates, type, matching, blankLabels, imageOptions),
          image: shot?.dataUrl || null,
          optionImages,
          imageUrls,
        },
      },
      180000
    );

    if (response?.error) {
      ui?.setState("error", response.error);
      return false;
    }

    const parsed = parseJson(response?.text);
    if (!parsed) {
      ui?.setState("error", "JSON AI tidak valid");
      ui?.log(String(response?.text || "").slice(0, 240));
      return false;
    }

    if (type === "fill") {
      const groups = normalizeFill(parsed);
      const values = groups.length === 1 ? groups[0] : groups.flat();
      if (!values.length || !blanks.length) {
        ui?.setState("error", "jawaban isian kosong");
        return false;
      }

      ui?.setAnswer(
        values
          .map((value, index) => (values.length > 1 ? `${index + 1}. ${value || "—"}` : value))
          .join("\n")
      );
      ui?.setState("clicking", "mengisi jawaban");
      await primeQuestion();

      let filled = 0;
      for (let index = 0; index < blanks.length; index++) {
        if (await fillBlank(blanks[index], values[index] ?? "")) filled++;
        await sleep(140);
      }

      const missSuffix = filled < blanks.length ? ` · ${blanks.length - filled} gagal` : "";
      ui?.setState("done", `${filled}/${blanks.length} isian diisi${missSuffix}`);
      return filled > 0;
    }

    const pairs = normalizePairs(parsed);
    if (pairs.length) {
      ui?.setAnswer(
        pairs
          .map((pair, index) =>
            pairs.length > 1
              ? `${index + 1}. ${pair.category}  →  ${pair.option}`
              : `${pair.category}  →  ${pair.option}`
          )
          .join("\n")
      );
      ui?.setState("clicking", "memasangkan jawaban");
      await primeQuestion();
      let paired = 0;
      let pairMissed = 0;

      for (const pair of pairs) {
        if (await clickMatchingPair(pair.category, pair.option)) paired++;
        else pairMissed++;
        await sleep(120);
      }

      const pairSuffix = pairMissed ? ` · ${pairMissed} gagal` : "";
      ui?.setState("done", `${paired} pasangan dipasangkan${pairSuffix}`);
      return paired > 0;
    }

    const answers = normalizeAnswers(parsed);
    ui?.log(`${answers.length} soal dikenali`);

    const selected = answers.flatMap((answer) => answer.select);
    const displayed = selected.map((option) => {
      const picture = imageOptions.length ? letterIndex(option, imageOptions.length) : -1;
      if (picture < 0) return option;
      const alt = String(imageOptions[picture]?.img?.alt || "").trim();
      return alt ? `${imageOptions[picture].label}. ${alt}` : imageOptions[picture].label;
    });
    ui?.setAnswer(
      displayed.length > 1
        ? displayed.map((option, index) => `${index + 1}. ${option}`).join("\n")
        : displayed[0] || ""
    );

    ui?.setState("clicking", "mengklik jawaban");
    const result = await selectOptions(selected, imageOptions);
    const suffix = result.missed ? ` · ${result.missed} gagal` : "";
    if (result.missed) {
      ui?.log(`belum terpilih: ${result.failed.join(" | ")}`);
    }
    ui?.setState("done", `${result.clicked} jawaban dipilih${suffix}`);
    return result.clicked > 0;
  };

  /* ------------------------------------------------------------------ *
   * Chat — ask the model about the question currently on screen
   * ------------------------------------------------------------------ */

  const chatContext = () => {
    let text = "";
    try {
      text = collectVisibleText() || "";
    } catch {
      text = "";
    }

    let candidates = [];
    try {
      candidates = collectCandidates() || [];
    } catch {
      candidates = [];
    }

    return {
      text: String(text).trim().slice(0, 8000),
      candidates: candidates.slice(0, 40),
    };
  };

  const buildChatPrompt = (question, candidates, history, message) => {
    const conversation = history
      .slice(-10)
      .map((turn) => {
        const who = turn.role === "user" ? "User" : "Assistant";
        return `${who}: ${String(turn.text || "").slice(0, 1500)}`;
      })
      .join("\n");

    return `You are Solve Anything, a concise Cisco networking tutor embedded in a NetAcad quiz page.
Reply in the same language the user writes in (Indonesian or English).
Use plain text only: no JSON, no markdown tables, no code fences.
Keep it short: 2-4 sentences unless the user asks for a deeper explanation.
If the user asks which option is correct, quote the option exactly and give one short reason.
If the page text or the screenshot does not contain the answer, say what is missing instead of inventing facts.

CURRENT_QUESTION:
${question || "(not readable)"}

OPTIONS:
${candidates.length ? candidates.map((item, index) => `${index + 1}. ${item}`).join("\n") : "(no text options)"}

CONVERSATION:
${conversation || "(new conversation)"}

User: ${message}
Assistant:`;
  };

  const chat = async (message, history = []) => {
    const text = String(message || "").trim();
    if (!text) return { error: "Pesan kosong" };

    const settings = await getSettings();
    const preset = PRESETS[settings.preset] || PRESETS.custom;
    if (preset.needKey && !settings.apiKey) {
      return { error: "API key belum diisi. Buka SETTINGS dulu." };
    }

    const { text: question, candidates } = chatContext();

    let shot = null;
    try {
      shot = await sendBg({ type: "nc-capture" }, 8000);
      if (shot?.dataUrl) shot.dataUrl = await maskPanel(shot.dataUrl);
    } catch {
      shot = null;
    }

    const response = await sendBg(
      {
        type: "nc-ai",
        payload: {
          provider: settings.provider,
          apiKey: settings.apiKey,
          baseUrl: settings.baseUrl,
          model: settings.model,
          prompt: buildChatPrompt(question, candidates, history, text),
          image: shot?.dataUrl || null,
          optionImages: [],
          imageUrls: collectQuestionImages(),
        },
      },
      120000
    );

    if (response?.error) return { error: response.error };

    let reply = String(response?.text ?? "").trim();
    if (!reply) return { error: "AI tidak mengembalikan teks" };
    reply = reply.replace(/^assistant:\s*/i, "").trim();
    return { reply };
  };

  /** Solve one question, then optionally keep going through Next. */
  const solve = async () => {
    if (NC._solving) return;
    NC._solving = true;

    try {
      const settings = await getSettings();
      let solved = 0;

      while (solved < 60) {
        const ok = await solveOne(settings);
        if (!ok) break;
        solved++;

        let moved = false;
        if (settings.autoSubmit) {
          NC.ui?.setState("reading", "submit jawaban");
          // Commit the selection: clicking the question (and leaving the
          // option) makes some components publish their answer.
          await primeQuestion();
          await sleep(220);
          moved = await submitAndWait();
        }
        if (!moved && settings.autoNext) moved = await goNext();
        if (!moved) break;

        NC.ui?.setState("reading", `soal berikutnya (${solved + 1})`);
        await sleep(450);
        await settleQuestion();
      }

      if (solved > 1) NC.ui?.setState("done", `${solved} soal dijawab`);
    } catch (error) {
      NC.ui?.setState("error", String(error?.message || error));
    } finally {
      NC._solving = false;
    }
  };

  /** Solve every question component present on the page. */
  const solveAll = async () => {
    if (NC._solving) return;
    NC._solving = true;

    try {
      const settings = await getSettings();
      const hosts = collectQuestionHosts();
      const type = activeQuestionType();
      let done = 0;

      if (type === "fill") {
        // Dropdown / fill questions can span several component hosts but are
        // one question; answer all fields in a single pass.
        if (await solveOne(settings)) done = 1;
      } else if (!hosts.length) {
        if (await solveOne(settings)) done = 1;
      } else {
        for (const host of hosts) {
          try {
            host.scrollIntoView({ block: "center", inline: "nearest" });
          } catch {
            /* ignore */
          }
          await sleep(450);
          await settleQuestion();
          if (await solveOne(settings)) done++;
        }
      }

      NC.ui?.setState(done ? "done" : "error", done ? `${done} soal dijawab` : "tidak ada jawaban");
    } catch (error) {
      NC.ui?.setState("error", String(error?.message || error));
    } finally {
      NC._solving = false;
    }
  };

  NC.ai = {
    solve,
    solveAll,
    chat,
    getSettings,
    saveSettings,
    presets: PRESETS,
    defaults: DEFAULTS,
    collectVisibleText,
    collectCandidates,
    clickCandidate,
    findNextButton,
    findSubmitButton,
    submitAndWait,
    primeQuestion,
  };
})();
