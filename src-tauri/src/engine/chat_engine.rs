// src/main/engine/ChatEngine.ts → chat_engine.rs
// 流程顺序原样保留：
// 规则分析 → 情感桩 → 记忆桩(空) → 人设强化 → system prompt 组装 →
// 采样 → 模型调用 → 质检 → 禁词桩 → 返回。
// 14 个桩调用行保留（proactive 已按用户要求删除）。

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use tokio::sync::mpsc::UnboundedSender;

use crate::engine::{humanizer, intent, quality, router, sampling, splitter, stubs};
use crate::engine::stubs::{
    AwarenessStub, BackupStub, EmojisStub, EmotionStub, FilterStub, KnowledgeStub,
    LearningStub, MemoryStub, MusicStub, NotificationStub, PluginsStub,
    SocialStub, StoreStub, TtsStub,
};
use crate::store::models;

const DEFAULT_PERSONA: &str = "你是一个温柔体贴的恋人，说话自然亲切，像真人聊天一样。可以用表情、语气词、叠字。回复不要太长，像真人打字一样。【重要】绝对不要重复自己说过的话，每句话只说一遍。不要出现两段一模一样的内容，也不要换几个字再说一遍同样的意思。如果你发现自己要重复前面说过的话，请换一个新话题或新角度。";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamEvent {
    pub chunk_id: String,
    pub content: String,
    pub index: usize,
    pub total: usize,
    pub is_last: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replace: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<router::TokenUsage>,
    /// 思考过程增量（豆包等思考模型的 reasoning_content，前端单独展示）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<String>,
    /// 2.1.3：思考结束、正文第一个字符到达的信号（空内容事件，打字节奏层直接透传）。
    /// 前端收到即播提示音，不必等第一个整段分片缓冲出来。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_token: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct SendParams {
    pub content: String,
    pub character_id: String,
    pub message_id: String,
    pub history: Vec<Value>,
    pub persona: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    pub quote_content: Option<String>,
    pub user_name: Option<String>,
}

fn optional_string(params: &Value, key: &str) -> Option<String> {
    params
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string())
}

impl SendParams {
    pub fn from_value(params: &Value, message_id: String) -> Result<Self, String> {
        let content = params
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let character_id = params
            .get("characterId")
            .and_then(Value::as_str)
            .unwrap_or("default")
            .to_string();
        let history = params
            .get("history")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        Ok(Self {
            content,
            character_id,
            message_id,
            history,
            persona: optional_string(params, "persona"),
            provider: optional_string(params, "provider"),
            model: optional_string(params, "model"),
            api_key: optional_string(params, "apiKey"),
            base_url: optional_string(params, "baseUrl"),
            quote_content: optional_string(params, "quoteContent"),
            user_name: optional_string(params, "userName"),
        })
    }
}

pub struct ChatEngine {
    stubs: stubs::Stubs,
    recent_replies: Mutex<HashMap<String, Vec<String>>>,
}

impl Default for ChatEngine {
    fn default() -> Self {
        Self {
            stubs: stubs::Stubs::new(),
            recent_replies: Mutex::new(HashMap::new()),
        }
    }
}

fn emit(tx: &UnboundedSender<StreamEvent>, id: &str, content: &str, is_last: bool, replace: Option<bool>) {
    emit_with_usage(tx, id, content, is_last, replace, None);
}

fn emit_with_usage(
    tx: &UnboundedSender<StreamEvent>,
    id: &str,
    content: &str,
    is_last: bool,
    replace: Option<bool>,
    usage: Option<router::TokenUsage>,
) {
    let _ = tx.send(StreamEvent {
        chunk_id: id.to_string(),
        content: content.to_string(),
        index: 0,
        total: 1,
        is_last,
        replace,
        usage,
        reasoning: None,
        first_token: None,
    });
}

/// 思考过程增量：与正文分开推送，前端单独渲染「思考过程」，不进正文缓冲。
fn emit_reasoning(tx: &UnboundedSender<StreamEvent>, id: &str, text: &str) {
    let _ = tx.send(StreamEvent {
        chunk_id: id.to_string(),
        content: String::new(),
        index: 0,
        total: 1,
        is_last: false,
        replace: None,
        usage: None,
        reasoning: Some(text.to_string()),
        first_token: None,
    });
}

