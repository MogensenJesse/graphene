// src-tauri/src/session_store.rs
// The sync session (a cookie that is valid for 7 days) in the operating system's credential store instead of the page's localStorage:
// Windows Credential Manager, and on Android an encrypted SharedPreferences file whose key lives in the Android Keystore. One entry holds
// the whole session as text; the page decides what it contains. Other platforms have no store: the commands then answer an error and the
// page keeps its own copy.
use keyring_core::{Entry, Error};

// The unit test runs against the real store, so it uses a name no real session has
#[cfg(not(test))]
const SERVICE: &str = "com.graphene.app";
#[cfg(test)]
const SERVICE: &str = "com.graphene.app.test";
const USER: &str = "sync-session";

/// Registers the platform's store. Called once at start; without it every command answers an error.
pub fn init() -> Result<(), String> {
    #[cfg(windows)]
    keyring_core::set_default_store(
        windows_native_keyring_store::Store::new().map_err(|e| e.to_string())?,
    );
    #[cfg(target_os = "android")]
    keyring_core::set_default_store(
        android_native_keyring_store::Store::new().map_err(|e| e.to_string())?,
    );
    #[cfg(not(any(windows, target_os = "android")))]
    return Err("no credential store on this platform".into());
    #[cfg(any(windows, target_os = "android"))]
    Ok(())
}

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, USER).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn session_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn session_set(value: String) -> Result<(), String> {
    entry()?.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn session_clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn keeps_replaces_and_clears_a_session_in_the_windows_store() {
        init().expect("the Windows store registers");
        session_clear().unwrap();
        assert_eq!(session_get().unwrap(), None);

        // About what a real session is: a cookie, an id and an address
        let session = format!(
            r#"{{"cookie":"__Secure-neon-auth.session_token={}","userId":"71b76eaf-f887-4443-9029-078be18939e6","email":"a@b.test"}}"#,
            "x".repeat(400)
        );
        session_set(session.clone()).unwrap();
        assert_eq!(session_get().unwrap(), Some(session));

        session_set("second".into()).unwrap();
        assert_eq!(session_get().unwrap(), Some("second".into()));

        session_clear().unwrap();
        assert_eq!(session_get().unwrap(), None);
        session_clear().unwrap(); // clearing nothing is fine
    }
}
