(function () {
  const domains = { leetcode: "leetcode.com", hackerrank: "hackerrank.com", codechef: "codechef.com", codeforces: "codeforces.com", hackerearth: "hackerearth.com" };
  function text(selectors) {
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      const value = node?.innerText?.trim() || node?.textContent?.trim();
      if (value) return value;
    }
    return "";
  }
  function code() {
    const items = [];
    document.querySelectorAll(".monaco-editor").forEach((e) => { const t = [...e.querySelectorAll(".view-lines .view-line")].map(x => x.innerText).join("\n"); if (t.trim()) items.push(t); });
    document.querySelectorAll(".CodeMirror").forEach(e => { const t = e.CodeMirror?.getValue?.() || e.innerText; if (t.trim()) items.push(t); });
    document.querySelectorAll(".cm-content, .ace_editor, textarea, [contenteditable=true]").forEach(e => { const t = e.value ?? e.env?.editor?.getValue?.() ?? e.innerText ?? ""; if (t.trim()) items.push(t); });
    return items.sort((a, b) => b.length - a.length)[0] || "";
  }
  function language(source) {
    const hint = text(["[data-mode-id]", "[data-testid*=language]", "[class*=language]", "button[aria-label*=anguage]"]).toLowerCase();
    const map = [["python", /python|\.py\b/], ["java", /java/], ["cpp", /c\+\+|cpp/], ["javascript", /javascript|node\.js/], ["typescript", /typescript/], ["csharp", /c#|csharp/], ["sql", /sql/], ["c", /\bc\b/]];
    const found = map.find(([name, re]) => re.test(hint));
    if (found) return found[0];
    const guesses = [["java", /public\s+class|System\.out/], ["cpp", /#include|std::/], ["python", /^\s*(def |class |import |print\()/m], ["javascript", /const |let |function |console\.log/]];
    return guesses.find(([, re]) => re.test(source))?.[0] || "other";
  }
  function detectPlatform() {
    const host = location.hostname.replace(/^www\./, "");
    return Object.keys(domains).find(k => host === domains[k] || host.endsWith(`.${domains[k]}`)) || "other";
  }
  window.CODELOG = { text, code, language, detectPlatform, domains };
})();
