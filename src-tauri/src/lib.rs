pub mod commands;
pub mod engine;
pub mod plugin;
pub mod store;
pub mod tts;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // 统一数据根目录：tauri::Manager::app_data_dir()
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::current_dir().unwrap_or_default());
            store::paths::init(&data_dir);

            // 2.1.1 真托盘：「最小化到后台」隐藏窗口后，托盘左键唤回主窗口，右键菜单可退出。
            let menu_show =
                MenuItem::with_id(app, "show", "打开絮语", true, None::<&str>)?;
            let menu_quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&menu_show, &menu_quit])?;
            let mut tray_builder = TrayIconBuilder::with_id("xuyu-tray")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip("絮语 Xuyu")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    // 走正常关窗路径（CloseRequested 不拦截），触发 beforeunload 落盘后退出
                    "quit" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.close();
                        } else {
                            app.exit(0);
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;
            // 2.2.0：预创建通知弹窗（隐藏），避免首条通知因窗口加载竞态而丢失。
            let notify_handle = app.handle().clone();
            let _ = commands::extra::ensure_notification_window(&notify_handle);
            Ok(())
        })
        // 主窗口真关闭（关闭应用程序 / 托盘退出）时，把预建的通知窗一并关掉并退出。
        // 否则通知窗会把应用「吊着」不退出，托盘图标就残留在系统托盘里，得手动点托盘退出才消失。
        // 用 Destroyed（beforeunload 已落盘完成）再退出，安全。
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::Destroyed = event {
                    if let Some(notify) = window.app_handle().get_webview_window("notification") {
                        let _ = notify.close();
                    }
                    window.app_handle().exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            // 阶段 1：ping
            commands::chat::ping,
            // 阶段 2：18 个白名单通道
            commands::chat::chat_send,
            commands::chat::chat_history,
            commands::chat::chat_export,
            commands::character::character_list,
            commands::character::character_active,
            commands::character::character_create,
            commands::character::character_switch,
            commands::character::character_update,
            commands::character::character_delete,
            // 1.4.0：角色分享包（.xuyu-share）
            commands::character::character_share_export,
            commands::character::character_share_import,
            commands::settings::settings_get,
            commands::settings::settings_update,
            commands::settings::data_dir,
            commands::settings::user_load_profile,
            commands::settings::user_save_profile,
            commands::avatar::avatar_load,
            commands::avatar::avatar_save,
            commands::settings::kv_get,
            commands::settings::kv_set,
            // 阶段 3：5 个硬编码通道
            commands::extra::emoji_get_config,
            commands::extra::emoji_update_config,
            commands::extra::notification_settings_updated,
            commands::extra::notification_clicked,
            commands::extra::notification_hidden,
            commands::extra::test_notification,
            // 2.2.0：消息通知弹窗（右下角胶囊）+ 托盘闪烁
            commands::extra::show_notification,
            // 1.1.0：插件系统 / 主题 / 气泡 / 服务商外置
            commands::plugin::plugin_list,
            commands::plugin::plugin_theme,
            commands::plugin::theme_select,
            commands::plugin::plugin_install_data,
            commands::plugin::plugin_install_url,
            commands::plugin::plugin_install_dialog,
            commands::plugin::plugin_uninstall,
            commands::plugin::plugin_set_enabled,
            commands::plugin::plugin_create_local,
            commands::plugin::plugin_update_local,
            commands::plugin::plugin_fork,
            commands::plugin::plugin_export,
            commands::plugin::plugin_registry,
      commands::plugin::notice_list,
            commands::plugin::bubble_save,
            commands::plugin::bubble_clear,
            commands::plugin::bubble_info,
            commands::plugin::provider_update,
            commands::plugin::provider_overrides,
            commands::plugin::provider_models,
            commands::plugin::provider_probe,
            // 1.5.0：表情图库引擎
            commands::sticker::sticker_list,
            commands::sticker::sticker_add,
            commands::sticker::sticker_update,
            commands::sticker::sticker_delete,
            commands::sticker::sticker_search,
            commands::sticker::sticker_settings,
            commands::sticker::sticker_touch,
            // 1.5.1：红包/转账虚拟账本
            commands::redpacket::redpacket_ledger,
            commands::redpacket::redpacket_record,
            commands::redpacket::redpacket_adjust,
            // 1.6.0：朋友圈（一期，手动发动态）
            commands::moments::moments_list,
            commands::moments::moments_publish,
            commands::moments::moments_delete,
            // 2.0.0：TTS 语音线（SAPI 默认 + 云端可选）
            commands::tts::tts_voices,
            commands::tts::tts_speak,
            commands::tts::tts_stop
        ])
        .build(tauri::generate_context!())
        .expect("絮语 Xuyu 应用启动失败");
    // 退出前主动移除托盘图标：Windows 上直接退出会把图标残留在系统托盘（要等刷新才消失）。
    // remove_tray_by_id 把托盘从资源表取出并返回它，drop 时底层发 Shell_NotifyIcon(NIM_DELETE)，干净摘除。
    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let _ = app_handle.remove_tray_by_id("xuyu-tray");
        }
    });
}

/// 托盘唤回：显示并聚焦主窗口（窗口被 hide 时仍在，只是不可见）。
fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}
