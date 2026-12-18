(function () {
  var INTERVAL_MS = 4500;
  var DRAG_THRESHOLD = 42;
  var reducedMotion =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function initCarousel(root) {
    var viewport = root.querySelector(".carousel-viewport");
    var track = root.querySelector(".carousel-track");
    var slides = root.querySelectorAll(".carousel-slide");
    var tabs = root.querySelectorAll("[data-slide-tab]");
    var dots = root.querySelectorAll("[data-slide-dot]");
    var prevBtns = root.querySelectorAll("[data-slide-prev]");
    var nextBtns = root.querySelectorAll("[data-slide-next]");
    var toggleBtn = root.querySelector("[data-slide-autoplay]");
    var captionEl = root.querySelector("[data-slide-caption]");
    var count = slides.length;
    if (!viewport || !track || count < 2) return;

    var index = 0;
    var autoEnabled = !reducedMotion;
    var hovering = false;
    var focused = false;
    var dragging = false;
    var pointerId = null;
    var startX = 0;
    var startY = 0;
    var dragDx = 0;
    var lockedAxis = null;
    var timer = null;

    function updateCaption() {
      if (!captionEl) return;
      var text = slides[index].getAttribute("data-caption") || "";
      captionEl.textContent = text;
    }

    function render(animate) {
      track.style.transition = animate ? "" : "none";
      track.style.transform = "translate3d(" + -index * 100 + "%, 0, 0)";
      for (var i = 0; i < slides.length; i++) {
        var active = i === index;
        slides[i].setAttribute("aria-hidden", String(!active));
      }
      for (var j = 0; j < tabs.length; j++) {
        var tActive = j === index;
        tabs[j].classList.toggle("active", tActive);
        tabs[j].setAttribute("aria-selected", String(tActive));
      }
      for (var k = 0; k < dots.length; k++) {
        var dActive = k === index;
        dots[k].classList.toggle("active", dActive);
        dots[k].setAttribute("aria-current", dActive ? "true" : "false");
      }
      updateCaption();
    }

    function goTo(nextIdx) {
      index = ((nextIdx % count) + count) % count;
      render(true);
    }

    function stopTimer() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    }

    function syncAutoBtn() {
      if (!toggleBtn) return;
      toggleBtn.setAttribute("aria-pressed", String(autoEnabled));
      toggleBtn.textContent = autoEnabled ? "⏸ 自动轮播" : "▶ 自动轮播";
      toggleBtn.title = autoEnabled ? "暂停自动轮播" : "开启自动轮播";
    }

    function startTimer() {
      stopTimer();
      if (!autoEnabled || hovering || focused || dragging || document.hidden) return;
      timer = setInterval(function () {
        goTo(index + 1);
      }, INTERVAL_MS);
    }

    for (var i = 0; i < tabs.length; i++) {
      (function (idx) {
        tabs[idx].addEventListener("click", function () {
          goTo(idx);
          startTimer();
        });
      })(i);
    }

    for (var j = 0; j < dots.length; j++) {
      (function (idx) {
        dots[idx].addEventListener("click", function () {
          goTo(idx);
          startTimer();
        });
      })(j);
    }

    for (var p = 0; p < prevBtns.length; p++) {
      prevBtns[p].addEventListener("click", function () {
        goTo(index - 1);
        startTimer();
      });
    }

    for (var n = 0; n < nextBtns.length; n++) {
      nextBtns[n].addEventListener("click", function () {
        goTo(index + 1);
        startTimer();
      });
    }

    if (toggleBtn) {
      toggleBtn.addEventListener("click", function () {
        autoEnabled = !autoEnabled;
        syncAutoBtn();
        if (autoEnabled) startTimer();
        else stopTimer();
      });
    }

    root.addEventListener("mouseenter", function () {
      hovering = true;
      stopTimer();
    });

    root.addEventListener("mouseleave", function () {
      hovering = false;
      startTimer();
    });

    root.addEventListener("focusin", function () {
      focused = true;
      stopTimer();
    });

    root.addEventListener("focusout", function (e) {
      if (!root.contains(e.relatedTarget)) {
        focused = false;
        startTimer();
      }
    });

    root.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goTo(index - 1);
        startTimer();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goTo(index + 1);
        startTimer();
      }
    });

    viewport.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target && e.target.closest && e.target.closest("a, button, input")) return;
      dragging = true;
      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      dragDx = 0;
      lockedAxis = null;
      stopTimer();
      viewport.classList.add("is-dragging");
      if (viewport.setPointerCapture) {
        try {
          viewport.setPointerCapture(pointerId);
        } catch (err) {}
      }
    });

    viewport.addEventListener("pointermove", function (e) {
      if (!dragging || e.pointerId !== pointerId) return;
      var dx = e.clientX - startX;
      var dy = e.clientY - startY;
      if (!lockedAxis) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        lockedAxis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
      }
      if (lockedAxis !== "x") {
        dragging = false;
        viewport.classList.remove("is-dragging");
        return;
      }
      dragDx = dx;
      var pct = (dx / Math.max(1, viewport.clientWidth)) * 100;
      track.style.transition = "none";
      track.style.transform = "translate3d(" + (-index * 100 + pct) + "%, 0, 0)";
    });

    function finishDrag(e) {
      if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
      dragging = false;
      viewport.classList.remove("is-dragging");
      if (viewport.releasePointerCapture && pointerId !== null) {
        try {
          viewport.releasePointerCapture(pointerId);
        } catch (err) {}
      }
      pointerId = null;
      if (lockedAxis === "x" && Math.abs(dragDx) >= DRAG_THRESHOLD) {
        goTo(dragDx < 0 ? index + 1 : index - 1);
      } else {
        render(true);
      }
      dragDx = 0;
      lockedAxis = null;
      startTimer();
    }

    viewport.addEventListener("pointerup", finishDrag);
    viewport.addEventListener("pointercancel", finishDrag);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) stopTimer();
      else startTimer();
    });

    syncAutoBtn();
    render(false);
    startTimer();
  }

  var roots = document.querySelectorAll("[data-carousel]");
  for (var i = 0; i < roots.length; i++) {
    initCarousel(roots[i]);
  }
})();
