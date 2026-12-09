import SignInForm from "../settings/SignInForm";
import Button from "../ui/Button";
import Modal from "../ui/Modal";

// Offered once, on the first launch (hooks/useFirstSignIn). The account is optional, so "Not now" is as good an answer as any.
function SignInDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal label="Sign in" onClose={onClose}>
      <header className="modal__header">
        <h2 className="modal__title">Welcome to Graphene</h2>
      </header>

      <div className="modal__body sign-in-dialog__body">
        <p className="settings__text">
          Your notes are files on this device. Sign in to keep a vault in step
          across your devices and to share folders and lists with other people.
          Enter your email address and Graphene sends a six-digit code; the
          first time, that makes your account. Syncing is a paid feature, and a
          new account starts on the free plan.
        </p>
        <SignInForm onSignedIn={onClose} />
      </div>

      <footer className="modal__footer">
        <div className="modal__actions">
          <Button onClick={onClose}>Not now</Button>
        </div>
      </footer>
    </Modal>
  );
}

export default SignInDialog;
