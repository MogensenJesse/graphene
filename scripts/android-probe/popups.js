// scripts/android-probe/popups.js
// Measures every popup that is open (menu, dropdown, calendar, toast, dialog, find bar, ...) against the window, the status bar and the
// navigation bar. `off` is how many px of it are outside the window on each side, `underStatus` and `underNav` how many are under a
// system bar (a tap there presses the system's own button). A clean screen has every value 0. Open the popup first, then run this.
(() => {
  const vw = innerWidth;
  const vh = innerHeight;
  // The bars are `env(safe-area-inset-*)`, which is only readable as the padding of a box
  const box = document.createElement("div");
  box.style.cssText =
    "position:fixed;visibility:hidden;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom) 0";
  document.body.append(box);
  const style = getComputedStyle(box);
  const insetTop = Number.parseFloat(style.paddingTop);
  const insetBottom = Number.parseFloat(style.paddingBottom);
  box.remove();

  const selectors = [
    ".context-menu",
    ".select-pop",
    ".calendar-pop",
    ".toast",
    ".modal__panel",
    ".find-bar",
    ".confirm-bar",
    ".code-language__dropdown",
    ".tooltip",
    ".vault-missing-bar",
  ];
  const popups = [];
  for (const selector of selectors) {
    for (const el of document.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cs = getComputedStyle(el);
      if (
        cs.visibility === "hidden" ||
        cs.display === "none" ||
        cs.opacity === "0"
      )
        continue;
      popups.push({
        selector,
        label:
          el.getAttribute("aria-label") ||
          el.textContent.trim().replace(/\s+/g, " ").slice(0, 28),
        box: [r.left, r.top, r.right, r.bottom].map(Math.round),
        off: {
          left: Math.round(Math.max(0, -r.left)),
          right: Math.round(Math.max(0, r.right - vw)),
          top: Math.round(Math.max(0, -r.top)),
          bottom: Math.round(Math.max(0, r.bottom - vh)),
          underStatus: Math.round(Math.max(0, insetTop - r.top)),
          underNav: Math.round(Math.max(0, r.bottom - (vh - insetBottom))),
        },
      });
    }
  }
  return { viewport: [vw, vh], insetTop, insetBottom, popups };
})();
