// 角色配置读写：YAML config.yaml 保持原格式，字段与 CharacterManager.ts 的 CharacterConfig 一致。
// 未识别字段经 flatten 保留，避免角色 update 后丢失扩展配置。

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::sync::{Mutex, OnceLock};

use crate::store::paths;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterConfig {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub avatar: String,
    #[serde(default)]
    pub persona: String,
    #[serde(default)]
    pub traits: Vec<String>,
    /// 1.1.0 提示词包：YAML 里写作 promptPacks，按数组顺序参与拼 prompt。
    #[serde(default)]
    pub prompt_packs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catchphrase: Option<String>,
    #[serde(default = "default_provider")]
    pub provider: String,
    #[serde(default = "default_model")]
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(default = "default_temperature")]
    pub temperature: f64,
    #[serde(default = "default_max_tokens")]
    pub max_tokens: u64,
    #[serde(default)]
    pub tts_enabled: bool,
    #[serde(default)]
    pub tts_voice: String,
    #[serde(default)]
    pub tts_voice_name: String,
    /// 2.0：每角色语速（SAPI 刻度 -10..=10），None = 跟随全局
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tts_rate: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tts_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tts_voice_design_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tts_clone_audio_name: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(flatten)]
    pub extra: HashMap<String, Value>,
}

fn default_provider() -> String {
    "deepseek".to_string()
}

fn default_model() -> String {
    "deepseek-chat".to_string()
}

fn default_temperature() -> f64 {
    0.85
}

fn default_max_tokens() -> u64 {
    1024
}

impl Default for CharacterConfig {
    fn default() -> Self {
        let now = Utc::now().to_rfc3339();
        Self {
            id: String::new(),
            name: String::new(),
            avatar: String::new(),
            persona: String::new(),
            traits: Vec::new(),
            prompt_packs: Vec::new(),
            catchphrase: None,
            provider: default_provider(),
            model: default_model(),
            api_key: None,
            base_url: None,
            temperature: default_temperature(),
            max_tokens: default_max_tokens(),
            tts_enabled: false,
            tts_voice: String::new(),
            tts_voice_name: String::new(),
            tts_rate: None,
            tts_model: None,
            tts_voice_design_prompt: None,
            tts_clone_audio_name: None,
            created_at: now.clone(),
            updated_at: now,
            extra: HashMap::new(),
        }
    }
}

struct Inner {
    characters: HashMap<String, CharacterConfig>,
    active_id: Option<String>,
    initialized: bool,
}

pub struct CharacterStore {
    inner: Mutex<Inner>,
}

static STORE: OnceLock<CharacterStore> = OnceLock::new();

pub fn manager() -> &'static CharacterStore {
    STORE.get_or_init(|| CharacterStore {
        inner: Mutex::new(Inner {
            characters: HashMap::new(),
            active_id: None,
            initialized: false,
        }),
    })
}

fn now() -> String {
    Utc::now().to_rfc3339()
}

fn save_config(config: &CharacterConfig) -> Result<(), String> {
    let dir = paths::character_dir(&config.id);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    // apiKey 落盘前 DPAPI 加密：内存是明文（引擎要用），磁盘是 dpapi: 密文（配置被拷走也解不开）。
    let mut stored = config.clone();
    stored.api_key = crate::store::secret::protect_opt(&config.api_key);
    let yaml = serde_yaml::to_string(&stored).map_err(|error| error.to_string())?;
    fs::write(dir.join("config.yaml"), yaml).map_err(|error| error.to_string())
}

fn save_active(active_id: Option<&str>) {
    let value = json!({ "activeCharacterId": active_id });
    let _ = crate::store::json_store::write(&paths::active_character_path(), &value);
}

/// 把 config.yaml 里内联的 base64 头像迁到 avatars/ 目录，并在 kv 里补一份。
///
/// 背景：早期版本把整段 dataUrl 写进 avatar 字段，导致 `character:list` 每次都要
/// 序列化并传输几十 KB 的 base64（发每条消息前都会调一次 list）。迁移后 config 只留
/// emoji 兜底，图片走文件；列表页/聊天窗口读 kv 的 char-avatar-<id>，显示不变。
/// 落盘失败时保留原值，绝不为了「干净」丢用户头像。
fn migrate_inline_avatar(mut config: CharacterConfig) -> CharacterConfig {
    if !config.avatar.starts_with("data:image/") {
        return config;
    }
    let data_url = config.avatar.clone();
    if crate::commands::avatar::write_data_url(&config.id, &data_url).is_err() {
        return config;
    }
    let _ = crate::store::json_store::set_kv(
        &format!("char-avatar-{}", config.id),
        &json!(data_url),
    );
    config.avatar = "🌸".to_string();
    let _ = save_config(&config);
    config
}

