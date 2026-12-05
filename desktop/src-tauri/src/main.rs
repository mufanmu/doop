// doop desktop shell: a single webview over the hosted app. The window is
// built in code (not tauri.conf.json) because the navigation handler below
// needs the app handle. It opens on /auth, not /: someone launching the
// installed app never wants the marketing landing page — /auth shows the
// sign-in form when logged out and renders Home once a session exists.
//
// The title bar is an overlay (macOS): the web app draws a Figma-style tab
// strip at the top of the page (src/components/DesktopTabs.tsx) and leaves
// room for the traffic lights. Tabs are purely a web-app concept — the shell
// only marks the page as desktop; opening links in the system browser goes
// through the `open_external` command (src/external.rs), granted in
// capabilities/default.json.
//
// Windows opens with the native frame, and the page drops it itself
// (set_decorations, granted in capabilities/default.json) and draws the
// caption buttons at the end of the tab strip (src/lib/windowFrame.ts). The
// page rather than the shell decides because the two ship apart: a server
// running an older app never drops the frame, so the window always keeps a
// way to be closed.
//
// Because tabs live in the page, the macOS menu is built here rather than
// taken from Tauri's default: that one binds Cmd+W to "Close Window", which
// on a single-window app closes the whole app. Ours binds Cmd+W to "Close
// Tab" and hands the keystroke to the page as a `close-tab` event
// (src/lib/desktop.ts closes the active canvas tab).
//
// Sign-in with Google / Microsoft / SSO cannot happen in the webview —
// identity providers refuse embedded browsers — so the page opens the
// provider in the system browser and the finished sign-in comes back as a
// doop://auth?token=… link (src/lib/desktopAuth.ts). The deep-link plugin
// registers the scheme (tauri.conf.json) and forwards each URL to the page
// as a `deep-link://new-url` event; the shell only brings its window to the
// front so the person sees the result of the click.
//
// Downloads (the Inspector's PNG/JPG export links, served with
// Content-Disposition: attachment) need a download handler: without one
// WKWebView treats the response as a navigation and shows the image in the
// window instead of saving it. The shell asks where to save with a native
// save panel (rfd, synchronous: the download callback already runs on the
// UI thread, and tauri-plugin-dialog's blocking variant would wait on that
// same thread) seeded with wry's default of ~/Downloads/<server filename>,
// then reveals the finished file in Finder / Explorer, since the webview
// has no download bar of its own.
//
// The same sources also build the Chromium shell (../src-tauri-chromium, Tauri
// 3's CEF runtime), which is the macOS app: WebKit runs every sandboxed frame
// iframe in the editor's own process, Chromium runs them out of process. Its
// differences are the `cfg(chromium)` blocks, set by build.rs when the CEF
// runtime is linked.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
use tauri::menu::{AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
#[cfg(target_os = "macos")]
use tauri::Emitter;
mod app_menu;
#[cfg(target_os = "linux")]
mod appimage;
mod acp;
mod agent_stdio;
mod claude;
mod claude_extension;
mod cli_agents;
mod codex;
mod codex_chat;
mod external;
mod fonts;
mod host_env;
#[cfg(target_os = "macos")]
mod personal_service;
mod screen_color;
mod server;
mod updates;
mod view_menu;
mod vibe;
#[cfg(all(chromium, target_os = "macos"))]
mod webkit_migration;

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::webview::{DownloadEvent, PageLoadEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

/// The runtime the shell's menu items are typed over: Tauri 2's system
/// webview, or Tauri 3's type-erased runtime, which carries CEF.
#[cfg(not(chromium))]
type ShellRuntime = tauri::Wry;
#[cfg(chromium)]
type ShellRuntime = tauri::DynRuntime;

/// Bring the (only) window forward: after a doop:// link, or when a second
/// instance was launched to deliver one.
fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg(all(chromium, target_os = "macos"))]
fn retry_personal_initial_load(app: AppHandle, entry: Url) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        // CEF defers its first navigation while registering the document-start
        // scripts. If it is still parked on its internal page, start the local
        // navigation without waiting indefinitely for the acknowledgment.
        let pending = window.url().is_ok_and(|url| {
            url.scheme() == "data" && url.as_str().contains("data-tauri-cef-internal")
        });
        if pending {
            focus_main_window(&app);
            if let Err(error) = window.navigate(entry) {
                eprintln!("Opening the personal workspace failed: {error}");
            }
        }
    });
}

