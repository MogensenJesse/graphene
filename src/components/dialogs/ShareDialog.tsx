// "Share…" of a folder or a task list: who it is shared with (the owner adds and removes people; adding the first person is what
// shares it, removing the last ends the share), what was deleted in it and can be had back, what happened in it lately, and the way
// out for a member (leave, or keep it as a copy of one's own here). Everything the server says goes through `explain`, which has a
// sentence for each refusal.
import { useBack } from "../../hooks/useBack";
import type { ShareInfo } from "../../lib/sync/shareService";
import { type ShareTarget, shareOf } from "../sharing/ShareContext";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import ManageShare from "./share/ManageShare";

interface ShareDialogProps {
  vaultPath: string;
  target: ShareTarget;
  shares: readonly ShareInfo[];
  onClose: () => void;
}

function ShareDialog({ vaultPath, target, shares, onClose }: ShareDialogProps) {
  useBack(onClose);
  const share = shareOf(shares, target.kind, target.id);
  return (
    <Modal
      label={`Share ${target.name}`}
      onClose={onClose}
      className="share-dialog"
    >
      <header className="modal__header">
        <h2 className="modal__title">
          {share ? "Shared" : "Share"} “{target.name}”
        </h2>
      </header>
      <ManageShare
        vaultPath={vaultPath}
        target={target}
        share={share ?? null}
        shares={shares}
        onGone={onClose}
      />
      <footer className="modal__footer">
        <div className="modal__actions">
          <Button data-autofocus onClick={onClose}>
            Close
          </Button>
        </div>
      </footer>
    </Modal>
  );
}

export default ShareDialog;
