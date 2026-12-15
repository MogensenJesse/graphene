// Settings, AI assistants: the buttons that put Graphene's MCP server (mcp/graphene-mcp.mjs, shipped as a resource) into the AI clients that
// have a command line, by running the client's own command, and the test that the server starts. The page's side is src/lib/mcpInstall.ts.
//
// Nothing the page sends reaches a command line: a command takes the name of a client from a fixed list (`Client`), and the script is the
// resource this app ships (`script_path`). The commands run are the same ones the copy-and-paste tab shows (src/lib/mcpSetup.ts), so
// what a button does is what a person would have typed. The client's own command edits its own config: this never writes into one.
//
// Panics: the release profile aborts on one, so everything here returns errors as strings.

use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{path::BaseDirectory, Manager};

const SERVER: &str = "graphene";
const SCRIPT: &str = "mcp/graphene-mcp.mjs";
/// The oldest Node the server is made for (NODE_RANGE in scripts/pack-mcpb.mjs).
const MIN_NODE: u32 = 20;
const QUICK: Duration = Duration::from_secs(20);
/// `--check` counts the notes of every vault, which can take a while on a network drive.
const CHECK: Duration = Duration::from_secs(60);

#[derive(Serialize, Debug, PartialEq)]
pub struct NodeInfo {
    pub path: String,
    pub version: String,
    /// Whether it is `MIN_NODE` or newer.
    pub supported: bool,
}

/// What the page needs to know to enable its buttons.
#[derive(Serialize, Debug, Default)]
pub struct ClientStatus {
    pub node: Option<NodeInfo>,
    pub claude: bool,
    pub codex: bool,
}

/// The clients a button can register the server with (the names the page uses).
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Client {
    ClaudeCode,
    Codex,
}

impl Client {
    fn program(self) -> &'static str {
        match self {
            Client::ClaudeCode => "claude",
            Client::Codex => "codex",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Client::ClaudeCode => "Claude Code",
            Client::Codex => "Codex",
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Installed {
    pub ok: bool,
    /// What to tell the person: what happened, and what the client said.
    pub line: String,
}

/// One command of the client's, run in order.
#[derive(Debug, PartialEq)]
pub struct Step {
    pub args: Vec<String>,
    /// A step that may fail without stopping the rest (taking away an entry that is not there).
    pub optional: bool,
}

fn step(args: &[&str], optional: bool) -> Step {
    Step {
        args: args.iter().map(|a| a.to_string()).collect(),
        optional,
    }
}

/// The commands that put the server in the client's user settings, running `script` with `node`. The old entry goes first, so a second
/// click repairs one that points at a moved script; there being none is fine.
pub fn steps(client: Client, node: &str, script: &str) -> Vec<Step> {
    match client {
        Client::ClaudeCode => vec![
            step(&["mcp", "remove", SERVER, "--scope", "user"], true),
            step(
                &["mcp", "add", "--scope", "user", SERVER, "--", node, script],
                false,
            ),
        ],
        Client::Codex => vec![
            step(&["mcp", "remove", SERVER], true),
            step(&["mcp", "add", SERVER, "--", node, script], false),
        ],
    }
}

/// The command that shows what the client has for the server now.
fn verify_args(client: Client) -> &'static [&'static str] {
    match client {
        Client::ClaudeCode => &["mcp", "get", SERVER],
        Client::Codex => &["mcp", "list"],
    }
}

/// Whether what `verify_args` printed says the server is there (Claude Code also says whether it could start it).
fn verified(client: Client, text: &str) -> bool {
    match client {
        Client::ClaudeCode => text.contains("Connected") && !text.contains("Failed"),
        Client::Codex => text.contains(SERVER),
    }
}

// ── Finding programs ────────────────────────────────────────────────────────────────────────────────────────────────

/// What a program can be called on this system: on Windows `claude` is `claude.exe` (the installer) or `claude.cmd` (npm).
fn extensions() -> &'static [&'static str] {
    if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ".com"]
    } else {
        &[""]
    }
}

