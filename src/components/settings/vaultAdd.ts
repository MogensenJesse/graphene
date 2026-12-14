// What the Add vault dialog does for each way of getting a vault: make a new one, open a folder, bring one from the account.
import { exists, mkdir, readDir } from "@tauri-apps/plugin-fs";
import type { Vaults } from "../../hooks/useVaults";
import { joinPath } from "../../lib/paths";
import { IS_ANDROID } from "../../lib/platform";
import type { ScopeInfo } from "../../lib/sync/neonApi";
import { expectDownload } from "../../lib/sync/service";
import { pickVaultPath } from "../../lib/vault/vault";
import {
  checkNewVault,
  uniqueName,
  vaultProblemText,
} from "../../lib/vault/vaultList";

/** What it came to: `added` (the dialog is done), and what to tell the person when it was refused or failed (null: nothing to say). */
export interface AddResult {
  added: boolean;
  message: string | null;
}
const refused = (message: string): AddResult => ({ added: false, message });
const cancelled: AddResult = { added: false, message: null };
const done: AddResult = { added: true, message: null };

// A vault that cannot overlap another is checked against the list as it is, so nothing is made on disk for a folder that would be refused
const overlap = (vaults: Vaults, path: string) => {
  const problem = checkNewVault(
    { active: null, vaults: vaults.vaults, extra: {} },
    path,
  );
  return problem ? vaultProblemText(problem) : null;
};

/**
 * A new, empty vault. On a computer it is a new folder called `name` inside `location`; on Android a folder of the app's own, and
 * `location` is not used. The name has been checked (`newVaultNameProblem`).
 */
export async function createVault(
  vaults: Vaults,
  name: string,
  location: string | null,
): Promise<AddResult> {
  const clean = name.trim();
  try {
    if (IS_ANDROID) {
      const result = await vaults.create(clean);
      if (result === "created") return done;
      if (result === "taken")
        return refused(`Another vault is already called "${clean}".`);
      return result === "unsaved"
        ? cancelled
        : refused("The vault could not be made.");
    }
    if (!location) return refused("Choose where the new folder goes.");
    const target = joinPath(location, clean);
    const problem = overlap(vaults, target);
    if (problem) return refused(problem);
    if (await exists(target))
      return refused(
        `There is already a folder called "${clean}" there. To use it, choose Open a folder.`,
      );
    await mkdir(target);
    const refusedAt = await vaults.add(target);
    return refusedAt ? refused(vaultProblemText(refusedAt)) : done;
  } catch (err) {
    console.error("[vaultAdd]", err);
    return refused("The vault could not be made.");
  }
}

/** A folder that already has notes in it, as a vault. */
export async function openFolder(vaults: Vaults): Promise<AddResult> {
  try {
    const chosen = await pickVaultPath();
    if (!chosen) return cancelled;
    const problem = await vaults.add(chosen);
    return problem ? refused(vaultProblemText(problem)) : done;
  } catch (err) {
    console.error("[vaultAdd]", err);
    return refused("That folder could not be added.");
  }
}

/**
 * Brings a vault from the server to this device as a NEW vault: an empty folder it downloads into (on Android a new vault of its own).
 * Never into notes that are already here, so a download cannot mix with them.
 */
export async function downloadVault(
  vaults: Vaults,
  remote: ScopeInfo,
): Promise<AddResult> {
  try {
    if (IS_ANDROID) {
      // Two vaults can have the same name on the server, and this device may have one of that name: the new vault gets a number
      const result = await vaults.create(
        uniqueName(remote.name, vaults.vaults),
        (path) => expectDownload(path, remote.id),
      );
      if (result === "created") return done;
      if (result === "taken")
        return refused(`Another vault is already called "${remote.name}".`);
      return result === "unsaved"
        ? cancelled
        : refused("The vault could not be made.");
    }
    const chosen = await pickVaultPath();
    if (!chosen) return cancelled;
    if ((await readDir(chosen)).length > 0)
      return refused(
        "Choose an empty folder: a synced vault is downloaded into a new one, so it never mixes with notes already there.",
      );
    const problem = overlap(vaults, chosen);
    if (problem) return refused(problem);
    expectDownload(chosen, remote.id);
    await vaults.add(chosen);
    return done;
  } catch (err) {
    console.error("[vaultAdd]", err);
    return refused("That vault could not be added.");
  }
}
