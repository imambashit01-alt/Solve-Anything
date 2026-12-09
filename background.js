/**
 * Solve Anything — background service worker
 *
 * 1. Relays components.json URLs (answer-key solver).
 * 2. Captures the visible tab and downloads question images for vision.
 * 3. Calls the selected AI provider (Gemini native or OpenAI-compatible).
 */
(() => {
  /* ------------------------------------------------------------------ *
   * Answer-key relay (unchanged)
   * ------------------------------------------------------------------ */

  const broadcastToTabs = async (message) => {
    const tabs = (await chrome.tabs.query({})).filter((tab) => tab.id && tab.title);

    const timer = setInterval(async () => {
      for (let i = 0; i < tabs.length; i++) {
        const tab = tabs[i];
        try {
          await chrome.tabs.sendMessage(tab.id, message);
          tabs.splice(i, 1);
          i--;
          if (tabs.length === 0) clearInterval(timer);
        } catch {
          /* tab not ready yet */
        }
      }
    }, 500);

    setTimeout(() => clearInterval(timer), 50_000);
  };

  const isExtensionInitiated = (details) =>
    Boolean(
      details.initiator &&
        (details.initiator.startsWith("chrome-extension://") ||
          details.initiator.startsWith("moz-extension://"))
    );

  chrome.webRequest.onSendHeaders.addListener(
    async (details) => {
      if (isExtensionInitiated(details)) return;
      await broadcastToTabs({ componentsUrl: details.url });
    },
    { urls: ["https://*.netacad.com/*/components.json*"] }
  );

  /* ------------------------------------------------------------------ *
   * Screenshot
   * ------------------------------------------------------------------ */

  const captureVisible = (windowId) =>
    new Promise((resolve) => {
      const onDone = (dataUrl) => {
        if (chrome.runtime.lastError) {
          resolve({ error: chrome.runtime.lastError.message });
        } else {
          resolve({ dataUrl });
        }
      };

      try {
        if (typeof windowId === "number") {
          chrome.tabs.captureVisibleTab(windowId, { format: "png" }, onDone);
        } else {
          chrome.tabs.captureVisibleTab({ format: "png" }, onDone);
        }
      } catch (error) {
        resolve({ error: String(error?.message || error) });
      }
    });

  /* ------------------------------------------------------------------ *
   * AI providers
   * ------------------------------------------------------------------ */

  const MAX_IMAGE_BYTES = 2_500_000;

  const toBase64 = (buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let index = 0; index < bytes.length; index += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
    }
    return btoa(binary);
  };

  /** Download a question image and turn it into a data URL the model can read. */
  const fetchImageAsDataUrl = async (url) => {
    try {
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) return null;
      const blob = await response.blob();
      if (!/^image\//i.test(blob.type || "")) return null;
      if (blob.size > MAX_IMAGE_BYTES) return null;
      const buffer = await blob.arrayBuffer();
      return `data:${blob.type};base64,${toBase64(buffer)}`;
    } catch {
      return null;
    }
  };

  const resolveImages = async (payload) => {
    const images = [];
    if (payload.image) images.push(payload.image);

    // Picture answers are cropped in the page and arrive as data URLs, in
    // A, B, C… order right after the screenshot.
    if (Array.isArray(payload.optionImages)) {
      for (const dataUrl of payload.optionImages) {
        if (typeof dataUrl === "string" && /^data:image\//i.test(dataUrl)) {
          images.push(dataUrl);
        }
      }
    }

    if (Array.isArray(payload.imageUrls) && payload.imageUrls.length) {
      const fetched = await Promise.all(
        payload.imageUrls.slice(0, 4).map((url) => fetchImageAsDataUrl(url))
      );
      for (const dataUrl of fetched) {
        if (dataUrl) images.push(dataUrl);
      }
    }

    return images;
  };

  const postJson = async (url, headers, body) => {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    // Some OpenAI-compatible servers reject response_format; retry without it.
    if (!response.ok && body.response_format) {
      const firstText = await response.text();
      const { response_format, ...rest } = body;
      const retry = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(rest),
      });
      if (retry.ok) return retry;
      return { error: `${response.status}: ${firstText.slice(0, 400)}` };
    }

    if (!response.ok) {
      const text = await response.text();
      return { error: `${response.status}: ${text.slice(0, 400)}` };
    }
    return response;
  };

  const callGemini = async ({ apiKey, model, prompt, images }) => {
    if (!apiKey) return { error: "Gemini API key kosong" };
    if (!model) return { error: "Gemini model kosong" };

    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/` +
      `${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const parts = [{ text: prompt }];
    for (const image of images || []) {
      const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(image);
      if (match) {
        parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
      }
    }

    const result = await postJson(
      url,
      { "Content-Type": "application/json" },
      {
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
        },
      }
    );

    if (result?.error) return result;

    const data = await result.json();
    const text =
      data?.candidates?.[0]?.content?.parts
        ?.map((part) => part.text)
        .filter(Boolean)
        .join("\n") || "";

    return { text };
  };

  const callOpenAICompatible = async ({ apiKey, baseUrl, model, prompt, images }) => {
    const base = (baseUrl || "").trim().replace(/\/+$/, "");
    if (!base) return { error: "Base URL kosong" };

    const url = /\/chat\/completions$/.test(base)
      ? base
      : `${base}/chat/completions`;

    const content = [{ type: "text", text: prompt }];
    for (const image of images || []) {
      content.push({ type: "image_url", image_url: { url: image } });
    }

    const headers = {
      "Content-Type": "application/json",
      "HTTP-Referer": "https://www.netacad.com",
      "X-Title": "NetAcad AI",
    };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const result = await postJson(url, headers, {
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content }],
    });

    if (result?.error) return result;

    const data = await result.json();
    const text = data?.choices?.[0]?.message?.content;

    if (typeof text === "string") return { text };
    return { text: JSON.stringify(text ?? "") };
  };

  const handleAi = async (payload) => {
    try {
      if (!payload) return { error: "Payload kosong" };
      const images = await resolveImages(payload);
      const enriched = { ...payload, images };
      if (payload.provider === "gemini") return await callGemini(enriched);
      return await callOpenAICompatible(enriched);
    } catch (error) {
      return { error: String(error?.message || error) };
    }
  };

  /* ------------------------------------------------------------------ *
   * Message router
   * ------------------------------------------------------------------ */

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return;
    if (!message || typeof message !== "object") return;

    if (message.type === "solve-anything-launch") {
      (async () => {
        await broadcastToTabs({ componentsUrl: message.url });

        const key = `service-${message.serviceId}`;
        const stored = (await chrome.storage.local.get(key))[key] || [];
        if (!stored.includes(message.url)) {
          stored.push(message.url);
          await chrome.storage.local.set({ [key]: stored });
        }
      })();
      return;
    }

    if (message.type === "nc-capture") {
      captureVisible(sender.tab?.windowId).then(sendResponse);
      return true;
    }

    if (message.type === "nc-ai") {
      handleAi(message.payload).then(sendResponse);
      return true;
    }
  });
})();