fn find_in(dirs: impl Iterator<Item = PathBuf>, name: &str) -> Option<PathBuf> {
    for dir in dirs {
        for ext in extensions() {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// The program as the person's own PATH finds it. On Windows and Linux the app runs with the PATH the person logged in with. A Mac app
/// started from Finder or the Dock does not: it gets only `/usr/bin:/bin:/usr/sbin:/sbin`, which has none of Homebrew, nvm or Volta, so on
/// a Mac the folders also include the PATH the person's login shell prints and the usual install folders (see `path_dirs`).
fn find_in_path(name: &str) -> Option<PathBuf> {
    find_in(path_dirs().into_iter(), name)
}

#[cfg(not(target_os = "macos"))]
fn path_dirs() -> Vec<PathBuf> {
    std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default()
}

/// The process PATH, then the login shell's, then the usual install folders. The shell is asked once (it can take seconds); the callers
/// are all off the main thread.
#[cfg(target_os = "macos")]
fn path_dirs() -> Vec<PathBuf> {
    static DIRS: std::sync::OnceLock<Vec<PathBuf>> = std::sync::OnceLock::new();
    DIRS.get_or_init(|| {
        let process: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|path| std::env::split_paths(&path).collect())
            .unwrap_or_default();
        let home = std::env::var_os("HOME").map(PathBuf::from);
        merge_dirs(&process, &login_shell_path(), &known_dirs(home.as_deref()))
    })
    .clone()
}

/// The folders to look in, first to last: no folder twice (the first place wins), no empty entry (an empty PATH entry means the current
/// folder, which is not where an app started from Finder should look).
#[cfg(any(target_os = "macos", test))]
fn merge_dirs(process: &[PathBuf], login: &[PathBuf], known: &[PathBuf]) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for dir in process.iter().chain(login).chain(known) {
        if !dir.as_os_str().is_empty() && !dirs.contains(dir) {
            dirs.push(dir.clone());
        }
    }
    dirs
}

/// Where Homebrew (Apple silicon, Intel), Volta and pip put programs, whatever a shell says.
#[cfg(any(target_os = "macos", test))]
fn known_dirs(home: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = vec![
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ];
    if let Some(home) = home.filter(|h| !h.as_os_str().is_empty()) {
        dirs.push(home.join(".volta/bin"));
        dirs.push(home.join(".local/bin"));
    }
    dirs
}

/// What the login shell prints in front of its PATH, so the PATH can be told from anything its start-up files print.
#[cfg(any(target_os = "macos", test))]
const PATH_MARK: &str = "GRAPHENE_PATH=";

/// The PATH in what the login shell printed (stdout, then stderr), or none if it is not there.
#[cfg(any(target_os = "macos", test))]
fn marked_path(text: &str) -> Option<&str> {
    text.lines()
        .rev()
        .find_map(|line| line.strip_prefix(PATH_MARK))
}

/// How long the login shell may take to start and print its PATH.
#[cfg(target_os = "macos")]
const LOGIN_SHELL: Duration = Duration::from_secs(5);

/// The PATH the person's login shell ends up with (their `.zprofile` and `.zshrc` put Homebrew, nvm and Volta on it). An interactive
/// login shell, so both files are read. Any failure, or no answer in time, is no folders.
#[cfg(target_os = "macos")]
fn login_shell_path() -> Vec<PathBuf> {
    let Some(shell) = std::env::var_os("SHELL").filter(|s| !s.is_empty()) else {
        return Vec::new();
    };
    let args = [
        "-ilc".to_string(),
        format!("printf '\\n{PATH_MARK}%s\\n' \"$PATH\""),
    ];
    // not through run(): its PATH is this very answer
    match run_with(Path::new(&shell), &args, LOGIN_SHELL, None) {
        Ok(ran) => marked_path(&ran.text)
            .map(|path| std::env::split_paths(path).collect())
            .unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

/// Windows can hand back the `\\?\` form of a path, which nobody should have to paste into an AI client.
fn plain(path: &Path) -> String {
    path.to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string()
}

fn script_path(app: &tauri::AppHandle) -> Result<String, String> {
    let path = app
        .path()
        .resolve(SCRIPT, BaseDirectory::Resource)
        .map_err(|err| err.to_string())?;
    if !path.is_file() {
        return Err("The assistant files are missing. Reinstall Graphene.".into());
    }
    Ok(plain(&path))
}

// ── Running programs ────────────────────────────────────────────────────────────────────────────────────────────────

struct Ran {
    success: bool,
    /// stdout and stderr, trimmed.
    text: String,
}

#[cfg(windows)]
fn no_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashing up from a window app
}

#[cfg(not(windows))]
fn no_window(_: &mut Command) {}

fn drain<R: Read + Send + 'static>(pipe: Option<R>) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        bytes
    })
}

