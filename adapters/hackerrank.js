(function () {
  window.CODELOG.adapters = window.CODELOG.adapters || {};
  window.CODELOG.adapters.hackerrank = { metadata() {
    const c = window.CODELOG;
    // HackerRank's challenge layout exposes semantic heading/content landmarks; retain fallbacks for its React variants.
    const title = c.text(["main h1", "[data-analytics=ChallengeName]", "[class*=challenge-title]", "h1"]);
    const statement = c.text(["main [data-analytics=ProblemDescription]", "[data-analytics=ProblemDescription]", "main [class*=problem-statement]", "main article"]);
    return { problemName: title || document.title, statement, code: c.code(), language: c.language(c.code()) };
  } };
})();