/// The hosted app this shell wraps unless the person picks another server
/// (src/server.rs). Self-hosters can also build a shell that opens their own
/// instance by default:
///   DOOP_APP_URL=https://doop.example.com npm run build
/// (When overriding, also put the origin in capabilities/default.json or the
/// page cannot reach the shell's IPC — external links then open in-window.)
const APP_URL: &str = match option_env!("DOOP_APP_URL") {
    Some(url) => url,
    None => "https://doop.design",
};
const PERSONAL_DESKTOP: bool = option_env!("DOOP_PERSONAL_DESKTOP").is_some();

static SIMPLIFIED_CHINESE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn set_ui_locale(locale: &str) {
    SIMPLIFIED_CHINESE.store(locale == "zh-CN", std::sync::atomic::Ordering::Relaxed);
}

fn ui_text<'a>(english: &'a str, chinese: &'a str) -> &'a str {
    if SIMPLIFIED_CHINESE.load(std::sync::atomic::Ordering::Relaxed) {
        chinese
    } else {
        english
    }
}

/// The server this launch opens (src/server.rs), without a trailing slash.
fn base_url() -> String {
    server::active_url()
}

/// Where the traffic lights sit: on the tab strip's content line. The strip
/// is 40px and tab content centres 21px from the top (DesktopTabs.tsx keeps
/// its buttons and labels on that line); the ~14px buttons start at 21 - 7.
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHTS: (f64, f64) = (13.0, 21.0);

/// AppKit re-lays the traffic lights out whenever the window resizes,
/// changes focus or theme, dropping the position set at build time — so the
/// shell puts them back after every such event.
#[cfg(target_os = "macos")]
fn place_traffic_lights(ns_window_ptr: *mut std::ffi::c_void) {
    use objc2_app_kit::{NSWindow, NSWindowButton};

    // SAFETY: Tauri hands out a live NSWindow pointer, and window events are
    // delivered on the main thread — the only place AppKit may be touched.
    unsafe {
        let ns_window = &*ns_window_ptr.cast::<NSWindow>();
        let (Some(close), Some(mini), Some(zoom)) = (
            ns_window.standardWindowButton(NSWindowButton::CloseButton),
            ns_window.standardWindowButton(NSWindowButton::MiniaturizeButton),
            ns_window.standardWindowButton(NSWindowButton::ZoomButton),
        ) else {
            return;
        };
        let (Some(container), Some(content)) = (
            close.superview().and_then(|v| v.superview()),
            ns_window.contentView(),
        ) else {
            return;
        };
        // The buttons live in a title-bar container view anchored to the top;
        // grow it so the buttons can sit lower, then move each button.
        let button = close.frame();
        let bar_height = button.size.height + TRAFFIC_LIGHTS.1;
        let mut container_rect = container.frame();
        container_rect.origin.y = content.frame().size.height - bar_height;
        container_rect.size.height = bar_height;
        container.setFrame(container_rect);
        let gap = mini.frame().origin.x - button.origin.x;
        for (i, b) in [close, mini, zoom].into_iter().enumerate() {
            let mut origin = b.frame().origin;
            origin.x = TRAFFIC_LIGHTS.0 + i as f64 * gap;
            b.setFrameOrigin(origin);
        }
    }
}

/// Menu item id for Cmd+W; the page listens for the event of the same name.
#[cfg(target_os = "macos")]
const CLOSE_TAB: &str = "close-tab";

