/* Progressive enhancement only: every published title is a normal static link. */
(function () {
  "use strict";
  document.querySelectorAll("[data-writing-library]").forEach(function (library) {
    var controls = library.querySelector("[data-writing-controls]");
    var buttons = Array.from(library.querySelectorAll("[data-writing-filter]"));
    var cards = Array.from(library.querySelectorAll("[data-writing-card]"));
    var search = library.querySelector("[data-writing-search]");
    var destination = library.querySelector("[data-writing-destination]");
    var status = library.querySelector("[data-writing-results]");
    var empty = library.querySelector("[data-writing-empty]");
    var requestedFormat = new URLSearchParams(window.location.search).get("format");
    var format = buttons.some(function (button) { return button.dataset.writingFilter === requestedFormat; }) ? requestedFormat : "all";
    if (!controls || !status || !empty) { return; }
    controls.hidden = false;
    var searchable = cards.map(function (card) { return card.textContent.toLocaleLowerCase(); });
    function filter() {
      var query = search ? search.value.trim().toLocaleLowerCase() : "";
      var where = destination ? destination.value : "all";
      var published = 0, samples = 0, upcoming = 0;
      cards.forEach(function (card, index) {
        var visible = (format === "all" || card.dataset.format === format) &&
          (where === "all" || card.dataset.destination === where) && (!query || searchable[index].includes(query));
        card.hidden = !visible;
        if (visible) { if (card.dataset.state === "published") { published++; } else if (card.dataset.state === "sample") { samples++; } else { upcoming++; } }
      });
      buttons.forEach(function (button) { button.setAttribute("aria-pressed", String(button.dataset.writingFilter === format)); });
      empty.hidden = published + samples + upcoming > 0;
      var counts = [];
      if (published) { counts.push(published + " published " + (published === 1 ? "piece" : "pieces")); }
      if (samples) { counts.push(samples + " sample " + (samples === 1 ? "article" : "articles")); }
      if (upcoming && (published || samples)) { counts.push(upcoming + " coming-soon " + (upcoming === 1 ? "space" : "spaces")); }
      status.textContent = counts.length ? counts.join(" · ") : upcoming ? "Nothing published yet · " + upcoming + " " + (upcoming === 1 ? "space" : "spaces") + " ready for what comes next." : "No pieces match these filters.";
    }
    buttons.forEach(function (button) { button.addEventListener("click", function () { format = button.dataset.writingFilter; filter(); }); });
    if (search) { search.addEventListener("input", filter); }
    if (destination) { destination.addEventListener("change", filter); }
    library.querySelectorAll("[data-writing-reset]").forEach(function (button) {
      button.addEventListener("click", function () {
        format = "all"; if (search) { search.value = ""; } if (destination) { destination.value = "all"; }
        filter(); buttons[0].focus({preventScroll: true});
      });
    });
    filter();
  });
  document.querySelectorAll("img[data-fallback]").forEach(function (image) {
    function fallback() {
      image.removeEventListener("error", fallback);
      var src = image.dataset.fallback;
      if (src && image.getAttribute("src") !== src) { image.src = src; }
    }
    image.addEventListener("error", fallback);
    if (image.complete && image.naturalWidth === 0) { fallback(); }
  });
})();
