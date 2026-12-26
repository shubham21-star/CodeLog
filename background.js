const defaults = { drafts: [], recentSolutions: [], autoCapture: true, uploadConfirmation: true, githubOwner: "", githubRepo: "", githubToken: "" };
chrome.runtime.onInstalled.addListener(async () => {
  const saved = await chrome.storage.local.get(Object.keys(defaults));
  const missing = {};
  for (const [key, value] of Object.entries(defaults)) if (saved[key] === undefined) missing[key] = value;
  if (Object.keys(missing).length) await chrome.storage.local.set(missing);
  console.info("[CODELOG] Service worker installed; detection defaults initialized.");
});

console.info("[CODELOG] Service worker started.");

function hash(value) { let h = 2166136261; for (const ch of value) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return (h >>> 0).toString(16); }
function notificationId(s) { return `codelog-${hash([s.pageUrl, s.problemName, s.code].join("|"))}`; }
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === "CODELOG_SUBMISSION") {
    console.info("[CODELOG] Received submission message.", {
      senderUrl: sender?.url || "unknown",
      platform: message.submission?.platform,
      status: message.submission?.status,
      sourceAvailable: Boolean(message.submission?.code),
      sourceLength: message.submission?.code?.length || 0
    });
    handleSubmission(message.submission).then(respond).catch(e => {
      console.error("[CODELOG] Submission handling failed.", e?.message || e);
      respond({ error: e.message });
    });
    return true;
  }
  if (message?.type === "CODELOG_UPLOAD") { uploadSolution(message.submission).then(respond).catch(e => respond({ error: e.message })); return true; }
});
async function handleSubmission(s) {
  if (!s?.code || s.status !== "accepted") {
    console.info("[CODELOG] Submission ignored because it is not an accepted result with source code.", {
      status: s?.status || "missing",
      sourceAvailable: Boolean(s?.code)
    });
    return { ignored: true };
  }
  const { autoCapture, uploadConfirmation, pendingUploads = {}, notifiedSubmissions = [] } = await chrome.storage.local.get(["autoCapture", "uploadConfirmation", "pendingUploads", "notifiedSubmissions"]);
  const id = notificationId(s);
  if (autoCapture === false) {
    console.info("[CODELOG] Accepted submission ignored because automatic detection is disabled.");
    return { ignored: true, reason: "automatic-detection-disabled" };
  }
  if (pendingUploads[id] || notifiedSubmissions.includes(id)) {
    console.info("[CODELOG] Duplicate accepted submission suppressed.", { notificationId: id });
    return { ignored: true, reason: "duplicate-submission" };
  }
  await chrome.storage.local.set({ notifiedSubmissions: [...notifiedSubmissions.slice(-199), id] });
  if (!uploadConfirmation) {
    try { const result = await uploadSolution(s); await chrome.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title: "CODELOG upload complete", message: result.message }); }
    catch (error) { await saveLocal(s, "upload-failed"); await chrome.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title: "CODELOG upload failed", message: error.message.slice(0, 180) }); }
    return { uploaded: true };
  }
  pendingUploads[id] = s;
  await chrome.storage.local.set({ pendingUploads });
  console.info("[CODELOG] Creating accepted-submission notification.", {
    notificationId: id,
    iconUrl: chrome.runtime.getURL("icons/icon128.png"),
    notificationsPermission: chrome.runtime.getManifest().permissions?.includes("notifications") || false,
    problemTitle: s.problemName,
    platform: s.platform
  });
  try {
    await chrome.notifications.create(id, { type: "basic", iconUrl: "icons/icon128.png", title: "CODELOG - Solution Accepted!", message: "Your solution was accepted. Upload it to GitHub?", buttons: [{ title: "Yes, Upload" }, { title: "No, Later" }], requireInteraction: true });
  } catch (error) {
    delete pendingUploads[id];
    await chrome.storage.local.set({ pendingUploads, notifiedSubmissions: notifiedSubmissions.filter(item => item !== id) });
    console.error("[CODELOG] Chrome notification creation failed.", error?.message || error);
    return { error: error?.message || "Notification creation failed." };
  }
  console.info("[CODELOG] Accepted-submission notification created.", { notificationId: id });
  return { notified: true };
}
chrome.notifications.onButtonClicked.addListener(async (id, index) => {
  if (!id.startsWith("codelog-")) return;
  const { pendingUploads = {} } = await chrome.storage.local.get("pendingUploads");
  const s = pendingUploads[id]; if (!s) return;
  delete pendingUploads[id]; await chrome.storage.local.set({ pendingUploads });
  if (index !== 0) { await saveLocal(s, "local-draft"); chrome.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title: "CODELOG draft saved", message: `${s.problemName} is saved locally.` }); return; }
  try { const result = await uploadSolution(s); chrome.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title: "CODELOG upload complete", message: result.message }); }
  catch (error) { await saveLocal(s, "upload-failed"); chrome.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title: "CODELOG upload failed", message: error.message.slice(0, 180) }); }
});
function slug(value) { return (value || "untitled-problem").normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "untitled-problem"; }
function ext(lang) { return ({ java: "java", cpp: "cpp", python: "py", javascript: "js", typescript: "ts", csharp: "cs", sql: "sql", c: "c" })[lang] || "txt"; }
async function saveLocal(s, status) {
  const { drafts = [], recentSolutions = [] } = await chrome.storage.local.get(["drafts", "recentSolutions"]);
  const record = { id: crypto.randomUUID(), ...s, status, createdAt: new Date().toISOString() };
  await chrome.storage.local.set({ drafts: [record, ...drafts].slice(0, 200), recentSolutions: [record, ...recentSolutions].slice(0, 30) });
}
async function uploadSolution(s) {
  const { githubOwner: owner, githubRepo: repo, githubToken: token } = await chrome.storage.local.get(["githubOwner", "githubRepo", "githubToken"]);
  if (!owner || !repo || !token) throw new Error("Connect GitHub in the CODELOG popup first.");
  if (!s?.code) throw new Error("Source code is missing; nothing was uploaded.");
  const folder = `${slug(s.platform)}/${slug(s.problemName)}`;
  const root = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents`;
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" };
  const readme = `# ${s.problemName}\n\n- Platform: ${s.platform}\n- Problem URL: ${s.pageUrl}\n- Language: ${s.language}\n- Submission status: ${s.status}\n- Date captured: ${s.capturedAt || new Date().toISOString()}\n\n## Problem statement\n\n${s.statement || "Problem statement unavailable on this page."}\n`;
  for (let [path, content] of [[`${folder}/solution.${ext(s.language)}`, s.code], [`${folder}/README.md`, readme]]) {
    let url = `${root}/${path.split("/").map(encodeURIComponent).join("/")}`;
    const check = await fetch(url, { headers }); let sha;
    if (check.ok) {
      const previous = await check.json(); sha = previous.sha;
      if (path.endsWith(`.${ext(s.language)}`) && path.includes("/solution.")) {
        const oldContent = decodeURIComponent(escape(atob((previous.content || "").replace(/\s/g, ""))));
        if (oldContent === content) continue;
        const suffix = `${(s.capturedAt || new Date().toISOString()).replace(/[-:TZ.]/g, "").slice(0, 14)}-${hash(content).slice(0, 6)}`;
        path = `${folder}/solution-${suffix}.${ext(s.language)}`;
        url = `${root}/${path.split("/").map(encodeURIComponent).join("/")}`;
        const alternate = await fetch(url, { headers });
        if (alternate.ok) { const alternateData = await alternate.json(); sha = alternateData.sha; }
        else if (alternate.status === 404) sha = undefined;
        else throw new Error(`GitHub lookup failed (${alternate.status}); check access or rate limits.`);
      }
    }
    else if (check.status !== 404) throw new Error(`GitHub lookup failed (${check.status}); check access or rate limits.`);
    const payload = { message: `${sha ? "Update" : "Add"} ${path}`, content: btoa(unescape(encodeURIComponent(content))) };
    if (sha) payload.sha = sha;
    const response = await fetch(url, { method: "PUT", headers, body: JSON.stringify(payload) });
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.message || `GitHub upload failed (${response.status}).`); }
  }
  await saveLocal(s, "uploaded");
  return { message: `${s.problemName} uploaded to ${owner}/${repo}.` };
}
