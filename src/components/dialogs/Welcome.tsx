import { useEffect, useState, useSyncExternalStore } from "react";
import { useLatest } from "../../hooks/useLatest";
import type { Vaults } from "../../hooks/useVaults";
import { markSignInOffered } from "../../lib/firstLaunch";
import { IS_MOBILE } from "../../lib/platform";
import { getSession, subscribeSession } from "../../lib/sync/account";
import type { ScopeInfo } from "../../lib/sync/neonApi";
import { remoteVaults } from "../../lib/sync/service";
import { explain } from "../../lib/sync/syncMessages";
import SignInForm from "../settings/SignInForm";
import { downloadAll, downloadVault } from "../settings/vaultAdd";
import AppBand from "../ui/AppBand";
import Button from "../ui/Button";
import { HexagonIcon } from "../ui/Icon";

interface WelcomeProps {
  vaults: Vaults;
  /** The welcome is over and no vault came from the account: the app goes on to make or choose one. */
  onDone: () => void;
}

// The first screen of a new install (see `shouldWelcome`): the sign-in, so that a vault from the account can be the first one. The
// account is optional, so "Not now" is as good an answer as any.
function Welcome({ vaults, onDone }: WelcomeProps) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  // The vaults of the account; null while they are being looked up
  const [remotes, setRemotes] = useState<ScopeInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const finish = useLatest(() => {
    markSignInOffered();
    onDone();
  });

  // Signed in (now, or on an earlier install): the vaults of the account come first
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    remoteVaults().then(
      (found) => {
        if (!cancelled) setRemotes(found);
      },
      (err) => {
        if (cancelled) return;
        setRemotes([]);
        setMessage(explain(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [session]);

  // Nothing to bring (a new account, or a free one): on to the first vault
  const nothingToBring = session !== null && remotes?.length === 0 && !message;
  useEffect(() => {
    if (nothingToBring) finish.current();
  }, [nothingToBring, finish]);

  const download = async (remote: ScopeInfo) => {
    setBusy(true);
    setMessage(null);
    const result = await downloadVault(vaults, remote);
    setBusy(false);
    if (result.added) markSignInOffered();
    else setMessage(result.message);
  };

  const downloadEverything = async (all: ScopeInfo[]) => {
    setBusy(true);
    setMessage(null);
    const result = await downloadAll(vaults, all);
    setBusy(false);
    if (result.added) markSignInOffered();
    else setMessage(result.message);
  };

  return (
    <div className="vault-picker" data-tauri-drag-region>
      <div className="vault-picker__card welcome">
        <div className="vault-picker__icon" aria-hidden="true">
          <HexagonIcon size={36} />
        </div>
        <h1 className="vault-picker__title">Welcome to Graphene</h1>
        {!session ? (
          <>
            <p className="vault-picker__desc">
              Your notes are files on this device. Sign in to keep a vault in
              step across your devices and to share folders and lists with other
              people. Enter your email address and Graphene sends a six-digit
              code; the first time, that makes your account. A paid account
              keeps every vault in step by itself; a new account starts on the
              free plan.
            </p>
            <SignInForm onSignedIn={() => undefined} />
            <Button onClick={() => finish.current()}>Not now</Button>
          </>
        ) : remotes === null ? (
          <p className="vault-picker__desc">Looking for your vaults…</p>
        ) : (
          <>
            {remotes.length > 0 && (
              <>
                <p className="vault-picker__desc">
                  Bring a vault from your account, or start with a new one.
                </p>
                {remotes.length > 1 && (
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => void downloadEverything(remotes)}
                  >
                    Download all
                  </Button>
                )}
                <ul className="settings__vaults welcome__vaults">
                  {remotes.map((remote) => (
                    <li key={remote.id} className="settings__vault">
                      <div className="settings__vault-head">
                        <span className="settings__vault-name">
                          {remote.name}
                        </span>
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => void download(remote)}
                        >
                          {IS_MOBILE ? "Download" : "Download into a folder…"}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {message && (
              <p className="vault-picker__error" role="alert">
                {message}
              </p>
            )}
            <Button disabled={busy} onClick={() => finish.current()}>
              Start with a new vault
            </Button>
          </>
        )}
      </div>
      <AppBand />
    </div>
  );
}

export default Welcome;
