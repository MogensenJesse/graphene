use super::*;
use std::collections::VecDeque;
use std::future::Future;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;

struct Asked {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: String,
}

impl Asked {
    fn header(&self, name: &str) -> &str {
        self.headers
            .iter()
            .find(|(k, _)| k == name)
            .map_or("", |(_, v)| v.as_str())
    }
}

struct Reply {
    status: u16,
    cookie: Option<String>,
    body: String,
    delay_ms: u64,
}

fn says(status: u16, body: &str) -> Reply {
    Reply {
        status,
        cookie: None,
        body: body.into(),
        delay_ms: 0,
    }
}

impl Reply {
    fn cookie(mut self, value: &str) -> Self {
        self.cookie = Some(format!("{COOKIE_NAME}={value}; Path=/; HttpOnly; Secure"));
        self
    }

    fn after(mut self, ms: u64) -> Self {
        self.delay_ms = ms;
        self
    }
}

struct Server {
    script: VecDeque<Reply>,
    asked: Vec<Asked>,
}

type Log = Arc<Mutex<Server>>;

fn read_request(stream: &mut TcpStream) -> Option<Asked> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let head_end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, path) = (first.next()?.to_string(), first.next()?.to_string());
    let headers: Vec<(String, String)> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string()))
        .collect();
    let length = headers
        .iter()
        .find(|(k, _)| k == "content-length")
        .and_then(|(_, v)| v.parse::<usize>().ok())
        .unwrap_or(0);
    let mut body = buf[head_end + 4..].to_vec();
    while body.len() < length {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    Some(Asked {
        method,
        path,
        headers,
        body: String::from_utf8_lossy(&body).to_string(),
    })
}

fn answer(mut stream: TcpStream, server: &Mutex<Server>) {
    let Some(asked) = read_request(&mut stream) else {
        return;
    };
    let reply = {
        let mut server = server.lock().unwrap();
        server.asked.push(asked);
        server
            .script
            .pop_front()
            .unwrap_or_else(|| says(500, r#"{"message":"unexpected call"}"#))
    };
    std::thread::sleep(Duration::from_millis(reply.delay_ms));
    let cookie = reply
        .cookie
        .map(|c| format!("Set-Cookie: {c}\r\n"))
        .unwrap_or_default();
    let text = format!(
        "HTTP/1.1 {} Reply\r\nContent-Type: application/json\r\n{cookie}Content-Length: {}\r\nConnection: close\r\n\r\n{}",
        reply.status,
        reply.body.len(),
        reply.body
    );
    let _ = stream.write_all(text.as_bytes());
}

/// A server that answers from `script`, in order, and keeps what it was asked. Returns its address.
fn serve(script: Vec<Reply>) -> (String, Log) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server: Log = Arc::new(Mutex::new(Server {
        script: script.into(),
        asked: Vec::new(),
    }));
    let shared = server.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let shared = shared.clone();
            std::thread::spawn(move || answer(stream, &shared));
        }
    });
    (base, server)
}

/// An address nobody listens on.
fn nobody() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    format!("http://{}", listener.local_addr().unwrap())
}

/// The store, in memory. `read_back` is what a restart would find in it.
#[derive(Clone, Default)]
struct Memory {
    text: Arc<Mutex<Option<String>>>,
    cannot_write: bool,
}

impl Keeper for Memory {
    fn load(&self) -> Result<Option<String>, String> {
        Ok(self.text.lock().unwrap().clone())
    }
    fn save(&self, text: &str) -> Result<(), String> {
        if self.cannot_write {
            return Err("cannot write".into());
        }
        *self.text.lock().unwrap() = Some(text.into());
        Ok(())
    }
    fn clear(&self) -> Result<(), String> {
        *self.text.lock().unwrap() = None;
        Ok(())
    }
}

impl Memory {
    fn read_back(&self) -> Option<Value> {
        self.text
            .lock()
            .unwrap()
            .as_ref()
            .map(|t| serde_json::from_str(t).unwrap())
    }
}

