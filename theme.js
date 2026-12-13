/* Runs before styles paint on every page, so a saved dark theme never flashes light. */
(function () {
  "use strict";

  var root = document.documentElement;
  // Reserve enhanced controls before the first stylesheet paints. This keeps
  // the header and reading library still while their handlers initialize.
  root.classList.add("js");
  var key = "ghostweb-theme";
  var system = window.matchMedia("(prefers-color-scheme: dark)");
  var preference = null;
  function valid(value) { return value === "light" || value === "dark"; }
  try {
    var saved = localStorage.getItem(key);
    if (valid(saved)) { preference = saved; }
  } catch (_) { /* Private/blocked storage must not prevent switching. */ }

  function apply() {
    var theme = preference || (system.matches ? "dark" : "light");
    root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) { meta.content = theme === "dark" ? "#070f1c" : "#f7f8f2"; }
    document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
      var label = "Switch to " + (theme === "dark" ? "light" : "dark") + " mode";
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", String(theme === "dark"));
      button.title = label;
      button.querySelector("[data-theme-label]").textContent = theme === "dark" ? "Dark" : "Light";
    });
  }
  apply();

  document.addEventListener("DOMContentLoaded", function () {
    apply();
    document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
      button.hidden = false;
      button.addEventListener("click", function () {
        preference = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
        try { localStorage.setItem(key, preference); } catch (_) { /* Session-only fallback. */ }
        apply();
      });
    });
  });
  system.addEventListener("change", function () { if (!preference) { apply(); } });
  window.addEventListener("storage", function (event) {
    if (event.key !== key && event.key !== null) { return; }
    preference = valid(event.newValue) ? event.newValue : null;
    apply();
  });
}());