/// 2.1.3：正文第一个字符到达即推「首字」信号（不等打字节奏缓冲出第一个分片），
/// 前端据此立刻播提示音——AI 思考完吐第一个字的瞬间就要有声音。
fn emit_first_token(tx: &UnboundedSender<StreamEvent>, id: &str) {
    let _ = tx.send(StreamEvent {
        chunk_id: id.to_string(),
        content: String::new(),
        index: 0,
        total: 1,
        is_last: false,
        replace: None,
        usage: None,
        reasoning: None,
        first_token: Some(true),
    });
}

fn relationship_stage(intimacy: f64) -> &'static str {
    if intimacy < 30.0 {
        "stranger"
    } else if intimacy < 70.0 {
        "friend"
    } else {
        "lover"
    }
}

fn persona_strength(stage: &str, trust: f64, intimacy: f64) -> f64 {
    let base = match stage {
        "stranger" => 0.3,
        "friend" => 0.5,
        _ => 0.7,
    };
    (base + trust / 1000.0 + intimacy / 1000.0).clamp(0.0, 1.0)
}

fn emotion_sampling_overrides(state: &stubs::EmotionalState) -> Option<sampling::SamplingOverrides> {
    if state.miss_level > 70.0 {
        Some(sampling::SamplingOverrides {
            temperature: Some(0.6),
            top_p: Some(0.85),
            ..Default::default()
        })
    } else if state.affection > 70.0 {
        Some(sampling::SamplingOverrides {
            temperature: Some(1.0),
            top_p: Some(0.95),
            ..Default::default()
        })
    } else if state.anger > 50.0 {
        Some(sampling::SamplingOverrides {
            temperature: Some(0.5),
            top_p: Some(0.8),
            ..Default::default()
        })
    } else if state.happiness > 80.0 {
        Some(sampling::SamplingOverrides {
            temperature: Some(0.9),
            top_p: Some(0.93),
            ..Default::default()
        })
    } else {
        None
    }
}

