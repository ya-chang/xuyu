// 2.1.2 TTS 语音线：朗读 / 停止 / 音色列表（云端与服务商预设，无本机系统语音）。
// 薄命令层：参数解析与配置合并走 tts.rs 纯函数（可单测），IO 在 service 层。
// 朗读源链（用户拍板：聊天服务商优先，云端自填后备，不要本机语音）：
//   ① 聊天服务商自带 TTS —— 角色同款 baseUrl/apiKey 调 OpenAI 兼容 /audio/speech；
//   ② 云端 TTS 自填配置 —— settings.json tts.cloud；
//   两者都不可用才报错，提示去设置里配置。

use base64::Engine;
use serde_json::{json, Value};

use crate::store::{character_store, json_store, models};
use crate::tts;

pub const MAX_TTS_TEXT: usize = 20_000;

/// 解析朗读参数：{ text, characterId? }。文本去首尾空白、非空、长度封顶。
pub fn parse_speak_params(params: &Value) -> Result<(String, Option<String>), String> {
    let text = params
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if text.is_empty() {
        return Err("朗读文本不能为空".to_string());
    }
    if text.chars().count() > MAX_TTS_TEXT {
        return Err(format!("朗读文本过长（上限 {} 字）", MAX_TTS_TEXT));
    }
    let character_id = params
        .get("characterId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(str::to_string);
    Ok((text, character_id))
}

/// 合并聊天服务商凭据：角色自填 baseUrl 优先（本地网关可免 key）；
/// 否则用角色 provider 名查 models.yaml。都拿不到返回 None。
fn merge_credentials(
    char_base: Option<&str>,
    char_key: Option<&str>,
    provider_base: Option<&str>,
    provider_key: Option<&str>,
) -> Option<(String, String)> {
    let char_base = char_base.map(str::trim).filter(|value| !value.is_empty());
    if let Some(base) = char_base {
        return Some((base.to_string(), char_key.unwrap_or("").trim().to_string()));
    }
    let provider_base = provider_base.map(str::trim).filter(|value| !value.is_empty())?;
    Some((
        provider_base.to_string(),
        provider_key.unwrap_or("").trim().to_string(),
    ))
}

/// 角色级 TTS 上下文：音色/语速/模型 + 聊天服务商凭据（baseUrl/apiKey）。
struct TtsContext {
    voice: String,
    rate: Option<i32>,
    model: Option<String>,
    credentials: Option<(String, String)>,
}

fn tts_context(character_id: Option<&str>) -> TtsContext {
    let mut context = TtsContext {
        voice: String::new(),
        rate: None,
        model: None,
        credentials: None,
    };
    let config = character_id.and_then(|id| character_store::manager().get(id).ok().flatten());
    if let Some(config) = &config {
        context.voice = config.tts_voice.clone();
        context.rate = config.tts_rate;
        context.model = config.tts_model.clone();
        let provider_entry = models::get_provider(&config.provider).ok();
        context.credentials = merge_credentials(
            config.base_url.as_deref(),
            config.api_key.as_deref(),
            provider_entry.as_ref().map(|entry| entry.base_url.as_str()),
            provider_entry.as_ref().map(|entry| entry.api_key.as_str()),
        );
    } else if let Ok(models_config) = models::load() {
        // 没有角色上下文时退到全局默认 provider（models.yaml default）
        if let Ok(provider) = models::get_provider(&models_config.default.provider) {
            context.credentials = Some((provider.base_url, provider.api_key));
        }
    }
    context
}

fn audio_response(source: &str, bytes: &[u8]) -> Value {
    let audio = base64::engine::general_purpose::STANDARD.encode(bytes);
    json!({ "source": source, "audioBase64": audio, "mime": "audio/mpeg" })
}

/// 音色列表 = OpenAI 兼容音色预设（无本机系统语音；自定义 voice id 在设置里手填）。
#[tauri::command]
pub async fn tts_voices() -> Result<Value, String> {
    Ok(Value::Array(
        tts::voice_presets()
            .into_iter()
            .map(|(name, lang)| json!({ "name": name, "lang": lang }))
            .collect(),
    ))
}

#[tauri::command]
pub async fn tts_speak(params: Value) -> Result<Value, String> {
    let (text, character_id) = parse_speak_params(&params)?;
    let config = tts::TtsConfig::from_settings(&json_store::get_settings());
    let context = tts_context(character_id.as_deref());
    let resolved = tts::resolve(&config, &context.voice, context.rate, context.model.as_deref());
    let model = tts::pick_model(&resolved.model, &config.cloud.model);
    let voice = tts::pick_voice(&resolved.voice, &config.cloud.voice);

    // ① 聊天服务商自带 TTS（模型自带）：同款 baseUrl+Key 调 /audio/speech
    let mut last_error = String::new();
    if let Some((base_url, api_key)) = &context.credentials {
        match tts::synthesize_at(base_url, api_key, &model, &voice, &text, resolved.rate).await {
            Ok(bytes) => return Ok(audio_response("provider", &bytes)),
            Err(error) => last_error = error,
        }
    }

    // ② 云端 TTS 自填配置（后备）
    if !config.cloud.base_url.trim().is_empty() {
        match tts::synthesize_at(
            &config.cloud.base_url,
            &config.cloud.api_key,
            &model,
            &voice,
            &text,
            resolved.rate,
        )
        .await
        {
            Ok(bytes) => return Ok(audio_response("cloud", &bytes)),
            Err(error) => last_error = error,
        }
    }

    if last_error.is_empty() {
        return Err(
            "朗读不可用：当前聊天服务商未配置 TTS（baseUrl/Key），云端 TTS 也未配置，请到设置里补充"
                .to_string(),
        );
    }
    Err(last_error)
}

#[tauri::command]
pub async fn tts_stop() -> Result<Value, String> {
    // 2.1.2：无本机语音进程；前端停 <audio> 即可，后端保持幂等空操作
    Ok(json!(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parse_speak_params_正常解析() {
        let (text, id) =
            parse_speak_params(&json!({ "text": " 你好 ", "characterId": "c-1" })).unwrap();
        assert_eq!(text, "你好");
        assert_eq!(id.as_deref(), Some("c-1"));
    }

    #[test]
    fn parse_speak_params_characterId_可缺省且空串视为无() {
        let (_, id) = parse_speak_params(&json!({ "text": "hi" })).unwrap();
        assert_eq!(id, None);
        let (_, id) = parse_speak_params(&json!({ "text": "hi", "characterId": "  " })).unwrap();
        assert_eq!(id, None);
    }

    #[test]
    fn parse_speak_params_拒绝空文本() {
        assert!(parse_speak_params(&json!({ "text": "   " })).is_err());
        assert!(parse_speak_params(&json!({})).is_err());
    }

    #[test]
    fn parse_speak_params_超长文本被拒() {
        let long = "啊".repeat(MAX_TTS_TEXT + 1);
        assert!(parse_speak_params(&json!({ "text": long })).is_err());
    }

    #[test]
    fn merge_credentials_角色自填baseUrl优先() {
        let merged = merge_credentials(
            Some("https://char.example.com/v1"),
            Some("sk-char"),
            Some("https://provider.example.com/v1"),
            Some("sk-provider"),
        );
        assert_eq!(
            merged,
            Some((
                "https://char.example.com/v1".to_string(),
                "sk-char".to_string()
            ))
        );
    }

    #[test]
    fn merge_credentials_角色未填时回落provider表项() {
        let merged = merge_credentials(
            Some("  "),
            None,
            Some("https://provider.example.com/v1"),
            Some("sk-provider"),
        );
        assert_eq!(
            merged,
            Some((
                "https://provider.example.com/v1".to_string(),
                "sk-provider".to_string()
            ))
        );
    }

    #[test]
    fn merge_credentials_都拿不到返回None_本地网关允许空key() {
        assert_eq!(merge_credentials(None, None, None, None), None);
        assert_eq!(merge_credentials(Some(""), Some("k"), None, None), None);
        let merged =
            merge_credentials(Some("http://localhost:11434/v1"), None, None, Some("ignored"));
        assert_eq!(
            merged,
            Some(("http://localhost:11434/v1".to_string(), String::new()))
        );
    }
}
