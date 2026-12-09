/**
 * MeowCad Solver — intercept (MAIN world, document_start)
 *
 * Hooks XMLHttpRequest + fetch to capture NetAcad's
 * `/adl/content/launch/` responses (they contain the answer key), then
 * forwards them to the isolated world via window.postMessage.
 */
(() => {
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._interceptUrl = String(url);
    return originalOpen.apply(this, [method, url, ...rest]);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const url = this._interceptUrl;
    if (url && url.includes("/adl/content/launch/")) {
      this.addEventListener("readystatechange", function () {
        if (this.readyState !== 4 || this.status !== 200) return;
        try {
          const payload = JSON.parse(this.responseText);
          window.postMessage(
            {
              source: "netacad-solver-interceptor",
              payload,
              requestUrl: url,
              referrer: window.location.href,
            },
            "*"
          );
        } catch {
          /* ignore non-JSON bodies */
        }
      });
    }
    try {
      return originalSend.apply(this, args);
    } catch (err) {
      /* rethrow nothing: keep native behaviour */
      throw err;
    }
  };

  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const input = args[0];
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : "";

    const response = await originalFetch(...args);

    if (url && url.includes("/adl/content/launch/")) {
      try {
        const clone = response.clone();
        const payload = await clone.json();
        window.postMessage(
          {
            source: "netacad-solver-interceptor",
            payload,
            requestUrl: url,
            referrer: window.location.href,
          },
          "*"
        );
      } catch {
        /* ignore non-JSON bodies */
      }
    }
    return response;
  };
})();