/// The PATH a program we start gets, when it is not the app's own. A Mac app started from Finder has only the system folders, and a client
/// such as `claude` is usually a `#!/usr/bin/env node` script: found in Homebrew's or Volta's folder, it still cannot find `node`. So on a
/// Mac it gets the folders the program was looked for in (see `path_dirs`). Elsewhere the app's own PATH is right.
#[cfg(target_os = "macos")]
fn child_path() -> Option<std::ffi::OsString> {
    std::env::join_paths(path_dirs()).ok()
}

#[cfg(not(target_os = "macos"))]
fn child_path() -> Option<std::ffi::OsString> {
    None
}

/// Runs a program with fixed arguments and waits for it, at most `limit`. A `.cmd` file (an npm-installed client) is run by Windows' own
/// command interpreter, which Rust's `Command` arranges, with the arguments quoted.
fn run(program: &Path, args: &[String], limit: Duration) -> Result<Ran, String> {
    run_with(program, args, limit, child_path())
}

/// `run` with the PATH the program gets (none: the app's own).
fn run_with(
    program: &Path,
    args: &[String],
    limit: Duration,
    path: Option<std::ffi::OsString>,
) -> Result<Ran, String> {
    let name = program
        .file_stem()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(path) = path {
        command.env("PATH", path);
    }
    no_window(&mut command);
    let mut child = command
        .spawn()
        .map_err(|err| format!("{name} could not be started: {err}"))?;
    let out = drain(child.stdout.take());
    let err = drain(child.stderr.take());
    let deadline = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "{name} did not answer within {} seconds.",
                    limit.as_secs()
                ));
            }
            Ok(None) => thread::sleep(Duration::from_millis(40)),
            Err(err) => return Err(format!("{name}: {err}")),
        }
    };
    let bytes = |handle: thread::JoinHandle<Vec<u8>>| handle.join().unwrap_or_default();
    let (stdout, stderr) = (bytes(out), bytes(err));
    let text = [stdout, stderr]
        .iter()
        .map(|b| String::from_utf8_lossy(b).trim().to_string())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    Ok(Ran {
        success: status.success(),
        text,
    })
}

// ── Node ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/// 24 of "v24.1.0".
fn node_major(version: &str) -> Option<u32> {
    version
        .trim()
        .trim_start_matches('v')
        .split('.')
        .next()?
        .parse()
        .ok()
}

fn node_info(path: &Path) -> Option<NodeInfo> {
    let ran = run(path, &["--version".to_string()], QUICK).ok()?;
    let major = node_major(&ran.text).filter(|_| ran.success)?;
    Some(NodeInfo {
        path: plain(path),
        version: ran.text.trim().trim_start_matches('v').to_string(),
        supported: major >= MIN_NODE,
    })
}

fn find_node() -> Option<(PathBuf, NodeInfo)> {
    let path = find_in_path("node")?;
    let info = node_info(&path)?;
    Some((path, info))
}

const NO_NODE: &str =
    "Node.js 20 or newer was not found. Install it from nodejs.org, then reopen Settings.";

fn usable_node() -> Result<(PathBuf, NodeInfo), String> {
    let (path, info) = find_node().ok_or(NO_NODE)?;
    if !info.supported {
        return Err(format!(
            "Node.js {} is older than {MIN_NODE}.",
            info.version
        ));
    }
    Ok((path, info))
}

// ── Commands ────────────────────────────────────────────────────────────────────────────────────────────────────────

fn status() -> ClientStatus {
    ClientStatus {
        node: find_node().map(|(_, info)| info),
        claude: find_in_path("claude").is_some(),
        codex: find_in_path("codex").is_some(),
    }
}