impl ChatEngine {
    fn build_system_prompt(&self, params: &SendParams, persona_prompt: &str, emotion: &str) -> String {
        let mut parts: Vec<String> = vec![params.persona.clone().unwrap_or_else(|| DEFAULT_PERSONA.to_string())];

        // 当前时间：模型自带知识里没有「现在」，问时间/日期/星期几会瞎猜，注入真实本地时间。
        parts.push(format!(
            "\n## 当前时间\n现在是 {}（用户本地时间）。回答时间、日期、星期几、几点等问题一律以此为准，不要凭训练记忆猜测。",
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S %A")
        ));

        if !persona_prompt.is_empty() {
            parts.push(format!("\n=== 人设约束 ===\n{}", persona_prompt));
        }
        if let Some(name) = &params.user_name {
            parts.insert(
                0,
                format!(
                    "【重要规则】用户的名字是\"{}\"，你必须用\"{}\"来称呼用户。不要用其他人设中提到的任何名字。",
                    name, name
                ),
            );
        }

        // 感知桩：此处后续由重写版 awareness 系统替换
        parts.push(self.stubs.awareness.build_prompt());

        if let Some(name) = &params.user_name {
            parts.push(format!("\n## 用户信息\n- 名字：{}", name));
        }

        // 音乐桩：此处后续由重写版 music 系统替换
        let song = stubs::SongInfo {
            name: String::new(),
            artist: String::new(),
            description: String::new(),
        };
        parts.push(self.stubs.music.build_context(&song));

        if let Some(quote) = &params.quote_content {
            parts.push(format!("\n## 用户引用了之前的消息\n\"{}\"\n请基于这条引用内容回复。", quote));
        }

        // 知识桩：此处后续由重写版 knowledge 系统替换
        let structured = self.stubs.knowledge.read_structured_memory();
        if !structured.l1_core.is_empty() {
            parts.push(format!("\n## 核心设定\n性格：{}", structured.l1_core.join("、")));
        }
        if !structured.l2_important.is_empty() {
            parts.push(format!(
                "\n## 关于用户的重要信息\n{}",
                structured.l2_important.join("\n")
            ));
        }
        self.stubs.knowledge.touch_memory("general");
        parts.push(self.stubs.knowledge.read_chat_summary());
        parts.push(self.stubs.knowledge.read_style_learning());
        parts.push(self.stubs.knowledge.read_persona());

        // 记忆桩：此处后续由重写版 memory 系统替换
        let context = self.stubs.memory.get_context(&params.content);
        if !context.relevant_memories.is_empty() {
            parts.push(format!(
                "\n## 相关记忆\n{}",
                context
                    .relevant_memories
                    .iter()
                    .map(|item| format!("- {}", item))
                    .collect::<Vec<_>>()
                    .join("\n")
            ));
        }
        if !context.summaries.is_empty() {
            parts.push(format!(
                "\n## 最近话题\n{}",
                context
                    .summaries
                    .iter()
                    .map(|item| format!("- {}", item))
                    .collect::<Vec<_>>()
                    .join("\n")
            ));
        }

        // 豆包共情提示：把 LISTEN→LABEL→SUPPORT 生成的共情话术注入人设，
        // 让识别层的输出真正影响回复（原先 get_response_hint 无消费方）。
        // 审计修复：只在本轮确实识别到情绪（label 非「未知」）时注入。原先中性聊天也会把
        // LISTEN 的「我在听，你慢慢说」塞进每一轮 prompt，恋人角色被带成心理咨询口吻。
        let response_hint = self.stubs.emotion.get_response_hint();
        let emotion_label = self.stubs.emotion.doubao_state().label;
        if !response_hint.is_empty() && emotion_label != "未知" {
            parts.push(format!(
                "\n## 共情回应参考（自然融入，不要逐字照搬）\n{}",
                response_hint
            ));
        }

        // 插件桩：此处后续由重写版 plugins 系统替换
        parts.extend(self.stubs.plugins.global_prompts());
        parts.extend(self.stubs.plugins.character_prompts(&params.character_id));

        // 禁词桩：此处后续由重写版 filter 系统替换
        parts.push(self.stubs.filter.build_prompt_section());

        if !emotion.is_empty() && emotion != "neutral" {
            parts.push(format!("\n## 用户当前情绪\n{}", emotion));
        }

        parts
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn build_messages(&self, params: &SendParams, system_prompt: &str) -> Vec<Value> {
        let mut messages: Vec<Value> = vec![json!({ "role": "system", "content": system_prompt })];
        for message in &params.history {
            let raw_role = message
                .get("role")
                .and_then(Value::as_str)
                .unwrap_or("user");
            // 前端会把「碰一碰」「表情」「红包」等系统事件一并写进历史。
            // 原样透传 system 角色会夹在对话中间，部分 OpenAI 兼容商家直接 400；
            // 这里统一折算成 user（这些都是用户侧动作），并丢掉空内容。
            let role = match raw_role {
                "assistant" => "assistant",
                _ => "user",
            };
            let content = message
                .get("content")
                .cloned()
                .unwrap_or_else(|| json!(""));
            let empty = content
                .as_str()
                .map(|text| text.trim().is_empty())
                .unwrap_or(false);
            if empty {
                continue;
            }
            messages.push(json!({ "role": role, "content": content }));
        }

        // 2.1.3：引用内容除了进 system prompt，还要随用户消息本体进上下文——
        // 只藏在 system prompt 里时模型经常「看不见」引用句，答非所问
        let user_content = match &params.quote_content {
            Some(quote) if !quote.trim().is_empty() => {
                format!("（我引用了这句话：「{}」）\n{}", quote.trim(), params.content)
            }
            _ => params.content.clone(),
        };
        messages.push(json!({ "role": "user", "content": user_content }));
        messages
    }

    fn build_request(&self, params: &SendParams, messages: Vec<Value>, sampling: sampling::SamplingParams) -> router::ChatRequest {
        let config = models::load().ok();
        let default_provider = config
            .as_ref()
            .map(|item| item.default.provider.clone())
            .unwrap_or_else(|| "deepseek".to_string());
        let default_model = config
            .as_ref()
            .map(|item| item.default.model.clone())
            .unwrap_or_else(|| "deepseek-chat".to_string());
        let default_temperature = config
            .as_ref()
            .map(|item| item.default.temperature)
            .unwrap_or(0.7);
        // 2.1.3：默认 1024 太小——思考模型的 reasoning 也吃 max_tokens，
        // 长文请求（如「写1000字故事」）思考到一半就被截断，正文直接为空
        let default_max_tokens = config
            .as_ref()
            .map(|item| item.default.max_tokens)
            .unwrap_or(4096);

        let use_provider = params.provider.clone().unwrap_or(default_provider);
        let use_model = params.model.clone().unwrap_or(default_model);
        let use_api_key = params.api_key.clone();
        let use_base_url = params.base_url.clone();
        let _ = default_temperature;

        router::ChatRequest {
            messages,
            provider: use_provider,
            model: use_model,
            temperature: sampling.temperature,
            max_tokens: default_max_tokens,
            api_key: use_api_key,
            base_url: use_base_url,
            sampling,
        }
    }

    pub async fn send_stream(
        &self,
        params: SendParams,
        tx: UnboundedSender<StreamEvent>,
    ) -> Result<String, String> {
        let id = params.message_id.clone();

        // 1. 规则分析：碰一碰 / 意图预判，调用行保留
        if let Some(target) = intent::pat_target(&params.content) {
            let response = intent::pat_reply(&target);
            let chunks = splitter::split(&response);
            for (index, chunk) in chunks.iter().enumerate() {
                let _ = tx.send(StreamEvent {
                    chunk_id: id.clone(),
                    content: chunk.clone(),
                    index,
                    total: chunks.len(),
                    is_last: index == chunks.len() - 1,
                    replace: None,
                    usage: None,
                    reasoning: None,
                    first_token: None,
                });
            }
            // 此处后续由重写版 social 系统替换
            self.stubs.social.observe(&params.character_id, &params.content);
            return Ok(response);
        }
        let intent_result = intent::classify(&params.content);
        match intent_result.action {
            intent::IntentAction::Skip => {
                emit(&tx, &id, "", true, None);
                return Ok(String::new());
            }
            intent::IntentAction::TemplateReply | intent::IntentAction::DelayedReply => {
                let template = intent_result.template.unwrap_or_default();
                let chunks = splitter::split(&template);
                for (index, chunk) in chunks.iter().enumerate() {
                    let _ = tx.send(StreamEvent {
                        chunk_id: id.clone(),
                        content: chunk.clone(),
                        index,
                        total: chunks.len(),
                        is_last: index == chunks.len() - 1,
                        replace: None,
                        usage: None,
                        reasoning: None,
                        first_token: None,
                    });
                }
                return Ok(template);
            }
            intent::IntentAction::ModelReply => {}
        }

        self.stubs.memory.set_character(&params.character_id);
        self.stubs.emotion.set_character(&params.character_id);

        // 2. 情感桩：此处后续由重写版 learning / emotion 系统替换
        let emotion = self.stubs.learning.analyze_message(&params.content);
        let emotional_state = self.stubs.emotion.process_message(&params.content, &emotion);
        if self.stubs.emotion.should_reconcile() {
            self.stubs.emotion.reconcile();
        }

        // 3. 记忆桩（空）：此处后续由重写版 memory 系统替换
        self.stubs.memory.add_message("user", &params.content);
        let _memory_context = self.stubs.memory.get_context(&params.content);

        // 4. 人设强化：此处后续由重写版 knowledge / emotion 系统替换
        let stage = relationship_stage(emotional_state.intimacy);
        let strength = persona_strength(stage, emotional_state.trust, emotional_state.intimacy);
        let emotion_summary = format!(
            "心情: {}, 开心: {}, 思念: {}",
            emotional_state.current_mood, emotional_state.happiness, emotional_state.miss_level
        );
        let persona_prompt = format!(
            "[关系阶段: {}] [人设强度: {:.2}] [{}]",
            stage, strength, emotion_summary
        );

        // 5. system prompt 组装
        let system_prompt = self.build_system_prompt(
            &params,
            &persona_prompt,
            &emotional_state.current_mood,
        );

        // 6. 采样：消息分类 + 差异化参数 + CFG/情感融合
        let message_type = sampling::classify(
            &params.content,
            Some(emotional_state.sadness),
            Some(emotional_state.anger),
            Some(emotional_state.happiness),
        );
        let mut sampling_params = sampling::get_params(message_type);
        sampling_params = sampling::merge(
            sampling_params,
            &sampling::SamplingOverrides {
                temperature: Some(0.7 + (1.0 - strength) * 0.3),
                top_p: Some(0.9),
                frequency_penalty: Some(sampling_params.frequency_penalty),
                presence_penalty: Some(sampling_params.presence_penalty),
            },
            message_type,
        );
        if let Some(overrides) = emotion_sampling_overrides(&emotional_state) {
            sampling_params = sampling::merge(sampling_params, &overrides, message_type);
        }

        let messages = self.build_messages(&params, &system_prompt);
        let request = self.build_request(&params, messages, sampling_params);

        // 7. 模型调用（SSE 流式）：每片 delta 即时推送；思考过程与正文分开透传
        let (delta_tx, mut delta_rx) = tokio::sync::mpsc::unbounded_channel::<router::ModelDelta>();
        let model_future = router::chat_stream(&request, delta_tx);
        let receive_future = async {
            let mut first_content = true;
            while let Some(delta) = delta_rx.recv().await {
                match delta {
                    router::ModelDelta::Content(chunk) => {
                        // 2.1.3：正文第一个字符到达即发「首字」信号（提示音用），
                        // 思考过程（reasoning）不触发——AI 想完吐字那一刻才响
                        if first_content {
                            first_content = false;
                            emit_first_token(&tx, &id);
                        }
                        emit(&tx, &id, &chunk, false, None)
                    }
                    router::ModelDelta::Reasoning(text) => emit_reasoning(&tx, &id, &text),
                }
            }
        };
        let (model_result, ()) = tokio::join!(model_future, receive_future);
        let (full_content, usage) = model_result?;

        // 8. 质检：此处后续由重写版 filter 系统替换
        let recent = self
            .recent_replies
            .lock()
            .map(|map| map.get(&params.character_id).cloned().unwrap_or_default())
            .unwrap_or_default();
        let quality_result = quality::check(&full_content, &recent, None);
        if !quality_result.passed {
            eprintln!(
                "[ChatEngine] 回复质量检查: {:?}",
                quality_result.issues
            );
        }
        if let Ok(mut map) = self.recent_replies.lock() {
            let replies = map.entry(params.character_id.clone()).or_default();
            replies.push(full_content.clone());
            if replies.len() > 5 {
                replies.remove(0);
            }
        }
        self.stubs.memory.add_message("assistant", &full_content);
        self.stubs.memory.save();

        // 9. 禁词桩：此处后续由重写版 filter 系统替换
        let filtered = self.stubs.filter.filter(&full_content);
        let humanized = humanizer::process(&filtered, message_type);
        let content_changed = humanized.content != filtered;
        emit_with_usage(
            &tx,
            &id,
            if content_changed { &humanized.content } else { "" },
            true,
            Some(content_changed),
            usage,
        );

        // 剩余 14 系统桩调用行：均为空实现
        // 6 music
        self.stubs.music.build_context(&stubs::SongInfo::default());
        // 8 tts
        self.stubs.tts.synthesize(&humanized.content);
        let _ = self.stubs.tts.filter_for_tts(&humanized.content);
        // 10 emojis
        let _ = self.stubs.emojis.get_config(&params.character_id);
        let _ = self.stubs.emojis.should_send(&params.character_id);
        let _ = self.stubs.emojis.select(&params.character_id, &params.content);
        self.stubs.emojis.update_usage(&params.character_id, "none");
        // 12 social
        self.stubs.social.observe(&params.character_id, &params.content);
        // 13 backup
        self.stubs.backup.snapshot();
        // 14 store
        self.stubs.store.set("last_reply", &json!(humanized.content));
        // 15 notification
        self.stubs.notification.dispatch("", "");

        Ok(humanized.content)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// 2.1.3：引用内容必须随用户消息本体进上下文（不再只藏在 system prompt）。
    #[test]
    fn quote_content_injected_into_user_message() {
        let engine = ChatEngine::default();
        let params = SendParams::from_value(
            &json!({
                "content": "帮我也写一个",
                "characterId": "quote-char",
                "quoteContent": "你写一个1000字的小故事"
            }),
            "msg_quote".to_string(),
        )
        .unwrap();
        let messages = engine.build_messages(&params, "system");
        let last = messages.last().unwrap();
        assert_eq!(last["role"], "user");
        let text = last["content"].as_str().unwrap();
        assert!(text.contains("你写一个1000字的小故事"), "引用句必须进用户消息: {}", text);
        assert!(text.contains("帮我也写一个"), "用户原话必须保留: {}", text);
    }

    /// 2.1.3：默认 max_tokens 从 1024 提到 4096——思考模型 reasoning 也占额度，
    /// 1024 会把长文回复截断成空正文。
    #[test]
    fn default_max_tokens_allows_long_replies() {
        assert!(crate::store::models::default_max_tokens() >= 4096);
    }

    #[test]
    fn send_params_read_flat_payload() {
        let params = SendParams::from_value(
            &json!({
                "content": "你好",
                "characterId": "e2e",
                "apiKey": "e2e-key",
                "baseUrl": "http://127.0.0.1:45999/v1"
            }),
            "msg_1".to_string(),
        ).unwrap();
        assert_eq!(params.content, "你好");
        assert_eq!(params.character_id, "e2e");
        assert_eq!(params.api_key.as_deref(), Some("e2e-key"));
        assert_eq!(params.base_url.as_deref(), Some("http://127.0.0.1:45999/v1"));
    }

    #[tokio::test]
    async fn chat_engine_streams_mock_sse_with_stub_chain() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0u8; 8192];
            let _ = socket.read(&mut request).await.unwrap();
            let text = "你好呀，今天过得怎么样？";
            let mut body = String::new();
            for character in text.chars() {
                body.push_str(&format!("data: {}\n\n", json!({ "choices": [{ "delta": { "content": character } }] })));
            }
            body.push_str("data: [DONE]\n\n");
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",
                body.len(),
                body
            );
            socket.write_all(response.as_bytes()).await.unwrap();
        });

        let params = SendParams::from_value(
            &json!({
                "content": "你好",
                "characterId": "e2e-engine",
                "provider": "custom",
                "model": "mock",
                "apiKey": "e2e-key",
                "baseUrl": format!("http://{}", address),
                "history": []
            }),
            "msg_e2e".to_string(),
        ).unwrap();

        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<StreamEvent>();
        let full = ChatEngine::default().send_stream(params, tx).await.unwrap();
        let mut events = Vec::new();
        while let Ok(event) = rx.try_recv() {
            events.push(event);
        }
        assert!(!events.is_empty(), "至少收到一个流式事件");
        assert!(events.iter().any(|event| !event.content.is_empty() && !event.is_last), "至少收到一个非空分片");
        // humanizer 有 3% 概率把整条回复替换为单个 emoji（合法行为，非 bug），
        // 断言需容忍该分支，否则此测试会偶发红灯。
        assert!(
            full.contains("你好") || (!full.is_empty() && full.chars().count() <= 2),
            "完整回复应包含 mock 内容或合法的 emoji-only 替换，实际为: {}",
            full
        );
    }

    #[test]
    fn memory_context_reaches_system_prompt() {
        use crate::engine::memory::Memory;

        let dir = std::env::temp_dir().join(format!(
            "moli-memory-prompt-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let engine = ChatEngine {
            stubs: stubs::Stubs {
                memory: Memory::with_base(dir),
                ..Default::default()
            },
            recent_replies: Mutex::new(HashMap::new()),
        };
        engine
            .stubs
            .memory
            .set_character("prompt-character");
        engine
            .stubs
            .memory
            .add_message("user", "我们约定一起去海边看日出");

        let params = SendParams::from_value(
            &json!({
                "content": "还记得去海边的约定吗",
                "characterId": "prompt-character"
            }),
            "msg_prompt".to_string(),
        )
        .unwrap();
        let prompt = engine.build_system_prompt(&params, "", "");
        assert!(
            prompt.contains("## 相关记忆"),
            "system prompt 缺少相关记忆分支: {}",
            prompt
        );
        assert!(
            prompt.contains("海边"),
            "检索命中的记忆正文未进入 prompt: {}",
            prompt
        );
    }

    /// 审计回归：共情提示只在该角色确实识别到情绪时注入。
    /// 原先中性闲聊也会把 LISTEN 话术塞进每轮 prompt，恋人角色被带成心理热线。
    #[test]
    fn empathy_hint_only_injected_when_emotion_detected() {
        use crate::engine::emotion::Emotion;
        use chrono::Utc;

        let dir = std::env::temp_dir().join(format!(
            "moli-hint-gate-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let engine = ChatEngine {
            stubs: stubs::Stubs {
                emotion: Emotion::with_base(dir),
                ..Default::default()
            },
            recent_replies: Mutex::new(HashMap::new()),
        };
        engine.stubs.emotion.set_character("hint-gate-char");

        let params = SendParams::from_value(
            &json!({ "content": "在吗", "characterId": "hint-gate-char" }),
            "msg_hint".to_string(),
        )
        .unwrap();

        engine
            .stubs
            .emotion
            .process_message_at("今天天气不错，随便聊聊", Utc::now());
        let neutral = engine.build_system_prompt(&params, "", "");
        assert!(
            !neutral.contains("共情回应参考"),
            "中性输入不应注入共情话术: {}",
            neutral
        );

        engine
            .stubs
            .emotion
            .process_message_at("我今天真的很难过", Utc::now());
        let emotional = engine.build_system_prompt(&params, "", "");
        assert!(
            emotional.contains("共情回应参考"),
            "识别到情绪后必须注入共情话术"
        );
    }

    #[test]
    fn history_roundtrip_uses_app_data_dir() {
        let base = std::env::temp_dir().join(format!("moli-e2e-{}", std::process::id()));
        crate::store::paths::init(&base);
        let messages = vec![
            json!({ "role": "user", "content": "你好" }),
            json!({ "role": "assistant", "content": "你好呀" }),
        ];
        crate::store::json_store::save_history("e2e-history", &messages).unwrap();
        let loaded = crate::store::json_store::load_history("e2e-history");
        assert_eq!(loaded, messages);
        assert!(crate::store::paths::history_path("e2e-history").is_file());
    }

    /// 验收 4：emotion_summary 与 emotion_sampling_overrides 拿到真实状态。
    /// 构造 miss_level > 70 的真实 Emotion 实例，端到端检查发出的 system prompt
    /// 与请求体 temperature。
    #[tokio::test]
    async fn emotion_summary_and_sampling_consume_real_state() {
        use crate::engine::emotion::Emotion;
        use chrono::{Duration, Utc};

        let base = std::env::temp_dir().join(format!(
            "moli-emotion-e2e-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let emotion = Emotion::with_base(base);
        emotion.set_character("e2e-emotion");
        // 每 3 小时一句：miss_level 20 → 36 → 52 → 68 → 84
        let t0 = Utc::now();
        for i in 0..4 {
            let _ = emotion.process_message_at("你好", t0 + Duration::hours(3 * (i + 1)));
        }
        let expected = emotion.get_state();
        assert!(expected.miss_level > 70.0, "miss_level={}", expected.miss_level);
        let overrides = emotion_sampling_overrides(&expected).unwrap();
        assert_eq!(overrides.temperature, Some(0.6));
        assert_eq!(overrides.top_p, Some(0.85));

        let (body_tx, body_rx) = tokio::sync::oneshot::channel::<String>();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = Vec::new();
            let mut chunk = [0u8; 4096];
            let header_end = loop {
                let n = match socket.read(&mut chunk).await {
                    Ok(n) => n,
                    Err(_) => return,
                };
                if n == 0 {
                    return;
                }
                buf.extend_from_slice(&chunk[..n]);
                if let Some(pos) = buf.windows(4).position(|window| window == b"\r\n\r\n") {
                    break pos + 4;
                }
            };
            let head = String::from_utf8_lossy(&buf[..header_end]).to_ascii_lowercase();
            let content_len: usize = head
                .lines()
                .find_map(|line| {
                    line.strip_prefix("content-length:")
                        .and_then(|value| value.trim().parse().ok())
                })
                .unwrap_or(0);
            while buf.len() < header_end + content_len {
                let n = match socket.read(&mut chunk).await {
                    Ok(n) => n,
                    Err(_) => break,
                };
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
            }
            let end = (header_end + content_len).min(buf.len());
            let _ = body_tx.send(String::from_utf8_lossy(&buf[header_end..end]).to_string());

            let text = "你好呀";
            let mut body = String::new();
            for character in text.chars() {
                body.push_str(&format!(
                    "data: {}\n\n",
                    json!({ "choices": [{ "delta": { "content": character } }] })
                ));
            }
            body.push_str("data: [DONE]\n\n");
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = socket.write_all(response.as_bytes()).await;
        });

        let params = SendParams::from_value(
            &json!({
                "content": "你好",
                "characterId": "e2e-emotion",
                "provider": "custom",
                "model": "mock",
                "apiKey": "e2e-key",
                "baseUrl": format!("http://{}", address),
                "history": []
            }),
            "msg_emotion_e2e".to_string(),
        )
        .unwrap();
        let engine = ChatEngine {
            stubs: stubs::Stubs {
                emotion,
                ..Default::default()
            },
            recent_replies: Mutex::new(HashMap::new()),
        };
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel::<StreamEvent>();
        let _ = engine.send_stream(params, tx).await.unwrap();

        let body = body_rx.await.unwrap();
        assert!(
            body.contains("思念: 84"),
            "emotion_summary 未拿到真实 miss_level: {}",
            body
        );
        assert!(
            body.contains("\"temperature\":0.6"),
            "采样未应用真实状态: {}",
            body
        );
    }
}
