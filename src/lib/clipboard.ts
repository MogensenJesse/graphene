import { writeText } from "@tauri-apps/plugin-clipboard-manager";

/** Puts `text` on the clipboard. False when it could not (logged): nobody waits on a copy, so there is no rejection. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await writeText(text);
    return true;
  } catch (err) {
    console.error("[clipboard] copy failed:", err);
    return false;
  }
}
