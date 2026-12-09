/**
 * Solve Anything — relay (ISOLATED world, document_start, all frames)
 *
 * Turns the launcher payload posted by intercept.js into the components.json
 * URL for the current course and hands it to the background worker, which
 * keeps it for the offline answer-key path.
 */
(() => {
  const CHANNEL = "solve-anything-launch";

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (!event.data || event.data.source !== CHANNEL) return;

    const serviceId = new URL(window.top.location).searchParams.get("id");
    const extensions = event.data.payload?.context?.extensions || {};
    const lang = new URL(event.data.referrer || window.location.href).searchParams.get("lang");

    const joinUrl = (...parts) =>
      parts
        .filter(Boolean)
        .join("/")
        .replace(/([^:]\/)\/+/g, "$1");

    const componentsUrl = joinUrl(
      "https://www.netacad.com/content",
      extensions["https://www.netacad.com/course/name"],
      extensions["https://www.netacad.com/schema/version"] || "1.0",
      "courses/content/final-exam-ilt",
      lang || "en-US",
      "components.json"
    );

    if (!extensions["https://www.netacad.com/course/name"]) return;

    chrome.runtime
      .sendMessage({
        type: "solve-anything-launch",
        url: componentsUrl,
        serviceId,
      })
      .catch(() => {});
  });
})();
