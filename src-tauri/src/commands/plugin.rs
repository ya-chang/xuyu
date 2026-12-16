// 插件 / 主题 / 气泡 / 服务商相关命令（1.1.0）。
// 所有落盘与校验都在 plugin 模块里，这里只做参数解析、对话框与错误包装。

use base64::Engine;
use serde_json::{json, Value};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::plugin;
use crate::store::{json_store, paths};

fn required(params: &Value, key: &str) -> Result<String, String> {
    params
        .get(key)
        .and_then(Value::as_str)
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("缺少参数 {}", key))
}

#[tauri::command]
pub async fn plugin_list() -> Result<Value, String> {
    let plugins = plugin::list_plugins()?;
    let settings = json_store::get_settings();
    let active_theme = settings
        .get("theme")
        .and_then(Value::as_str)
        .unwrap_or("default")
        .to_string();
    Ok(json!({ "plugins": plugins, "activeTheme": active_theme }))
}

#[tauri::command]
pub async fn plugin_theme(params: Value) -> Result<Value, String> {
    let id = required(&params, "id")?;
    let payload = plugin::plugin_theme_payload_in(&paths::plugins_dir(), &id)?;
    serde_json::to_value(payload).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn theme_select(params: Value) -> Result<Value, String> {
    let id = required(&params, "id")?;
    plugin::select_theme(&id)
}

#[tauri::command]
pub async fn plugin_install_data(params: Value) -> Result<Value, String> {
    let raw = required(&params, "data")?;
    let encoded = raw.split_once(";base64,").map(|(_, rest)| rest).unwrap_or(raw.as_str());
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "插件文件内容不是合法 base64".to_string())?;
    if bytes.len() as u64 > 20 * 1024 * 1024 {
        return Err("插件包超过 20 MB，已拒绝安装".to_string());
    }
    let info = tokio::task::spawn_blocking(move || plugin::install_zip(&bytes))
        .await
        .map_err(|error| format!("安装任务失败：{}", error))??;
    import_sticker_pack_if_needed(&info)?;
    serde_json::to_value(info).map_err(|error| error.to_string())
}

/// sticker-pack 安装成功后把贴纸导入图库（标签随包分发、导入即用、可改）。
fn import_sticker_pack_if_needed(info: &plugin::PluginInfo) -> Result<(), String> {
    if info.kind != "sticker-pack" {
        return Ok(());
    }
    let items = plugin::sticker_pack_items(&info.id)?;
    crate::store::sticker_store::import_pack(&info.id, &items)?;
    Ok(())
}

#[tauri::command]
pub async fn plugin_install_url(params: Value) -> Result<Value, String> {
    let url = required(&params, "url")?;
    let info = plugin::install_url(&url).await?;
    import_sticker_pack_if_needed(&info)?;
    serde_json::to_value(info).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_install_dialog(app: AppHandle) -> Result<Value, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel::<Option<tauri_plugin_dialog::FilePath>>();
    app.dialog()
        .file()
        .set_title("选择 .xuyu-plugin 插件包")
        .add_filter("絮语插件", &["xuyu-plugin", "zip"])
        .pick_file(move |chosen| {
            let _ = sender.send(chosen);
        });
    let chosen = receiver
        .await
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "已取消安装".to_string())?;
    let path = chosen
        .into_path()
        .map_err(|error| format!("插件路径无效：{}", error))?;
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|error| format!("读取插件失败：{}", error))?;
    if bytes.len() as u64 > 20 * 1024 * 1024 {
        return Err("插件包超过 20 MB，已拒绝安装".to_string());
    }
    let info = tokio::task::spawn_blocking(move || plugin::install_zip(&bytes))
        .await
        .map_err(|error| format!("安装任务失败：{}", error))??;
    import_sticker_pack_if_needed(&info)?;
    serde_json::to_value(info).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_uninstall(params: Value) -> Result<Value, String> {
    let id = required(&params, "id")?;
    plugin::uninstall(&id)?;
    // 卸载表情包时清掉它导入的贴纸（只删本包条目）
    let _ = crate::store::sticker_store::remove_pack(&id);
    Ok(json!({ "ok": true }))
}

#[tauri::command]
pub async fn plugin_set_enabled(params: Value) -> Result<Value, String> {
    let id = required(&params, "id")?;
    let enabled = params
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(|| "缺少参数 enabled".to_string())?;

    let plugins = plugin::list_plugins()?;
    let target = plugins
        .iter()
        .find(|item| item.id == id)
        .ok_or_else(|| format!("插件未安装：{}", id))?;

    if target.kind == "theme" {
        if enabled {
            // 主题包走单选逻辑：启用它就等于选中它，其他主题自动停用
            return plugin::select_theme(&format!("plugin:{}", id));
        }
        let active = json_store::get_settings()
            .get("theme")
            .and_then(Value::as_str)
            .unwrap_or("default")
            .to_string();
        plugin::set_enabled_in(&paths::plugins_dir(), &id, false, &[])?;
        if active == format!("plugin:{}", id) {
            return plugin::select_theme("default");
        }
        return Ok(json!({ "theme": active, "enabled": false }));
    }

    plugin::set_enabled(&id, enabled)?;
    Ok(json!({ "enabled": enabled }))
}

