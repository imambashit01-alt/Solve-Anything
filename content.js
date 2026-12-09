/**
 * Solve Anything — answer-key solver (ISOLATED world, document_start)
 *
 * Reuses the answer key that the course page already loads (components.json),
 * finds each question in the DOM across iframes and shadow roots, and wires
 * per-type handlers for click and Ctrl+hover answering. Fully independent
 * implementation; no third-party code is bundled.
 */
(() => {
  /* ------------------------------------------------------------------ *
   * DOM helpers
   * ------------------------------------------------------------------ */

  /** Return the element itself, or the shadow root / iframe document behind it. */
  const unwrapRoot = (node) => {
    if (Array.isArray(node)) return node.map(unwrapRoot);
    if (node.contentDocument) return node.contentDocument;
    if (node.shadowRoot) return node.shadowRoot;
    return node;
  };

  /**
   * querySelector that also searches inside iframes and shadow roots.
   * With count > 1 it only succeeds when exactly `count` matches exist.
   */
  const queryDeep = (root, selector, multiple = false, count = 1) => {
    if (!root) return null;

    if (count > 1) {
      const all = [...root.querySelectorAll(selector)];
      if (all.length === count) return multiple ? unwrapRoot(all) : all;
    } else {
      const el = root.querySelector(selector);
      if (el) return multiple ? unwrapRoot(el) : el;
    }

    for (const iframe of root.querySelectorAll("iframe")) {
      const found = queryDeep(iframe.contentDocument, selector, multiple);
      if (found) return found;
    }

    const hosts = [...root.querySelectorAll("*")].filter((el) => el.shadowRoot);
    for (const host of hosts) {
      if (count > 1) {
        const all = [...host.shadowRoot.querySelectorAll(selector)];
        if (all.length === count) return multiple ? unwrapRoot(all) : all;
      } else {
        const el = host.shadowRoot.querySelector(selector);
        if (el) return multiple ? unwrapRoot(el) : el;
      }
      const found = queryDeep(host.shadowRoot, selector, multiple);
      if (found) return found;
    }
    return null;
  };

  /** Find the deepest element whose trimmed text is exactly `text`. */
  const findByExactText = (root, text) => {
    if (!root) return null;
    text = text.trim();

    const el = [...root.querySelectorAll("*")]
      .reverse()
      .find((node) => node.textContent.trim() === text);
    if (el) return el;

    for (const iframe of root.querySelectorAll("iframe")) {
      const found = findByExactText(iframe.contentDocument, text);
      if (found) return found;
    }

    const hosts = [...root.querySelectorAll("*")].filter(
      (node) =>
        node.tagName.toLowerCase().endsWith("-view") ||
        node.tagName.toLowerCase() === "app-root"
    );
    for (const host of hosts) {
      if (!host.shadowRoot) continue;
      const found = findByExactText(host.shadowRoot, text);
      if (found) return found;
    }
    return null;
  };

  /** Find the first element whose trimmed text contains `text`. */
  const findByContainsText = (root, text) => {
    if (!root) return null;
    text = text.trim();

    const el = [...root.querySelectorAll("*")].find((node) =>
      node.textContent.trim().includes(text)
    );
    if (el) return el;

    for (const iframe of root.querySelectorAll("iframe")) {
      const found = findByContainsText(iframe.contentDocument, text);
      if (found) return found;
    }

    const hosts = [...root.querySelectorAll("*")].filter(
      (node) =>
        node.tagName.toLowerCase().endsWith("-view") ||
        node.tagName.toLowerCase() === "app-root"
    );
    for (const host of hosts) {
      if (!host.shadowRoot) continue;
      const found = [...host.shadowRoot.querySelectorAll("*")].find((node) =>
        node.textContent.trim().includes(text)
      );
      if (found) return found;
      const deeper = findByContainsText(host.shadowRoot, text);
      if (deeper) return deeper;
    }
    return null;
  };

  const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** Strip HTML tags and trim. */
  const stripHtml = (html) =>
    new DOMParser().parseFromString(html, "text/html").body.textContent;

  /**
   * Walk the DOM (and iframes/shadow roots) to attach `questionDiv` (matched
   * by CSS class == component id) and `questionElement` (matched by body text)
   * to each component's result entry.
   */
  const mapQuestionNodes = async (root, idSet, textMap, result) => {
    if (!root || (idSet.size === 0 && textMap.size === 0)) return result;

    const nodes = [...root.querySelectorAll("*")].reverse();
    for (const node of nodes) {
      if (idSet.size > 0 && node.classList.length > 0) {
        for (const cls of node.classList) {
          if (idSet.has(cls)) {
            result[cls].questionDiv = node;
            idSet.delete(cls);
            break;
          }
        }
      }

      if (textMap.size > 0) {
        const text = node.textContent.trim();
        if (textMap.has(text)) {
          textMap.get(text).forEach((id) => {
            if (!result[id].questionElement) result[id].questionElement = node;
          });
          textMap.delete(text);
        }
      }

      if (idSet.size === 0 && textMap.size === 0) return result;
    }

    for (const iframe of root.querySelectorAll("iframe")) {
      if (idSet.size === 0 && textMap.size === 0) return result;
      await nextTick();
      try {
        if (iframe.contentDocument) {
          await mapQuestionNodes(iframe.contentDocument, idSet, textMap, result);
        }
      } catch {
        /* cross-origin */
      }
    }

    const hosts = [...root.querySelectorAll("*")].filter(
      (node) =>
        node.shadowRoot ||
        node.tagName.toLowerCase().endsWith("-view") ||
        node.tagName.toLowerCase() === "app-root"
    );
    for (const host of hosts) {
      if (!host.shadowRoot) continue;
      if (idSet.size === 0 && textMap.size === 0) return result;
      await nextTick();
      await mapQuestionNodes(host.shadowRoot, idSet, textMap, result);
    }
    return result;
  };

  /** Collect component ids whose body text is currently visible on the page. */
  const collectVisibleIds = async (root, bodyMap, textSet, found) => {
    if (!root || textSet.size === 0) return found;

    const nodes = [...root.querySelectorAll("*")].reverse();
    for (const node of nodes) {
      const text = node.textContent.trim();
      if (textSet.has(text)) {
        bodyMap.get(text).forEach((id) => found.add(id));
        textSet.delete(text);
        if (textSet.size === 0) return found;
      }
    }

    for (const iframe of root.querySelectorAll("iframe")) {
      if (textSet.size === 0) return found;
      await nextTick();
      try {
        if (iframe.contentDocument) {
          await collectVisibleIds(iframe.contentDocument, bodyMap, textSet, found);
        }
      } catch {
        /* cross-origin */
      }
    }

    const hosts = [...root.querySelectorAll("*")].filter(
      (node) =>
        node.tagName.toLowerCase().endsWith("-view") ||
        node.tagName.toLowerCase() === "app-root"
    );
    for (const host of hosts) {
      if (textSet.size === 0) return found;
      await nextTick();
      await collectVisibleIds(host.shadowRoot, bodyMap, textSet, found);
    }
    return found;
  };

  /** Force text selection everywhere (NetAcad disables it on exam pages). */
  const forceSelectable = (root = document) => {
    if (!root) return;

    const stop = (event) => event.stopImmediatePropagation();
    const stopMultiClick = (event) => {
      const target = event.target;
      if (!target) return;
      if (
        target.tagName === "VIDEO" ||
        target.tagName === "AUDIO" ||
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.closest?.(
          '.html5-video-player, [data-testid="videoComponent"], .twitter-video'
        )
      ) {
        return;
      }
      if (event.detail >= 2) event.stopImmediatePropagation();
    };

    root.addEventListener?.("selectstart", stop, true);
    root.addEventListener?.("selectionchange", stop, true);
    root.addEventListener?.("contextmenu", stop, true);
    root.addEventListener?.("dragstart", stop, true);
    root.addEventListener?.("copy", stop, true);
    root.addEventListener?.("cut", stop, true);
    root.addEventListener?.("paste", stop, true);
    root.addEventListener?.("mousedown", stopMultiClick, true);
    root.addEventListener?.("mouseup", stopMultiClick, true);
    root.addEventListener?.("click", stopMultiClick, true);
    root.addEventListener?.("dblclick", stopMultiClick, true);

    try {
      const head = root.head || root.body || root;
      if (head && !head.querySelector?.("style[data-force-select]")) {
        const style = (root.ownerDocument || root).createElement?.("style");
        if (style) {
          style.setAttribute("data-force-select", "true");
          style.textContent = `
          *, *::before, *::after {
            user-select: text !important;
            -webkit-user-select: text !important;
            -moz-user-select: text !important;
            -ms-user-select: text !important;
          }
        `;
          head.appendChild(style);
        }
      }
    } catch {
      /* detached document */
    }

    root.querySelectorAll?.("iframe").forEach((iframe) => {
      try {
        if (iframe.contentDocument) forceSelectable(iframe.contentDocument);
      } catch {
        /* cross-origin */
      }
    });

    [...(root.querySelectorAll?.("*") || [])]
      .filter((node) => node.shadowRoot)
      .forEach((host) => {
        try {
          forceSelectable(host.shadowRoot);
        } catch {
          /* ignore */
        }
      });
  };

  /* ------------------------------------------------------------------ *
   * State
   * ------------------------------------------------------------------ */

  let running = false; // guards overlapping solve runs
  const components = []; // parsed components.json entries
  let questions = []; // questions discovered in the current DOM
  const seenComponentUrls = []; // components.json URLs already fetched

  const boundQuestionElement = new WeakSet(); // basic: click-to-solve
  const boundBasicLabel = new WeakSet(); // basic: ctrl+hover
  const boundMatch = new WeakSet(); // match: ctrl+hover
  const boundDropdownSelect = new WeakSet(); // dropdownSelect: ctrl+hover
  const boundYesNo = new WeakSet(); // yesNo: click
  const boundOpenTextClick = new WeakSet(); // openTextInput: click
  const boundFillBlanks = new WeakSet(); // fillBlanks: click
  const boundTableDropdown = new WeakSet(); // tableDropdown: click
  const boundOpenTextItem = new WeakSet(); // openTextInput: item click
  const boundTableOption = new WeakSet(); // tableDropdown: option
  const boundFillBlankOption = new WeakSet(); // fillBlanks: option
  const boundAccordion = new WeakSet(); // accordion

  /* ------------------------------------------------------------------ *
   * Data loading
   * ------------------------------------------------------------------ */

  /** Fetch a components.json and append its entries to `components`. */
  const loadComponents = async (url) => {
    try {
      const response = await fetch(url);
      if (!response.ok) return;

      let json = await response.json();
      const knownIds = components.map((entry) => entry._id);

      json = json
        .filter((entry) => entry._items)
        .filter((entry) => !knownIds.includes(entry._id))
        .map((entry) => {
          entry.body = stripHtml(entry.body);
          return entry;
        });

      components.push(...json);
    } catch (error) {
      console.error(error);
    }
  };

  /* ------------------------------------------------------------------ *
   * Question discovery
   * ------------------------------------------------------------------ */

  /** Build the `questions` array from `components` + current DOM. */
  const discoverQuestions = async () => {
    let foundAny = false;

    const nodeMap = await (async (root, comps) => {
      const result = {};
      const idSet = new Set();
      const textMap = new Map();

      for (const comp of comps) {
        if (!comp._id) continue;
        result[comp._id] = { questionDiv: null, questionElement: null };
        idSet.add(comp._id);
      }

      await mapQuestionNodes(root, idSet, textMap, result);
      return result;
    })(document, components);

    for (const comp of components) {
      const entry = nodeMap[comp._id];
      const questionDiv = entry?.questionDiv;
      const questionElement = entry?.questionElement;
      if (!questionDiv) continue;

      foundAny = true;

      let questionType = "basic";
      if (comp._component === "accordion") {
        questionType = "accordion";
      } else if (comp._items[0].text && comp._items[0]._options) {
        questionType = "dropdownSelect";
      } else if (comp._items[0].question && comp._items[0].answer) {
        questionType = "match";
      } else if (comp._items[0]._graphic?.alt && comp._items[0]._graphic?.src) {
        questionType = "yesNo";
      } else if (comp._items[0].id && comp._items[0]._options?.text) {
        questionType = "openTextInput";
      } else if (
        comp._items[0].preText &&
        comp._items[0].postText &&
        comp._items[0]._options?.[0]?.text
      ) {
        questionType = "fillBlanks";
      } else if (
        comp._items[0]._options?.[0].text &&
        typeof comp._items[0]._options?.[0]._isCorrect === "boolean"
      ) {
        questionType = "tableDropdown";
      }

      questions.push({
        body: comp.body,
        questionDiv,
        questionElement,
        id: comp._id,
        answersLength: comp._items.length,
        questionType,
        items: comp._items,
      });
    }

    return foundAny;
  };

  /* ------------------------------------------------------------------ *
   * Per-type handlers
   * ------------------------------------------------------------------ */

  /** dropdownSelect: resolve the correct option per dropdown and queue a click. */
  const handleDropdownSelect = (question) => {
    question.items.forEach((item, index) => {
      const block = queryDeep(question.questionDiv, `[index="${index}"]`, true);
      const questionEl = findByExactText(block, item.text.trim());

      for (const [optionIndex, option] of item._options.entries()) {
        if (option._isCorrect) {
          const target = queryDeep(
            block,
            `#dropdown__item-index-${optionIndex}`,
            true
          );
          questions.push({
            questionDiv: block,
            questionElement: questionEl,
            inputs: [target],
            questionType: question.questionType,
          });
          return;
        }
      }
    });
  };

  /** yesNo: bind image click + ctrl+hover on yes/no controls. */
  const handleYesNo = (question) => {
    if (boundYesNo.has(question.questionDiv)) return;
    boundYesNo.add(question.questionDiv);

    const image = queryDeep(question.questionDiv, ".img_question");
    if (!image) return;

    image.parentElement?.addEventListener("click", (event) => {
      const target = queryDeep(event.target, ".img_question");
      for (const item of question.items) {
        if (target.alt !== item._graphic.alt) continue;
        if (item._shouldBeSelected) {
          queryDeep(question.questionDiv, ".user_selects_yes").click();
        } else {
          queryDeep(question.questionDiv, ".user_selects_no").click();
        }
      }
    });

    const yes = queryDeep(question.questionDiv, ".user_selects_yes");
    const no = queryDeep(question.questionDiv, ".user_selects_no");

    yes?.addEventListener("mouseover", (event) => {
      if (!event.ctrlKey) return;
      const target = queryDeep(question.questionDiv, ".img_question");
      if (!target) return;
      for (const item of question.items) {
        if (item._graphic.alt === target.alt) {
          if (item._shouldBeSelected) yes.click();
          break;
        }
      }
    });

    no?.addEventListener("mouseover", (event) => {
      if (!event.ctrlKey) return;
      const target = queryDeep(question.questionDiv, ".img_question");
      if (!target) return;
      for (const item of question.items) {
        if (item._graphic.alt === target.alt) {
          if (!item._shouldBeSelected) no.click();
          break;
        }
      }
    });
  };

  /** openTextInput: disable animations, then bind click + ctrl+hover. */
  const handleOpenTextInput = (question) => {
    question.items.forEach(async (item, index) => {
      await (async (root) => {
        if (!root) return;

        const killAnimations = (target) => {
          if (target.querySelector("style[data-kill-animations]")) return;
          const style = document.createElement("style");
          style.setAttribute("data-kill-animations", "true");
          style.textContent = `
    *, *::before, *::after {
      animation-duration: 0.1s !important;
      transition-duration: 0.1s !important;
    }
  `;
          target.appendChild(style);
        };

        const walk = async (target) => {
          for (const node of target.querySelectorAll("*")) {
            if (!node.shadowRoot) continue;
            killAnimations(node.shadowRoot);
            await nextTick();
            await walk(node.shadowRoot);
          }
        };

        killAnimations(root);
        await walk(root);
      })(question.questionDiv);

      let option = queryDeep(
        question.questionDiv,
        "#" + CSS.escape(`${question.id}-option-${index}`)
      );
      if (!option) {
        option = queryDeep(question.questionDiv, `#item-${index}`);
      }
      const currentItem = queryDeep(
        question.questionDiv,
        `.current-item-${index}`,
        true
      );

      if (option && !boundOpenTextClick.has(option)) {
        boundOpenTextClick.add(option);
        option.addEventListener("click", () => {
          setTimeout(() => {
            let target;
            let position;
            currentItem.click();
            for (const item of question.items) {
              target = findByContainsText(option, item._options.text.trim());
              position = item.position[0];
              if (target) break;
            }
            if (position) {
              setTimeout(() => {
                const drop = queryDeep(
                  question.questionDiv,
                  `[data-target="${position}"]`
                );
                if (drop) drop?.click();
                else question.questionDiv.click();
              }, 100);
            }
          }, 100);
        });
      }

      if (currentItem && !boundOpenTextItem.has(currentItem)) {
        boundOpenTextItem.add(currentItem);
        currentItem.addEventListener("click", () => {
          setTimeout(() => {
            let target;
            let position;
            for (const item of question.items) {
              target = findByContainsText(option, item._options.text.trim());
              position = item.position[0];
              if (target) break;
            }
            if (position) {
              setTimeout(() => {
                const drop = queryDeep(
                  question.questionDiv,
                  `[data-target="${position}"]`
                );
                if (drop && !drop.dataset.hoverListenerAdded) {
                  drop.dataset.hoverListenerAdded = "true";
                  drop.addEventListener("mouseover", (event) => {
                    if (event.ctrlKey) drop.click();
                  });
                }
              }, 100);
            }
          }, 100);
        });
      }
    });
  };

  /** fillBlanks: match the blank's surrounding text and bind its option. */
  const handleFillBlanks = (question) => {
    [
      ...queryDeep(
        question.questionDiv,
        ".fillblanks__item",
        true,
        question.answersLength
      ),
    ].forEach((blank) => {
      if (boundFillBlanks.has(blank)) return;
      boundFillBlanks.add(blank);

      const text = blank.textContent.trim();
      for (const item of question.items) {
        if (
          !text.startsWith(stripHtml(item.preText)) ||
          !text.endsWith(stripHtml(item.postText))
        ) {
          continue;
        }

        for (const option of item._options) {
          if (!option._isCorrect) continue;

          const optionEls = [
            ...queryDeep(
              blank,
              ".dropdown__item",
              true,
              item._options.length
            ),
          ];
          for (const optionEl of optionEls) {
            if (boundFillBlankOption.has(optionEl)) break;
            boundFillBlankOption.add(optionEl);
            if (optionEl.textContent.trim() === option.text.trim()) {
              blank.addEventListener("click", (event) => {
                if (event.target.textContent?.trim()) optionEl.click();
              });
              optionEl.addEventListener("mouseover", (event) => {
                if (event.ctrlKey) optionEl.click();
              });
              break;
            }
          }
          break;
        }
        break;
      }
    });
  };

  /** tableDropdown: bind the correct option per table row. */
  const handleTableDropdown = (question) => {
    Array.from(
      queryDeep(question.questionDiv, "tbody tr", true, question.answersLength)
    ).forEach((row, index) => {
      if (boundTableDropdown.has(row)) return;
      boundTableDropdown.add(row);

      const options = Array.from(
        queryDeep(
          row,
          '[role="option"]',
          true,
          question.items[index]._options.length
        )
      );
      const correct = question.items[index]._options.find(
        (option) => option._isCorrect
      );

      for (const optionEl of options) {
        if (boundTableOption.has(optionEl)) break;
        boundTableOption.add(optionEl);
        if (optionEl.textContent.trim() === correct.text.trim()) {
          row.addEventListener("click", () => {
            optionEl.click();
          });
          optionEl.addEventListener("mouseover", (event) => {
            if (event.ctrlKey) optionEl.click();
          });
          break;
        }
      }
    });
  };

  /** accordion: ctrl+hover toggles the accordion button twice. */
  const handleAccordion = (question) => {
    if (boundAccordion.has(question.questionDiv)) return;
    boundAccordion.add(question.questionDiv);

    const buttons = [...question.questionDiv.querySelectorAll("button")];
    for (const button of buttons) {
      button.addEventListener("mouseenter", async (event) => {
        if (!event.ctrlKey) return;
        button.click();
        await new Promise((resolve) => setTimeout(resolve, 1));
        button.click();
      });
    }
  };

  /* ------------------------------------------------------------------ *
   * Wiring
   * ------------------------------------------------------------------ */

  /** Resolve inputs for every discovered question. */
  const prepareInputs = () => {
    questions.map((question) => {
      if (question.questionType === "basic") {
        if (!question.items[0].text || question.items.length !== question.answersLength) {
          question.skip = true;
          return;
        }

        question.questionElement = findByExactText(
          question.questionDiv,
          question.body
        );
        question.items = question.items.map((item) => ({
          ...item,
          text: stripHtml(item.text.trim()),
        }));

        question.inputs =
          (() => {
            const inputs = [];
            for (let index = 0; index < question.answersLength; index++) {
              const div = findByContainsText(
                question.questionDiv,
                question.items[index].text
              );
              const input = queryDeep(
                question.questionDiv,
                `#${CSS.escape(question.id)}-${index}-input`
              );
              const label = queryDeep(
                question.questionDiv,
                `#${CSS.escape(question.id)}-${index}-label`
              );
              inputs.push({ input, label, div });
              if (inputs.length === question.answersLength) return inputs;
            }
          })() || [];
      } else if (question.questionType === "match") {
        question.inputs =
          (() => {
            const pairs = [];
            for (let index = 0; index < question.answersLength; index++) {
              const pair = queryDeep(
                question.questionDiv,
                `[data-id="${index}"]`,
                false,
                2
              );
              if (pair) {
                pairs.push(pair);
                if (pairs.length === question.answersLength) return pairs;
              }
            }
          })() || [];
      } else if (question.questionType === "dropdownSelect") {
        handleDropdownSelect(question);
        question.skip = true;
      } else if (question.questionType === "yesNo") {
        handleYesNo(question);
        question.skip = true;
      } else if (question.questionType === "openTextInput") {
        handleOpenTextInput(question);
        question.skip = true;
      } else if (question.questionType === "fillBlanks") {
        handleFillBlanks(question);
        question.skip = true;
      } else if (question.questionType === "tableDropdown") {
        handleTableDropdown(question);
        question.skip = true;
      } else if (question.questionType === "accordion") {
        handleAccordion(question);
        question.skip = true;
      }
      return question;
    });
  };

  /** Main solve routine. */
  const solve = async () => {
    // Pull any components.json URLs cached for this service.
    await (async () => {
      const serviceId = new URL(window.location).searchParams.get("id");
      const stored = await chrome.storage.local.get(`service-${serviceId}`);
      const urls = stored?.[`service-${serviceId}`];
      if (Array.isArray(urls)) {
        for (const url of urls) {
          if (seenComponentUrls.includes(url)) continue;
          seenComponentUrls.push(url);
          await loadComponents(url);
        }
      }
    })();

    questions = [];
    if (!(await discoverQuestions())) return;

    prepareInputs();

    // Click-to-solve bindings.
    questions.forEach((question) => {
      if (question.skip || !question.questionElement || !question.inputs) return;
      if (boundQuestionElement.has(question.questionElement)) return;
      boundQuestionElement.add(question.questionElement);

      question.questionElement.addEventListener("click", () => {
        if (question.questionType === "basic") {
          const comp = components.find((entry) => entry._id === question.id);
          question.inputs.forEach(({ input, label, div }, index) => {
            if (!input || !label) {
              label = [...div.querySelectorAll("label")].find((el) =>
                el.textContent.includes(comp._items[index].text)
              );
              const id = label.getAttribute("for");
              input = div.querySelector(`[id="${id}"]`);
            }
            if (input.checked && label) label.click();
            if (comp._items[index]._shouldBeSelected) {
              setTimeout(() => label.click(), 50);
            }
          });
        } else if (question.questionType === "match") {
          question.inputs.forEach((pair) => {
            pair[0].click();
            pair[1].click();
          });
        } else if (question.questionType === "dropdownSelect") {
          question.inputs[0]?.click();
        }
      });
    });

    // Ctrl+hover bindings.
    questions.forEach((question) => {
      if (question.skip || !question.inputs) return;
      const comp = components.find((entry) => entry._id === question.id);

      if (question.questionType === "basic") {
        question.inputs.forEach(({ input, label, div }, index) => {
          if (!input || !label) {
            label = [...div.querySelectorAll("label")].find((el) =>
              el.textContent.includes(comp._items[index].text)
            );
            const id = label.getAttribute("for");
            input = div.querySelector(`[id="${id}"]`);
          }
          if (!label || boundBasicLabel.has(label)) return;
          boundBasicLabel.add(label);

          label.addEventListener("mouseenter", (event) => {
            if (!event.ctrlKey) return;
            if (input.checked) label.click();
            if (comp._items[index]._shouldBeSelected) {
              setTimeout(() => label.click(), 50);
            }
          });
        });
      } else if (question.questionType === "match") {
        question.inputs.forEach((pair) => {
          if (!pair[0] || boundMatch.has(pair[0])) return;
          boundMatch.add(pair[0]);
          pair[0].addEventListener("mouseenter", (event) => {
            if (!event.ctrlKey) return;
            pair[0].click();
            pair[1].click();
          });
        });
      } else if (question.questionType === "dropdownSelect") {
        const input = question.inputs[0];
        if (!input || boundDropdownSelect.has(input)) return;
        boundDropdownSelect.add(input);
        input.addEventListener("mouseenter", (event) => {
          if (event.ctrlKey) input.click();
        });
      }
    });
  };

  /** Run `solve` once, guarding against overlap. */
  const runSolve = () => {
    if (running) return;
    running = true;
    solve().finally(() => {
      running = false;
    });
  };

  /* ------------------------------------------------------------------ *
   * Background relays & polling
   * ------------------------------------------------------------------ */

  chrome.runtime.onMessage.addListener(async (message) => {
    if (!message?.componentsUrl) return;
    if (typeof message.componentsUrl !== "string") return;
    if (seenComponentUrls.includes(message.componentsUrl)) return;

    seenComponentUrls.push(message.componentsUrl);
    await loadComponents(message.componentsUrl);
    runSolve();
  });

  if (window) {
    // If the visible questions changed, re-run the solver.
    setInterval(async () => {
      if (running || components.length === 0) return;

      const visible = await (async (root, comps) => {
        const bodyMap = new Map();
        const textSet = new Set();
        const found = new Set();

        for (const comp of comps) {
          if (!comp.body || !comp._id) continue;
          const text = comp.body.trim();
          if (!bodyMap.has(text)) bodyMap.set(text, []);
          bodyMap.get(text).push(comp._id);
          textSet.add(text);
        }

        await collectVisibleIds(root, bodyMap, textSet, found);
        return found;
      })(document, components);

      const current = new Set(questions.map((question) => question.id));
      const same =
        visible.size === current.size &&
        [...visible].every((id) => current.has(id));
      if (!same) runSolve();
    }, 500);

    // Keep text selectable (NetAcad re-applies its blocker periodically).
    setInterval(() => {
      forceSelectable();
    }, 2_000);
  }
})();
