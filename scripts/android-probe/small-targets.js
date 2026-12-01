// scripts/android-probe/small-targets.js
// Lists what a finger can hit on the screen that is under 44 x 44 css px (the app's own rule). Off-screen and hidden things are left out;
// a checkbox counts through its button or label, not as an input of its own.
(() => {
  const vw = innerWidth;
  const vh = innerHeight;
  const seen = new Set();
  const rows = [];
  const targets =
    "button, a[href], input:not([type=hidden]), textarea, select, [role=button], [role=menuitem], [role=option], [role=tab], summary";
  for (const el of document.querySelectorAll(targets)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.right <= 0 || r.left >= vw || r.bottom <= 0 || r.top >= vh) continue;
    const cs = getComputedStyle(el);
    if (
      cs.visibility === "hidden" ||
      cs.display === "none" ||
      cs.pointerEvents === "none"
    )
      continue;
    if (el.tagName === "INPUT" && el.type === "checkbox") continue;
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    if (h >= 44 && w >= 44) continue;
    const name = (
      el.getAttribute("aria-label") ||
      el.placeholder ||
      el.textContent.trim()
    )
      .replace(/\s+/g, " ")
      .slice(0, 28);
    const key = `${name}|${w}x${h}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(
      `${w}x${h} ${el.tagName.toLowerCase()} ${JSON.stringify(name)} @${Math.round(r.left)},${Math.round(r.top)}`,
    );
  }
  return rows;
})();
