// What the Add vault dialog does for each way of getting a vault: make a new one, open a folder, bring one from the account.
import { exists, mkdir, remove } from "@tauri-apps/plugin-fs";
import type { AddOptions, Vaults } from "../../hooks/useVaults";
import { joinPath } from "../../lib/paths";
import { IS_MOBILE } from "../../lib/platform";
import { readPref, writePref } from "../../lib/prefs";
import type { ScopeInfo } from "../../lib/sync/neonApi";
import {
  expectDownload,
  stopSyncing,
  syncVaultNow,
} from "../../lib/sync/service";
import { pickVaultPath } from "../../lib/vault/vault";
import {
  checkNewVault,
  folderNameFor,
  uniqueName,
  type VaultEntry,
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

/** Adds the folder just made at `target`. Held back by unsaved changes, the folder goes again: the next try finds its place free. */
async function addMade(vaults: Vaults, target: string, options: AddOptions) {
  const result = await vaults.add(target, options);
  if (result === "unsaved") {
    await stopSyncing(target); // nothing is to be downloaded there any more
    await remove(target);
  }
  return result;
}

/**
 * A new, empty vault. On a computer it is a new folder called `name` inside `location`; on Android a folder of the app's own, and
 * `location` is not used. The name has been checked (`newVaultNameProblem`). `syncOff`: the person keeps it on this device only.
 */
export async function createVault(
  vaults: Vaults,
  name: string,
  location: string | null,
  syncOff = false,
): Promise<AddResult> {
  const clean = name.trim();
  try {
    if (IS_MOBILE) {
      const result = await vaults.create(clean, undefined, { syncOff });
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
    const refusedAt = await addMade(vaults, target, { syncOff });
    if (refusedAt === "unsaved") return cancelled;
    return refusedAt ? refused(vaultProblemText(refusedAt)) : done;
  } catch (err) {
    console.error("[vaultAdd]", err);
    return refused("The vault could not be made.");
  }
}

/** A folder that already has notes in it, as a vault. */
export async function openFolder(
  vaults: Vaults,
  syncOff = false,
): Promise<AddResult> {
  try {
    const chosen = await pickVaultPath("Choose a folder with notes");
    if (!chosen) return cancelled;
    const problem = await vaults.add(chosen, { syncOff });
    if (problem === "unsaved") return cancelled;
    return problem ? refused(vaultProblemText(problem)) : done;
  } catch (err) {
    console.error("[vaultAdd]", err);
    return refused("That folder could not be added.");
  }
}

// Where the vaults of the account go on a computer: one folder, asked for once in a run of the app. After a restart it is asked for again
// (the dialog opens there): Rust reads a new vault only in a folder that was chosen since the start, or that was on the list then
const VAULTS_FOLDER_KEY = "graphene.vaultsFolder";
let chosenFolder: string | null = null;

/** A folder for a vault of the account inside `parent`: its name, or "name 2", "name 3"... when something is there already. */
async function newFolderIn(parent: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const target = joinPath(parent, n === 1 ? name : `${name} ${n}`);
    if (!(await exists(target))) return target;
  }
}

/**
 * Brings the vaults `remotes` of the account (one, or all of them) to this device as new vaults (a computer: one folder chosen once, each vault in a new
 * folder of its name inside it; a phone: each a new vault in the app's storage). Never into notes that are already there. Only the first
 * one opens; each starts downloading at once, open or not. `added` when at least one came; the ones that did not stay on the account list.
 */
export async function downloadAll(
  vaults: Vaults,
  remotes: ScopeInfo[],
): Promise<AddResult> {
  if (remotes.length === 0) return cancelled;
  try {
    let parent = "";
    if (!IS_MOBILE) {
      if (chosenFolder && (await exists(chosenFolder).catch(() => false)))
        parent = chosenFolder;
      else {
        const chosen = await pickVaultPath(
          "Choose where your vaults go",
          readPref(VAULTS_FOLDER_KEY) ?? undefined,
        );
        if (!chosen) return cancelled;
        chosenFolder = chosen;
        writePref(VAULTS_FOLDER_KEY, chosen);
        parent = chosen;
      }
    }
    const names: VaultEntry[] = [...vaults.vaults];
    const problems: string[] = [];
    let added = 0;
    for (const remote of remotes) {
      const open = added === 0;
      const made = { path: null as string | null };
      if (IS_MOBILE) {
        const name = uniqueName(remote.name, names);
        const result = await vaults.create(
          name,
          (path) => {
            made.path = path;
            expectDownload(path, remote.id);
          },
          { open },
        );
        if (result === "unsaved") break; // a note could not be saved: the toast says so
        if (result !== "created") {
          problems.push("The vault could not be made.");
          continue;
        }
        names.push({ path: "", name, assistantAccess: true });
      } else {
        const target = await newFolderIn(parent, folderNameFor(remote.name));
        const problem = overlap(vaults, target);
        if (problem) {
          problems.push(problem);
          continue;
        }
        await mkdir(target);
        expectDownload(target, remote.id);
        const refusedAt = await addMade(vaults, target, { open });
        if (refusedAt === "unsaved") break;
        if (refusedAt) {
          problems.push(vaultProblemText(refusedAt));
          continue;
        }
        made.path = target;
      }
      added++;
      if (made.path) void syncVaultNow(made.path);
    }
    if (added > 0) return done;
    return problems.length > 0 ? refused(problems[0]) : cancelled;
  } catch (err) {
    console.error("[vaultAdd]", err);
    return refused(
      remotes.length === 1
        ? "That vault could not be added."
        : "The vaults could not be added.",
    );
  }
}
