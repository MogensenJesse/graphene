import { readPref, writePref } from "./prefs";

const KEY = "graphene.signInOffered";

/**
 * The first launch starts with the sign-in, before any vault is made or chosen: an account can bring its own vaults, and the empty
 * one a new install would get first would be in the way. It is the welcome when the saved list of vaults was empty at start (a new
 * install, not an update), no vault is open yet and it was not offered before.
 */
export const shouldWelcome = (s: {
  firstRun: boolean;
  vaultOpen: boolean;
  offered: boolean;
}): boolean => s.firstRun && !s.vaultOpen && !s.offered;

export const signInOffered = (): boolean => readPref(KEY) !== null;

/** Whatever the answer, it is not asked again. */
export const markSignInOffered = (): void => writePref(KEY, "1");
