import {
  type FormEvent,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { useClipboard } from "../../hooks/useClipboard";
import {
  accountInfo,
  devices,
  getSession,
  leave,
  leaveOthers,
  requestCode,
  signIn,
  subscribeSession,
} from "../../lib/sync/account";
import { buildDiagnostics } from "../../lib/sync/diagnostics";
import { ApiError, type Tier } from "../../lib/sync/neonApi";
import {
  AuthError,
  type Device,
  SessionNotFresh,
} from "../../lib/sync/neonAuth";
import { deleteAccount } from "../../lib/sync/service";
import { explain } from "../../lib/sync/syncMessages";
import Button from "../ui/Button";
import ConfirmBar from "../ui/ConfirmBar";
import SharedWithYou from "./SharedWithYou";

const sentence = (err: unknown) =>
  err instanceof AuthError
    ? err.message
    : err instanceof ApiError
      ? explain(err)
      : "Could not reach the sync service. Check your connection and try again.";

const megabytes = (bytes: number) =>
  `${(bytes / 1_048_576).toLocaleString(undefined, { maximumFractionDigits: bytes < 10_485_760 ? 1 : 0 })} MB`;

// The account that syncing needs: a code mailed to an email address signs in, or makes the account the first time (no password).
// What is synced is chosen per vault, in the Vaults section. `vaultPaths` are the vaults of this device, which stop syncing when the
// account is deleted.
function AccountPanel({
  vaultPaths,
  activeVault,
}: {
  vaultPaths: string[];
  /** The open vault: an invitation that is accepted here goes into it. */
  activeVault: string | null;
}) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const { copy, copied } = useClipboard();
  const [tier, setTier] = useState<Tier | null>(null);
  const [storage, setStorage] = useState<{
    used: number;
    quota: number;
  } | null>(null);
  const [deviceList, setDeviceList] = useState<Device[]>([]);
  // The sentence when the server will not list the devices because this sign-in is more than a day old
  const [devicesRefused, setDevicesRefused] = useState<string | null>(null);
  const [othersOut, setOthersOut] = useState(false);

  // The plan and the devices live on the server and are changed there: look when the section opens
  const userId = session?.userId;
  useEffect(() => {
    setTier(null);
    setStorage(null);
    setDeviceList([]);
    setDevicesRefused(null);
    setOthersOut(false);
    if (!userId) return;
    let cancelled = false;
    accountInfo().then(
      (info) => {
        if (cancelled) return;
        setTier(info.tier);
        setStorage({ used: info.usedBytes, quota: info.quotaBytes });
      },
      () => {}, // the sync's own status says what is wrong
    );
    devices().then(
      (list) => {
        if (!cancelled) setDeviceList(list);
      },
      (err) => {
        // anything else (offline...): the list is only a convenience
        if (!cancelled && err instanceof SessionNotFresh)
          setDevicesRefused(err.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (err) {
      setError(sentence(err));
    } finally {
      setBusy(false);
    }
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await requestCode(email);
      setSent(true);
      setCode("");
    });
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setTier(await signIn(email, code));
      setSent(false);
      setDeleted(false);
    });
  };

  if (session)
    return (
      <>
        <div className="settings__group">
          <section className="settings__field">
            <h3 className="settings__label">Signed in</h3>
            <span className="settings__value">{session.email}</span>
          </section>
          <section className="settings__field">
            <h3 className="settings__label">Storage</h3>
            <span className="settings__value">
              {storage
                ? `${megabytes(storage.used)} of ${megabytes(storage.quota)}`
                : "…"}
            </span>
          </section>
          <section className="settings__field">
            <h3 className="settings__label">Plan</h3>
            <span className="settings__value">
              {tier === null ? "…" : tier === "paid" ? "Paid" : "Free"}
            </span>
            {tier === "free" && (
              <p className="settings__muted">
                Syncing is a paid feature. You can sign in, but a vault does not
                sync until the account is on the paid plan.
              </p>
            )}
          </section>
        </div>
        {devicesRefused && <p className="settings__muted">{devicesRefused}</p>}
        {deviceList.length > 0 && (
          <>
            <p className="settings__text">Signed in on</p>
            <div className="settings__group">
              {deviceList.map((d, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the server gives devices no id, and the list is only read
                <section className="settings__field" key={i}>
                  <h3 className="settings__label">
                    {d.current ? `${d.name} (this device)` : d.name}
                  </h3>
                  <span className="settings__value">
                    {d.signedInAt
                      ? `since ${new Date(d.signedInAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
                      : ""}
                  </span>
                </section>
              ))}
            </div>
          </>
        )}
        <SharedWithYou vault={activeVault} />
        <p className="settings__text">
          Turn syncing on for a vault in the Vaults section. Your notes stay in
          your vault's folder as plain files; sync only copies them.
        </p>
        {deleting ? (
          <ConfirmBar
            question="Delete your account and everything it has on the server? Your notes stay in your vaults here and on your other devices, but nothing syncs any more. This cannot be undone."
            confirmLabel="Delete account"
            onConfirm={() => {
              setDeleting(false);
              void run(async () => {
                await deleteAccount(vaultPaths);
                setDeleted(true);
              });
            }}
            onCancel={() => setDeleting(false)}
          />
        ) : (
          <div className="settings__row">
            <Button disabled={busy} onClick={() => void run(leave)}>
              Sign out
            </Button>
            {deviceList.length > 1 && (
              <Button
                variant="link"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await leaveOthers();
                    setOthersOut(true);
                    setDeviceList(await devices());
                  })
                }
              >
                Sign out other devices
              </Button>
            )}
            <Button
              variant="link"
              disabled={busy}
              onClick={() =>
                void run(async () => copy(await buildDiagnostics(vaultPaths)))
              }
            >
              {copied ? "Copied" : "Copy diagnostics"}
            </Button>
            <Button
              variant="link"
              disabled={busy}
              onClick={() => {
                setError(null);
                setDeleting(true);
              }}
            >
              Delete account…
            </Button>
          </div>
        )}
        <p className="settings__muted">
          Copy diagnostics puts a few lines about syncing on this device on the
          clipboard, to paste into a message when something is missing. It has
          no notes, names or email address in it.
        </p>
        {othersOut && (
          <p className="settings__muted">
            The other devices are signed out. They stop syncing within 15
            minutes and have to sign in again.
          </p>
        )}
        {error && (
          <p className="settings__error" role="alert">
            {error}
          </p>
        )}
      </>
    );

  return (
    <>
      {deleted && (
        <p className="settings__text">
          Your account and its synced copies are deleted. The notes in your
          vaults are still there.
        </p>
      )}
      <p className="settings__text">
        Sign in to keep a vault in step across your devices. Enter your email
        address and Graphene sends a six-digit code; the first time, that makes
        your account.
      </p>
      <form
        className="settings__row settings__row--wrap"
        onSubmit={sent ? verify : send}
      >
        <input
          className="settings__input"
          type="email"
          autoComplete="email"
          placeholder="Email address"
          aria-label="Email address"
          value={email}
          disabled={busy || sent}
          onChange={(e) => setEmail(e.target.value)}
        />
        {sent && (
          <input
            className="settings__input"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="Six-digit code"
            aria-label="Code from the email"
            value={code}
            disabled={busy}
            onChange={(e) => setCode(e.target.value)}
          />
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={busy || email.trim() === "" || (sent && code.trim() === "")}
        >
          {sent ? "Sign in" : "Send code"}
        </Button>
        {sent && (
          <Button
            variant="link"
            disabled={busy}
            onClick={() => {
              setSent(false);
              setError(null);
            }}
          >
            Use another email
          </Button>
        )}
      </form>
      {error && (
        <p className="settings__error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export default AccountPanel;