/// Tauri's default macOS menu minus "Close Window" (Cmd+W), which is replaced
/// by "Close Tab" in the File menu. Everything else stays: the app menu
/// (with Check for Updates added below About), Edit (the predefined items
/// are what make Cmd+C/V/Z reach the webview at all), View (the canvas's
/// view toggles and zoom, src/view_menu.rs) and Window. This is the bar until
/// the page builds its own from the action registry (src/app_menu.rs); a page
/// older than that keeps it.
#[cfg(target_os = "macos")]
fn build_menu(app: &AppHandle) -> tauri::Result<Menu<ShellRuntime>> {
    let file = Submenu::with_items(app, "File", true, &[&close_tab_item(app)?])?;
    let edit = Submenu::with_items(app, "Edit", true, &text_edit_items(app)?.each())?;
    let view = view_menu::submenu(app)?;
    Menu::with_items(
        app,
        &[
            &app_submenu(app)?,
            &file,
            &edit,
            &view,
            &window_submenu(app)?,
        ],
    )
}

/// The app menu: About, Check for Updates, Services, Hide and Quit.
#[cfg(target_os = "macos")]
fn app_submenu(app: &AppHandle) -> tauri::Result<Submenu<ShellRuntime>> {
    let pkg = app.package_info();
    let about = AboutMetadata {
        name: Some(pkg.name.clone()),
        version: Some(pkg.version.to_string()),
        ..Default::default()
    };
    let about_zh = format!("关于 {}", pkg.name);
    let about = PredefinedMenuItem::about(app, Some(ui_text("About", &about_zh)), Some(about))?;
    let check_updates = if PERSONAL_DESKTOP { None } else { Some(updates::menu::item(app)?) };
    let server_reset = server::menu::item(app)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let services = PredefinedMenuItem::services(app, Some(ui_text("Services", "服务")))?;
    let hide = PredefinedMenuItem::hide(app, Some(ui_text("Hide", "隐藏")))?;
    let hide_others = PredefinedMenuItem::hide_others(app, Some(ui_text("Hide Others", "隐藏其他应用")))?;
    let quit = PredefinedMenuItem::quit(app, Some(ui_text("Quit", "退出")))?;
    let mut app_items: Vec<&dyn IsMenuItem<ShellRuntime>> = vec![&about];
    if let Some(item) = &check_updates {
        app_items.push(item);
    }
    // only while another server is chosen: the way back from one that no
    // longer loads (src/server.rs)
    if let Some(item) = &server_reset {
        app_items.push(item);
    }
    app_items.extend([
        &separator as &dyn IsMenuItem<ShellRuntime>,
        &services,
        &separator,
        &hide,
        &hide_others,
        &separator,
        &quit,
    ]);
    Submenu::with_items(app, pkg.name.clone(), true, &app_items)
}

/// File's Close Tab (Cmd+W), relayed to the page as `close-tab`.
#[cfg(target_os = "macos")]
fn close_tab_item(app: &AppHandle) -> tauri::Result<MenuItem<ShellRuntime>> {
    MenuItem::with_id(app, CLOSE_TAB, ui_text("Close Tab", "关闭标签页"), true, Some("Cmd+W"))
}

/// The system's text editing commands: AppKit sends them to the focused
/// field, which is how Cmd+Z / X / C / V / A reach an input in the webview.
#[cfg(target_os = "macos")]
fn text_edit_items(app: &AppHandle) -> tauri::Result<MenuEntries> {
    Ok(MenuEntries(vec![
        Box::new(PredefinedMenuItem::undo(app, Some(ui_text("Undo", "撤销")))?),
        Box::new(PredefinedMenuItem::redo(app, Some(ui_text("Redo", "重做")))?),
        Box::new(PredefinedMenuItem::separator(app)?),
        Box::new(PredefinedMenuItem::cut(app, Some(ui_text("Cut", "剪切")))?),
        Box::new(PredefinedMenuItem::copy(app, Some(ui_text("Copy", "复制")))?),
        Box::new(PredefinedMenuItem::paste(app, Some(ui_text("Paste", "粘贴")))?),
        Box::new(PredefinedMenuItem::select_all(app, Some(ui_text("Select All", "全选")))?),
    ]))
}

