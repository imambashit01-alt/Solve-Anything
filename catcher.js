/**
 * MeowCad Solver — catcher (ISOLATED world, document_start, all frames)
 *
 * Receives the launch payload posted by intercept.js, reconstructs the
 * components.json URL for the current service, and hands it to the
 * background service worker.
 */
(() => {
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (!event.data || event.data.source !== "netacad-solver-interceptor") return;

    const serviceId = new URL(window.top.location).searchParams.get("id");
    const extensions = event.data.payload.context.extensions;
    const lang = new URL(event.data.referrer).searchParams.get("lang");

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

    chrome.runtime
      .sendMessage({
        type: "netacad-solver-interceptor",
        url: componentsUrl,
        serviceId,
      })
      .catch(() => {});
  });
})();
