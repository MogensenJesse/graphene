// Signing in with an email code against Neon Auth (managed Better Auth), done here and not in the page. The session cookie is the
// long-lived credential (7 days, renewed as it is used): it goes from the server into the credential store (session_store.rs) and never
// reaches the page. The page asks for what it needs: who is signed in, the token the Data API wants (a JWT, 15 minutes, bought from
// /token with the cookie), the device list, and sign out. The calls run on `reqwest` (the one tauri-plugin-http uses, same TLS), with an
// Origin the server accepts (it refuses a request with none), so there is no CORS.
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::async_runtime::Mutex as AsyncMutex;
use tauri::State;
use tauri_plugin_http::reqwest::{header, Client, ClientBuilder, Response};

use crate::session_store::{CredentialStore, Keeper};

const AUTH_URL: &str =
    "https://ep-spring-fog-bgyq4f3j.neonauth.c-9.eu-central-1.aws.neon.tech/neondb/auth";
const COOKIE_NAME: &str = "__Secure-neon-auth.session_token";
// Better Auth refuses a request that has no Origin (it treats it as a script on someone else's page). This is the origin of the app's own
// page, which the project lists as trusted (server/README.md).
const ORIGIN: &str = "http://tauri.localhost";
// Two minutes: a push is at most 3 MB and an image 8 MB, which a slow mobile connection still moves in that time (this is auth only,
// but a weak signal or a captive Wi-Fi must not leave a call hanging for ever)
const CALL_TIMEOUT: Duration = Duration::from_secs(120);
// What this device is called in the list of devices the account is signed in on (Settings, Account): the user agent goes in the session
const OS_NAME: &str = if cfg!(target_os = "android") {
    "Android"
} else if cfg!(target_os = "ios") {
    "iOS"
} else if cfg!(target_os = "macos") {
    "macOS"
} else if cfg!(target_os = "linux") {
    "Linux"
} else {
    "Windows"
};

/// What is kept: the session cookie (`name=value`) and who it is for. The text is JSON of this shape, as earlier builds wrote it.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    cookie: String,
    user_id: String,
    email: String,
}

/// What the page may know: who is signed in. Never the cookie.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Who {
    pub user_id: String,
    pub email: String,
}

/// A device this account is signed in on, as the server lists it (its sessions; the secret token is left out).
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub name: String,
    /// The server's own text for when it signed in (the page reads the date).
    pub created_at: Option<String>,
    /// The session this device is using.
    pub current: bool,
}

/// What a failed call tells the page. `Auth` has a sentence the person can read (and the server's status, 0 when it was not an answer);
/// `Expired` means the session is not valid any more (it is already cleared here): sign in again; `NotFresh` means the session is valid
/// but too old for what was asked (Better Auth wants a sign-in less than a day old for the device calls): it is kept, and a new sign-in
/// makes the call work; `Network` is a call that did not get an answer.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AuthError {
    Auth { message: String, status: u16 },
    Expired,
    NotFresh,
    Network { message: String },
}

impl AuthError {
    fn auth(message: impl Into<String>, status: u16) -> Self {
        Self::Auth {
            message: message.into(),
            status,
        }
    }

    fn network(err: impl ToString) -> Self {
        Self::Network {
            message: err.to_string(),
        }
    }
}

struct Held {
    /// The store has answered once (or a session was set): `session` is what it holds.
    loaded: bool,
    session: Option<Session>,
}

pub struct Auth {
    base: String,
    http: Result<Client, String>,
    keeper: Box<dyn Keeper>,
    state: Mutex<Held>,
    /// One token exchange at a time, so the next one goes out with the cookie the last one renewed.
    gate: AsyncMutex<()>,
}

fn client_builder() -> ClientBuilder {
    Client::builder()
        .timeout(CALL_TIMEOUT)
        .user_agent(format!("Graphene ({OS_NAME})"))
}

impl Default for Auth {
    fn default() -> Self {
        Self::from_parts(
            AUTH_URL.into(),
            Box::new(CredentialStore),
            client_builder().build().map_err(|e| e.to_string()),
        )
    }
}