impl CharacterStore {
    fn ensure_initialized(&self) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|error| error.to_string())?;
        if inner.initialized {
            return Ok(());
        }
        inner.initialized = true;
        let root = paths::characters_dir();
        let entries = match fs::read_dir(&root) {
            Ok(entries) => entries,
            Err(_) => return Ok(()),
        };
        for entry in entries.flatten() {
            let config_path = entry.path().join("config.yaml");
            if !config_path.is_file() {
                continue;
            }
            match fs::read_to_string(&config_path) {
                Ok(text) => match serde_yaml::from_str::<CharacterConfig>(&text) {
                    Ok(config) if !config.id.is_empty() && !config.name.is_empty() => {
                        let mut config = migrate_inline_avatar(config);
                        // 从磁盘读入内存时解密 apiKey（旧明文透传），内存持有明文供引擎使用。
                        config.api_key = crate::store::secret::unprotect_opt(&config.api_key);
                        inner.characters.insert(config.id.clone(), config);
                    }
                    _ => continue,
                },
                Err(_) => continue,
            }
        }

        let active_value = crate::store::json_store::read_value(&paths::active_character_path());
        if let Some(id) = active_value
            .get("activeCharacterId")
            .and_then(Value::as_str)
        {
            if inner.characters.contains_key(id) {
                inner.active_id = Some(id.to_string());
            }
        }

        if inner.characters.is_empty() {
            let default = Self::build_from_params(&json!({
                "name": "小薇",
                "avatar": "🌸",
                "persona": "你是用户的小薇，温柔体贴，像真人聊天一样自然回应。回复不要太长。",
                "traits": ["温柔", "体贴"],
                "catchphrase": "嗯嗯~",
                "provider": "deepseek",
                "model": "deepseek-chat"
            }))?;
            save_config(&default)?;
            inner.characters.insert(default.id.clone(), default);
        }
        Ok(())
    }

    fn build_from_params(params: &Value) -> Result<CharacterConfig, String> {
        let string = |key: &str| -> Option<String> {
            params
                .get(key)
                .and_then(Value::as_str)
                .map(|value| value.to_string())
        };
        let traits = params
            .get("traits")
            .and_then(Value::as_array)
            .map(|values| {
                values
                    .iter()
                    .filter_map(Value::as_str)
                    .map(|value| value.to_string())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let config = CharacterConfig {
            id: format!("char_{}", Utc::now().timestamp_millis()),
            name: string("name").unwrap_or_default(),
            avatar: string("avatar").unwrap_or_default(),
            persona: string("persona").unwrap_or_default(),
            traits,
            prompt_packs: params
                .get("promptPacks")
                .and_then(Value::as_array)
                .map(|values| {
                    values
                        .iter()
                        .filter_map(Value::as_str)
                        .map(|value| value.to_string())
                        .collect()
                })
                .unwrap_or_default(),
            catchphrase: string("catchphrase"),
            provider: string("provider").unwrap_or_else(default_provider),
            model: string("model").unwrap_or_else(default_model),
            api_key: string("apiKey"),
            base_url: string("baseUrl"),
            tts_voice: string("ttsVoice").unwrap_or_default(),
            tts_voice_name: string("ttsVoiceName").unwrap_or_default(),
            tts_rate: params
                .get("ttsRate")
                .and_then(Value::as_i64)
                .map(|rate| rate as i32),
            tts_model: string("ttsModel"),
            ..CharacterConfig::default()
        };
        Ok(config)
    }

    /// 按创建时间升序返回；前端逐条置顶后得到「最新创建的排最前」的稳定顺序。
    /// 原实现直接吐 HashMap::values()，每次启动顺序随机，聊天列表会跳来跳去。
    pub fn list(&self) -> Result<Vec<CharacterConfig>, String> {
        self.ensure_initialized()?;
        let inner = self.inner.lock().map_err(|error| error.to_string())?;
        let mut items: Vec<CharacterConfig> = inner.characters.values().cloned().collect();
        items.sort_by(|a, b| {
            a.created_at
                .cmp(&b.created_at)
                .then_with(|| a.name.cmp(&b.name))
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(items)
    }

    pub fn get(&self, id: &str) -> Result<Option<CharacterConfig>, String> {
        self.ensure_initialized()?;
        let inner = self.inner.lock().map_err(|error| error.to_string())?;
        Ok(inner.characters.get(id).cloned())
    }

    pub fn active(&self) -> Result<Option<CharacterConfig>, String> {
        self.ensure_initialized()?;
        let inner = self.inner.lock().map_err(|error| error.to_string())?;
        Ok(inner
            .active_id
            .as_ref()
            .and_then(|id| inner.characters.get(id))
            .cloned())
    }

    pub fn create(&self, params: &Value) -> Result<CharacterConfig, String> {
        self.ensure_initialized()?;
        // 先拿锁再生成 id：id 由毫秒时间戳派生，同一毫秒内的两次创建会撞成同一个目录，
        // 后者把前者 config.yaml 覆盖掉（原并发测试里 8 次创建只剩 5~6 个角色）。
        let mut inner = self.inner.lock().map_err(|error| error.to_string())?;
        let mut config = Self::build_from_params(params)?;
        let mut attempt = 0u32;
        while inner.characters.contains_key(&config.id)
            || paths::character_config_path(&config.id).exists()
        {
            attempt += 1;
            config.id = format!("char_{}_{}", Utc::now().timestamp_millis(), attempt);
            if attempt > 1000 {
                return Err("生成角色 id 失败，请重试".to_string());
            }
        }
        save_config(&config)?;
        inner.characters.insert(config.id.clone(), config.clone());
        Ok(config)
    }

    pub fn update(&self, id: &str, updates: &Value) -> Result<CharacterConfig, String> {
        self.ensure_initialized()?;
        let mut inner = self.inner.lock().map_err(|error| error.to_string())?;
        let existing = inner
            .characters
            .get(id)
            .cloned()
            .ok_or_else(|| format!("角色不存在: {}", id))?;

        let mut merged = serde_json::to_value(&existing).map_err(|error| error.to_string())?;
        if let (Some(target), Some(patch)) = (merged.as_object_mut(), updates.as_object()) {
            for (key, value) in patch {
                target.insert(key.clone(), value.clone());
            }
        }
        target_immutable_id(&mut merged, id, &existing.created_at);
        let next: CharacterConfig =
            serde_json::from_value(merged).map_err(|error| error.to_string())?;
        save_config(&next)?;
        inner.characters.insert(id.to_string(), next.clone());
        Ok(next)
    }

    pub fn switch(&self, id: &str) -> Result<bool, String> {
        self.ensure_initialized()?;
        let mut inner = self.inner.lock().map_err(|error| error.to_string())?;
        if !inner.characters.contains_key(id) {
            return Err(format!("角色不存在: {}", id));
        }
        inner.active_id = Some(id.to_string());
        save_active(Some(id));
        Ok(true)
    }

    pub fn delete(&self, id: &str) -> Result<bool, String> {
        self.ensure_initialized()?;
        let mut inner = self.inner.lock().map_err(|error| error.to_string())?;
        if !inner.characters.contains_key(id) {
            return Err(format!("角色不存在: {}", id));
        }
        let config_path = paths::character_config_path(id);
        if config_path.exists() {
            fs::remove_file(&config_path)
                .map_err(|error| format!("删除角色配置失败: {}", error))?;
        }
        // 角色目录里只剩 config.yaml；目录空了再删，不递归
        let dir = paths::character_dir(id);
        if dir.is_dir() {
            let _ = fs::remove_dir(&dir);
        }
        purge_character_data(id);
        inner.characters.remove(id);
        if inner.active_id.as_deref() == Some(id) {
            inner.active_id = None;
            save_active(None);
        }
        Ok(true)
    }
}

/// 删除角色时清掉它的聊天记录、记忆、情感状态与头像文件。
/// 只按已知文件名逐个删除，不做递归删目录、不用通配符（项目硬约束）。
fn purge_character_data(id: &str) {
    let safe = paths::safe_id(id);
    let mut files: Vec<std::path::PathBuf> = vec![
        paths::messages_dir().join(format!("{}.json", safe)),
        paths::emotions_dir().join(format!("{}.json", safe)),
    ];
    let memory_dir = paths::memory_dir().join(&safe);
    files.push(memory_dir.join("persona.json"));
    files.push(memory_dir.join("index.json"));
    files.push(memory_dir.join("text").join("raw.json"));
    files.push(memory_dir.join("text").join("compressed.json"));
    files.push(memory_dir.join("text").join("compressed.json.tmp"));
    for ext in ["png", "jpg", "jpeg", "gif", "webp"] {
        files.push(paths::avatars_dir().join(format!("{}.{}", safe, ext)));
    }
    for path in files {
        if path.is_file() {
            let _ = fs::remove_file(&path);
        }
    }
    // 目录只在已经空掉时移除，避免误删用户自己放进去的文件
    let _ = fs::remove_dir(memory_dir.join("text"));
    let _ = fs::remove_dir(&memory_dir);
}

fn target_immutable_id(merged: &mut Value, id: &str, created_at: &str) {
    if let Some(map) = merged.as_object_mut() {
        map.insert("id".to_string(), json!(id));
        map.insert("createdAt".to_string(), json!(created_at));
        map.insert("updatedAt".to_string(), json!(now()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::json_store;

    fn temp_root(tag: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "moli-char-store-{}-{}-{}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    /// 审计回归：旧版把整段 base64 写在 config.yaml 的 avatar 里，
    /// character:list 每次都要背着图片走 IPC。启动时应迁到 avatars/ + kv。
    #[test]
    fn inline_avatar_is_migrated_to_file_and_kv() {
        let root = temp_root("migrate");
        let _ = fs::create_dir_all(root.join("global"));
        paths::init(&root);
        let base = paths::base();

        let mut config = CharacterConfig::default();
        config.id = "char_migrate_test".to_string();
        config.name = "迁移测试".to_string();
        config.avatar = "data:image/png;base64,iVBORw0KGgo=".to_string();

        let migrated = migrate_inline_avatar(config);
        assert!(
            !migrated.avatar.starts_with("data:image/"),
            "迁移后 config 里不应再留 base64"
        );
        assert!(
            base.join("avatars").join("char_migrate_test.png").is_file(),
            "头像必须落到 avatars/ 目录"
        );
        let kv = json_store::get_kv("char-avatar-char_migrate_test");
        assert!(
            kv.as_str()
                .map(|value| value.starts_with("data:image/png"))
                .unwrap_or(false),
            "kv 里要补一份头像，聊天列表才能显示"
        );
    }

    /// emoji 头像不是内联图片，迁移必须原样放过，不能把「🌸」洗掉。
    #[test]
    fn emoji_avatar_is_left_untouched() {
        let mut config = CharacterConfig::default();
        config.id = "char_emoji_test".to_string();
        config.name = "emoji".to_string();
        config.avatar = "🌸".to_string();
        assert_eq!(migrate_inline_avatar(config).avatar, "🌸");
    }

    /// 2.0 TTS：创建参数要带上每角色音色 / 语速 / 模型。
    #[test]
    fn build_from_params_carries_tts_fields() {
        let params = json!({
            "name": "语音测试",
            "ttsVoice": "Microsoft Huihui Desktop",
            "ttsVoiceName": "慧慧",
            "ttsRate": 3,
            "ttsModel": "tts-1"
        });
        let config = CharacterStore::build_from_params(&params).unwrap();
        assert_eq!(config.tts_voice, "Microsoft Huihui Desktop");
        assert_eq!(config.tts_voice_name, "慧慧");
        assert_eq!(config.tts_rate, Some(3));
        assert_eq!(config.tts_model.as_deref(), Some("tts-1"));
    }

    /// P2 安全：apiKey 落盘必须 DPAPI 加密（磁盘无明文），读回内存是明文供引擎用。
    #[test]
    fn api_key_is_encrypted_on_disk_and_decrypted_in_memory() {
        let root = temp_root("secret");
        let _ = fs::create_dir_all(root.join("global"));
        paths::init(&root);

        let mut config = CharacterConfig::default();
        config.id = "char_secret_test".to_string();
        config.name = "密钥测试".to_string();
        config.api_key = Some("sk-plaintext-secret-123".to_string());

        save_config(&config).unwrap();

        // 磁盘上必须是密文，绝不出现明文 Key
        let raw =
            fs::read_to_string(paths::character_dir("char_secret_test").join("config.yaml")).unwrap();
        assert!(
            !raw.contains("sk-plaintext-secret-123"),
            "config.yaml 明文泄漏 API Key"
        );
        assert!(raw.contains("dpapi:"), "config.yaml 应存 DPAPI 密文");

        // 从磁盘读回 → 解密 → 明文一致
        let loaded = serde_yaml::from_str::<CharacterConfig>(&raw).unwrap();
        let decrypted = crate::store::secret::unprotect_opt(&loaded.api_key).unwrap();
        assert_eq!(decrypted, "sk-plaintext-secret-123");
    }

    /// 2.0 TTS：character:update 的 JSON 合并回环不能丢 tts 字段。
    #[test]
    fn update_merge_roundtrip_keeps_tts_fields() {
        let mut config = CharacterConfig::default();
        config.id = "char_tts_roundtrip".to_string();
        let mut merged = serde_json::to_value(&config).unwrap();
        merged["ttsVoice"] = json!("voice-x");
        merged["ttsRate"] = json!(-2);
        let next: CharacterConfig = serde_json::from_value(merged).unwrap();
        assert_eq!(next.tts_voice, "voice-x");
        assert_eq!(next.tts_rate, Some(-2));
    }
}
