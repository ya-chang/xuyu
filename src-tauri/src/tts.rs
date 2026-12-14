// TTS 语音服务（2.1.2）：不再使用本机 SAPI 系统语音。朗读源两条链：
// ① 聊天服务商自带 TTS（角色同款 baseUrl/apiKey 调 OpenAI 兼容 /audio/speech）；
// ② 云端 TTS 自填配置（settings.json tts.cloud）。
// apiKey 只存在本机 settings.json / models.yaml，绝不进仓库、不进角色分享包。

use serde::Deserialize;
use serde_json::{json, Value};

// ---------- 配置模型 ----------

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
pub struct CloudTtsConfig {
    #[serde(rename = "baseUrl", default)]
    pub base_url: String,
    #[serde(rename = "apiKey", default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub voice: String,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct TtsConfig {
    /// 全局默认音色（云端 voice id），空串 = 默认 alloy
    #[serde(default)]
    pub voice: String,
    /// 语速，SAPI 刻度 -10..=10（沿用旧刻度）
    #[serde(default)]
    pub rate: i32,
    #[serde(rename = "autoRead", default)]
    pub auto_read: bool,
    /// 云端 TTS 自填配置（聊天服务商自带 TTS 不可用时的后备）
    #[serde(default)]
    pub cloud: CloudTtsConfig,
}

impl Default for TtsConfig {
    fn default() -> Self {
        Self {
            voice: String::new(),
            rate: 0,
            auto_read: false,
            cloud: CloudTtsConfig::default(),
        }
    }
}

impl TtsConfig {
    /// 从 settings.json 里取 tts 块解析；缺块或解析失败都回默认值（不阻断朗读）。
    pub fn from_settings(settings: &Value) -> TtsConfig {
        settings
            .get("tts")
            .cloned()
            .and_then(|block| serde_json::from_value(block).ok())
            .unwrap_or_default()
    }
}

/// 角色级配置（音色/语速/模型可覆盖全局），合并后的最终朗读参数。
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedVoice {
    pub voice: String,
    pub rate: i32,
    pub model: String,
}

/// 合并优先级：角色配置 > 全局 tts 配置。rate 统一夹到 -10..=10。
pub fn resolve(
    tts: &TtsConfig,
    character_voice: &str,
    character_rate: Option<i32>,
    character_model: Option<&str>,
) -> ResolvedVoice {
    let voice = if !character_voice.trim().is_empty() {
        character_voice.trim().to_string()
    } else {
        tts.voice.trim().to_string()
    };
    let rate = character_rate.unwrap_or(tts.rate).clamp(-10, 10);
    let model = character_model
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| tts.cloud.model.trim().to_string());
    ResolvedVoice { voice, rate, model }
}

/// 语速换算：SAPI 刻度 -10..=10 → speed 0.5..=1.5（OpenAI 兼容接口 0.25..4.0 的子集）。
pub fn rate_to_speed(rate: i32) -> f64 {
    1.0 + (rate.clamp(-10, 10) as f64) * 0.05
}

/// /audio/speech 请求体（OpenAI 兼容：model / voice / input / speed / response_format）。
pub fn cloud_request_body(model: &str, voice: &str, text: &str, rate: i32) -> Value {
    json!({
        "model": model,
        "voice": voice,
        "input": text,
        "speed": rate_to_speed(rate),
        "response_format": "mp3",
    })
}

// ---------- 音色与模型兜底（2.1.2：去本机语音，只留云端/服务商音色）----------

/// OpenAI 兼容 /audio/speech 的通用音色预设（聊天服务商自带 TTS 与云端 TTS 共用）。
pub const VOICE_PRESETS: &[(&str, &str)] = &[
    ("alloy", "均衡中性"),
    ("ash", "清晰自然"),
    ("coral", "温暖亲切"),
    ("echo", "沉稳男声"),
    ("fable", "生动叙事"),
    ("nova", "明快女声"),
    ("onyx", "低沉磁性"),
    ("sage", "温和知性"),
    ("shimmer", "柔美清亮"),
];

pub fn voice_presets() -> Vec<(String, String)> {
    VOICE_PRESETS
        .iter()
        .map(|(name, desc)| (name.to_string(), desc.to_string()))
        .collect()
}

/// TTS 模型兜底：角色 ttsModel > 云端配置 model > "tts-1"。
pub fn pick_model(resolved: &str, cloud: &str) -> String {
    let resolved = resolved.trim();
    if !resolved.is_empty() {
        return resolved.to_string();
    }
    let cloud = cloud.trim();
    if !cloud.is_empty() {
        return cloud.to_string();
    }
    "tts-1".to_string()
}

/// 音色兜底：角色音色 > 全局音色 > 云端配置 voice > "alloy"。
pub fn pick_voice(resolved: &str, cloud: &str) -> String {
    let resolved = resolved.trim();
    if !resolved.is_empty() {
        return resolved.to_string();
    }
    let cloud = cloud.trim();
    if !cloud.is_empty() {
        return cloud.to_string();
    }
    "alloy".to_string()
}

// ---------- 远端 TTS（OpenAI 兼容 /audio/speech）----------