/// A session as an earlier build stored it (the format that must keep working).
fn session_text(value: &str) -> String {
    format!(r#"{{"cookie":"{COOKIE_NAME}={value}","userId":"u1","email":"a@b.c"}}"#)
}

fn signed_in(value: &str) -> Memory {
    Memory {
        text: Arc::new(Mutex::new(Some(session_text(value)))),
        ..Memory::default()
    }
}

fn session_value(value: &str) -> Value {
    json!({ "cookie": format!("{COOKIE_NAME}={value}"), "userId": "u1", "email": "a@b.c" })
}

fn auth_for(base: &str, store: &Memory) -> Auth {
    // No proxy: a system proxy must not stand between the test and this machine
    Auth::from_parts(
        base.into(),
        Box::new(store.clone()),
        client_builder()
            .no_proxy()
            .build()
            .map_err(|e| e.to_string()),
    )
}

fn run<T>(job: impl Future<Output = T>) -> T {
    tauri::async_runtime::block_on(job)
}

fn asked(server: &Log) -> MutexGuard<'_, Server> {
    server.lock().unwrap()
}

#[test]
fn the_session_cookie_is_found_in_a_set_cookie_line_however_it_is_joined() {
    let value = "abc.def%2Bxyz%3D";
    assert_eq!(
        cookie_in(&format!(
            "{COOKIE_NAME}={value}; Max-Age=604800; Path=/; HttpOnly; Secure"
        )),
        Some(format!("{COOKIE_NAME}={value}"))
    );
    assert_eq!(
        cookie_in(&format!("other=1; Path=/, {COOKIE_NAME}=v9, x=2")),
        Some(format!("{COOKIE_NAME}=v9"))
    );
    assert_eq!(cookie_in("other=1; Path=/"), None);
    assert_eq!(cookie_in(&format!("{COOKIE_NAME}=; Path=/")), None);
    assert_eq!(cookie_in(""), None);
}

#[test]
fn a_failure_reaches_the_page_with_its_kind() {
    assert_eq!(
        serde_json::to_value(AuthError::auth("x", 400)).unwrap(),
        json!({ "kind": "auth", "message": "x", "status": 400 })
    );
    assert_eq!(
        serde_json::to_value(AuthError::Expired).unwrap(),
        json!({ "kind": "expired" })
    );
    assert_eq!(
        serde_json::to_value(AuthError::network("down")).unwrap(),
        json!({ "kind": "network", "message": "down" })
    );
}

