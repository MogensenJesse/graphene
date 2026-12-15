// A vault as a .zip the person keeps. On a computer: a Save As dialog, then the zip is written to the chosen file. On
// Android there is no Save As in the dialog plugin and the vault lives in the app's own storage, so the zip is built in that storage and
// MainActivity's ExportBridge hands it to the system's "Save as" screen (Downloads, Drive, any app that offers a place), which copies
// it to where the person picks; the build copy goes right after.
import { appDataDir, join } from "@tauri-apps/api/path";
import { save } from "@tauri-apps/plugin-dialog";
import { readDir, readFile, remove, writeFile } from "@tauri-apps/plugin-fs";
import { IS_ANDROID, IS_IOS } from "../platform";
import { type ZipSource, zipFileName, zipVault } from "./vaultZip";

type Result = "saved" | "cancelled";

declare global {
  interface Window {
    // Android only (MainActivity's ExportBridge): `save` opens the "Save as" screen for a file in the app's storage and answers
    // through `__grapheneExportDone` with "saved", "cancelled" or "failed"
    grapheneExport?: { save(path: string, name: string): void };
    __grapheneExportDone?: (result: string) => void;
  }
}

const tauriSource: ZipSource = {
  async list(dir) {
    return (await readDir(dir)).map((e) => ({
      name: e.name,
      kind: e.isSymlink ? "other" : e.isDirectory ? "dir" : "file",
    }));
  },
  read: (path) => readFile(path),
};

/** Builds the zip in `target`, which it starts over; a failure removes what was written, so no half zip is left under that name. */
async function writeZip(vault: string, target: string): Promise<void> {
  try {
    await writeFile(target, new Uint8Array(0));
    await zipVault(vault, tauriSource, (chunk) =>
      writeFile(target, chunk, { append: true }),
    );
  } catch (err) {
    await remove(target).catch(() => {});
    throw err;
  }
}

function saveOnPhone(path: string, name: string): Promise<Result> {
  const bridge = window.grapheneExport;
  if (!bridge) return Promise.reject(new Error("no way to save a file here"));
  return new Promise((resolve, reject) => {
    window.__grapheneExportDone = (result) => {
      window.__grapheneExportDone = undefined;
      if (result === "saved" || result === "cancelled") resolve(result);
      else reject(new Error("the zip could not be copied to the place chosen"));
    };
    bridge.save(path, name);
  });
}

/** Asks where to keep the zip of a vault and writes it there. "cancelled" when the person backed out; anything else that goes wrong rejects. */
export async function exportVault(vault: {
  name: string;
  path: string;
}): Promise<Result> {
  const name = zipFileName(vault.name, new Date());
  // ponytail: iOS has no "Save as" and no bridge yet (it needs the share sheet): the panel says the zip could not be saved
  if (IS_IOS) throw new Error("saving a zip is not available on iOS yet");
  if (!IS_ANDROID) {
    const target = await save({
      defaultPath: name,
      filters: [{ name: "Zip", extensions: ["zip"] }],
    });
    if (!target) return "cancelled";
    await writeZip(vault.path, target);
    return "saved";
  }
  // A copy left by an export that was cut off is started over by the next one
  const built = await join(await appDataDir(), "export.zip");
  try {
    await writeZip(vault.path, built);
    return await saveOnPhone(built, name);
  } finally {
    await remove(built).catch(() => {});
  }
}
