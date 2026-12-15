import { IS_MAC } from "./platform";

// The shortcuts are written once, the way Windows reads them ("Ctrl+Shift+N", "Del"); this is how one is shown. The app takes Ctrl or
// Cmd for every one of them (a key handler tests `ctrlKey || metaKey`), so on a Mac "Ctrl" is the Command key.
const MAC_ORDER = ["Alt", "Shift", "Ctrl"]; // Apple's order is Control, Option, Shift, Command; the key comes last
const MAC_SYMBOL: Record<string, string> = {
  Ctrl: "⌘",
  Shift: "⇧",
  Alt: "⌥",
  Del: "⌫", // with Command, which is what the key does on a Mac (see deleteKey.ts)
  Enter: "↩",
};

/** The parts of a shortcut to show, one per key: ["Ctrl", "K"], or on a Mac ["⌘", "K"]. */
export function shortcutParts(keys: string, mac: boolean = IS_MAC): string[] {
  const parts = keys.split("+");
  if (!mac) return parts;
  const modifiers = new Set(parts.filter((p) => MAC_ORDER.includes(p)));
  const key = parts.filter((p) => !MAC_ORDER.includes(p));
  if (key.includes("Del")) modifiers.add("Ctrl");
  return [...MAC_ORDER.filter((m) => modifiers.has(m)), ...key].map(
    (p) => MAC_SYMBOL[p] ?? p,
  );
}

/** A shortcut as text: "Ctrl+Shift+N", or on a Mac "⇧⌘N". */
export function shortcutLabel(keys: string, mac: boolean = IS_MAC): string {
  return shortcutParts(keys, mac).join(mac ? "" : "+");
}
