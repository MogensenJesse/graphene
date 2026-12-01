// scripts/android-probe/snapshot.js
// The computed style of every element on the page, for comparing two builds of the same screen (see snapshot-diff.mjs). Elements are keyed
// by tag, classes and their order among the same ones, so both runs must show the same screen in the same state.
(() => {
  // biome-ignore format: one property per column group reads better than one per line
  const props = [
    "display", "position", "width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight",
    "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "marginTop", "marginRight", "marginBottom", "marginLeft",
    "order", "flexWrap", "flexDirection", "flexGrow", "flexShrink", "flexBasis",
    "alignItems", "alignSelf", "justifyContent", "gap", "overflowX", "overflowY", "zIndex",
    "fontSize", "fontWeight", "lineHeight", "opacity",
    "borderTopWidth", "borderBottomWidth", "borderLeftWidth", "borderRightWidth", "borderTopLeftRadius",
    "color", "backgroundColor", "borderBottomColor",
    "animationName", "animationTimeline", "maskImage", "containIntrinsicSize",
    "top", "right", "bottom", "left", "boxShadow", "textAlign", "userSelect",
  ];
  const out = {};
  const seen = {};
  for (const el of document.querySelectorAll("body, body *")) {
    const classes = (el.getAttribute("class") || "")
      .trim()
      .replace(/\s+/g, ".");
    const signature = `${el.tagName.toLowerCase()}.${classes}`;
    seen[signature] = (seen[signature] || 0) + 1;
    const style = getComputedStyle(el);
    const row = props.map((p) => style[p]);
    const r = el.getBoundingClientRect();
    row.push(Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10);
    // A checkbox's tap area is its ::before
    if (/(^|\.)checkbox(\.|$)/.test(classes)) {
      const b = getComputedStyle(el, "::before");
      row.push(
        `before:${[b.position, b.top, b.right, b.bottom, b.left, b.width, b.height].join(",")}`,
      );
    }
    out[`${signature}#${seen[signature]}`] = row;
  }
  return JSON.stringify({
    props: props.concat(["rectW", "rectH", "before"]),
    viewport: [innerWidth, innerHeight],
    count: Object.keys(out).length,
    out,
  });
})();
