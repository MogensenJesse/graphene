// A log for reports like "the app crashes": `<AppData>/graphene/crash.log`, next to config.json. Four things end up in it:
//   - a Rust panic (the release profile aborts on one, so the hook is the last chance to write it),
//   - an error the page did not handle (src/lib/crashLog.ts calls `log_crash`),
//   - a run that never reached its end: `running` is written at start and removed at exit, so a process that was killed (a WebView2 fault, a
//     hang the person closed, a shutdown, an update) shows up at the next start,
//   - the window thread not answering for 5 seconds, and how long it took to answer: the "not responding" of Windows, which leaves nothing
//     else behind (the event log only says "AppHangB1" and names no cause).
// Nothing is sent anywhere. Every write is best effort: a log that cannot be written must never be the next crash. One old file is kept
// (`crash.log.old`), so the log never grows without end.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;

const MAX_BYTES: u64 = 256 * 1024;
const MAX_TEXT: usize = 4000;
/// Debug builds share the installed app's folder and are killed all the time, and an Android app is ended without being told.
const TRACK_RUNS: bool = cfg!(all(desktop, not(debug_assertions)));

/// `<AppData>/graphene/crash.log`, beside the config file (`boot::config_file`).
pub fn log_file(app_data: &Path) -> PathBuf {
    app_data.join("graphene").join("crash.log")
}

fn running_file(app_data: &Path) -> PathBuf {
    app_data.join("graphene").join("running")
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// `2026-12-10 08:48:36 UTC` (days to a calendar date after Howard Hinnant's `civil_from_days`).
fn utc(secs: u64) -> String {
    let z = (secs / 86400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let rest = secs % 86400;
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02} UTC",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}

fn try_append(file: &Path, kind: &str, text: &str) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    if fs::metadata(file).is_ok_and(|m| m.len() > MAX_BYTES) {
        let _ = fs::rename(file, file.with_extension("log.old"));
    }
    let text: String = text.chars().take(MAX_TEXT).collect();
    let mut out = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)?;
    writeln!(
        out,
        "[{}] v{} {kind}\n{text}\n",
        utc(now()),
        env!("CARGO_PKG_VERSION")
    )
}

/// Adds one entry to the log. Never fails and never panics.
pub fn append(file: &Path, kind: &str, text: &str) {
    let _ = try_append(file, kind, text);
}

/// Writes a Rust panic to the log before the process goes on (and, in a release build, aborts).
pub fn install_panic_hook(file: PathBuf) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        append(&file, "panic", &info.to_string());
        previous(info);
    }));
}

fn begin_run(app_data: &Path) {
    let marker = running_file(app_data);
    if let Ok(started) = fs::read_to_string(&marker) {
        append(
            &log_file(app_data),
            "unclean exit",
            &format!("The run that started {started} did not end normally: a crash, a forced close, a shutdown or an update."),
        );
    }
    if let Some(dir) = marker.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(
        &marker,
        format!("{} (v{})", utc(now()), env!("CARGO_PKG_VERSION")),
    );
}

fn end_run(app_data: &Path) {
    let _ = fs::remove_file(running_file(app_data));
}

fn app_data(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok()
}

/// At start: says so when the last run never reached `finish_run`, and marks this one as running.
pub fn start_run(app: &tauri::AppHandle) {
    if let (true, Some(dir)) = (TRACK_RUNS, app_data(app)) {
        begin_run(&dir);
    }
}

/// At exit (`RunEvent::Exit`): this run ended normally.
pub fn finish_run(app: &tauri::AppHandle) {
    if let (true, Some(dir)) = (TRACK_RUNS, app_data(app)) {
        end_run(&dir);
    }
}

// Only the desktop starts it (`watch_window_thread`), but the test below runs it everywhere
#[cfg_attr(not(desktop), allow(dead_code))]
/// Every `every`, asks the window thread to run a job (`ping` hands the job over and says whether the app is still there). A job that
/// is not done within `limit` is logged as a stall, and the answer, when it comes, with how long it took.
fn watch(
    file: PathBuf,
    every: Duration,
    limit: Duration,
    ping: impl Fn(Box<dyn FnOnce() + Send>) -> bool + Send + 'static,
) {
    std::thread::spawn(move || loop {
        std::thread::sleep(every);
        let (tx, rx) = mpsc::channel();
        let sent = Instant::now();
        let job = Box::new(move || {
            let _ = tx.send(());
        });
        if !ping(job) {
            return;
        }
        if let Err(RecvTimeoutError::Timeout) = rx.recv_timeout(limit) {
            append(
                &file,
                "window thread stalled",
                &format!(
                    "The window thread has not answered for {:.0} s (Windows calls this not responding).",
                    limit.as_secs_f32()
                ),
            );
            // Err here means the app ended before it answered: the unclean exit says the rest
            if rx.recv().is_ok() {
                append(
                    &file,
                    "window thread recovered",
                    &format!("It answered after {:.1} s.", sent.elapsed().as_secs_f32()),
                );
            }
        }
    });
}

