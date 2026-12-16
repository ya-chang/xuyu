// 前端 5 个硬编码通道：
// emoji:get-config / emoji:update-config → KV 键 emoji.<id>.config
// notification:settings-updated → KV 键 notification.settings（真持久化）
// test-notification → tauri plugin-notification 真发系统通知

use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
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
/// 仅桌面：Android/iOS 是单 WebView，不支持第二 WebviewWindow。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn ensure_notification_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    if let Some(win) = app.get_webview_window(NOTIFY_WIN) {
        position_bottom_right(app, &win);
        return Ok(win);
    }
    let win = WebviewWindowBuilder::new(app, NOTIFY_WIN, WebviewUrl::App("notification.html".into()))
        .title("絮语通知")
        .inner_size(340.0, 84.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focusable(false)
        .resizable(false)
        .visible(false)
        .build()
        .map_err(|error| format!("创建通知窗口失败: {error}"))?;
    position_bottom_right(app, &win);
    Ok(win)
}

// 多屏时把弹窗钉在主窗所在屏幕的右下角（而不是固定主屏），避免跑到另一块屏。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn position_bottom_right(app: &AppHandle, win: &tauri::WebviewWindow) {
    let monitor = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| win.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let screen = monitor.size();
        let scale = monitor.scale_factor();
        let margin = 18.0 * scale;
        let x = (screen.width as f64 - 340.0 * scale - margin) as i32;
        // 往上抬一点，别贴太靠屏幕底边
        let y = (screen.height as f64 - 84.0 * scale - margin - 28.0 * scale) as i32;
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
}

// 同一时刻只闪一组托盘，避免连发消息时多个闪烁线程打架。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
static TRAY_BLINKING: AtomicBool = AtomicBool::new(false);

/// 托盘图标「一闪一闪」：可见/隐藏快速切换数次。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn flash_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("xuyu-tray") else { return };
    if TRAY_BLINKING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        for _ in 0..4 {
            let _ = tray.set_visible(false);
            std::thread::sleep(Duration::from_millis(160));
            let _ = tray.set_visible(true);
            std::thread::sleep(Duration::from_millis(160));
        }
        TRAY_BLINKING.store(false, Ordering::SeqCst);
    });
}

// 连发消息时只认最新一条的收起计时，旧计时器不提前关掉新弹窗。
static NOTIFY_SEQ: AtomicU64 = AtomicU64::new(0);

/// 真实消息通知：右下角弹出胶囊 + 托盘闪烁，几秒后自动收起。
/// 移动端（Android/iOS）降级为系统通知：无独立弹窗、无托盘。
#[tauri::command]
pub async fn show_notification(app: AppHandle, params: Value) -> Result<bool, String> {
    show_notification_inner(app, params).await
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
async fn show_notification_inner(app: AppHandle, params: Value) -> Result<bool, String> {
    let win = ensure_notification_window(&app)?;
    let stay_secs = params
        .get("settings")
        .and_then(|settings| settings.get("screenStaySeconds"))
        .and_then(|value| value.as_u64())
        .unwrap_or(5)
        .clamp(2, 15);
    // 直接把数据喂给页面 window.__showNotification（win.eval 比事件总线可靠，不依赖 listen 就绪时序）。
    // 同时写一份 __pendingNotification 兜底：即便页面脚本此刻还没加载完，等它跑起来也会补显，杜绝空窗。
    let payload = serde_json::to_string(&params).unwrap_or_else(|_| "{}".to_string());
    let _ = win.eval(&format!(
        "window.__pendingNotification = {p}; window.__showNotification && window.__showNotification({p});",
        p = payload
    ));
    // 给填充一点落地时间再亮窗，避免「先弹空框、内容后到」。
    tokio::time::sleep(std::time::Duration::from_millis(60)).await;
    let _ = win.show();
    let _ = app.emit("notification:show", &params);
    flash_tray(&app);
    let seq = NOTIFY_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let hide_app = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(stay_secs)).await;
        if NOTIFY_SEQ.load(Ordering::SeqCst) != seq {
            return; // 已经有更新的通知，交给它收起
        }
        if let Some(win) = hide_app.get_webview_window(NOTIFY_WIN) {
            let _ = hide_app.emit("notification:hide", json!({}));
            tokio::time::sleep(Duration::from_millis(320)).await;
            let _ = win.hide();
        }
    });
    Ok(true)
}

/// 移动端消息通知：单 WebView 无右下角胶囊/托盘，走系统通知（与 test_notification 同链路）。
#[cfg(any(target_os = "android", target_os = "ios"))]
async fn show_notification_inner(app: AppHandle, params: Value) -> Result<bool, String> {
    let character_name = params
        .get("characterName")
        .and_then(Value::as_str)
        .unwrap_or("絮语");
    let content = params.get("content").and_then(Value::as_str).unwrap_or("");
    app.notification()
        .builder()
        .title(format!("{} 的消息", character_name))
        .body(content)
        .show()
        .map_err(|error| format!("通知发送失败: {}", error))?;
    Ok(true)
}
