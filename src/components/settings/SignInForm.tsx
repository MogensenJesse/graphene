import { type FormEvent, useEffect, useRef, useState } from "react";
import { requestCode, signIn } from "../../lib/sync/account";
import type { Tier } from "../../lib/sync/neonApi";
import { accountProblem } from "../../lib/sync/syncMessages";
import Button from "../ui/Button";

// Signs in with a code mailed to an email address, or makes the account the first time (no password). Shared by Settings > Account
// and the dialog of the first launch.
function SignInForm({ onSignedIn }: { onSignedIn: (tier: Tier) => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeField = useRef<HTMLInputElement>(null);

  // The code is what comes next: after the mail was asked for, and after a wrong one (a disabled field cannot take the focus)
  useEffect(() => {
    if (sent && !busy) codeField.current?.focus();
  }, [sent, busy]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (err) {
      setError(accountProblem(err));
    } finally {
      setBusy(false);
    }
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await requestCode(email);
      setSent(true);
      setAgain(false);
      setCode("");
    });
  };

  const sendAgain = () =>
    void run(async () => {
      await requestCode(email);
      setAgain(true);
      setCode("");
    });

  const verify = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      onSignedIn(await signIn(email, code));
      setSent(false);
    });
  };

  return (
    <>
      {sent && (
        <p className="settings__text" role="status">
          {again
            ? `A new code is on its way to ${email.trim()}.`
            : `A code is on its way to ${email.trim()}.`}
        </p>
      )}
      <form
        className="settings__row settings__row--wrap"
        onSubmit={sent ? verify : send}
      >
        {!sent ? (
          <input
            className="settings__input"
            type="email"
            autoComplete="email"
            placeholder="Email address"
            aria-label="Email address"
            value={email}
            disabled={busy}
            onChange={(e) => setEmail(e.target.value)}
          />
        ) : (
          <input
            className="settings__input"
            ref={codeField}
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
          <Button variant="link" disabled={busy} onClick={sendAgain}>
            Send again
          </Button>
        )}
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

export default SignInForm;
