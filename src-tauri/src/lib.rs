//! quicktodo: 常駐型・キーボード専用の最小 TODO アプリ (Rust 側)。
//!
//! 設定値はこのファイル冒頭の定数で変更する。

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Listener, Manager, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[cfg(target_os = "macos")]
use tauri_nspanel::{
    tauri_panel, CollectionBehavior, ManagerExt as _, PanelLevel, StyleMask, WebviewWindowExt as _,
};

#[cfg(target_os = "macos")]
tauri_panel! {
    // フルスクリーンアプリの上にも出せるよう、メインウィンドウを NSPanel として扱う
    panel!(QuickTodoPanel {
        config: {
            can_become_key_window: true,
            can_become_main_window: false,
            is_floating_panel: true
        }
    })
}

// ---- 設定 -------------------------------------------------------------------

/// ウィンドウの表示/非表示をトグルするグローバルショートカット。
/// dev ビルドはインストール済みのアプリと同時に起動できるよう別のキーにする (src/config.ts の表示と揃える)。
pub const TOGGLE_SHORTCUT: &str = if cfg!(debug_assertions) {
    "CommandOrControl+Shift+Alt+Space"
} else {
    "CommandOrControl+Shift+Space"
};

/// ウィンドウがフォーカスを失ったら隠す (ランチャー的な挙動)。
pub const HIDE_ON_BLUR: bool = true;

/// 初回起動時にログイン時自動起動を有効化する。
pub const ENABLE_AUTOSTART: bool = true;

/// 保存ファイル名 (アプリデータディレクトリ直下)。フロントエンド側 src/config.ts と一致させる。
pub const STORE_FILE: &str = "todos.json";

// -----------------------------------------------------------------------------

const MAIN_WINDOW: &str = "main";
const EVENT_SHOWN: &str = "quicktodo://shown";
const EVENT_READY: &str = "quicktodo://ready";
const AUTOSTART_MARKER: &str = ".autostart-initialized";
/// 本番の identifier (tauri.conf.json)。dev ビルドはこれ以外 (tauri.dev.conf.json) で起動する。
const PROD_IDENTIFIER: &str = "com.snd.quicktodo";

/// フロントエンドの描画完了を待つための状態。
#[derive(Default)]
struct Readiness {
    ready: AtomicBool,
    pending_show: AtomicBool,
}

fn show_window(app: &AppHandle) {
    let readiness = app.state::<Readiness>();
    if !readiness.ready.load(Ordering::SeqCst) {
        // まだリストを描画し終えていないので、ready を受け取ってから表示する
        readiness.pending_show.store(true, Ordering::SeqCst);
        return;
    }
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        let _ = w.center();
        #[cfg(target_os = "macos")]
        {
            // AppKit の操作はメインスレッドで行う。
            // パネルは非アクティブ化型なので、アプリをアクティブにせず
            // (=スペースを切り替えずに) キー入力を受け取れる。
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Ok(panel) = handle.get_webview_panel(MAIN_WINDOW) {
                    panel.show_and_make_key();
                }
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = w.show();
            let _ = w.set_focus();
        }
        let _ = app.emit_to(MAIN_WINDOW, EVENT_SHOWN, ());
    }
}

fn hide_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        let _ = w.hide();
    }
}

/// メインウィンドウを NSPanel に変換し、フルスクリーンのスペースにも重ねて表示できるようにする。
#[cfg(target_os = "macos")]
fn init_panel(app: &AppHandle) -> tauri::Result<()> {
    let Some(w) = app.get_webview_window(MAIN_WINDOW) else {
        return Ok(());
    };
    let panel = w.to_panel::<QuickTodoPanel>()?;
    // メニューバーより上のレベルにして、フルスクリーンアプリにも隠れないようにする
    panel.set_level(PanelLevel::Status.into());
    panel.set_collection_behavior(
        CollectionBehavior::new()
            .can_join_all_spaces()
            .full_screen_auxiliary()
            .ignores_cycle()
            .into(),
    );
    if let Err(e) = panel.add_style_mask(StyleMask::empty().nonactivating_panel().into()) {
        eprintln!("quicktodo: failed to make panel non-activating: {e}");
    }
    Ok(())
}

