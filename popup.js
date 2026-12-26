const $ = (id) => document.getElementById(id);

let activeTab = null;
let capturedMetadata = {};

const PLATFORM_HOSTS = [
  ["leetcode.com", "leetcode"],
  ["codeforces.com", "codeforces"],
  ["codechef.com", "codechef"],
  ["hackerrank.com", "hackerrank"],
  ["hackerearth.com", "hackerearth"]
];

function detectPlatform(url = "") {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    const match = PLATFORM_HOSTS.find(([domain]) => host === domain || host.endsWith(`.${domain}`));
    return match ? match[1] : "other";
  } catch {
    return "other";
  }
}

async function loadActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  $("pageTitle").textContent = tab?.title || "No active tab";
  $("pageUrl").textContent = tab?.url || "";

  if ($("platform").value === "auto" || $("platform").value === "other") {
    const detected = detectPlatform(tab?.url);
    if (detected !== "other") $("platform").value = detected;
  }

  const saved = await chrome.storage.local.get(["autoCapture", "uploadConfirmation", "githubOwner", "githubRepo", "githubToken", "recentSolutions"]);
  $("autoCapture").checked = Boolean(saved.autoCapture);
  $("uploadConfirmation").checked = saved.uploadConfirmation !== false;
  $("githubOwner").value = saved.githubOwner || "";
  $("githubRepo").value = saved.githubRepo || "";
  $("githubStatus").textContent = saved.githubToken ? "Connected" : "Not connected";
  renderRecent(saved.recentSolutions || []);
}

function renderRecent(items) {
  const list = $("recentList");
  list.replaceChildren();
  if (!items.length) { list.textContent = "No captured solutions yet."; return; }
  items.slice(0, 5).forEach(item => {
    const row = document.createElement("div");
    row.className = "recent-item";
    const title = document.createElement("strong"); title.textContent = item.problemName || "Untitled problem";
    const meta = document.createElement("span"); meta.textContent = `${item.platform} · ${item.status}`;
    row.append(title, meta); list.append(row);
  });
}

async function captureFromPage() {
  $("message").textContent = "";
  if (!activeTab?.id) {
    $("message").textContent = "No active browser tab found.";
    return;
  }

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: extractEditorText
    });

    const result = results?.[0]?.result;
    if (!result?.code) {
      $("message").textContent = "No editor text detected. You can paste your code manually.";
      return;
    }

    $("solutionCode").value = result.code;
    capturedMetadata = result;
    if (result.problemName) $("problemName").value = result.problemName;
    if (result.language && result.language !== "other") {
      $("language").value = result.language;
    }
    $("captureStatus").textContent = "Captured";
    $("message").textContent = `Captured from ${result.source}. Review the code before saving.`;
  } catch (error) {
    $("message").textContent = "Capture blocked on this page. Paste your code manually.";
  }
}

