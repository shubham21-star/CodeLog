(() => {
  const c = window.CODELOG;
  if (!c) {
    console.error("[CODELOG] Content listener started without the shared adapter helper.");
    return;
  }
  const platform = c.detectPlatform();
  if (platform === "other" || window.__codelogObserverStarted) return;
  window.__codelogObserverStarted = true;

  const adapter = c.adapters?.[platform];
  console.info("[CODELOG] Content listener ready.", {
    platform,
    adapterReady: Boolean(adapter),
    url: location.href
  });

  let submission = null;
  let lastFingerprint = "";
  const submitText = /\bsubmit\b/i;

  function normalize(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  function extractStatus(text) {
    const value = normalize(text).slice(0, 500);
    if (!value) return "";
    if (/\baccepted\b|\ball test cases passed\b|\bcongratulations[\s,!]/i.test(value)) return "accepted";
    if (/wrong answer|answer is incorrect/i.test(value)) return "wrong-answer";
    if (/compilation error|compile error|compilation failed/i.test(value)) return "compilation-error";
    if (/runtime error|runtime exception/i.test(value)) return "runtime-error";
    if (/time limit exceeded|time limit error/i.test(value)) return "time-limit-exceeded";
    if (/\b(judging|running|pending|queued|submitting|processing)\b/i.test(value)) return "pending";
    return "";
  }

  function readResult() {
    // Prefer semantic live/result regions. Page-wide text is only a fallback for sites
    // that render their result in an unlabelled container.
    const selectors = [
      '[role="status"]', '[aria-live]', '[data-analytics*="Result"]',
      '[data-testid*="result"]', '[class*="submission-result"]',
      '[class*="result-status"]', '[class*="challenge-result"]'
    ];
    const candidates = [];
    for (const node of document.querySelectorAll(selectors.join(","))) {
      const text = normalize(node.innerText || node.textContent);
      const status = extractStatus(text);
      if (status) candidates.push({ node, text, status });
    }
    candidates.sort((a, b) => a.text.length - b.text.length);
    if (candidates.length) return candidates[0];

    const pageText = document.body?.innerText || "";
    const tail = normalize(pageText.slice(-12000));
    const status = extractStatus(tail);
    return status ? { node: null, text: tail.slice(-500), status } : null;
  }

  function captureSubmission() {
    let details = {};
    try { details = adapter?.metadata?.() || {}; }
    catch (error) { console.error("[CODELOG] Adapter metadata extraction failed.", error); }

    const code = details.code || c.code() || "";
    const captured = {
      platform,
      problemName: details.problemName || document.title || "Problem title unavailable",
      language: details.language || c.language(code) || "other",
      code,
      pageUrl: location.href,
      capturedAt: new Date().toISOString()
    };
    console.info("[CODELOG] Submission snapshot captured.", {
      platform: captured.platform,
      problemTitleAvailable: Boolean(captured.problemName),
      language: captured.language,
      sourceAvailable: Boolean(captured.code),
      sourceLength: captured.code.length,
      pageUrl: captured.pageUrl
    });
    return captured;
  }

  function markSubmit(source) {
    const resultBeforeSubmit = readResult();
    submission = {
      startedAt: Date.now(),
      resultBeforeSubmit: resultBeforeSubmit?.status || "",
      resultTextBeforeSubmit: resultBeforeSubmit?.text || "",
      resultNodeBeforeSubmit: resultBeforeSubmit?.node || null,
      metadata: captureSubmission()
    };
    console.info("[CODELOG] Submit action detected.", {
      source,
      priorResult: submission.resultBeforeSubmit || "none",
      platform
    });
  }

  document.addEventListener("click", event => {
    const control = event.target.closest?.("button,a,[role=button],input[type=submit]");
    if (!control) return;
    const label = normalize(control.innerText || control.value || control.getAttribute("aria-label"));
    const analytics = control.getAttribute("data-analytics") || "";
    if (submitText.test(label) || /submit/i.test(analytics)) markSubmit(`click:${label || analytics}`);
  }, true);

  document.addEventListener("submit", () => markSubmit("form-submit"), true);

  function inspectResult() {
    if (!submission) return;
    if (Date.now() - submission.startedAt > 5 * 60 * 1000) {
      console.warn("[CODELOG] Submission observation expired before a recognized result.", { platform });
      submission = null;
      return;
    }

    const result = readResult();
    if (!result) return;

    // Ignore the same old result that was visible before this submit action.
    if (result.status === submission.resultBeforeSubmit &&
        (!result.node || result.node === submission.resultNodeBeforeSubmit) &&
        result.text === submission.resultTextBeforeSubmit) return;

    if (result.status === "pending") {
      // A visible in-flight state proves the result panel advanced past its old value.
      submission.resultBeforeSubmit = "";
      submission.resultTextBeforeSubmit = "";
      submission.resultNodeBeforeSubmit = null;
      return;
    }

    const metadata = submission.metadata;
    console.info("[CODELOG] Submission result detected.", {
      platform,
      status: result.status,
      sourceAvailable: Boolean(metadata.code),
      resultText: result.text.slice(0, 160)
    });

    if (result.status !== "accepted") {
      console.info("[CODELOG] Unsuccessful submission; no upload notification will be requested.", { status: result.status });
      submission = null;
      return;
    }

    if (!metadata.code) {
      console.warn("[CODELOG] Accepted result has no captured source; notification was not requested.", { platform });
      submission = null;
      return;
    }

    const fingerprint = [metadata.pageUrl, metadata.problemName, metadata.code].join("|");
    if (fingerprint === lastFingerprint) {
      console.info("[CODELOG] Duplicate accepted result suppressed in content script.", { platform });
      submission = null;
      return;
    }
    lastFingerprint = fingerprint;
    submission = null;

    const payload = {
      type: "CODELOG_SUBMISSION",
      submission: { ...metadata, status: "accepted" }
    };
    console.info("[CODELOG] Sending accepted submission to service worker.", {
      platform,
      problemTitle: metadata.problemName,
      language: metadata.language,
      sourceLength: metadata.code.length
    });

    chrome.runtime.sendMessage(payload).then(response => {
      console.info("[CODELOG] Service worker replied to submission message.", response || { response: "empty" });
    }).catch(error => {
      console.error("[CODELOG] Could not send submission to service worker.", error?.message || error);
    });
  }

  const observer = new MutationObserver(inspectResult);
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true });
  console.info("[CODELOG] Dynamic result observer attached.", { platform });
})();