/// 请求远端 /audio/speech，返回音频字节（mp3）。baseUrl / apiKey 来自聊天服务商或云端配置。
pub async fn synthesize_at(
    base_url: &str,
    api_key: &str,
    model: &str,
    voice: &str,
    text: &str,
    rate: i32,
) -> Result<Vec<u8>, String> {
    let base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("TTS 未配置 baseUrl".to_string());
    }
    if model.trim().is_empty() {
        return Err("TTS 未配置 model".to_string());
    }
    if voice.trim().is_empty() {
        return Err("TTS 未配置 voice".to_string());
    }

    let client = reqwest::Client::builder()
        .build()
        .map_err(|error| format!("创建 HTTP 客户端失败: {}", error))?;
    let mut request = client
        .post(format!("{}/audio/speech", base))
        .json(&cloud_request_body(model, voice, text, rate));
    if !api_key.trim().is_empty() {
        request = request.bearer_auth(api_key.trim());
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("TTS 请求失败: {}", error))?;
    let status = response.status();
    if !status.is_success() {
        let detail = response.text().await.unwrap_or_default();
        return Err(format!(
            "TTS 返回 {}：{}",
            status.as_u16(),
            detail.chars().take(200).collect::<String>()
        ));
    }
    response
        .bytes()
        .await
        .map(|bytes| bytes.to_vec())
        .map_err(|error| format!("读取 TTS 音频失败: {}", error))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_角色配置优先于全局() {
        let tts = TtsConfig {
            voice: "global-voice".to_string(),
            rate: 3,
            auto_read: true,
            cloud: CloudTtsConfig {
                model: "global-model".to_string(),
                voice: "cloud-voice".to_string(),
                ..Default::default()
            },
        };
        let resolved = resolve(&tts, "char-voice", Some(6), Some("char-model"));
        assert_eq!(resolved.voice, "char-voice");
        assert_eq!(resolved.rate, 6);
        assert_eq!(resolved.model, "char-model");
    }

    #[test]
    fn resolve_角色缺省时回落全局() {
        let tts = TtsConfig {
            voice: "global-voice".to_string(),
            rate: -2,
            cloud: CloudTtsConfig {
                model: "global-model".to_string(),
                ..Default::default()
            },
            ..Default::default()
        };
        let resolved = resolve(&tts, "  ", None, Some(" "));
        assert_eq!(resolved.voice, "global-voice");
        assert_eq!(resolved.rate, -2);
        assert_eq!(resolved.model, "global-model");
    }

    #[test]
    fn resolve_语速越界自动夹紧() {
        let tts = TtsConfig::default();
        assert_eq!(resolve(&tts, "", Some(99), None).rate, 10);
        assert_eq!(resolve(&tts, "", Some(-99), None).rate, -10);
    }

    #[test]
    fn rate_to_speed_换算区间正确() {
        assert!((rate_to_speed(0) - 1.0).abs() < f64::EPSILON);
        assert!((rate_to_speed(10) - 1.5).abs() < f64::EPSILON);
        assert!((rate_to_speed(-10) - 0.5).abs() < f64::EPSILON);
        assert!((rate_to_speed(99) - 1.5).abs() < f64::EPSILON);
    }

    #[test]
    fn cloud_request_body_字段完整() {
        let body = cloud_request_body("model-x", "voice-y", "你好", 4);
        assert_eq!(body["model"], "model-x");
        assert_eq!(body["voice"], "voice-y");
        assert_eq!(body["input"], "你好");
        assert_eq!(body["response_format"], "mp3");
        assert!((body["speed"].as_f64().unwrap() - 1.2).abs() < f64::EPSILON);
    }

    #[test]
    fn from_settings_缺块与坏块都回默认() {
        let default = TtsConfig::default();
        assert_eq!(TtsConfig::from_settings(&json!({})), default);
        assert_eq!(TtsConfig::from_settings(&json!({"tts": 42})), default);
    }

    #[test]
    fn from_settings_解析完整配置_并忽略旧版provider字段() {
        let settings = json!({
            "tts": {
                "provider": "sapi",
                "voice": "alloy",
                "rate": -3,
                "autoRead": true,
                "cloud": {
                    "baseUrl": "https://tts.example.com/v1",
                    "apiKey": "sk-test",
                    "model": "tts-1",
                    "voice": "nova"
                }
            }
        });
        let tts = TtsConfig::from_settings(&settings);
        assert_eq!(tts.voice, "alloy");
        assert_eq!(tts.rate, -3);
        assert!(tts.auto_read);
        assert_eq!(tts.cloud.base_url, "https://tts.example.com/v1");
        assert_eq!(tts.cloud.model, "tts-1");
    }

    #[test]
    fn voice_presets_包含默认音色且不重复() {
        let presets = voice_presets();
        assert!(presets.iter().any(|(name, _)| name == "alloy"));
        assert!(presets.iter().any(|(name, _)| name == "nova"));
        let mut names: Vec<&str> = presets.iter().map(|(name, _)| name.as_str()).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), presets.len());
    }

    #[test]
    fn pick_model_按角色_云端_tts1兜底() {
        assert_eq!(pick_model("gpt-4o-mini-tts", "cloud-model"), "gpt-4o-mini-tts");
        assert_eq!(pick_model("  ", "cloud-model"), "cloud-model");
        assert_eq!(pick_model("", "  "), "tts-1");
    }

    #[test]
    fn pick_voice_按角色_全局_云端_alloy兜底() {
        assert_eq!(pick_voice("nova", "cloud-voice"), "nova");
        assert_eq!(pick_voice("", "cloud-voice"), "cloud-voice");
        assert_eq!(pick_voice("   ", ""), "alloy");
    }
}
