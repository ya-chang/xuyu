// settings:get / update、kv:get / set、user:loadProfile / saveProfile
// 与 Electron 版 kvStore.ts 共用同一份 global/settings.json 与 kv.json。

use serde_json::{json, Value};

use crate::store::json_store;

fn profile_from_kv() -> Value {
    let stored = json_store::get_kv("userProfile");
    if stored.is_object() {
        stored
    } else {
        json!({ "avatar": "👤", "name": "" })
    }
}

#[tauri::command]
pub async fn settings_get() -> Result<Value, String> {
    Ok(json_store::get_settings())
}

#[tauri::command]
pub async fn settings_update(updates: Value) -> Result<Value, String> {
    json_store::update_settings(&updates)
}

#[tauri::command]
pub async fn kv_get(key: String) -> Result<Value, String> {
    Ok(json_store::get_kv(&key))
}

#[tauri::command]
pub async fn kv_set(key: String, value: Value) -> Result<bool, String> {
    json_store::set_kv(&key, &value)
}

#[tauri::command]
pub async fn user_load_profile() -> Result<Value, String> {
    Ok(profile_from_kv())
}

#[tauri::command]
pub async fn user_save_profile(params: Value) -> Result<Value, String> {
    // 原子合并：昵称和头像可能同时写（昵称输入框每敲一下就会保存一次），
    // 拆成 get + set 两步时后写者会拿旧快照把前一个字段覆盖掉。
    let saved = json_store::mutate_kv("userProfile", |profile| {
        if !profile.is_object() {
            *profile = json!({ "avatar": "👤", "name": "" });
        }
        if let Some(map) = profile.as_object_mut() {
            if let Some(avatar) = params.get("avatar").and_then(Value::as_str) {
                map.insert("avatar".to_string(), json!(avatar));
            }
            if let Some(name) = params.get("name").and_then(Value::as_str) {
                map.insert("name".to_string(), json!(name));
            }
            // 朋友圈封面签名（纯增量）：可选字符串，空串表示清空
            if let Some(signature) = params.get("signature").and_then(Value::as_str) {
                map.insert("signature".to_string(), json!(signature));
            }
        }
    })?;
    Ok(saved)
}

/// 本地数据根目录（app_data_dir），设置面板展示「本地数据位置」用。
#[tauri::command]
pub async fn data_dir() -> Result<String, String> {
    Ok(crate::store::paths::base().to_string_lossy().into_owned())
}
