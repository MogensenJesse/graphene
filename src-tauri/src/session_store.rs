// The sync session (a cookie that is valid for 7 days) in the operating system's credential store instead of the page's localStorage:
// Windows Credential Manager, on Android an encrypted SharedPreferences file whose key lives in the Android Keystore, and on macOS and iOS
// the Keychain (the user's login keychain on a Mac, the app's own protected store on an iPhone). One entry holds the whole session as text
// (JSON, see auth.rs). Only Rust reads it: the page never gets the text, so there is no command here. Other platforms have no store, and
// neither does a store that fails to register: `auth::Auth` then keeps the session in memory for the run.
use keyring_core::{Entry, Error};

// The unit test runs against the real store, so it uses a name no real session has
#[cfg(not(test))]
const SERVICE: &str = "com.graphene.app";
#[cfg(test)]
const SERVICE: &str = "com.graphene.app.test";
const USER: &str = "sync-session";

/// Where `auth::Auth` keeps the session between runs.
pub trait Keeper: Send + Sync {
    fn load(&self) -> Result<Option<String>, String>;
    fn save(&self, text: &str) -> Result<(), String>;
    /// Clearing nothing is fine.
    fn clear(&self) -> Result<(), String>;
}

/// The operating system's credential store.
pub struct CredentialStore;

/// Registers the platform's store. Called once at start; without it every call answers an error.
pub fn init() -> Result<(), String> {
    #[cfg(windows)]
    keyring_core::set_default_store(
        windows_native_keyring_store::Store::new().map_err(|e| e.to_string())?,
    );
    #[cfg(target_os = "android")]
    keyring_core::set_default_store(
        android_native_keyring_store::Store::new().map_err(|e| e.to_string())?,
    );
    #[cfg(target_os = "macos")]
    keyring_core::set_default_store(
        apple_native_keyring_store::keychain::Store::new().map_err(|e| e.to_string())?,
    );
    #[cfg(target_os = "ios")]
    keyring_core::set_default_store(
        apple_native_keyring_store::protected::Store::new().map_err(|e| e.to_string())?,
    );
    #[cfg(not(any(windows, target_os = "android", target_os = "macos", target_os = "ios")))]
    return Err("no credential store on this platform".into());
    #[cfg(any(windows, target_os = "android", target_os = "macos", target_os = "ios"))]
    Ok(())
}

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, USER).map_err(|e| e.to_string())
}

impl Keeper for CredentialStore {
    fn load(&self) -> Result<Option<String>, String> {
        match entry()?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn save(&self, text: &str) -> Result<(), String> {
        entry()?.set_password(text).map_err(|e| e.to_string())
    }

    fn clear(&self) -> Result<(), String> {
        match entry()?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

// Windows and macOS (the login keychain of whoever runs the tests); an iPhone has no test runner here, and Android's store needs a device
#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    use super::*;

    #[test]
    fn keeps_replaces_and_clears_a_session_in_the_os_store() {
        init().expect("the OS store registers");
        let store = CredentialStore;
        store.clear().unwrap();
        assert_eq!(store.load().unwrap(), None);

        // About what a real session is: a cookie, an id and an address
        let session = format!(
            r#"{{"cookie":"__Secure-neon-auth.session_token={}","userId":"71b76eaf-f887-4443-9029-078be18939e6","email":"a@b.test"}}"#,
            "x".repeat(400)
        );
        store.save(&session).unwrap();
        assert_eq!(store.load().unwrap(), Some(session));

        store.save("second").unwrap();
        assert_eq!(store.load().unwrap(), Some("second".into()));

        store.clear().unwrap();
        assert_eq!(store.load().unwrap(), None);
        store.clear().unwrap(); // clearing nothing is fine
    }
}