/// The Window menu, which AppKit fills with the open windows.
#[cfg(target_os = "macos")]
fn window_submenu(app: &AppHandle) -> tauri::Result<Submenu<ShellRuntime>> {
    let window = Submenu::with_items(
        app,
        ui_text("Window", "窗口"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(ui_text("Minimize", "最小化")))?,
            &PredefinedMenuItem::maximize(app, Some(ui_text("Zoom", "缩放窗口")))?,
        ],
    )?;
    window.set_as_windows_menu_for_nsapp()?;
    Ok(window)
}

/// A submenu's rows, built in pieces and handed to `Submenu::with_items`.
#[cfg(target_os = "macos")]
struct MenuEntries(Vec<Box<dyn IsMenuItem<ShellRuntime>>>);

#[cfg(target_os = "macos")]
impl MenuEntries {
    fn each(&self) -> Vec<&dyn IsMenuItem<ShellRuntime>> {
        self.0.iter().map(|entry| entry.as_ref()).collect()
    }
}

/// The Chromium shell's runtime settings. Session cookies outlive a restart
/// (CEF drops them on exit by default), so quitting never signs anyone out.
/// The profile lives in the app's data directory rather than CEF's default
/// under Caches, which cache cleaners and low-disk purges empty; debug builds
/// keep their own, since they encrypt cookies with a mock keychain a release
/// build cannot read (and the reverse). A debug build opens Chrome's remote
/// debugging on the port named by DOOP_CEF_DEBUG_PORT (chrome://inspect, or a
/// CDP client), which is how the frames' renderer processes are inspected;
/// release builds never listen.
#[cfg(chromium)]
fn chromium_runtime(identifier: &str) -> tauri_runtime_cef::Cef {
    let mut cef = tauri_runtime_cef::Cef::default().persist_session_cookies(true);
    if let Some(profile) = chromium_profile_dir(identifier) {
        cef = cef.root_cache_path(profile);
    }
    let port = std::env::var("DOOP_CEF_DEBUG_PORT")
        .ok()
        .and_then(|port| port.parse().ok())
        .filter(|_| cfg!(debug_assertions));
    match port {
        Some(port) => cef.remote_debugging(tauri_runtime_cef::RemoteDebugging::Port {
            port,
            allowed_origins: Vec::new(),
        }),
        None => cef,
    }
}

/// The runtime is configured before the app (and its path resolver) exists.
#[cfg(chromium)]
fn chromium_profile_dir(identifier: &str) -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    let profile = if cfg!(debug_assertions) {
        "cef-dev"
    } else {
        "cef"
    };
    Some(
        PathBuf::from(home)
            .join("Library/Application Support")
            .join(identifier)
            .join(profile),
    )
}

