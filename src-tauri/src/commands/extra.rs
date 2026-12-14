// 前端 5 个硬编码通道：
// emoji:get-config / emoji:update-config → KV 键 emoji.<id>.config
// notification:settings-updated → KV 键 notification.settings（真持久化）
// test-notification → tauri plugin-notification 真发系统通知

use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;

use crate::engine::stubs;
use crate::store::json_store;

#[tauri::command]
pub async fn emoji_get_config(id: String) -> Result<Value, String> {
    let key = stubs::emoji_config_storage_key(&id);
    let stored = json_store::get_kv(&key);
    if stored.is_object() {
        Ok(stored)
    } else {
        Ok(json!({ "frequencyMode": "follow_user" }))
    }
}

#[tauri::command]
pub async fn emoji_update_config(id: String, config: Value) -> Result<Value, String> {
    let key = stubs::emoji_config_storage_key(&id);
    json_store::set_kv(&key, &config)?;
    Ok(config)
}

#[tauri::command]
pub async fn notification_settings_updated(settings: Value) -> Result<bool, String> {
    json_store::set_kv("notification.settings", &settings)
}

#[tauri::command]
pub async fn test_notification(app: AppHandle, params: Value) -> Result<bool, String> {
    let character_name = params
        .get("characterName")
        .and_then(Value::as_str)
        .unwrap_or("絮语");
    let content = params
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or("测试消息");
    app.notification()
        .builder()
        .title(format!("{} 的消息", character_name))
        .body(content)
        .show()
        .map_err(|error| format!("通知发送失败: {}", error))?;
    let _ = app.emit("notification:show", &params);
    let hide_app = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let _ = hide_app.emit("notification:hide", json!({}));
    });
    Ok(true)
}

#[tauri::command]
pub async fn notification_clicked(payload: Value) -> Result<bool, String> {
    let _ = payload;
    Ok(true)
}

#[tauri::command]
pub async fn notification_hidden(payload: Value) -> Result<bool, String> {
    let _ = payload;
    Ok(true)
}

// ── 2.2.0 消息通知：桌面右下角胶囊弹窗 + 托盘图标闪烁 ──

const NOTIFY_WIN: &str = "notification";

/// 确保通知窗口存在（无边框、透明、置顶、不进任务栏），并钉在桌面右下角。
pub fn ensure_notification_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    if let Some(win) = app.get_webview_window(NOTIFY_WIN) {
        position_bottom_right(&win);
        return Ok(win);
    }
    let win = WebviewWindowBuilder::new(app, NOTIFY_WIN, WebviewUrl::App("notification.html".into()))
        .title("絮语通知")
        .inner_size(420.0, 92.0)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focusable(false)
        .resizable(false)
        .visible(false)
        .build()
        .map_err(|error| format!("创建通知窗口失败: {error}"))?;
    position_bottom_right(&win);
    Ok(win)
}

fn position_bottom_right(win: &tauri::WebviewWindow) {
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let screen = monitor.size();
        let scale = monitor.scale_factor();
        let margin = 18.0 * scale;
        let x = (screen.width as f64 - 420.0 * scale - margin) as i32;
        let y = (screen.height as f64 - 92.0 * scale - margin) as i32;
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
}

/// 托盘图标「一闪一闪」：可见/隐藏快速切换数次。
fn flash_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("xuyu-tray") else { return };
    std::thread::spawn(move || {
        for _ in 0..4 {
            let _ = tray.set_visible(false);
            std::thread::sleep(Duration::from_millis(160));
            let _ = tray.set_visible(true);
            std::thread::sleep(Duration::from_millis(160));
        }
    });
}

/// 真实消息通知：右下角弹出胶囊 + 托盘闪烁，几秒后自动收起。
#[tauri::command]
pub async fn show_notification(app: AppHandle, params: Value) -> Result<bool, String> {
    let win = ensure_notification_window(&app)?;
    let _ = app.emit("notification:show", &params);
    let _ = win.show();
    flash_tray(&app);
    let hide_app = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        if let Some(win) = hide_app.get_webview_window(NOTIFY_WIN) {
            let _ = hide_app.emit("notification:hide", json!({}));
            tokio::time::sleep(Duration::from_millis(320)).await;
            let _ = win.hide();
        }
    });
    Ok(true)
}