fn install(client: Client, script: &str) -> Result<Installed, String> {
    let (_, node) = usable_node()?;
    let label = client.label();
    let program = find_in_path(client.program())
        .ok_or_else(|| format!("{} was not found.", client.program()))?;
    for step in steps(client, &node.path, script) {
        let ran = run(&program, &step.args, QUICK)?;
        if !ran.success && !step.optional {
            return Ok(Installed {
                ok: false,
                line: format!("{label} did not add it: {}", ran.text),
            });
        }
    }
    let verify: Vec<String> = verify_args(client).iter().map(|a| a.to_string()).collect();
    let shown = run(&program, &verify, QUICK)?;
    let ok = verified(client, &shown.text);
    Ok(Installed {
        ok,
        line: if ok {
            format!("Added. Restart {label} to use it.")
        } else {
            format!(
                "Added, but {label} does not show it working: {}",
                shown.text
            )
        },
    })
}

/// Which programs the buttons need are on this PC: Node, and each client's command line.
#[tauri::command]
pub async fn mcp_client_status() -> Result<ClientStatus, String> {
    // Off the main thread: it starts Node
    tauri::async_runtime::spawn_blocking(status)
        .await
        .map_err(|err| err.to_string())
}

/// Registers the server with one client by running that client's own command. Err: it could not be tried (no Node, no client);
/// Ok with `ok: false`: the client said no, and `line` says what it said.
#[tauri::command]
pub async fn mcp_client_install(
    app: tauri::AppHandle,
    client: Client,
) -> Result<Installed, String> {
    let script = script_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || install(client, &script))
        .await
        .map_err(|err| err.to_string())?
}

