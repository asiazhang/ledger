(function () {
  var STORAGE_KEY = "openledger-theme";
  var root = document.documentElement;
  var metaTheme = document.querySelector('meta[name="theme-color"]');
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function effectiveTheme() {
    var explicit = root.dataset.theme;
    if (explicit === "light" || explicit === "dark") return explicit;
    return media && media.matches ? "dark" : "light";
  }

  function syncUi() {
    var current = effectiveTheme();
    var isDark = current === "dark";
    if (metaTheme) {
      metaTheme.setAttribute("content", isDark ? "#0e0e10" : "#b45309");
    }
    var buttons = document.querySelectorAll("[data-theme-toggle]");
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      btn.setAttribute("aria-pressed", String(isDark));
      var label = isDark ? "切换到明亮主题" : "切换到暗色主题";
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
    }
  }

  document.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest("[data-theme-toggle]") : null;
    if (!btn) return;
    var next = effectiveTheme() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch (err) {}
    syncUi();
  });

  if (media) {
    var onMediaChange = function () {
      if (!root.dataset.theme) syncUi();
    };
    if (media.addEventListener) {
      media.addEventListener("change", onMediaChange);
    } else if (media.addListener) {
      media.addListener(onMediaChange);
    }
  }

  syncUi();
})();