fn toggle_window(app: &AppHandle) {
    let Some(w) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let visible = w.is_visible().unwrap_or(false);
    let focused = w.is_focused().unwrap_or(false);
    if visible && focused {
        hide_window(app);
    } else {
        show_window(app);
    }
}

/// 保存ファイルが壊れていたら `todos.json.bak` に退避する。
/// ファイルが無い場合は何もしない (フロントエンドが空リストで新規作成する)。
fn sanitize_store_file(app: &AppHandle) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let path = dir.join(STORE_FILE);
    let Ok(bytes) = std::fs::read(&path) else {
        return;
    };
    let valid = match serde_json::from_slice::<serde_json::Value>(&bytes) {
        Ok(serde_json::Value::Object(map)) => ["todos", "groups"]
            .iter()
            .all(|k| matches!(map.get(*k), None | Some(serde_json::Value::Array(_)))),
        _ => false,
    };
    if !valid {
        let bak = dir.join(format!("{STORE_FILE}.bak"));
        match std::fs::rename(&path, &bak) {
            Ok(()) => eprintln!("quicktodo: store file was corrupted; moved to {}", bak.display()),
            Err(e) => eprintln!("quicktodo: failed to move corrupted store file: {e}"),
        }
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "表示", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "終了", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .tooltip(if cfg!(debug_assertions) { "quicktodo (dev)" } else { "quicktodo" })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_window(app),
            "quit" => app.exit(0),
            _ => {}
        });

    #[cfg(target_os = "macos")]
    {
        let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;
        builder = builder.icon(icon).icon_as_template(true);
    }
    #[cfg(not(target_os = "macos"))]
    {
        if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone());
        }
    }

    builder.build(app)?;
    Ok(())
}

/// 初回起動時のみ autostart を有効化する。dev ビルドでは何もしない。
fn init_autostart(app: &AppHandle) {
    if !ENABLE_AUTOSTART || cfg!(debug_assertions) {
        return;
    }
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let marker = dir.join(AUTOSTART_MARKER);
    if marker.exists() {
        return;
    }
    let _ = std::fs::create_dir_all(&dir);
    match app.autolaunch().enable() {
        Ok(()) => {
            let _ = std::fs::write(&marker, b"");
        }
        Err(e) => eprintln!("quicktodo: failed to enable autostart: {e}"),
    }
}

#[cfg(target_os = "macos")]
fn tauri_nspanel_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_nspanel::init()
}

/// macOS 以外ではパネル化しないので、何もしないプラグインで代用する。
#[cfg(not(target_os = "macos"))]
fn tauri_nspanel_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("nspanel-noop").build()
}

pub fn run() {
    tauri::Builder::default()
        .manage(Readiness::default())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_nspanel_plugin())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle_window(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            // dev ビルドが本番と同じ identifier だと、インストール済みアプリのデータ (todos.json) を書き換えてしまう
            if cfg!(debug_assertions) && app.config().identifier == PROD_IDENTIFIER {
                return Err(format!(
                    "dev build must not use the production identifier ({PROD_IDENTIFIER}); run `npm run dev:app`"
                )
                .into());
            }
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let handle = app.handle().clone();
            #[cfg(target_os = "macos")]
            init_panel(&handle)?;
            sanitize_store_file(&handle);
            build_tray(&handle)?;
            init_autostart(&handle);

            // フロントエンドの描画完了を待ち、保留中の表示要求があれば表示する
            let ready_handle = handle.clone();
            handle.listen(EVENT_READY, move |_| {
                let readiness = ready_handle.state::<Readiness>();
                readiness.ready.store(true, Ordering::SeqCst);
                if readiness.pending_show.swap(false, Ordering::SeqCst) {
                    show_window(&ready_handle);
                }
            });

            let shortcut: Shortcut = TOGGLE_SHORTCUT.parse()?;
            app.global_shortcut().register(shortcut)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                // × / Cmd+W / Alt+F4 では終了せず隠す
                api.prevent_close();
                let _ = window.hide();
            }
            WindowEvent::Focused(false) if HIDE_ON_BLUR => {
                let _ = window.hide();
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error while running quicktodo");
}