/// Runs the server with `--check` (mcp/check.ts) and gives its report, as the server printed it.
#[tauri::command]
pub async fn mcp_check(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let script = script_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (node, _) = usable_node()?;
        // The report is JSON on stdout even when it says the server cannot serve (the exit code is 1 then)
        let ran = run(&node, &[script, "--check".to_string()], CHECK)?;
        serde_json::from_str(&ran.text).map_err(|_| {
            format!(
                "The server did not start: {}",
                ran.text.lines().next().unwrap_or("no output")
            )
        })
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn node_versions_are_read_by_their_first_number() {
        assert_eq!(node_major("v24.1.0\n"), Some(24));
        assert_eq!(node_major("20.19.0"), Some(20));
        assert_eq!(node_major("nope"), None);
        assert_eq!(node_major(""), None);
    }

    #[test]
    fn the_verbatim_prefix_of_a_windows_path_is_dropped() {
        assert_eq!(
            plain(Path::new(
                r"\\?\C:\Program Files\Graphene\mcp\graphene-mcp.mjs"
            )),
            r"C:\Program Files\Graphene\mcp\graphene-mcp.mjs"
        );
        assert_eq!(plain(Path::new("/opt/graphene")), "/opt/graphene");
    }

    #[test]
    fn a_program_is_found_in_the_first_folder_that_has_it() {
        let root = std::env::temp_dir().join(format!(
            "graphene-mcp-install-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let (first, second) = (root.join("a"), root.join("b"));
        fs::create_dir_all(&first).unwrap();
        fs::create_dir_all(&second).unwrap();
        let file = format!("fake-client{}", extensions()[0]);
        fs::write(second.join(&file), "").unwrap();
        // a folder named like the program is not the program
        fs::create_dir_all(first.join(&file)).unwrap();

        let dirs = || vec![first.clone(), second.clone()].into_iter();
        assert_eq!(find_in(dirs(), "fake-client"), Some(second.join(&file)));
        assert_eq!(find_in(dirs(), "no-such-client"), None);
        fs::remove_dir_all(&root).unwrap();
    }

    fn dirs(list: &[&str]) -> Vec<PathBuf> {
        list.iter().map(PathBuf::from).collect()
    }

    #[test]
    fn a_mac_looks_in_the_process_path_then_the_login_shell_then_the_usual_folders() {
        let process = dirs(&["/usr/bin", "/bin", "/usr/sbin", "/sbin"]);
        let login = dirs(&["/Users/me/.nvm/bin", "/opt/homebrew/bin", "/usr/bin"]);
        let known = known_dirs(Some(Path::new("/Users/me")));
        assert_eq!(
            merge_dirs(&process, &login, &known),
            dirs(&[
                "/usr/bin",
                "/bin",
                "/usr/sbin",
                "/sbin",
                "/Users/me/.nvm/bin",
                "/opt/homebrew/bin",
                "/usr/local/bin",
                "/Users/me/.volta/bin",
                "/Users/me/.local/bin",
            ])
        );
        // the first place a folder was named keeps it, even when the same folder is written with a trailing slash
        assert_eq!(
            merge_dirs(&dirs(&["/b/", "/a"]), &dirs(&["/a/", "/b"]), &[]),
            dirs(&["/b/", "/a"])
        );
        // no shell answer, no HOME, and an empty entry (the current folder) is dropped
        assert_eq!(
            merge_dirs(&dirs(&["", "/usr/bin"]), &[], &known_dirs(None)),
            dirs(&["/usr/bin", "/opt/homebrew/bin", "/usr/local/bin"])
        );
        assert_eq!(known_dirs(Some(Path::new(""))), known_dirs(None));
    }

    #[test]
    fn the_login_shells_path_is_found_among_whatever_its_start_up_files_print() {
        let said = "Last login: Mon\nwelcome back\nGRAPHENE_PATH=/opt/homebrew/bin:/usr/bin\nzsh: no job control";
        assert_eq!(marked_path(said), Some("/opt/homebrew/bin:/usr/bin"));
        // a banner with no end of line: the command's own leading newline still puts the mark on a line of its own
        assert_eq!(marked_path("banner\nGRAPHENE_PATH=/bin\n"), Some("/bin"));
        assert_eq!(marked_path("GRAPHENE_PATH="), Some(""));
        assert_eq!(marked_path("/opt/homebrew/bin:/usr/bin"), None);
        assert_eq!(marked_path(""), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_program_gets_the_path_it_is_given() {
        let said = |path: Option<&str>| {
            run_with(
                Path::new("/usr/bin/printenv"),
                &["PATH".to_string()],
                QUICK,
                path.map(Into::into),
            )
            .unwrap()
            .text
        };
        assert_eq!(
            said(Some("/opt/homebrew/bin:/usr/bin")),
            "/opt/homebrew/bin:/usr/bin"
        );
        // none: the app's own
        assert_eq!(said(None), std::env::var("PATH").unwrap_or_default());
    }

    #[test]
    fn claude_code_gets_a_remove_then_an_add_in_the_user_settings() {
        let all = steps(
            Client::ClaudeCode,
            "C:/node/node.exe",
            "C:/g/graphene-mcp.mjs",
        );
        assert_eq!(
            all,
            vec![
                Step {
                    args: ["mcp", "remove", "graphene", "--scope", "user"]
                        .map(String::from)
                        .to_vec(),
                    optional: true
                },
                Step {
                    args: [
                        "mcp",
                        "add",
                        "--scope",
                        "user",
                        "graphene",
                        "--",
                        "C:/node/node.exe",
                        "C:/g/graphene-mcp.mjs"
                    ]
                    .map(String::from)
                    .to_vec(),
                    optional: false
                },
            ]
        );
    }

    #[test]
    fn codex_gets_a_remove_then_an_add() {
        let all = steps(Client::Codex, "node", "/g/graphene-mcp.mjs");
        assert_eq!(all[0].args, ["mcp", "remove", "graphene"]);
        assert!(all[0].optional);
        assert_eq!(
            all[1].args,
            [
                "mcp",
                "add",
                "graphene",
                "--",
                "node",
                "/g/graphene-mcp.mjs"
            ]
        );
        assert!(!all[1].optional);
    }

    #[test]
    fn what_the_client_prints_decides_whether_it_works() {
        assert!(verified(
            Client::ClaudeCode,
            "graphene:\n  Status: ✔ Connected"
        ));
        assert!(!verified(
            Client::ClaudeCode,
            "graphene:\n  Status: ✘ Failed to connect"
        ));
        assert!(!verified(
            Client::ClaudeCode,
            "No MCP server found with name: graphene"
        ));
        assert!(verified(Client::Codex, "Name      Command\ngraphene  node"));
        assert!(!verified(
            Client::Codex,
            "Name      Command\nother     node"
        ));
    }

    #[test]
    fn the_names_the_page_sends_are_the_clients() {
        let parse = |s: &str| serde_json::from_str::<Client>(&format!("\"{s}\""));
        assert_eq!(parse("claude-code").unwrap(), Client::ClaudeCode);
        assert_eq!(parse("codex").unwrap(), Client::Codex);
        // nothing else is a client, so no program name from the page is ever run
        assert!(parse("gemini").is_err());
        assert!(parse("powershell").is_err());
    }
}