impl Auth {
    fn from_parts(base: String, keeper: Box<dyn Keeper>, http: Result<Client, String>) -> Self {
        Self {
            base,
            http,
            keeper,
            state: Mutex::new(Held {
                loaded: false,
                session: None,
            }),
            gate: AsyncMutex::new(()),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Held> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The session, read from the store the first time. A store that cannot be read is no session (and is tried again next time).
    fn current(&self) -> Option<Session> {
        let mut state = self.lock();
        if !state.loaded {
            match self.keeper.load() {
                Ok(text) => {
                    state.session = text.and_then(|t| serde_json::from_str(&t).ok());
                    state.loaded = true;
                }
                Err(err) => eprintln!("could not read the saved session: {err}"),
            }
        }
        state.session.clone()
    }

    /// Replaces the session here and in the store. With `sent` it only does so while the session still has that cookie: a late answer to
    /// a call made with an old cookie must not undo a newer sign-in or sign-out. A store that cannot be written leaves the session in
    /// memory only: this run stays signed in and the next start asks again.
    fn replace(&self, sent: Option<&str>, next: Option<Session>) {
        let mut state = self.lock();
        if let Some(sent) = sent {
            if state.session.as_ref().map(|s| s.cookie.as_str()) != Some(sent) {
                return;
            }
        }
        let saved = match &next {
            Some(s) => serde_json::to_string(s)
                .map_err(|e| e.to_string())
                .and_then(|text| self.keeper.save(&text)),
            None => self.keeper.clear(),
        };
        if let Err(err) = saved {
            eprintln!("could not save the session: {err}");
        }
        state.session = next;
        state.loaded = true;
    }

    fn client(&self) -> Result<&Client, AuthError> {
        self.http.as_ref().map_err(AuthError::network)
    }

    async fn get(&self, path: &str, cookie: &str) -> Result<Response, AuthError> {
        self.client()?
            .get(format!("{}{path}", self.base))
            .header(header::ORIGIN, ORIGIN)
            .header(header::COOKIE, cookie)
            .send()
            .await
            .map_err(AuthError::network)
    }

    async fn post(
        &self,
        path: &str,
        body: Value,
        cookie: Option<&str>,
    ) -> Result<Response, AuthError> {
        let mut req = self
            .client()?
            .post(format!("{}{path}", self.base))
            .header(header::ORIGIN, ORIGIN)
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.to_string());
        if let Some(cookie) = cookie {
            req = req.header(header::COOKIE, cookie);
        }
        req.send().await.map_err(AuthError::network)
    }

    /// Mails a six-digit code to `email` (a new address makes an account when the code is used).
    pub async fn send_code(&self, email: &str) -> Result<(), AuthError> {
        let body = json!({ "email": email.trim(), "type": "sign-in" });
        let res = self
            .post("/email-otp/send-verification-otp", body, None)
            .await?;
        if !res.status().is_success() {
            return Err(fail(res, "Could not send the code").await);
        }
        Ok(())
    }

    /// Signs in with the code from the mail and keeps the session. The user agent names this device for the Account panel's device list.
    pub async fn sign_in(&self, email: &str, code: &str) -> Result<Who, AuthError> {
        let email = email.trim();
        let body = json!({ "email": email, "otp": code.trim() });
        let res = self.post("/sign-in/email-otp", body, None).await?;
        let status = res.status();
        if !status.is_success() {
            if status == 400 || status == 401 {
                return Err(AuthError::auth(
                    "That code is wrong or has expired.",
                    status.as_u16(),
                ));
            }
            return Err(fail(res, "Could not sign in").await);
        }
        let cookie = cookie_from(&res);
        let bytes = res.bytes().await.map_err(AuthError::network)?;
        let user = serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.get("user").cloned());
        let id = user
            .as_ref()
            .and_then(|u| u.get("id")?.as_str())
            .filter(|id| !id.is_empty());
        let (Some(cookie), Some(id)) = (cookie, id) else {
            return Err(AuthError::auth(
                "The sign-in did not come back with a session.",
                0,
            ));
        };
        let who = Who {
            user_id: id.to_string(),
            email: user
                .as_ref()
                .and_then(|u| u.get("email")?.as_str())
                .unwrap_or(email)
                .to_string(),
        };
        self.replace(
            None,
            Some(Session {
                cookie,
                user_id: who.user_id.clone(),
                email: who.email.clone(),
            }),
        );
        Ok(who)
    }

    /// Who is signed in on this device, or nobody.
    pub fn session(&self) -> Option<Who> {
        self.current().map(|s| Who {
            user_id: s.user_id,
            email: s.email,
        })
    }

