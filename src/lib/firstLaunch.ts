import { readPref, writePref } from "./prefs";

const KEY = "graphene.signInOffered";

/**
 * The first launch offers sign-in once: when the saved list of vaults was empty at start (a new install, not an update), a vault is
 * open now, it was not offered before and nobody is signed in.
 */
export const shouldOfferSignIn = (s: {
  firstRun: boolean;
  vaultOpen: boolean;
  offered: boolean;
  signedIn: boolean;
}): boolean => s.firstRun && s.vaultOpen && !s.offered && !s.signedIn;

export const signInOffered = (): boolean => readPref(KEY) !== null;

/** Whatever the answer, it is not asked again. */
export const markSignInOffered = (): void => writePref(KEY, "1");