#[tauri::command]
pub async fn plugin_create_local(params: Value) -> Result<Value, String> {
    let name = required(&params, "name")?;
    let rules = required(&params, "rules")?;
    let order = params.get("order").and_then(Value::as_i64).unwrap_or(0) as i32;
    let info = tokio::task::spawn_blocking(move || plugin::create_local_pack(&name, &rules, order))
        .await
        .map_err(|error| format!("创建失败：{}", error))??;
    serde_json::to_value(info).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_update_local(params: Value) -> Result<Value, String> {
    let id = required(&params, "id")?;
    let name = required(&params, "name")?;
    let rules = required(&params, "rules")?;
    let order = params.get("order").and_then(Value::as_i64).unwrap_or(0) as i32;
    let info = tokio::task::spawn_blocking(move || plugin::update_local_pack(&id, &name, &rules, order))
        .await
        .map_err(|error| format!("保存失败：{}", error))??;
    serde_json::to_value(info).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_fork(params: Value) -> Result<Value, String> {
    let id = required(&params, "id")?;
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let info = tokio::task::spawn_blocking(move || plugin::fork_prompt_pack(&id, &name))
        .await
        .map_err(|error| format!("复制失败：{}", error))??;
    serde_json::to_value(info).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_export(app: AppHandle, params: Value) -> Result<Value, String> {
    let id = required(&params, "id")?;
    let suggested = params
        .get("fileName")
        .and_then(Value::as_str)
        .unwrap_or("plugin")
        .to_string();
    let (sender, receiver) = tokio::sync::oneshot::channel::<Option<tauri_plugin_dialog::FilePath>>();
    app.dialog()
        .file()
        .set_title("导出 .xuyu-plugin")
        .set_file_name(format!("{}.xuyu-plugin", suggested))
        .add_filter("絮语插件", &["xuyu-plugin"])
        .save_file(move |chosen| {
            let _ = sender.send(chosen);
        });
    let chosen = receiver
        .await
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "已取消导出".to_string())?;
    let path = chosen
        .into_path()
        .map_err(|error| format!("导出路径无效：{}", error))?;
    let target = path.clone();
    let saved = tokio::task::spawn_blocking(move || plugin::export_plugin_in(&paths::plugins_dir(), &id, &target))
        .await
        .map_err(|error| format!("导出任务失败：{}", error))??;
    Ok(json!({ "path": saved }))
}

#[tauri::command]
pub async fn plugin_registry(params: Value) -> Result<Value, String> {
    let url = required(&params, "url")?;
    plugin::fetch_registry(&url).await
}

// P1：免费 token / 活动公告板。拉取同域 notices.json（前端做三级兜底与解析）。
#[tauri::command]
pub async fn notice_list(params: Value) -> Result<Value, String> {
    let url = required(&params, "url")?;
    plugin::fetch_notices(&url).await
}

#[tauri::command]
pub async fn bubble_save(params: Value) -> Result<Value, String> {
    let data_url = required(&params, "dataUrl")?;
    let slice = params.get("slice").and_then(Value::as_u64).unwrap_or(8) as u32;
    plugin::save_bubble(&data_url, slice)
}

#[tauri::command]
pub async fn bubble_clear() -> Result<bool, String> {
    plugin::clear_bubble()
}

#[tauri::command]
pub async fn bubble_info() -> Result<Value, String> {
    plugin::bubble_info()
}

#[tauri::command]
pub async fn provider_update(params: Value) -> Result<Value, String> {
    let url = required(&params, "url")?;
    plugin::update_providers(&url).await
}

#[tauri::command]
pub async fn provider_overrides() -> Result<Value, String> {
    let value = plugin::load_provider_overrides();
    Ok(if value.is_null() { json!({}) } else { value })
}

/// 用户常把完整端点粘进「baseUrl」，这里统一去掉结尾的 /chat/completions 与多余斜杠。
fn normalize_provider_base(base: &str) -> String {
    let trimmed = base.trim().trim_end_matches('/');
    let stripped = trimmed
        .strip_suffix("/chat/completions")
        .unwrap_or(trimmed);
    stripped.trim_end_matches('/').to_string()
}

/// 从服务商的 OpenAI 兼容 `/models` 接口拉取可用模型，供新建/编辑角色时刷新列表。
/// 只接受 http/https；API Key 可空（本地网关常免密）。
#[tauri::command]
pub async fn provider_models(params: Value) -> Result<Value, String> {
    let base_url = required(&params, "baseUrl")?;
    if !(base_url.starts_with("https://") || base_url.starts_with("http://")) {
        return Err("服务商地址必须以 http:// 或 https:// 开头".to_string());
    }
    let api_key = params
        .get("apiKey")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let url = format!("{}/models", normalize_provider_base(&base_url));

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|error| format!("网络客户端初始化失败：{}", error))?;
    let mut request = client.get(&url);
    if !api_key.is_empty() {
        request = request.header("Authorization", format!("Bearer {}", api_key));
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("获取模型列表失败：{}（请检查地址与网络）", error))?;
    if !response.status().is_success() {
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        let hint = if status == 401 || status == 403 {
            "，请检查 API Key"
        } else if status == 404 {
            "，该地址可能不是 OpenAI 兼容接口"
        } else {
            ""
        };
        return Err(format!(
            "获取模型列表失败：HTTP {}{} {}",
            status,
            hint,
            text.chars().take(200).collect::<String>()
        ));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|error| format!("模型列表不是合法 JSON：{}", error))?;

    let raw_items: Vec<&Value> = if let Some(items) = body.get("data").and_then(Value::as_array) {
        items.iter().collect()
    } else if let Some(items) = body.get("models").and_then(Value::as_array) {
        items.iter().collect()
    } else if let Some(items) = body.as_array() {
        items.iter().collect()
    } else {
        return Err("模型列表格式无法识别（期望 data/models 数组）".to_string());
    };

    let mut models: Vec<String> = Vec::new();
    for item in raw_items {
        let id = item
            .as_str()
            .map(|value| value.to_string())
            .or_else(|| item.get("id").and_then(Value::as_str).map(|v| v.to_string()))
            .or_else(|| item.get("name").and_then(Value::as_str).map(|v| v.to_string()))
            .unwrap_or_default()
            .trim()
            .to_string();
        if id.is_empty() || id.len() > 200 {
            continue;
        }
        if !models.contains(&id) {
            models.push(id);
        }
        if models.len() >= 300 {
            break;
        }
    }
    models.sort_by_key(|value| value.to_lowercase());
    Ok(json!({ "models": models }))
}

fn short_body(text: &str, limit: usize) -> String {
    let trimmed = text.trim().replace(['\r', '\n'], " ");
    let mut out: String = trimmed.chars().take(limit).collect();
    if trimmed.chars().count() > limit {
        out.push('…');
    }
    out
}

/// 用真实模型发一次最小请求，验证 baseUrl / API Key / 模型名是否可用。
/// 新建角色页的「测试连接」用它：成功返回模型的原样回复，失败返回上游原始报错，
/// 避免用户在聊天里只看到笼统的「AI 服务不可用」却不知道该改哪里。
#[tauri::command]
pub async fn provider_probe(params: Value) -> Result<Value, String> {
    let base_url = required(&params, "baseUrl")?;
    if !(base_url.starts_with("https://") || base_url.starts_with("http://")) {
        return Err("服务商地址必须以 http:// 或 https:// 开头".to_string());
    }
    let model = required(&params, "model")?;
    if model.trim().is_empty() {
        return Err("请先填写模型名称".to_string());
    }
    let api_key = params
        .get("apiKey")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let url = format!(
        "{}/chat/completions",
        normalize_provider_base(&base_url)
    );

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|error| format!("网络客户端初始化失败：{}", error))?;
    let mut request = client.post(&url).json(&serde_json::json!({
        "model": model.trim(),
        "messages": [{ "role": "user", "content": "ping" }],
        "max_tokens": 16,
        "stream": false
    }));
    if !api_key.is_empty() {
        request = request.header("Authorization", format!("Bearer {}", api_key));
    }
    let started = std::time::Instant::now();
    let response = request
        .send()
        .await
        .map_err(|error| format!("连接失败：{}（请检查地址、网络或代理）", error))?;
    let latency = started.elapsed().as_millis() as u64;
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        let hint = match status {
            401 | 403 => "，API Key 无效或无权限",
            404 => "，地址或路径不对（一般应以 /v1 结尾）",
            429 => "，请求过于频繁或额度受限",
            _ => "",
        };
        return Err(format!(
            "HTTP {}{}：{}",
            status,
            hint,
            short_body(&text, 240)
        ));
    }
    let body: Value = serde_json::from_str(&text)
        .map_err(|error| format!("返回内容不是合法 JSON：{}｜{}", error, short_body(&text, 160)))?;
    let reply = body
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|message| message.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    Ok(json!({
        "ok": true,
        "model": body.get("model").and_then(Value::as_str).unwrap_or(model.trim()),
        "reply": short_body(&reply, 80),
        "latencyMs": latency
    }))
}