/// Starts the watch on the window thread (the one that handles the window's messages and the page's calls into Rust).
#[cfg(desktop)]
pub fn watch_window_thread(app: tauri::AppHandle) {
    let Some(dir) = app_data(&app) else {
        return;
    };
    watch(
        log_file(&dir),
        Duration::from_secs(3),
        Duration::from_secs(5),
        move |job| app.run_on_main_thread(job).is_ok(),
    );
}

/// What the page logs: an error nothing handled, or a render error. The file is fixed, so the page names no path.
#[tauri::command(async)]
pub fn log_crash(app: tauri::AppHandle, kind: String, text: String) {
    if let Some(dir) = app_data(&app) {
        let kind: String = kind.chars().take(40).collect();
        append(&log_file(&dir), &kind, &text);
    }
}

/// The log's path when it holds something, for Settings, About, Show crash log.
#[tauri::command(async)]
pub fn crash_log_path(app: tauri::AppHandle) -> Option<String> {
    let file = log_file(&app_data(&app)?);
    fs::metadata(&file).ok().filter(|m| m.len() > 0)?;
    file.to_str().map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn scratch() -> PathBuf {
        static N: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "graphene-crashlog-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn dates_are_calendar_dates_in_utc() {
        assert_eq!(utc(0), "1970-01-01 00:00:00 UTC");
        assert_eq!(utc(1_700_000_000), "2023-11-14 22:13:20 UTC");
        assert_eq!(utc(1_709_164_800), "2024-02-29 00:00:00 UTC");
        assert_eq!(utc(1_781_049_599), "2026-06-09 23:59:59 UTC");
    }

    #[test]
    fn an_entry_has_the_time_the_version_the_kind_and_the_text() {
        let dir = scratch();
        let file = log_file(&dir);
        append(&file, "panic", "boom at lib.rs:1");
        append(&file, "uncaught error", "TypeError: x");
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains(&format!(
            "v{} panic\nboom at lib.rs:1\n",
            env!("CARGO_PKG_VERSION")
        )));
        assert!(text.contains(" uncaught error\nTypeError: x\n"));
        assert!(text.starts_with('['));
    }

    #[test]
    fn a_long_text_is_cut_and_a_big_log_is_replaced_keeping_one_old_file() {
        let dir = scratch();
        let file = log_file(&dir);
        append(&file, "k", &"x".repeat(MAX_TEXT * 2));
        assert!(fs::metadata(&file).unwrap().len() < (MAX_TEXT as u64) + 200);

        fs::write(&file, vec![b'a'; MAX_BYTES as usize + 1]).unwrap();
        append(&file, "k", "fresh");
        let old = file.with_extension("log.old");
        assert_eq!(fs::metadata(&old).unwrap().len(), MAX_BYTES + 1);
        assert!(fs::read_to_string(&file).unwrap().contains("fresh"));
    }

    #[test]
    fn a_run_that_never_ended_is_logged_at_the_next_start_only() {
        let dir = scratch();
        begin_run(&dir);
        assert!(
            !log_file(&dir).exists(),
            "the first start has nothing to report"
        );

        begin_run(&dir); // the run above was never ended
        let text = fs::read_to_string(log_file(&dir)).unwrap();
        assert!(text.contains("unclean exit"));
        assert!(text.contains("did not end normally"));

        end_run(&dir);
        let before = fs::metadata(log_file(&dir)).unwrap().len();
        begin_run(&dir); // the last one ended: nothing new
        assert_eq!(fs::metadata(log_file(&dir)).unwrap().len(), before);
    }

    #[test]
    fn a_late_window_thread_is_logged_as_stalled_and_then_as_recovered() {
        let dir = scratch();
        let file = log_file(&dir);
        let calls = AtomicUsize::new(0);
        watch(
            file.clone(),
            Duration::from_millis(10),
            Duration::from_millis(50),
            move |job| {
                if calls.fetch_add(1, Ordering::SeqCst) > 0 {
                    return false;
                }
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(200));
                    job();
                });
                true
            },
        );
        std::thread::sleep(Duration::from_millis(700));
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains("window thread stalled"));
        assert!(text.contains("window thread recovered"));
    }

    #[test]
    fn a_window_thread_that_answers_in_time_logs_nothing() {
        let dir = scratch();
        let file = log_file(&dir);
        let calls = AtomicUsize::new(0);
        watch(
            file.clone(),
            Duration::from_millis(10),
            Duration::from_millis(100),
            move |job| {
                job();
                calls.fetch_add(1, Ordering::SeqCst) < 5
            },
        );
        std::thread::sleep(Duration::from_millis(400));
        assert!(!file.exists());
    }
}
