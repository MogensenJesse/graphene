// scripts/android-probe/snapshot-diff.mjs
// Compares two folders of snapshots (the output of snapshot.js through cdp.mjs, one <screen>.json per screen) and prints what differs.
//   node scripts/android-probe/snapshot-diff.mjs before after [pattern]
// `pattern` is a regular expression: only elements whose key matches it are compared (keys shift when the page behind differs, so
// compare the part you changed, for example "settings|modal"). The files hold JSON inside a JSON string, as cdp.mjs prints it.
import { existsSync, readdirSync, readFileSync } from "node:fs";

const [, , before, after, pattern] = process.argv;
if (!before || !after) {
  console.error(
    "usage: node snapshot-diff.mjs <before-dir> <after-dir> [pattern]",
  );
  process.exit(1);
}
const wanted = pattern ? new RegExp(pattern) : null;
const keep = (key) => !wanted || wanted.test(key);
const load = (file) => JSON.parse(JSON.parse(readFileSync(file, "utf8")));

let total = 0;
for (const name of readdirSync(before)
  .filter((n) => n.endsWith(".json"))
  .sort()) {
  if (!existsSync(`${after}/${name}`)) {
    console.log(name, "missing in", after);
    continue;
  }
  const a = load(`${before}/${name}`);
  const b = load(`${after}/${name}`);
  const diffs = [];
  for (const key of Object.keys(a.out).filter(keep)) {
    if (!(key in b.out)) {
      diffs.push(`${key}: gone`);
      continue;
    }
    a.out[key].forEach((value, i) => {
      if (value !== b.out[key][i])
        diffs.push(`${key}: ${a.props[i]} ${value} -> ${b.out[key][i]}`);
    });
  }
  for (const key of Object.keys(b.out).filter(keep))
    if (!(key in a.out)) diffs.push(`${key}: new`);
  total += diffs.length;
  console.log(
    name,
    `elements ${a.count} -> ${b.count}, differences ${diffs.length}`,
  );
  for (const d of diffs.slice(0, 25)) console.log("  ", d);
}
console.log("total differences", total);
