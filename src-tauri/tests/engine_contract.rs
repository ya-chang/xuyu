// 引擎契约测试：15 桩默认方法、真实 memory/emotion 角色隔离、6 条 bug 回归、流式链路。
// 全部为新增文件，不修改 src-tauri/src 下任何产品代码。

use chrono::{Duration as ChronoDuration, Utc};
use xuyu_tauri_lib::engine::chat_engine::{ChatEngine, SendParams, StreamEvent};
use xuyu_tauri_lib::engine::emotion::Emotion;
use xuyu_tauri_lib::engine::memory::{
    current_turn, fit_budget, Entry, Memory, RawMessage, SessionMemory, RAW_MAX, RELEVANT_CHAR_CAP,
};
use xuyu_tauri_lib::engine::stubs::{
    AwarenessStub, BackupStub, EmojisStub, FilterStub, KnowledgeStub, LearningStub, MemoryStub,
    MusicStub, NotificationStub, PluginsStub, SocialStub, StoreStub, Stubs, TtsStub,
};
use xuyu_tauri_lib::store::paths;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc as std_mpsc, Arc, Mutex};
use tokio::sync::mpsc;

static SEQ: AtomicU64 = AtomicU64::new(0);

fn unique(tag: &str) -> String {
    format!(
        "{}-{}-{}",
        tag,
        std::process::id(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

fn fresh_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(unique(tag));
    fs::create_dir_all(&dir).expect("创建测试临时目录");
    dir
}

fn init_test_paths() -> PathBuf {
    let root = fresh_dir("moli-engine-test");
    let _ = fs::create_dir_all(root.join("global"));
    fs::write(
        root.join("global").join("models.yaml"),
        "providers: {}\ndefault:\n  provider: deepseek\n  model: deepseek-chat\n",
    )
    .expect("写 models.yaml");
    paths::init(&root);
    paths::base()
}

fn raw(id: i64, role: &str, content: &str) -> RawMessage {
    RawMessage {
        id,
        r: role.to_string(),
        c: content.to_string(),
        ts: 1_700_000_000 + id,
        uses: 0,
        lr: id,
    }
}

/// 本地 mock OpenAI 兼容 SSE 服务：记录请求体并按给定分片顺序回包。
fn spawn_sse_server(deltas: &[&str]) -> (String, Arc<Mutex<Vec<u8>>>) {
    let mut payload = String::new();
    for delta in deltas {
        payload.push_str(&format!(
            "data: {}\n\n",
            json!({ "choices": [ { "delta": { "content": delta } } ] })
        ));
    }
    payload.push_str("data: [DONE]\n\n");

    let listener = TcpListener::bind("127.0.0.1:0").expect("绑定 mock SSE 端口");
    let port = listener.local_addr().unwrap().port();
    let captured = Arc::new(Mutex::new(Vec::new()));
    let sink = captured.clone();

    std::thread::spawn(move || {
        let Ok((mut stream, _)) = listener.accept() else {
            return;
        };
        let mut buffer = [0u8; 65_536];
        let mut data = Vec::new();
        loop {
            match stream.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    data.extend_from_slice(&buffer[..count]);
                    let text = String::from_utf8_lossy(&data);
                    if let Some(header_end) = text.find("\r\n\r\n") {
                        let content_length = text
                            .lines()
                            .find_map(|line| {
                                line.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|value| value.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        if data.len() >= header_end + 4 + content_length {
                            break;
                        }
                    }
                }
                Err(_) => break,
            }
        }
        *sink.lock().unwrap() = data;
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            payload.as_bytes().len(),
            payload
        );
        let _ = stream.write_all(response.as_bytes());
        let _ = stream.flush();
    });

    (format!("http://127.0.0.1:{}", port), captured)
}

fn captured_body(captured: &Arc<Mutex<Vec<u8>>>) -> Value {
    let bytes = captured.lock().unwrap().clone();
    let text = String::from_utf8_lossy(&bytes);
    let offset = text.find("\r\n\r\n").expect("mock server 未收到请求") + 4;
    serde_json::from_slice(&bytes[offset..]).expect("请求体不是合法 JSON")
}

async fn collect_events(
    params: SendParams,
) -> (Result<String, String>, Vec<StreamEvent>) {
    let (tx, mut rx) = mpsc::unbounded_channel::<StreamEvent>();
    let engine = ChatEngine::default();
    let result = engine.send_stream(params, tx).await;
    drop(engine);
    let mut events = Vec::new();
    while let Ok(event) = rx.try_recv() {
        events.push(event);
    }
    (result, events)
}

// ---------------------------------------------------------------------------
// 15 个桩的默认方法
// ---------------------------------------------------------------------------

#[test]
fn all_fourteen_stub_systems_default_methods_do_not_panic() {
    assert_eq!(Stubs::system_names().len(), 14);
    let stubs = Stubs::default();

    let learning = stubs.learning.analyze_message("我今天有点难过");
    assert!(learning.happiness > 0.0);

    let knowledge = &stubs.knowledge;
    let _ = knowledge.read_structured_memory();
    knowledge.touch_memory("general");
    assert_eq!(knowledge.read_persona(), "");
    assert_eq!(knowledge.read_chat_summary(), "");
    assert_eq!(knowledge.read_style_learning(), "");

    assert_eq!(stubs.filter.filter("原文"), "原文");
    assert_eq!(stubs.filter.build_prompt_section(), "");
    assert_eq!(stubs.music.build_context(&Default::default()), "");
    assert_eq!(stubs.awareness.build_prompt(), "");
    stubs.tts.synthesize("hello");
    assert_eq!(stubs.tts.filter_for_tts("hello"), "hello");
    assert!(stubs.plugins.global_prompts().is_empty());
    assert!(stubs.plugins.character_prompts("c1").is_empty());
    assert!(stubs.emojis.get_config("c1").is_none());
    assert!(!stubs.emojis.should_send("c1"));
    assert!(stubs.emojis.select("c1", "hi").is_none());
    stubs.emojis.update_usage("c1", "emoji_1");
    stubs.social.observe("c1", "hi");
    stubs.backup.snapshot();
    assert!(stubs.store.get("key").is_none());
    stubs.store.set("key", &json!(1));
    stubs.notification.dispatch("title", "body");

    let _ = stubs.memory.get_context("hi");
    assert_eq!(stubs.emotion.get_response_hint(), "");
}

// ---------------------------------------------------------------------------
// 真实实现角色隔离
// ---------------------------------------------------------------------------

#[test]
fn memory_real_impl_isolates_characters() {
    let base = fresh_dir("moli-memory-isolation");
    let memory = Memory::with_base(base);
    memory.set_character("alpha");
    memory.record("user", "alpha-only-secret");
    memory.set_character("beta");
    memory.record("user", "beta-only-secret");

    memory.set_character("alpha");
    let alpha = memory.context("alpha-only-secret 是什么意思?");
    assert!(alpha
        .recent_messages
        .iter()
        .any(|line| line.contains("alpha-only-secret")));
    assert!(!alpha
        .recent_messages
        .iter()
        .any(|line| line.contains("beta-only-secret")));

    memory.set_character("beta");
    let beta = memory.context("beta-only-secret 是什么意思?");
    assert!(beta
        .recent_messages
        .iter()
        .any(|line| line.contains("beta-only-secret")));
    assert!(!beta
        .recent_messages
        .iter()
        .any(|line| line.contains("alpha-only-secret")));
}

#[test]
fn emotion_real_impl_isolates_characters() {
    let base = fresh_dir("moli-emotion-isolation");
    let emotion = Emotion::with_base(base);
    emotion.set_character("alpha");
    emotion.process_message_at("我今天真的很崩溃，好难过", Utc::now());
    let alpha = emotion.get_state();
    let alpha_hint = emotion.get_response_hint();

    emotion.set_character("beta");
    let beta = emotion.get_state();
    let beta_hint = emotion.get_response_hint();
    // 悲伤词只推 sadness / affection，不改 happiness；用会被实际修改的维度断言隔离。
    assert_ne!(alpha.sadness, beta.sadness);
    assert_ne!(alpha.affection, beta.affection);
    assert!(!alpha_hint.is_empty());
    assert!(beta_hint.is_empty() || beta_hint != alpha_hint);
}

// ---------------------------------------------------------------------------
// 六条 bug 回归断言
// ---------------------------------------------------------------------------

#[test]
fn bug1_turn_clock_is_monotonic_across_ring_rotation() {
    let mut session = SessionMemory::default();
    for id in 1..=(RAW_MAX as i64) {
        session.raw.push(raw(id, "user", &format!("turn-{}", id)));
    }
    let before = current_turn(&session);
    assert_eq!(before, RAW_MAX as i64);

    // 模拟环形缓冲淘汰最旧一条并追加新消息：旧实现 len/2 会倒退。
    session.raw.remove(0);
    session.raw.push(raw(RAW_MAX as i64 + 1, "user", "newest"));
    let after = current_turn(&session);
    assert!(after > before, "轮转后时钟必须继续单调增长");
    assert_eq!(after, RAW_MAX as i64 + 1);
}

#[test]
fn bug2_doubao_state_and_hint_survive_emotion_restart() {
    let base = fresh_dir("moli-emotion-restart");
    let first = Emotion::with_base(base.clone());
    first.set_character("restart-char");
    first.process_message_at("我今天非常难过，真的崩溃了", Utc::now());
    let stage = first.doubao_state().stage;
    let label = first.doubao_state().label;
    let confirmed = first.doubao_state().confirmed;
    let hint = first.get_response_hint();
    assert_ne!(stage, "LISTEN", "情绪词应推进三态机");
    assert!(!hint.is_empty(), "共情提示应已生成");
    drop(first);

    let second = Emotion::with_base(base);
    second.set_character("restart-char");
    let resumed = second.doubao_state();
    assert_eq!(resumed.stage, stage);
    assert_eq!(resumed.label, label);
    assert_eq!(resumed.confirmed, confirmed);
    assert_eq!(second.get_response_hint(), hint, "hint 必须跨引擎重启保留");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bug3_response_hint_and_bug4_all_summaries_reach_system_prompt() {
    init_test_paths();
    let character = unique("prompt-char");
    let summaries = ["摘要甲：用户喜欢茉莉", "摘要乙：用户养猫", "摘要丙：用户在准备上线"];

    let memory = Memory::default();
    memory.set_character(&character);
    memory.mutate_session(&character, |session| {
        for (index, text) in summaries.iter().enumerate() {
            session.sum.push(Entry::new_summary(
                text,
                index as i64 + 1,
                index as i64 + 2,
                vec![index as i64 + 1],
                index,
                1,
            ));
        }
    });
    memory.flush();

    let emotion = Emotion::default();
    emotion.set_character(&character);
    emotion.process_message_at("我今天很难过", Utc::now());
    let expected_hint = emotion.get_response_hint();
    assert!(!expected_hint.is_empty());

    let (base_url, captured) = spawn_sse_server(&["好的", "，", "我明白"]);
    let params = SendParams::from_value(
        &json!({
            "content": "我今天很难过",
            "characterId": &character,
            "model": "mock-model",
            "apiKey": "test-key",
            "baseUrl": &base_url
        }),
        unique("msg").to_string(),
    )
    .expect("SendParams");
    let (result, _events) = collect_events(params).await;
    assert!(result.is_ok(), "mock SSE 调用应成功: {:?}", result.err());

    let body = captured_body(&captured);
    let system = body["messages"][0]["content"]
        .as_str()
        .expect("system prompt");
    assert!(
        system.contains("共情回应参考"),
        "共情 hint 必须进入 system prompt"
    );
    for summary in summaries {
        assert!(
            system.contains(summary),
            "摘要必须全量注入，不得只取 last(): {}",
            summary
        );
    }
}

#[test]
fn bug5_emotion_atomic_write_leaves_no_partial_json() {
    let base = fresh_dir("moli-emotion-atomic");
    let emotion = Emotion::with_base(base.clone());
    emotion.set_character("atomic-char");
    emotion.process_message_at("今天心情不错", Utc::now());

    let path = base.join("atomic-char.json");
    let text = fs::read_to_string(&path).expect("情感文件应存在");
    let parsed: Value = serde_json::from_str(&text).expect("情感文件必须是完整 JSON");
    assert!(parsed.get("doubao").is_some());
    assert!(parsed.get("responseHint").is_some());
    let leftovers: Vec<String> = fs::read_dir(&base)
        .unwrap()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| name.contains(".tmp."))
        .collect();
    assert!(leftovers.is_empty(), "原子写不得残留临时文件: {:?}", leftovers);
}

#[test]
fn bug6_relevant_hits_are_never_dropped_but_each_item_is_capped() {
    let long = "很长的一段记忆内容".repeat(40);
    let (kept, summaries, recent) = fit_budget(vec![long.clone(); 13], vec![], vec![]);
    assert_eq!(kept.len(), 13, "relevant 命中永不裁剪");
    assert!(
        kept.iter()
            .all(|item| item.chars().count() <= RELEVANT_CHAR_CAP),
        "单条 relevant 不得超过字符上限"
    );
    assert!(kept[0].chars().count() < long.chars().count());
    assert!(summaries.is_empty());
    assert!(recent.is_empty());
}

// ---------------------------------------------------------------------------
// 流式链路
// ---------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stream_sse_fragments_keep_order_and_end_is_last() {
    init_test_paths();
    let (base_url, _captured) = spawn_sse_server(&["你", "好", "，", "世界"]);
    let params = SendParams::from_value(
        &json!({
            "content": "你好",
            "characterId": unique("stream-order"),
            "model": "mock-model",
            "apiKey": "test-key",
            "baseUrl": base_url
        }),
        unique("msg").to_string(),
    )
    .expect("SendParams");
    let (result, events) = collect_events(params).await;
    assert!(result.is_ok());
    assert!(!events.is_empty());
    let last = events.last().expect("至少一个事件");
    assert!(last.is_last, "END 事件必须最后投递");
    assert!(
        events[..events.len() - 1].iter().all(|event| !event.is_last),
        "END 之前不得出现 is_last=true"
    );
    // 引擎 emit 层的 index 恒为 0；连续序号由 chat.rs::deliver_stream 在投递时重排。
    for event in &events {
        assert_eq!(event.index, 0);
        assert_eq!(event.chunk_id, events[0].chunk_id);
    }
    let rendered: String = events
        .iter()
        .filter(|event| !event.is_last)
        .map(|event| event.content.as_str())
        .collect();
    assert!(rendered.contains("你好"), "分片内容不得丢失: {}", rendered);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stream_multipart_preserves_order_and_residual_is_flushed() {
    init_test_paths();
    // 一个 TCP 包里放多条 SSE data 行，模拟 multipart 到达。
    let (base_url, _captured) = spawn_sse_server(&["A。", "B。", "C。"]);
    let params = SendParams::from_value(
        &json!({
            "content": "你好",
            "characterId": unique("stream-multipart"),
            "model": "mock-model",
            "apiKey": "test-key",
            "baseUrl": base_url
        }),
        unique("msg").to_string(),
    )
    .expect("SendParams");
    let (result, events) = collect_events(params).await;
    assert!(result.is_ok());
    let rendered: String = events
        .iter()
        .filter(|event| !event.is_last)
        .map(|event| event.content.as_str())
        .collect();
    assert_eq!(rendered, "A。B。C。", "多片到达顺序必须保留");
    assert!(events.last().unwrap().is_last);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stream_client_disconnect_does_not_panic() {
    init_test_paths();
    let (base_url, _captured) = spawn_sse_server(&["客户端已断开"]);
    let params = SendParams::from_value(
        &json!({
            "content": "断开测试",
            "characterId": unique("stream-disconnect"),
            "model": "mock-model",
            "apiKey": "test-key",
            "baseUrl": base_url
        }),
        unique("msg").to_string(),
    )
    .expect("SendParams");
    let (tx, rx) = mpsc::unbounded_channel::<StreamEvent>();
    drop(rx);
    let engine = ChatEngine::default();
    let (done, panicked) = {
        let (sender, receiver) = std_mpsc::channel();
        std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .expect("runtime");
            let outcome = rt.block_on(engine.send_stream(params, tx));
            let _ = sender.send(outcome);
        });
        (receiver.recv_timeout(std::time::Duration::from_secs(30)), false)
    };
    let _ = panicked;
    match done {
        Ok(result) => assert!(result.is_ok(), "接收端断开不应影响引擎返回"),
        Err(_timeout) => panic!("客户端断开场景下引擎超时"),
    }
}

#[test]
fn emotion_state_does_not_bleed_with_time_travel() {
    let base = fresh_dir("moli-emotion-time");
    let emotion = Emotion::with_base(base);
    emotion.set_character("time-char");
    let now = Utc::now();
    emotion.process_message_at("我很难过", now);
    let after_sad = emotion.get_state();
    emotion.process_message_at("我好开心", now + ChronoDuration::hours(1));
    let after_happy = emotion.get_state();
    assert_ne!(after_sad.happiness, after_happy.happiness);
    assert_ne!(after_sad.sadness, after_happy.sadness);
}