    /// A JWT the Data API accepts. A cookie the server renewed is kept; one it does not accept ends the session.
    pub async fn token(&self) -> Result<String, AuthError> {
        let _one_at_a_time = self.gate.lock().await;
        let session = self.current().ok_or(AuthError::Expired)?;
        let res = self.get("/token", &session.cookie).await?;
        if res.status() == 401 {
            self.replace(Some(&session.cookie), None);
            return Err(AuthError::Expired);
        }
        if !res.status().is_success() {
            return Err(fail(res, "Could not reach the sync service").await);
        }
        if let Some(renewed) = cookie_from(&res).filter(|c| *c != session.cookie) {
            let next = Session {
                cookie: renewed,
                ..session.clone()
            };
            self.replace(Some(&session.cookie), Some(next));
        }
        let bytes = res.bytes().await.map_err(AuthError::network)?;
        serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.get("token")?.as_str().map(String::from))
            .filter(|t| !t.is_empty())
            .ok_or_else(|| AuthError::auth("The sync service gave no token.", 0))
    }

    /// The devices signed in to this account, as the server lists them. A session the server does not accept is cleared here.
    pub async fn devices(&self) -> Result<Vec<Device>, AuthError> {
        let session = self.current().ok_or(AuthError::Expired)?;
        let res = self.get("/list-sessions", &session.cookie).await?;
        if res.status() == 401 {
            self.replace(Some(&session.cookie), None);
            return Err(AuthError::Expired);
        }
        if !res.status().is_success() {
            return Err(fail(res, "Could not list your devices").await);
        }
        let bytes = res.bytes().await.map_err(AuthError::network)?;
        let mine = token_of(&session.cookie);
        let rows = serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null);
        Ok(rows
            .as_array()
            .map(|rows| {
                rows.iter()
                    .map(|r| Device {
                        name: device_name(r.get("userAgent").and_then(Value::as_str)),
                        created_at: r.get("createdAt").and_then(Value::as_str).map(String::from),
                        current: r.get("token").and_then(Value::as_str) == Some(mine),
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Ends every session of this account but this one. The other devices are refused at their next token, so they stop syncing within
    /// the 15 minutes their last token has left.
    pub async fn sign_out_others(&self) -> Result<(), AuthError> {
        let session = self.current().ok_or(AuthError::Expired)?;
        let res = self
            .post("/revoke-other-sessions", json!({}), Some(&session.cookie))
            .await?;
        if res.status() == 401 {
            self.replace(Some(&session.cookie), None);
            return Err(AuthError::Expired);
        }
        if !res.status().is_success() {
            return Err(fail(res, "Could not sign out the other devices").await);
        }
        Ok(())
    }

    /// Drops the session here, then tells the server. Signing out must work offline: the session is gone from this device either way.
    pub async fn sign_out(&self) {
        let Some(session) = self.current() else {
            return;
        };
        self.replace(None, None);
        let _ = self
            .post("/sign-out", json!({}), Some(&session.cookie))
            .await;
    }
}

/// The sentence for a refused call: the server's own `message` when it gave one, and a plain one for too many tries.
async fn fail(res: Response, doing: &str) -> AuthError {
    let status = res.status().as_u16();
    if status == 429 {
        return AuthError::auth("Too many tries. Wait a minute and try again.", 429);
    }
    let body = res
        .bytes()
        .await
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .unwrap_or(Value::Null);
    let text = |key: &str| body.get(key).and_then(Value::as_str).unwrap_or_default();
    let message = text("message");
    if status == 403
        && (text("code") == "SESSION_NOT_FRESH"
            || message.eq_ignore_ascii_case("Session is not fresh"))
    {
        return AuthError::NotFresh;
    }
    AuthError::auth(
        if message.is_empty() {
            format!("{doing} (error {status})")
        } else {
            format!("{doing}: {message}")
        },
        status,
    )
}

/// The session cookie a `Set-Cookie` line sets, as `name=value`, however several are joined in it.
fn cookie_in(line: &str) -> Option<String> {
    let needle = format!("{COOKIE_NAME}=");
    let value = &line[line.find(&needle)? + needle.len()..];
    let end = value
        .find(|c: char| c == ';' || c == ',' || c.is_whitespace())
        .unwrap_or(value.len());
    (end > 0).then(|| format!("{needle}{}", &value[..end]))
}

fn cookie_from(res: &Response) -> Option<String> {
    res.headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .filter_map(|line| line.to_str().ok())
        .find_map(cookie_in)
}

/// The session token inside the cookie (`name=token.signature`).
fn token_of(cookie: &str) -> &str {
    cookie
        .strip_prefix(COOKIE_NAME)
        .and_then(|rest| rest.strip_prefix('='))
        .and_then(|value| value.split('.').next())
        .unwrap_or("")
}

/// The name a sign-in gave a device (`Graphene (Windows)`), or a plain one for a sign-in from before names.
fn device_name(user_agent: Option<&str>) -> String {
    user_agent
        .and_then(|ua| ua.strip_prefix("Graphene (")?.strip_suffix(')'))
        .filter(|name| !name.is_empty())
        .unwrap_or("Another device")
        .to_string()
}

#[tauri::command]
pub async fn auth_send_code(auth: State<'_, Auth>, email: String) -> Result<(), AuthError> {
    auth.send_code(&email).await
}

#[tauri::command]
pub async fn auth_sign_in(
    auth: State<'_, Auth>,
    email: String,
    code: String,
) -> Result<Who, AuthError> {
    auth.sign_in(&email, &code).await
}

#[tauri::command]
pub async fn auth_session(auth: State<'_, Auth>) -> Result<Option<Who>, AuthError> {
    Ok(auth.session())
}

#[tauri::command]
pub async fn auth_token(auth: State<'_, Auth>) -> Result<String, AuthError> {
    auth.token().await
}

#[tauri::command]
pub async fn auth_devices(auth: State<'_, Auth>) -> Result<Vec<Device>, AuthError> {
    auth.devices().await
}

#[tauri::command]
pub async fn auth_sign_out_others(auth: State<'_, Auth>) -> Result<(), AuthError> {
    auth.sign_out_others().await
}

#[tauri::command]
pub async fn auth_sign_out(auth: State<'_, Auth>) -> Result<(), AuthError> {
    auth.sign_out().await;
    Ok(())
}

// The calls run against a small server on a free port of this machine that answers from a script, so nothing here reaches Neon.
#[cfg(test)]
#[path = "auth_tests.rs"]
mod tests;