// CEF starts its renderer, GPU and utility processes from this same binary;
// the entry point hands those to Chromium before any of main() runs.
#[cfg_attr(chromium, tauri_runtime_cef::cef_entry_point)]
fn main() {
    let context = tauri::generate_context!();
    let builder = tauri::Builder::default();
    #[cfg(chromium)]
    let builder = builder.runtime(chromium_runtime(&context.config().identifier));
    // single-instance must be the first plugin so a second launch is caught
    // before anything else initialises; it hands the launch's URL args to
    // the deep-link plugin through the `deep-link` feature.
    let builder = builder
        .manage(claude::ClaudeState::default())
        .manage(cli_agents::CliAgentState::default())
        .manage(codex_chat::CodexChatState::default())
        .manage(fonts::LocalFonts::default())
        .manage(app_menu::AppMenu::default())
        .invoke_handler(tauri::generate_handler![
            claude::claude_status,
            claude::claude_connect,
            claude::claude_login,
            claude::claude_install,
            claude::claude_choose_cli,
            claude::claude_reset_cli,
            claude::claude_subscription_only,
            claude::claude_run,
            claude::claude_stop,
            claude_extension::claude_add_extension,
            cli_agents::cli_agent_status,
            cli_agents::cli_agent_connect,
            cli_agents::cli_agent_run,
            cli_agents::cli_agent_stop,
            codex_chat::codex_chat_run,
            codex_chat::codex_chat_stop,
            codex_chat::codex_chat_tool_reply,
            codex::codex_add_mcp,
            vibe::vibe_add_mcp,
            external::open_external,
            screen_color::pick_screen_color,
            fonts::fonts_choose_local,
            fonts::fonts_read_local,
            server::server_status,
            server::server_choose,
            view_menu::view_menu_state,
            app_menu::app_menu_set,
            app_menu::app_menu_state,
            updates::update_card_ready,
            updates::update_restart
        ])
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main_window(app)
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "macos")]
    let builder = builder.menu(build_menu).on_menu_event(|app, event| {
        if event.id() == CLOSE_TAB {
            let _ = app.emit(CLOSE_TAB, ());
        } else if event.id() == updates::menu::MENU_ID {
            updates::menu::check(app);
        } else if event.id() == server::menu::MENU_ID {
            server::menu::reset(app);
        } else {
            view_menu::relay(app, event.id().as_ref());
            app_menu::relay(app, event.id().as_ref());
        }
    });
    builder
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if matches!(
                event,
                tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::Focused(_)
                    | tauri::WindowEvent::ThemeChanged(_)
                    | tauri::WindowEvent::ScaleFactorChanged { .. }
            ) {
                if let Ok(ns_window) = window.ns_window() {
                    place_traffic_lights(ns_window);
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (window, event);
        })
        .setup(|app| {
            // macOS registers doop:// from the bundle's Info.plist, so it
            // only works installed; Windows and Linux can register at
            // runtime, which also makes `tauri dev` receive links. On Linux
            // the plugin runs the host's xdg-mime and update-desktop-database,
            // which a system may lack: links then do not come back, but the
            // app still opens (and an AppImage registers again below, under
            // the host's environment: src/appimage.rs).
            #[cfg(windows)]
            app.deep_link().register_all()?;
            #[cfg(target_os = "linux")]
            if let Err(error) = app.deep_link().register_all() {
                eprintln!("Registering doop:// links failed: {error}");
            }
            #[cfg(target_os = "linux")]
            appimage::integrate(app.handle());
            let focus_handle = app.handle().clone();
            app.deep_link().on_open_url(move |_event| focus_main_window(&focus_handle));
            if !PERSONAL_DESKTOP {
                updates::start(app.handle());
            }
            #[cfg(target_os = "macos")]
            if PERSONAL_DESKTOP && option_env!("DOOP_BUNDLED_PERSONAL_SERVICE").is_some() {
                match personal_service::PersonalService::start(app.handle(), server::active(app.handle())) {
                    Ok(service) => app.manage(service),
                    Err(error) => {
                        rfd::MessageDialog::new()
                            .set_title("Doop 个人试用版无法启动")
                            .set_description(error.to_string())
                            .set_level(rfd::MessageLevel::Error)
                            .show();
                        return Err(error);
                    }
                };
            }
            server::grant(app.handle())?;

            let handle = app.handle().clone();
            let entry = format!("{}{}", server::active(app.handle()), if PERSONAL_DESKTOP { "/" } else { "/auth" });
            // The first Chromium launch after the WebKit app opens hidden on
            // the app's origin and brings the WebKit storage over before the
            // app loads (src/webkit_migration.rs).
            #[cfg(all(chromium, target_os = "macos"))]
            let migrating = !PERSONAL_DESKTOP && webkit_migration::pending(app.handle());
            #[cfg(not(all(chromium, target_os = "macos")))]
            let migrating = false;
            let first_url: Url = if migrating {
                #[cfg(all(chromium, target_os = "macos"))]
                {
                    let origin = Url::parse(&base_url())?;
                    webkit_migration::start(app.handle(), origin.clone(), entry.parse()?);
                    webkit_migration::landing(&origin)
                }
                #[cfg(not(all(chromium, target_os = "macos")))]
                unreachable!()
            } else {
                entry.parse()?
            };
            // Hosts that stay inside the shell; any other http(s) target opens
            // in the system browser. Hostless web schemes (about:, blob:) stay
            // in — sandboxed frame content depends on them — but mailto: and
            // tel: are hostless too and WKWebView drops them silently, so they
            // go to the system handler (Mail) instead.
            let app_hosts = server::app_hosts(server::active(app.handle()));
            // Marks every page loaded in the shell so the app can tell desktop
            // sessions from browser ones (src/lib/shell.ts) and render the
            // tab strip; the version lets the app adapt to shell capabilities
            // (traffic-light inset arrived with the overlay title bar, 0.1.2)
            // and the platform tells it which window framing it lives under.
            let desktop_marker = format!(
                "window.__DOOP_DESKTOP__ = '{}'; window.__DOOP_DESKTOP_PLATFORM__ = '{}'; window.__DOOP_CLAUDE_CLI__ = true; window.__DOOP_CLAUDE_INSTALL__ = true; window.__DOOP_CLAUDE_CHOOSE__ = true; window.__DOOP_CLAUDE_LOGIN__ = true; window.__DOOP_CLAUDE_EXTENSION__ = {}; window.__DOOP_CODEX_SETUP__ = true; window.__DOOP_VIBE_SETUP__ = true; window.__DOOP_VIEW_MENU__ = true; window.__DOOP_APP_MENU__ = {}; window.__DOOP_LOCAL_FONTS__ = true; window.__DOOP_UPDATE_CARD__ = true; window.__DOOP_SERVER_CHOOSE__ = true; window.__DOOP_OPEN_EXTERNAL__ = true; window.__DOOP_CLI_AGENTS__ = {}; window.__DOOP_SHELL_LOCALE__ = true;",
                app.package_info().version,
                std::env::consts::OS,
                cfg!(any(target_os = "macos", target_os = "windows")),
                // only macOS has a menu bar for the page to build (app_menu.rs)
                cfg!(target_os = "macos"),
                // the CLIs this shell can run tasks on over ACP (cli_agents.rs)
                serde_json::json!(cli_agents::ids())
            );
            let desktop_marker = format!(
                "{desktop_marker} window.__DOOP_CODEX_CHAT__ = {}; window.__DOOP_PERSONAL_DESKTOP__ = {}; window.__DOOP_SCREEN_COLOR__ = {};",
                !PERSONAL_DESKTOP && cfg!(target_os = "macos"),
                PERSONAL_DESKTOP,
                PERSONAL_DESKTOP && cfg!(target_os = "macos"),
            );
            // macOS never reports the saved path on `Finished`, so remember
            // the destinations chosen on `Requested`, keyed by URL. The same
            // URL can be in flight more than once (double-clicking Download),
            // so each key holds a queue: wry gives every request its own
            // deduplicated filename and completions arrive in request order.
            let download_handle = app.handle().clone();
            let downloads: Mutex<HashMap<String, VecDeque<PathBuf>>> =
                Mutex::new(HashMap::new());
            let builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::External(first_url))
                    .initialization_script(&desktop_marker)
                    .on_download(move |_webview, event| {
                        match event {
                            DownloadEvent::Requested { url, destination } => {
                                let mut picker = rfd::FileDialog::new().set_title(ui_text("Save export", "保存导出文件"));
                                // wry suggests ~/Downloads/<name>, CEF the bare
                                // name; both panels open in Downloads.
                                let dir = destination
                                    .parent()
                                    .filter(|dir| !dir.as_os_str().is_empty())
                                    .map(PathBuf::from)
                                    .or_else(|| download_handle.path().download_dir().ok());
                                if let Some(dir) = dir {
                                    picker = picker.set_directory(dir);
                                }
                                if let Some(name) = destination.file_name().and_then(|n| n.to_str()) {
                                    picker = picker.set_file_name(name);
                                }
                                if let Some(ext) = destination.extension().and_then(|e| e.to_str()) {
                                    picker = picker.add_filter(ext.to_uppercase(), &[ext]);
                                }
                                // Cancelling the panel cancels the download.
                                let Some(chosen) = picker.save_file() else {
                                    return false;
                                };
                                *destination = chosen;
                                if let Ok(mut map) = downloads.lock() {
                                    map.entry(url.to_string())
                                        .or_default()
                                        .push_back(destination.clone());
                                }
                            }
                            DownloadEvent::Finished { url, path, success } => {
                                let remembered = downloads.lock().ok().and_then(|mut map| {
                                    let queue = map.get_mut(url.as_str())?;
                                    let front = queue.pop_front();
                                    if queue.is_empty() {
                                        map.remove(url.as_str());
                                    }
                                    front
                                });
                                if success {
                                    if let Some(saved) = path.or(remembered) {
                                        let _ = download_handle.opener().reveal_item_in_dir(saved);
                                    }
                                }
                            }
                            _ => {}
                        }
                        true
                    })
                    .on_page_load(move |window, payload| {
                        if payload.event() == PageLoadEvent::Started {
                            if !PERSONAL_DESKTOP {
                                updates::page_loading(window.app_handle());
                            }
                            // Windows: the page drops the native frame once it
                            // has loaded (src/lib/windowFrame.ts). Give it back
                            // on every full load, so a page that never takes
                            // over (the webview's error page after a failed
                            // reload, an older app) still has a way to close.
                            #[cfg(windows)]
                            let _ = window.set_decorations(true);
                        }
                        #[cfg(all(chromium, target_os = "macos"))]
                        if migrating {
                            let on_landing = payload.url().path() == webkit_migration::LANDING_PATH;
                            match payload.event() {
                                PageLoadEvent::Finished if on_landing => webkit_migration::landed(window),
                                PageLoadEvent::Started if !on_landing => {
                                    let _ = window.show();
                                }
                                _ => {}
                            }
                        }
                    })
                    .title(app.package_info().name.clone())
                    .visible(!migrating)
                    .inner_size(1440.0, 900.0)
                    .min_inner_size(900.0, 600.0)
                    .on_navigation(move |url| {
                        let in_app = match (url.scheme(), url.host_str()) {
                            ("mailto" | "tel", _) => false,
                            (_, Some(host)) => app_hosts.iter().any(|h| h == host),
                            (_, None) => true,
                        };
                        if !in_app {
                            // off the UI thread: opening can wait on xdg-open
                            let handle = handle.clone();
                            let url = url.to_string();
                            std::thread::spawn(move || {
                                if let Err(error) = external::open_url(&handle, &url) {
                                    eprintln!("Opening {url} failed: {error}");
                                }
                            });
                        }
                        in_app
                    });
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true);
            let _webview_window = builder.build()?;
            if !PERSONAL_DESKTOP {
                server::check_on_launch(app.handle(), entry.parse()?);
            }
            #[cfg(all(chromium, target_os = "macos"))]
            if PERSONAL_DESKTOP {
                retry_personal_initial_load(app.handle().clone(), entry.parse()?);
            }
            #[cfg(target_os = "macos")]
            if let Ok(ns_window) = _webview_window.ns_window() {
                place_traffic_lights(ns_window);
            }
            Ok(())
        })
        .build(context)
        .expect("failed to start doop")
        .run(|app, event| {
            #[cfg(all(chromium, target_os = "macos"))]
            if PERSONAL_DESKTOP && matches!(event, tauri::RunEvent::Ready) {
                // The local service starts during setup. Activate the window
                // once the event loop is ready so CEF can present its first
                // document when Launch Services opened the app in the background.
                focus_main_window(app);
            }
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                claude::shutdown(&app.state::<claude::ClaudeState>());
                cli_agents::shutdown(&app.state::<cli_agents::CliAgentState>());
                codex_chat::shutdown(&app.state::<codex_chat::CodexChatState>());
                #[cfg(target_os = "macos")]
                if let Some(service) = app.try_state::<personal_service::PersonalService>() {
                    service.stop();
                }
                updates::install_on_quit(app);
            }
        });
}