#[test]
fn a_code_is_sent_to_the_email_and_a_refusal_says_what_it_says() {
    let (base, server) = serve(vec![
        says(200, r#"{"success":true}"#),
        says(429, "{}"),
        says(400, r#"{"message":"Invalid email"}"#),
        says(502, "not json"),
    ]);
    let auth = auth_for(&base, &Memory::default());
    run(async {
        auth.send_code(" a@b.c ").await.unwrap();
        assert_eq!(
            auth.send_code("a@b.c").await,
            Err(AuthError::auth(
                "Too many tries. Wait a minute and try again.",
                429
            ))
        );
        assert_eq!(
            auth.send_code("x").await,
            Err(AuthError::auth(
                "Could not send the code: Invalid email",
                400
            ))
        );
        assert_eq!(
            auth.send_code("x").await,
            Err(AuthError::auth("Could not send the code (error 502)", 502))
        );
    });
    let server = asked(&server);
    let first = &server.asked[0];
    assert_eq!(first.method, "POST");
    assert_eq!(first.path, "/email-otp/send-verification-otp");
    assert_eq!(first.header("origin"), ORIGIN);
    assert_eq!(first.header("content-type"), "application/json");
    assert_eq!(
        serde_json::from_str::<Value>(&first.body).unwrap(),
        json!({ "email": "a@b.c", "type": "sign-in" })
    );
}

#[test]
fn a_call_that_gets_no_answer_is_a_network_failure() {
    let auth = auth_for(&nobody(), &Memory::default());
    let err = run(auth.send_code("a@b.c")).unwrap_err();
    assert!(matches!(err, AuthError::Network { .. }), "{err:?}");
}

#[test]
fn signing_in_keeps_the_cookie_in_the_store_and_tells_the_page_only_who() {
    let store = Memory::default();
    let (base, server) = serve(vec![says(
        200,
        r#"{"token":"t","user":{"id":"u1","email":"a@b.c"}}"#,
    )
    .cookie("v1")]);
    let auth = auth_for(&base, &store);
    assert_eq!(auth.session(), None);
    let who = run(auth.sign_in(" a@b.c ", " 123456 ")).unwrap();
    assert_eq!(
        who,
        Who {
            user_id: "u1".into(),
            email: "a@b.c".into()
        }
    );
    // what the page is given has no cookie in it
    assert_eq!(
        serde_json::to_string(&who).unwrap(),
        r#"{"userId":"u1","email":"a@b.c"}"#
    );
    assert_eq!(auth.session(), Some(who));
    // the stored text is the format earlier builds wrote, so a session made by one of them keeps working
    assert_eq!(
        store.text.lock().unwrap().as_deref(),
        Some(session_text("v1").as_str())
    );
    let server = asked(&server);
    let call = &server.asked[0];
    assert_eq!(call.path, "/sign-in/email-otp");
    assert_eq!(call.header("origin"), ORIGIN);
    // the user agent is what names this device in the Account panel
    assert_eq!(call.header("user-agent"), format!("Graphene ({OS_NAME})"));
    assert_eq!(
        serde_json::from_str::<Value>(&call.body).unwrap(),
        json!({ "email": "a@b.c", "otp": "123456" })
    );
}

#[test]
fn a_wrong_code_is_said_plainly_and_nothing_is_kept() {
    let store = Memory::default();
    let (base, _) = serve(vec![
        says(400, r#"{"message":"Invalid OTP"}"#),
        says(401, "{}"),
        says(500, r#"{"message":"boom"}"#),
        // a 200 without a cookie, or without a user, is not a sign-in
        says(200, r#"{"user":{"id":"u1"}}"#),
        says(200, r#"{"user":{}}"#).cookie("v1"),
        says(200, "not json").cookie("v1"),
    ]);
    let auth = auth_for(&base, &store);
    run(async {
        let wrong = AuthError::auth("That code is wrong or has expired.", 400);
        assert_eq!(auth.sign_in("a@b.c", "000000").await, Err(wrong));
        assert_eq!(
            auth.sign_in("a@b.c", "000000").await,
            Err(AuthError::auth("That code is wrong or has expired.", 401))
        );
        assert_eq!(
            auth.sign_in("a@b.c", "1").await,
            Err(AuthError::auth("Could not sign in: boom", 500))
        );
        let none = AuthError::auth("The sign-in did not come back with a session.", 0);
        for _ in 0..3 {
            assert_eq!(auth.sign_in("a@b.c", "1").await, Err(none.clone()));
        }
    });
    assert_eq!(store.read_back(), None);
    assert_eq!(auth.session(), None);
}

#[test]
fn the_email_of_the_account_is_the_servers_when_it_gives_one() {
    let (base, _) = serve(vec![
        says(200, r#"{"user":{"id":"u1","email":"real@b.c"}}"#).cookie("v1"),
        says(200, r#"{"user":{"id":"u1"}}"#).cookie("v1"),
    ]);
    let auth = auth_for(&base, &Memory::default());
    assert_eq!(
        run(auth.sign_in("Typed@b.c", "1")).unwrap().email,
        "real@b.c"
    );
    assert_eq!(
        run(auth.sign_in("Typed@b.c", "1")).unwrap().email,
        "Typed@b.c"
    );
}

#[test]
fn a_session_an_earlier_build_stored_is_signed_in_after_a_start() {
    let auth = auth_for("http://unused.invalid", &signed_in("abc"));
    assert_eq!(
        auth.session(),
        Some(Who {
            user_id: "u1".into(),
            email: "a@b.c".into()
        })
    );
    // an entry that is not a session is nobody, and is not an error
    let store = Memory {
        text: Arc::new(Mutex::new(Some("second".into()))),
        ..Memory::default()
    };
    assert_eq!(auth_for("http://unused.invalid", &store).session(), None);
}

#[test]
fn a_store_that_cannot_be_written_leaves_this_run_signed_in() {
    let store = Memory {
        cannot_write: true,
        ..Memory::default()
    };
    let (base, _) = serve(vec![says(200, r#"{"user":{"id":"u1"}}"#).cookie("v1")]);
    let auth = auth_for(&base, &store);
    run(auth.sign_in("a@b.c", "1")).unwrap();
    assert!(auth.session().is_some());
    assert_eq!(store.read_back(), None);
}

#[test]
fn the_token_is_bought_with_the_cookie_and_a_renewed_cookie_is_kept() {
    let store = signed_in("v1");
    let (base, server) = serve(vec![
        says(200, r#"{"token":"jwt1"}"#).cookie("v2"),
        // the same cookie again is not a change
        says(200, r#"{"token":"jwt2"}"#).cookie("v2"),
        says(200, r#"{"token":"jwt3"}"#),
    ]);
    let auth = auth_for(&base, &store);
    run(async {
        assert_eq!(auth.token().await.unwrap(), "jwt1");
        assert_eq!(auth.token().await.unwrap(), "jwt2");
        assert_eq!(auth.token().await.unwrap(), "jwt3");
    });
    assert_eq!(store.read_back(), Some(session_value("v2")));
    let server = asked(&server);
    let sent: Vec<_> = server.asked.iter().map(|a| a.header("cookie")).collect();
    assert_eq!(
        sent,
        [
            format!("{COOKIE_NAME}=v1"),
            format!("{COOKIE_NAME}=v2"),
            format!("{COOKIE_NAME}=v2")
        ]
    );
    assert_eq!(server.asked[0].method, "GET");
    assert_eq!(server.asked[0].path, "/token");
    assert_eq!(server.asked[0].header("origin"), ORIGIN);
}

#[test]
fn a_cookie_the_server_refuses_ends_the_session() {
    let store = signed_in("v1");
    let (base, server) = serve(vec![says(401, r#"{"message":"Unauthorized"}"#)]);
    let auth = auth_for(&base, &store);
    assert_eq!(run(auth.token()), Err(AuthError::Expired));
    assert_eq!(auth.session(), None);
    assert_eq!(store.read_back(), None);
    // with no session there is nothing to ask
    assert_eq!(run(auth.token()), Err(AuthError::Expired));
    assert_eq!(asked(&server).asked.len(), 1);
}

#[test]
fn a_token_call_that_fails_otherwise_keeps_the_session() {
    let store = signed_in("v1");
    let (base, _) = serve(vec![
        says(500, r#"{"message":"boom"}"#),
        says(429, "{}"),
        says(200, "{}"),
    ]);
    let auth = auth_for(&base, &store);
    run(async {
        assert_eq!(
            auth.token().await,
            Err(AuthError::auth(
                "Could not reach the sync service: boom",
                500
            ))
        );
        assert_eq!(
            auth.token().await,
            Err(AuthError::auth(
                "Too many tries. Wait a minute and try again.",
                429
            ))
        );
        assert_eq!(
            auth.token().await,
            Err(AuthError::auth("The sync service gave no token.", 0))
        );
    });
    assert_eq!(store.read_back(), Some(session_value("v1")));
}

#[test]
fn concurrent_token_calls_go_one_at_a_time_each_with_the_newest_cookie() {
    let store = signed_in("v1");
    let (base, server) = serve(vec![
        says(200, r#"{"token":"j1"}"#).cookie("v2").after(40),
        says(200, r#"{"token":"j2"}"#).cookie("v3").after(40),
        says(200, r#"{"token":"j3"}"#).cookie("v4").after(40),
    ]);
    let auth = Arc::new(auth_for(&base, &store));
    let mut tokens = run(async {
        let calls: Vec<_> = (0..3)
            .map(|_| {
                let auth = auth.clone();
                tauri::async_runtime::spawn(async move { auth.token().await })
            })
            .collect();
        let mut tokens = Vec::new();
        for call in calls {
            tokens.push(call.await.unwrap().unwrap());
        }
        tokens
    });
    tokens.sort();
    assert_eq!(tokens, ["j1", "j2", "j3"]);
    let sent: Vec<_> = asked(&server)
        .asked
        .iter()
        .map(|a| a.header("cookie").to_string())
        .collect();
    assert_eq!(
        sent,
        [
            format!("{COOKIE_NAME}=v1"),
            format!("{COOKIE_NAME}=v2"),
            format!("{COOKIE_NAME}=v3")
        ]
    );
    assert_eq!(store.read_back(), Some(session_value("v4")));
}

#[test]
fn a_late_refusal_does_not_undo_a_newer_sign_in() {
    let store = signed_in("old");
    let (base, server) = serve(vec![
        says(401, "{}").after(300),
        says(200, r#"{"user":{"id":"u2","email":"b@c.d"}}"#).cookie("new"),
    ]);
    let auth = Arc::new(auth_for(&base, &store));
    run(async {
        let slow = {
            let auth = auth.clone();
            tauri::async_runtime::spawn(async move { auth.token().await })
        };
        // the token call is with the server (and its answer is held back) before the sign-in starts
        while asked(&server).asked.is_empty() {
            std::thread::sleep(Duration::from_millis(5));
        }
        auth.sign_in("b@c.d", "1").await.unwrap();
        assert_eq!(slow.await.unwrap(), Err(AuthError::Expired));
    });
    assert_eq!(auth.session().map(|w| w.user_id), Some("u2".into()));
    assert_eq!(
        store.read_back().unwrap()["cookie"],
        format!("{COOKIE_NAME}=new")
    );
}

#[test]
fn the_devices_are_named_by_their_user_agent_and_this_one_is_marked() {
    let store = signed_in("tok2.sig%3D");
    let (base, server) = serve(vec![
        says(
            200,
            r#"[
              {"token":"tok1","userAgent":"Graphene (Windows)","createdAt":"2026-12-01T10:00:00.000Z"},
              {"token":"tok2","userAgent":"Graphene (Android)","createdAt":"2026-12-04T10:00:00.000Z"},
              {"token":"tok3","userAgent":"tauri-plugin-http/2.9.0"}
            ]"#,
        ),
        says(200, "{}"),
        says(500, r#"{"message":"boom"}"#),
        says(401, r#"{"message":"Unauthorized"}"#),
    ]);
    let auth = auth_for(&base, &store);
    run(async {
        let list = auth.devices().await.unwrap();
        assert_eq!(
            list,
            [
                Device {
                    name: "Windows".into(),
                    created_at: Some("2026-12-01T10:00:00.000Z".into()),
                    current: false
                },
                Device {
                    name: "Android".into(),
                    created_at: Some("2026-12-04T10:00:00.000Z".into()),
                    current: true
                },
                Device {
                    name: "Another device".into(),
                    created_at: None,
                    current: false
                },
            ]
        );
        // no token, and no cookie, in what the page is given
        assert!(!serde_json::to_string(&list).unwrap().contains("tok"));
        // an answer that is not a list is no devices
        assert_eq!(auth.devices().await.unwrap(), Vec::<Device>::new());
        assert_eq!(
            auth.devices().await,
            Err(AuthError::auth("Could not list your devices: boom", 500))
        );
        assert!(auth.session().is_some());
        // a refused cookie is a sign-out
        assert_eq!(auth.devices().await, Err(AuthError::Expired));
    });
    assert_eq!(auth.session(), None);
    assert_eq!(store.read_back(), None);
    let server = asked(&server);
    assert_eq!(server.asked[0].path, "/list-sessions");
    assert_eq!(
        server.asked[0].header("cookie"),
        format!("{COOKIE_NAME}=tok2.sig%3D")
    );
}

#[test]
fn a_sign_in_too_old_for_the_device_calls_says_so_and_stays_signed_in() {
    let store = signed_in("v1");
    let (base, _) = serve(vec![
        says(
            403,
            r#"{"code":"SESSION_NOT_FRESH","message":"Session is not fresh"}"#,
        ),
        says(403, r#"{"message":"Session is not fresh"}"#),
        // another refusal with the same status is only a sentence
        says(403, r#"{"message":"Forbidden"}"#),
    ]);
    let auth = auth_for(&base, &store);
    run(async {
        assert_eq!(auth.devices().await, Err(AuthError::NotFresh));
        assert_eq!(auth.sign_out_others().await, Err(AuthError::NotFresh));
        assert_eq!(
            auth.devices().await,
            Err(AuthError::auth(
                "Could not list your devices: Forbidden",
                403
            ))
        );
    });
    // the session is fine, only too old: it is not cleared, so a token still comes
    assert!(auth.session().is_some());
    assert_eq!(store.read_back(), Some(session_value("v1")));
    assert_eq!(
        serde_json::to_value(AuthError::NotFresh).unwrap(),
        json!({ "kind": "notFresh" })
    );
}

#[test]
fn a_device_is_named_only_by_the_user_agent_a_sign_in_gives() {
    assert_eq!(device_name(Some("Graphene (Android)")), "Android");
    assert_eq!(
        device_name(Some("tauri-plugin-http/2.9.0")),
        "Another device"
    );
    assert_eq!(device_name(None), "Another device");
    assert_eq!(device_name(Some("Graphene ()")), "Another device");
    assert_eq!(device_name(Some("Graphene (Windows) x")), "Another device");
}

#[test]
fn signing_out_the_other_devices_asks_with_this_sessions_cookie() {
    let store = signed_in("v1");
    let (base, server) = serve(vec![
        says(200, r#"{"status":true}"#),
        says(503, "{}"),
        says(401, "{}"),
    ]);
    let auth = auth_for(&base, &store);
    run(async {
        auth.sign_out_others().await.unwrap();
        assert_eq!(
            auth.sign_out_others().await,
            Err(AuthError::auth(
                "Could not sign out the other devices (error 503)",
                503
            ))
        );
        assert!(auth.session().is_some());
        assert_eq!(auth.sign_out_others().await, Err(AuthError::Expired));
    });
    assert_eq!(auth.session(), None);
    // with nobody signed in there is nothing to ask
    assert_eq!(run(auth.sign_out_others()), Err(AuthError::Expired));
    let server = asked(&server);
    assert_eq!(server.asked.len(), 3);
    assert_eq!(server.asked[0].method, "POST");
    assert_eq!(server.asked[0].path, "/revoke-other-sessions");
    assert_eq!(
        server.asked[0].header("cookie"),
        format!("{COOKIE_NAME}=v1")
    );
}

#[test]
fn signing_out_empties_the_store_whatever_the_server_says() {
    let store = signed_in("v1");
    let (base, server) = serve(vec![says(200, r#"{"success":true}"#)]);
    let auth = auth_for(&base, &store);
    run(auth.sign_out());
    assert_eq!(auth.session(), None);
    assert_eq!(store.read_back(), None);
    {
        let server = asked(&server);
        assert_eq!(server.asked[0].method, "POST");
        assert_eq!(server.asked[0].path, "/sign-out");
        assert_eq!(
            server.asked[0].header("cookie"),
            format!("{COOKIE_NAME}=v1")
        );
    }
    // a restart finds nobody, and a second sign-out has nothing to tell the server
    assert_eq!(auth_for(&base, &store).session(), None);
    run(auth.sign_out());
    assert_eq!(asked(&server).asked.len(), 1);
    // offline, and with a server that fails: the same
    for base in [nobody(), serve(vec![says(500, "{}")]).0] {
        let store = signed_in("v1");
        let auth = auth_for(&base, &store);
        run(auth.sign_out());
        assert_eq!(auth.session(), None);
        assert_eq!(store.read_back(), None);
    }
}
