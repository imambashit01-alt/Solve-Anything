/**
 * Solve Anything — key relay for iframes.
 *
 * NetAcad renders the quiz inside an iframe. When the user's focus is inside
 * that frame, the top window never sees the keydown. This tiny script runs in
 * every NetAcad frame and forwards S / A / Alt+S to the top frame, where
 * ui.js owns the overlay.
 */
(() => {
  if (window === window.top) return;

  const NON_TEXT_INPUTS = new Set([
    "radio",
    "checkbox",
    "button",
    "submit",
    "reset",
    "range",
    "color",
    "file",
    "image",
  ]);

  const isTyping = (target) => {
    if (!target) return false;
    if (target.tagName === "TEXTAREA" || target.isContentEditable) return true;
    if (target.tagName === "INPUT") return !NON_TEXT_INPUTS.has(target.type);
    return false;
  };

  window.addEventListener(
    "keydown",
    (event) => {
      const target = (event.composedPath && event.composedPath()[0]) || event.target;

      if (event.altKey && event.code === "KeyS") {
        event.preventDefault();
        window.top.postMessage({ __ncKey: "toggle" }, "*");
        return;
      }

      if (
        (event.key === "s" || event.key === "S") &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isTyping(target)
      ) {
        event.preventDefault();
        window.top.postMessage({ __ncKey: "solve" }, "*");
        return;
      }

      if (
        (event.key === "a" || event.key === "A") &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isTyping(target)
      ) {
        event.preventDefault();
        window.top.postMessage({ __ncKey: "all" }, "*");
      }
    },
    true
  );
})();
