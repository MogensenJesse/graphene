use tauri::Manager;
use tauri_plugin_fs::FsExt;

pub mod auth;
pub mod boot;
pub mod crash_log;
pub mod fonts;
pub mod mcp_install;
pub mod session_store;
pub mod vault_scan;

/// The fs permissions in capabilities/default.json cover the home folder. A vault anywhere else (another drive) is
/// allowed here instead, at every start: the folder picker only grants it until the app closes.
/// Reads the vault list the app saved (see src/lib/vault/vaultList.ts); a missing or unreadable file allows nothing.
fn allow_vault_folders(app: &tauri::App) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let scope = app.fs_scope();
    // Android: the app's own storage is not under a home folder, and holds both the config and the first vault (src/lib/vault/vault.ts)
    #[cfg(mobile)]
    if let Err(err) = scope.allow_directory(&dir, true) {
        eprintln!("could not allow the app's own folder: {err}");
    }
    let Ok(text) = std::fs::read_to_string(boot::config_file(&dir)) else {
        return;
    };
    let Ok(config) = serde_json::from_str::<serde_json::Value>(&text) else {
        return;
    };
    for path in boot::vault_paths(&config) {
        // The page can write this file: a path that is not a plain absolute one (an empty one is the pattern `/**`) allows nothing
        if !boot::is_safe_vault_path(path) {
            eprintln!(
                "not allowing the vault folder {path:?}: it is not an absolute path without \"..\""
            );
            continue;
        }
        if let Err(err) = scope.allow_directory(path, true) {
            eprintln!("could not allow the vault folder {path}: {err}");
        }
    }
}

/// The window starts hidden (`"visible": false` in tauri.conf.json) and the page shows it once it has something to look at
/// (src/lib/windowShow.ts). If that never happens (the page did not load, it crashed before its first render, it hangs) this shows it
/// anyway, so the app can never stay invisible.
#[cfg(desktop)]
fn show_window_if_still_hidden(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        if let Some(window) = app.get_webview_window("main") {
            // `is_visible` is also true for a minimised window, which must stay minimised
            if !window.is_visible().unwrap_or(false) {
                let _ = window.show();
            }
        }
    });
}

/// iOS: the web view's scroll view adds the safe-area insets itself, which shrinks the page to
/// 763 of 844 points and leaves a white band under it. The page already pads with env(safe-area-inset-*),
/// so the scroll view is told to add nothing.
#[cfg(target_os = "ios")]
fn fill_screen(app: &tauri::App) {
    use objc2::{msg_send, runtime::AnyObject};
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("no main window to fill the screen");
        return;
    };
    let _ = window.with_webview(|webview| unsafe {
        let web: *mut AnyObject = webview.inner().cast();
        let scroll: *mut AnyObject = msg_send![web, scrollView];
        // UIScrollViewContentInsetAdjustmentNever
        let () = msg_send![scroll, setContentInsetAdjustmentBehavior: 2isize];
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        use tauri_plugin_window_state::StateFlags;

        // Single-instance has to be the first plugin: a second launch brings the running window forward.
        // Not in debug builds: `tauri dev` has the same app identifier as the installed app, so with that open
        // the dev build would hand over to the installed window and exit instead of starting.
        #[cfg(not(debug_assertions))]
        {
            builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }));
        }

        // Window state is a builder plugin (not added in setup) so it restores the window as it is created.
        builder = builder.plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        );
    }

    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .manage(auth::Auth::default())
        .invoke_handler(tauri::generate_handler![
            auth::auth_send_code,
            auth::auth_sign_in,
            auth::auth_session,
            auth::auth_token,
            auth::auth_devices,
            auth::auth_sign_out_others,
            auth::auth_sign_out,
            boot::boot_config,
            crash_log::crash_log_path,
            crash_log::log_crash,
            fonts::list_fonts,
            mcp_install::mcp_check,
            mcp_install::mcp_client_install,
            mcp_install::mcp_client_status,
            vault_scan::scan_vault,
            vault_scan::read_notes,
            vault_scan::scan_trash
        ])
        .setup(|app| {
            // First, so a panic in the rest of setup is logged too
            if let Ok(dir) = app.path().app_data_dir() {
                crash_log::install_panic_hook(crash_log::log_file(&dir));
            }
            crash_log::start_run(app.handle());
            allow_vault_folders(app);
            #[cfg(target_os = "ios")]
            fill_screen(app);
            if let Err(err) = session_store::init() {
                eprintln!("no credential store, the session stays in memory: {err}");
            }
            #[cfg(desktop)]
            {
                show_window_if_still_hidden(app.handle().clone());
                crash_log::watch_window_thread(app.handle().clone());
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                crash_log::finish_run(app);
            }
        });
}
