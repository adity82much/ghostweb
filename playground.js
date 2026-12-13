/*
 * Native GhostWeb adaptations of Rare UI's Prompt Box, Model Picker,
 * Inline AI Status, Streaming Response, and Task List interactions.
 * Copyright (c) 2026 Swami Malode (Rare UI reference components).
 * https://rareui.com — license and attribution: THIRD_PARTY_NOTICES.md.
 * No AI service, storage, telemetry, or network calls are used here.
 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var input = $("briefInput");
  if (!input) { return; }
  var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var trigger = $("formatTrigger"), menu = $("formatOptions");
  var options = Array.prototype.slice.call(menu.querySelectorAll("[role=option]"));
  var format = "LinkedIn post";
  var response = $("briefResponse"), send = $("briefSend"), stop = $("briefStop");
  var timer = 0, running = false, run = 0, last = null, currentText = "";
  var copyTimer = 0;

  function showPicker(open, focus) {
    menu.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      options.find(function (option) { return option.getAttribute("aria-selected") === "true"; }).focus();
    } else if (focus) { trigger.focus(); }
  }
  trigger.addEventListener("click", function () { showPicker(menu.hidden, true); });
  trigger.addEventListener("keydown", function (event) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); showPicker(true); }
  });
  options.forEach(function (option, index) {
    option.addEventListener("click", function () {
      format = option.getAttribute("data-format");
      $("formatLabel").textContent = format;
      options.forEach(function (other) {
        var selected = other === option;
        other.setAttribute("aria-selected", String(selected));
        other.tabIndex = selected ? 0 : -1;
      });
      showPicker(false, true);
    });
    option.addEventListener("keydown", function (event) {
      var next;
      if (event.key === "ArrowDown") { next = (index + 1) % options.length; }
      if (event.key === "ArrowUp") { next = (index - 1 + options.length) % options.length; }
      if (event.key === "Home") { next = 0; }
      if (event.key === "End") { next = options.length - 1; }
      if (next !== undefined) { event.preventDefault(); options[next].focus(); }
      if (event.key === "Escape") { event.preventDefault(); showPicker(false, true); }
      if (event.key === "Tab") { showPicker(false, false); }
    });
  });
  document.addEventListener("pointerdown", function (event) {
    if (!$("formatPicker").contains(event.target)) { showPicker(false, false); }
  });
  document.addEventListener("focusin", function (event) {
    if (!$("formatPicker").contains(event.target)) { showPicker(false, false); }
  });

  function updateInput() {
    send.disabled = !input.value.trim() || running;
    input.style.height = "auto";
    input.style.height = Math.min(160, Math.max(76, input.scrollHeight)) + "px";
  }
  input.addEventListener("input", updateInput);
  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!running && input.value.trim()) { $("briefForm").requestSubmit(); }
    }
  });
  document.querySelectorAll("[data-prompt]").forEach(function (button) {
    button.addEventListener("click", function () {
      input.value = button.getAttribute("data-prompt");
      updateInput();
      input.focus({preventScroll: true});
    });
  });

  var outlines = {
    "LinkedIn post": [
      "Open with the moment your mind changed, not a generic claim.",
      "Give one specific detail only you could know.",
      "End with the lesson, without turning it into a sales pitch."
    ],
    "Blog": [
      "Answer the reader’s main question in the opening paragraph.",
      "Build three useful sections around evidence and first-hand examples.",
      "Close with a practical next step and links worth following."
    ],
    "Newsletter": [
      "Start with a small, honest observation from your week.",
      "Connect it to one useful idea for your reader.",
      "Leave them with one thing to try, not five things to buy."
    ]
  };
  function brief(topic, type) {
    return "YOUR " + type.toUpperCase() + " BRIEF\n\n" +
      "The thought: " + topic + "\n\n" +
      "The shape:\n" + outlines[type].map(function (line, index) { return (index + 1) + ". " + line; }).join("\n") +
      "\n\nBring to the call: who you are writing for, what actually happened, and one example in your own words.";
  }
  function status(state, label) {
    $("briefStatus").setAttribute("data-state", state);
    $("briefStatusText").textContent = label;
  }
  function finish(cancelled) {
    var restoreFocus = document.activeElement === stop;
    clearTimeout(timer);
    running = false;
    run++;
    response.setAttribute("aria-busy", "false");
    response.classList.remove("is-streaming");
    stop.hidden = true;
    send.hidden = false;
    $("briefActions").hidden = !currentText;
    status(cancelled ? "stopped" : "done", cancelled ? "Paused here. Your thought is still yours." : "A starting point, not the final word");
    updateInput();
    if (restoreFocus) { send.focus({preventScroll: true}); }
  }
  function start(topic, type) {
    var fromAction = document.activeElement === send || document.activeElement === $("replayBrief");
    clearTimeout(timer);
    var thisRun = ++run;
    last = {topic: topic, format: type};
    running = true;
    currentText = "";
    response.replaceChildren();
    response.setAttribute("aria-busy", "true");
    response.classList.add("is-streaming");
    $("briefActions").hidden = true;
    clearTimeout(copyTimer);
    $("copyBrief").textContent = "Copy ⧉";
    send.hidden = true;
    stop.hidden = false;
    if (fromAction) { stop.focus({preventScroll: true}); }
    updateInput();
    status("thinking", "Finding the thread");
    var full = brief(topic, type);
    // Reduced motion reveals the complete brief immediately.
    if (motion.matches) {
      response.textContent = full;
      currentText = full;
      finish(false);
      return;
    }
    var tokens = full.match(/\S+\s*/g) || [], at = 0;
    function tick() {
      if (thisRun !== run) { return; }
      status("writing", "Giving your thought some structure");
      var fragment = document.createDocumentFragment();
      for (var i = 0; i < 3 && at < tokens.length; i++, at++) {
        var span = document.createElement("span");
        span.className = "stream-word";
        span.textContent = tokens[at];
        currentText += tokens[at];
        fragment.appendChild(span);
      }
      response.appendChild(fragment);
      if (at < tokens.length) {
        timer = setTimeout(tick, /[.!?]\s*$/.test(tokens[at - 1]) ? 160 : 55);
      } else { finish(false); }
    }
    timer = setTimeout(tick, 480);
  }
  $("briefForm").addEventListener("submit", function (event) {
    event.preventDefault();
    var topic = input.value.trim();
    if (topic && !running) { start(topic, format); }
  });
  stop.addEventListener("click", function () { finish(true); send.focus(); });
  $("replayBrief").addEventListener("click", function () {
    if (last) { start(last.topic, last.format); }
  });
  $("copyBrief").addEventListener("click", async function () {
    var button = $("copyBrief");
    try {
      if (!navigator.clipboard) { throw new Error("Clipboard unavailable"); }
      await navigator.clipboard.writeText(currentText);
      button.textContent = "Copied ✓";
    } catch (_) {
      // Never claim success if permission was denied.
      button.textContent = "Select text to copy";
      var selection = window.getSelection(), range = document.createRange();
      range.selectNodeContents(response);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    clearTimeout(copyTimer);
    copyTimer = setTimeout(function () { button.textContent = "Copy ⧉"; }, 2200);
  });
  $("useBrief").addEventListener("click", function () {
    if (!currentText) { return; }
    var field = $("fMsg");
    // Keep anything the visitor has already written.
    field.value = (field.value.trim() ? field.value.trim() + "\n\n" : "") + currentText;
    field.dispatchEvent(new Event("input", {bubbles: true}));
    var wanted = last.format === "Blog" ? "Blogs" : last.format === "Newsletter" ? "Newsletters" : "LinkedIn";
    var pick = document.querySelector('#pickWrap input[value="' + wanted + '"]');
    pick.checked = true;
    pick.dispatchEvent(new Event("change", {bubbles: true}));
    field.scrollIntoView({behavior: motion.matches ? "auto" : "smooth", block: "center"});
    field.focus({preventScroll: true});
  });

  var tasks = Array.prototype.slice.call(document.querySelectorAll(".lab-task"));
  tasks.forEach(function (task) {
    task.addEventListener("click", function () {
      var done = task.getAttribute("aria-checked") !== "true";
      task.setAttribute("aria-checked", String(done));
      var total = tasks.filter(function (item) { return item.getAttribute("aria-checked") === "true"; }).length;
      $("taskCount").textContent = total + " / 3";
      $("taskHint").textContent = total === 3 ? "You have the ingredients. Let’s make something worth reading." : "A tiny checklist. A better starting point.";
      // FLIP gives the completed item a gentle slide to the end of the list.
      var positions = tasks.map(function (item) { return item.getBoundingClientRect().top; });
      var parent = task.parentNode;
      tasks.filter(function (item) { return item.getAttribute("aria-checked") !== "true"; })
        .concat(tasks.filter(function (item) { return item.getAttribute("aria-checked") === "true"; }))
        .forEach(function (item) { parent.appendChild(item); });
      task.focus({preventScroll: true});
      if (!motion.matches) {
        tasks.forEach(function (item, index) {
          item.animate([{transform: "translateY(" + (positions[index] - item.getBoundingClientRect().top) + "px)"}, {transform: "translateY(0)"}],
            {duration: 320, easing: "cubic-bezier(.22,1,.36,1)"});
        });
      }
    });
  });
  updateInput();
})();
