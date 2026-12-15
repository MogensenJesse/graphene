import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import {
  CLIENTS,
  type ClientId,
  extensionAddedAt,
  extensionIsOld,
  mcpExtensionPath,
  mcpScriptPath,
  rememberExtensionAdded,
} from "../../lib/mcpSetup";
import { FILE_MANAGER } from "../../lib/platform";
import Button from "../ui/Button";
import Select from "../ui/Select";
import ClientSetup from "./ClientSetup";

type Tab = "claude" | ClientId;
const TABS: { value: Tab; label: string }[] = [
  { value: "claude", label: "Claude app" },
  ...CLIENTS.map(({ id, label }) => ({ value: id, label })),
];

interface Files {
  script: string;
  extension: string;
}

interface AssistantsPanelProps {
  /** The installed Graphene version; empty until it has loaded */
  version: string;
}

// "AI assistants": how to register Graphene's MCP server (mcp/) with the Claude app and with other AI clients (ClientSetup).
// What an assistant may do with the notes is set in the assistant's own permissions, not here.
function AssistantsPanel({ version }: AssistantsPanelProps) {
  const [tab, setTab] = useState<Tab>("claude");
  const [addedAt, setAddedAt] = useState(extensionAddedAt);
  const [files, setFiles] = useState<Files | "error" | null>(null);
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    Promise.all([mcpScriptPath(), mcpExtensionPath()])
      .then(([script, extension]) => setFiles({ script, extension }))
      .catch((err) => {
        console.error(err);
        setFiles("error");
      });
  }, []);

  const ready = files && files !== "error" ? files : null;
  const client = CLIENTS.find((c) => c.id === tab);

  // Both buttons hand the person the current extension file
  const markAdded = () => {
    if (!version) return;
    rememberExtensionAdded(version);
    setAddedAt(version);
  };

  const addToClaude = () => {
    if (!ready) return;
    setOpenFailed(false);
    markAdded();
    // The Claude app is the registered handler for .mcpb files and shows its own install screen
    openPath(ready.extension).catch((err) => {
      console.error(err);
      setOpenFailed(true);
    });
  };

  return (
    <>
      <p className="settings__text">
        Let an assistant search, read and add to your notes.
      </p>

      <div className="settings__group">
        <section className="settings__field">
          <h3 className="settings__label">Assistant</h3>
          <Select
            label="Assistant"
            className="settings__select settings__control"
            value={tab}
            options={TABS}
            onChange={(next) => {
              setTab(next);
              setOpenFailed(false);
            }}
          />
        </section>
      </div>

      {files === "error" && (
        <p className="settings__error" role="alert">
          The assistant files are missing. Reinstall Graphene.
        </p>
      )}

      {tab === "claude" ? (
        <>
          {extensionIsOld(addedAt, version) && (
            <p className="settings__notice">
              Graphene was updated since you added it to Claude (v{addedAt}).
              Claude does not update it: add it again.
            </p>
          )}
          <p className="settings__text">
            Claude asks for a notes folder. Leave it empty to use the vaults you
            share in Settings, Vaults.
          </p>
          <div className="settings__row">
            <Button variant="primary" disabled={!ready} onClick={addToClaude}>
              Add to Claude
            </Button>
            <Button
              disabled={!ready}
              onClick={() => {
                if (!ready) return;
                markAdded();
                revealItemInDir(ready.extension).catch(console.error);
              }}
            >
              Show in {FILE_MANAGER}
            </Button>
          </div>
          <p className="settings__muted">
            {openFailed
              ? `Claude did not open it. Use Show in ${FILE_MANAGER}, then double-click graphene.mcpb.`
              : `Nothing opens? Use Show in ${FILE_MANAGER}, then double-click graphene.mcpb.`}
          </p>
        </>
      ) : (
        client && (
          <ClientSetup
            key={client.id}
            client={client}
            script={ready?.script ?? null}
          />
        )
      )}

      <p className="settings__muted">
        Assistants can read and change all your notes; set what they may do in
        their own permissions. ChatGPT and Claude in a browser cannot connect.
      </p>
    </>
  );
}

export default AssistantsPanel;
