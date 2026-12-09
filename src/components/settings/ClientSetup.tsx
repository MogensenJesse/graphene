import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { useClipboard } from "../../hooks/useClipboard";
import {
  CLIENT_NAMES,
  type ClientStatus,
  checkConnection,
  clientStatus,
  describeCheck,
  type InstallableClient,
  installBlock,
  installClient,
} from "../../lib/mcpInstall";
import { type Client, connectSnippet, installLinks } from "../../lib/mcpSetup";
import Button from "../ui/Button";

const commandClient = (id: Client["id"]): InstallableClient | null =>
  id === "claude-code" || id === "codex" ? id : null;

interface Said {
  ok: boolean;
  lines: string[];
}

interface ClientSetupProps {
  client: Client;
  /** The server script the installer put next to the app; null until it is known */
  script: string | null;
}

// One AI client of Settings, AI assistants: a button that sets it up (its own install screen, or its own command run for you), the same
// thing to copy by hand, and a test that the server starts. Keyed by client, so each one starts clean.
function ClientSetup({ client, script }: ClientSetupProps) {
  const [status, setStatus] = useState<ClientStatus | null>(null);
  const [busy, setBusy] = useState<"install" | "check" | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [tested, setTested] = useState<Said | null>(null);
  const [linkFailed, setLinkFailed] = useState(false);
  const { copy, copied } = useClipboard();
  // two things can be copied on one tab, and only the one just copied says so
  const [lastCopy, setLastCopy] = useState("");
  const copyText = (text: string) => {
    setLastCopy(text);
    copy(text);
  };
  const copyLabel = (text: string, idle: string) =>
    copied && lastCopy === text ? "Copied" : idle;

  useEffect(() => {
    // Without a status the buttons stay usable: the Rust side looks again and says what is missing
    clientStatus().then(setStatus).catch(console.error);
  }, []);

  // Clients started from the desktop do not always have the person's PATH, so the commands name the Node that was found
  const node = status?.node?.supported ? status.node.path : "node";
  const snippet = script ? connectSnippet(client.id, script, node) : null;
  const links = script ? installLinks(client.id, script, node) : [];
  const command = commandClient(client.id);
  const blocked = command ? installBlock(status, command) : null;

  const install = (id: InstallableClient) => {
    setBusy("install");
    setSaid(null);
    installClient(id)
      .then((done) => setSaid({ ok: done.ok, lines: [done.line] }))
      .catch((err) => setSaid({ ok: false, lines: [String(err)] }))
      .finally(() => setBusy(null));
  };

  // The client's own install screen opens and asks the person to confirm; nothing here can see how that went
  const openLink = (url: string) => {
    setLinkFailed(false);
    openUrl(url).catch((err) => {
      console.error(err);
      setLinkFailed(true);
    });
  };

  const test = () => {
    setBusy("check");
    setTested(null);
    checkConnection()
      .then((report) => setTested(describeCheck(report)))
      .catch((err) => setTested({ ok: false, lines: [String(err)] }))
      .finally(() => setBusy(null));
  };

  const result = (said: Said) =>
    said.lines.map((line) => (
      <p
        key={line}
        className={said.ok ? "settings__notice" : "settings__error"}
        role={said.ok ? undefined : "alert"}
      >
        {line}
      </p>
    ));

  return (
    <>
      <p className="settings__text">{client.hint}</p>
      {snippet && (
        <div className="settings__row">
          {command && (
            <Button
              variant="primary"
              disabled={busy !== null || blocked !== null}
              onClick={() => install(command)}
            >
              {busy === "install"
                ? "Adding…"
                : `Add to ${CLIENT_NAMES[command]}`}
            </Button>
          )}
          {links.map(({ label, url }, i) => (
            <Button
              key={url}
              variant={i === 0 ? "primary" : "default"}
              onClick={() => openLink(url)}
            >
              {label}
            </Button>
          ))}
          <Button
            variant={command || links.length > 0 ? "default" : "primary"}
            onClick={() => copyText(snippet.text)}
          >
            {copyLabel(snippet.text, "Copy")}
          </Button>
        </div>
      )}
      {blocked && <p className="settings__muted">{blocked}</p>}
      {said && result(said)}
      {linkFailed && (
        <p className="settings__error" role="alert">
          {client.label} did not open the link. Copy the config instead.
        </p>
      )}
      {snippet?.file && (
        <p className="settings__muted">
          File: <code>{snippet.file}</code>
        </p>
      )}
      {snippet && <pre className="settings__code">{snippet.text}</pre>}
      {snippet?.alt && (
        <>
          <p className="settings__muted">
            Or put this in <code>{snippet.alt.file}</code>:
          </p>
          <pre className="settings__code">{snippet.alt.text}</pre>
          <div className="settings__row">
            <Button onClick={() => snippet.alt && copyText(snippet.alt.text)}>
              {copyLabel(snippet.alt.text, "Copy file entry")}
            </Button>
          </div>
        </>
      )}
      <p className="settings__muted">
        {status?.node
          ? `Node.js ${status.node.version} at ${status.node.path}${status.node.supported ? "" : " is older than 20"}`
          : "Needs Node.js 20 or newer."}
      </p>
      <div className="settings__row">
        <Button disabled={busy !== null} onClick={test}>
          {busy === "check" ? "Testing…" : "Test connection"}
        </Button>
      </div>
      {tested && result(tested)}
    </>
  );
}

export default ClientSetup;