// This function is injected into the active tab. It must remain self-contained.
function extractEditorText() {
  const candidates = [];

  // Monaco editor (used by several coding websites).
  document.querySelectorAll(".monaco-editor").forEach((editor) => {
    const lines = [...editor.querySelectorAll(".view-lines .view-line")]
      .map((line) => line.innerText);
    if (lines.length) candidates.push({ code: lines.join("\n"), source: "Monaco editor" });
  });

  // CodeMirror 5 and 6.
  document.querySelectorAll(".CodeMirror").forEach((editor) => {
    const code = editor.CodeMirror?.getValue?.() || editor.innerText;
    if (code?.trim()) candidates.push({ code, source: "CodeMirror editor" });
  });
  document.querySelectorAll(".cm-content").forEach((editor) => {
    const code = editor.innerText;
    if (code?.trim()) candidates.push({ code, source: "CodeMirror editor" });
  });

  // Ace editor.
  document.querySelectorAll(".ace_editor").forEach((editor) => {
    const code = editor.env?.editor?.getValue?.() || editor.innerText;
    if (code?.trim()) candidates.push({ code, source: "Ace editor" });
  });

  // Plain text editors and textareas.
  document.querySelectorAll("textarea, [contenteditable='true']").forEach((editor) => {
    const code = "value" in editor ? editor.value : editor.innerText;
    if (code?.trim()) candidates.push({ code, source: "text editor" });
  });

  candidates.sort((a, b) => b.code.length - a.code.length);
  const best = candidates[0];

  const pageText = document.body?.innerText?.slice(0, 12000) || "";
  const languagePatterns = [
    ["java", /\b(public\s+class|System\.out\.println|public\s+static\s+void\s+main)\b/],
    ["cpp", /#include\s*[<"]|std::|using\s+namespace\s+std/],
    ["python", /\b(def\s+\w+\s*\(|print\s*\(|import\s+\w+)/],
    ["javascript", /\b(const|let|function)\s+\w+|console\.log/],
    ["sql", /\b(SELECT|INSERT|UPDATE|DELETE)\b/i]
  ];
  const language = languagePatterns.find(([, pattern]) => pattern.test(best?.code || ""))?.[0] || "other";

  return {
    code: best?.code || "",
    source: best?.source || "",
    language,
    pageTitle: document.title,
    pageUrl: location.href,
    pageText,
    problemName: document.querySelector("main h1, [data-cy=question-title], .problem-statement .title, [data-analytics=ChallengeName], h1")?.innerText?.trim() || "",
    statement: document.querySelector("[data-analytics=ProblemDescription], [data-track-load=description_content], .problem-statement, main article")?.innerText?.trim() || ""
  };
}

function slugify(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "untitled-problem";
}

function extensionFor(language) {
  const extensions = {
    java: "java", cpp: "cpp", python: "py", javascript: "js",
    typescript: "ts", sql: "sql", c: "c", csharp: "cs", other: "txt"
  };
  return extensions[language] || "txt";
}

async function saveDraft() {
  const code = $("solutionCode").value;
  if (!code.trim()) {
    $("message").textContent = "Capture or enter code before saving.";
    return;
  }

  const platformChoice = $("platform").value;
  const platform = platformChoice === "auto"
    ? detectPlatform(activeTab?.url)
    : platformChoice;

  const language = $("language").value;
  const problemName = $("problemName").value.trim() ||
    activeTab?.title?.split("|")[0]?.trim() || "untitled-problem";

  const draft = {
    id: crypto.randomUUID(),
    platform,
    language,
    problemName,
    filename: `${slugify(problemName)}.${extensionFor(language)}`,
    code,
    pageUrl: activeTab?.url || "",
    pageTitle: activeTab?.title || "",
    statement: capturedMetadata.statement || "Problem statement unavailable on this page.",
    createdAt: new Date().toISOString(),
    status: "local-draft"
  };

  const { drafts = [] } = await chrome.storage.local.get("drafts");
  drafts.unshift(draft);
  const { recentSolutions = [] } = await chrome.storage.local.get("recentSolutions");
  await chrome.storage.local.set({ drafts, recentSolutions: [draft, ...recentSolutions].slice(0, 30) });

  $("message").textContent = `Draft saved locally: ${draft.filename}`;
}

$("captureButton").addEventListener("click", captureFromPage);
$("saveDraftButton").addEventListener("click", saveDraft);
$("clearButton").addEventListener("click", () => {
  $("problemName").value = "";
  $("solutionCode").value = "";
  capturedMetadata = {};
  $("captureStatus").textContent = "Not captured";
  $("message").textContent = "Editor cleared.";
});
$("autoCapture").addEventListener("change", async (event) => {
  await chrome.storage.local.set({ autoCapture: event.target.checked });
  $("message").textContent = event.target.checked ? "Automatic detection enabled." : "Automatic detection disabled.";
});

$("uploadConfirmation").addEventListener("change", async event => {
  await chrome.storage.local.set({ uploadConfirmation: event.target.checked });
  $("message").textContent = event.target.checked ? "Upload confirmation enabled." : "Upload confirmation disabled.";
});

$("saveGithub").addEventListener("click", async () => {
  const owner = $("githubOwner").value.trim();
  const repo = $("githubRepo").value.trim();
  const enteredToken = $("githubToken").value.trim();
  const current = await chrome.storage.local.get("githubToken");
  if (!owner || !repo || (!enteredToken && !current.githubToken)) {
    $("message").textContent = "Enter the account, repository, and a fine-grained token.";
    return;
  }
  const token = enteredToken || current.githubToken;
  try {
    const response = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }
    });
    if (!response.ok) throw new Error(response.status === 403 ? "GitHub denied access. Check token permissions or rate limits." : `GitHub check failed (${response.status}).`);
  } catch (error) {
    $("githubStatus").textContent = "Connection failed";
    $("message").textContent = error.message || "Could not reach GitHub.";
    return;
  }
  await chrome.storage.local.set({ githubOwner: owner, githubRepo: repo, githubToken: token });
  $("githubToken").value = "";
  $("githubStatus").textContent = "Connected";
  $("message").textContent = "GitHub settings saved in this browser profile.";
});

loadActiveTab().catch((error) => {
  $("message").textContent = "Could not load the active tab.";
});
