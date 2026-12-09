/**
 * Solve Anything — network tap (MAIN world, document_start)
 *
 * Watches the quiz launcher traffic (`/adl/content/launch/`) so the answer
 * key that NetAcad already ships to the page can be reused offline. The body
 * is relayed to the isolated world through a window message; nothing is
 * modified and the original request/response is returned untouched.
 */
(() => {
  const CHANNEL = "solve-anything-launch";
  const LAUNCH = "/adl/content/launch/";

  /** URL of the request each XHR instance was opened with. */
  const opened = new WeakMap();

  const isLaunch = (url) => typeof url === "string" && url.indexOf(LAUNCH) !== -1;

  const parse = (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  const publish = (url, payload) => {
    if (!payload) return;
    try {
      window.postMessage(
        {
          source: CHANNEL,
          payload,
          requestUrl: url,
          referrer: window.location.href,
        },
        "*"
      );
    } catch {
      /* postMessage can fail if the window is being torn down */
    }
  };

  /* ---- XMLHttpRequest ------------------------------------------------ */

  const xhrOpen = XMLHttpRequest.prototype.open;
  const xhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    opened.set(this, typeof url === "string" ? url : String(url ?? ""));
    return xhrOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    const url = opened.get(this) || "";

    if (isLaunch(url)) {
      this.addEventListener(
        "load",
        () => {
          if (this.status !== 200) return;
          publish(url, parse(this.responseText));
        },
        { once: true }
      );
    }

    return xhrSend.apply(this, arguments);
  };

  /* ---- fetch --------------------------------------------------------- */

  const nativeFetch = window.fetch;

  window.fetch = function (input) {
    const url =
      typeof input === "string"
        ? input
        : input && typeof input.url === "string"
          ? input.url
          : "";

    const pending = nativeFetch.apply(this, arguments);
    if (!isLaunch(url)) return pending;

    return pending.then((response) => {
      response
        .clone()
        .json()
        .then((payload) => publish(url, payload))
        .catch(() => {
          /* not JSON, ignore */
        });
      return response;
    });
  };
})();
