import { useCallback, useEffect, useState } from "react";
import {
  markSignInOffered,
  shouldOfferSignIn,
  signInOffered,
} from "../lib/firstLaunch";
import { getSession } from "../lib/sync/account";

/** Whether the sign-in dialog of the first launch is open, and how to close it (see `shouldOfferSignIn`). */
export function useFirstSignIn(firstRun: boolean, vaultOpen: boolean) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const offer = shouldOfferSignIn({
      firstRun,
      vaultOpen,
      offered: signInOffered(),
      signedIn: getSession() !== null,
    });
    if (!offer) return;
    markSignInOffered();
    setOpen(true);
  }, [firstRun, vaultOpen]);

  const close = useCallback(() => setOpen(false), []);
  return { open, close };
}
