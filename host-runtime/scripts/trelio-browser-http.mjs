/** Safe HTTP evidence for browser adapters; never exports a response or URL. */
export const safeHttpFailure = (value) => {
  if (!value || !Number.isInteger(value.httpStatus) || value.httpStatus < 400 || value.httpStatus > 599
    || typeof value.origin !== "string" || value.origin.length > 253) return {};
  try {
    const url = new URL(value.origin);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.origin !== value.origin) return {};
    return { httpStatus: value.httpStatus, origin: url.origin };
  } catch { return {}; }
};

// Serialized into the isolated top-frame reader. Nothing from the page is
// returned verbatim: error pages can echo request parameters or form data.
export function recognizeBrowserHttpNotice(status, renderedText) {
  const text = renderedText.slice(0, 2048).replace(/\s+/gu, ' ').trim();
  if (status >= 500) {
    if (/(?:ведутся|проводятся) (?:плановые )?технические работы|^технические работы(?:[ .!]|$)|\b(?:under maintenance|scheduled maintenance|maintenance in progress)\b/iu.test(text))
      return 'maintenance';
    if (/сервис временно недоступен|сайт временно недоступен|\b(?:temporarily unavailable|service unavailable)\b/iu.test(text))
      return 'temporarily_unavailable';
  }
  if (status === 429 && /слишком много запросов|превышен лимит запросов|\b(?:too many requests|rate limit exceeded)\b/iu.test(text))
    return 'request_limit';
  if (status === 403 && /доступ (?:запрещ[её]н|ограничен)|\baccess denied\b/iu.test(text))
    return 'access_denied';
  return null;
}

// Keep the receipt closed across the worker/host boundary. The presentation
// is generated here, independently of any raw response text or headers.
export function browserHttpNoticeMessage(status, notice) {
  if (!Number.isInteger(status) || status < 400 || status > 599) return undefined;
  if (status >= 500 && notice === 'maintenance') return 'The page says maintenance is in progress.';
  if (status >= 500 && notice === 'temporarily_unavailable') return 'The page says the service is temporarily unavailable.';
  if (status === 429 && notice === 'request_limit') return 'The page says the request limit was reached.';
  if (status === 403 && notice === 'access_denied') return 'The page says access is denied.';
  return undefined;
}

// Hash changes in a SPA do not load another document. Paths and queries remain
// exact in RAM so a failed callback cannot be attributed to a different page.
const documentUrl = (value) => { const url = new URL(value); url.hash = ""; return url.href; };
const mainPage = (request) => {
  if (!request.isNavigationRequest() || request.resourceType() !== "document") return null;
  const frame = request.frame(); const page = frame.page();
  return frame === page.mainFrame() ? page : null;
};

export const createDocumentHttpObserver = (context, { isAllowedUrl, ignoreStatus = () => false }) => {
  if (typeof isAllowedUrl !== "function" || typeof ignoreStatus !== "function") throw new TypeError("Provider HTTP policy is required.");
  const states = new WeakMap(); let disposed = false;
  // Every new main-document request clears the previous result, even for the
  // same URL. Identity also rejects a late response from an older navigation.
  // XHR, subframes, other pages and network failures cannot supply HTTP proof.
  const onRequest = (request) => {
    try { const page = mainPage(request); if (page) states.set(page, { request }); } catch { /* A detached frame supplies no evidence. */ }
  };
  const onResponse = (response) => {
    try {
      const request = response.request(); const page = mainPage(request);
      const state = page && states.get(page);
      if (!state || state.request !== request) return;
      const url = response.url(); const status = response.status();
      const failure = safeHttpFailure({ httpStatus: status, origin: new URL(url).origin });
      if (!failure.httpStatus || !isAllowedUrl(url) || ignoreStatus(status, url, page)) return;
      state.url = documentUrl(url); state.failure = Object.freeze(failure);
    } catch { /* Never surface raw response/URL/exception from this observer. */ }
  };
  context.on("request", onRequest); context.on("response", onResponse);
  return Object.freeze({
    failure(page) {
      if (disposed) return null;
      try {
        const state = states.get(page);
        return !page.isClosed() && state?.failure && state.url === documentUrl(page.url())
          ? { ...state.failure } : null;
      } catch { return null; }
    },
    dispose() { disposed = true; context.off("request", onRequest); context.off("response", onResponse); },
  });
};
