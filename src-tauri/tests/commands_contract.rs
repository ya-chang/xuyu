// 后端 command 层契约测试（新增文件，不修改产品代码）。
// 覆盖 character / settings / avatar / extra 四组 command 的正常路径、错误分支与现状特性。
// 所有落盘动作都被重定向到系统临时目录，项目内 data/ 不写入。

use xuyu_tauri_lib::commands::avatar::{avatar_load, avatar_save};
use xuyu_tauri_lib::commands::character::{
    character_active, character_create, character_delete, character_list, character_switch,
    character_update,
};
use xuyu_tauri_lib::commands::chat::chat_history;
use xuyu_tauri_lib::commands::extra::{
    emoji_get_config, emoji_update_config, notification_clicked, notification_hidden,
    notification_settings_updated,
};
use xuyu_tauri_lib::commands::settings::{
    kv_get, kv_set, settings_get, settings_update, user_load_profile, user_save_profile,
};
use xuyu_tauri_lib::store::paths;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static SEQ: AtomicU64 = AtomicU64::new(0);

fn unique(tag: &str) -> String {
    format!(
        "{}-{}-{}",
        tag,
        std::process::id(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

/// OnceLock 只绑定一次：每个测试都调用，但后续调用只用于取唯一 id，
/// 所有文件断言统一以 paths::base() 为准。
fn init_test_paths() -> PathBuf {
    let root = std::env::temp_dir().join(unique("moli-cmd-test"));
    let _ = fs::create_dir_all(root.join("global"));
    fs::write(
        root.join("global").join("models.yaml"),
        "providers: {}\ndefault:\n  provider: deepseek\n  model: deepseek-chat\n",
    )
    .expect("写测试用 models.yaml");
    paths::init(&root);
    paths::base()
}

fn write_json(path: &Path, value: &Value) {
    fs::write(path, serde_json::to_string_pretty(value).unwrap()).expect("写测试 JSON");
}

// ---------------------------------------------------------------------------
// character
// ---------------------------------------------------------------------------

#[tokio::test]
async fn character_list_create_switch_update_delete_and_active_flow() {
    init_test_paths();
    let before = character_list().await.expect("list").len();
    let name = unique("角色A");
    let created = character_create(json!({
        "name": name,
        "avatar": "🌸",
        "traits": ["温柔", "体贴"],
        "provider": "deepseek",
        "model": "deepseek-chat"
    }))
    .await
    .expect("create");
    let id = created["id"].as_str().unwrap().to_string();
    assert_eq!(created["name"], name);
    assert_eq!(created["provider"], "deepseek");
    assert_eq!(created["traits"].as_array().unwrap().len(), 2);

    assert_eq!(character_list().await.expect("list").len(), before + 1);
    assert!(character_switch(json!({ "id": &id })).await.expect("switch"));
    let active = character_active().await.expect("active");
    assert_eq!(active["id"], id);

    let renamed = character_update(json!({ "id": &id, "updates": { "name": "改名后" } }))
        .await
        .expect("update");
    assert_eq!(renamed["name"], "改名后");
    assert_eq!(renamed["id"], id, "id 不可被 update 覆盖");

    assert!(character_delete(json!({ "id": &id })).await.expect("delete"));
    // 现状特性：删除当前角色后 active 回落为 null，不自动挑另一个角色。
    assert!(
        character_active().await.expect("active after delete").is_null(),
        "删除当前角色后 active 回落为 null（当前产品行为）"
    );
    let active_file: Value = serde_json::from_slice(
        &fs::read(paths::active_character_path()).expect("读 active_character.json"),
    )
    .unwrap();
    assert!(active_file["activeCharacterId"].is_null());
    assert!(
        character_delete(json!({ "id": &id })).await.is_err(),
        "重复删除必须返回 Err，不能静默成功"
    );
}

#[tokio::test]
async fn character_parameter_validation_returns_err() {
    init_test_paths();
    assert!(character_switch(json!({})).await.is_err(), "switch 缺 id 必须报错");
    assert!(character_update(json!({})).await.is_err(), "update 缺 id 必须报错");
    assert!(character_delete(json!({"characterId": 123})).await.is_err());
    assert!(
        character_switch(json!({ "id": unique("不存在") })).await.is_err(),
        "切换不存在的角色必须报错"
    );
    assert!(
        character_update(json!({ "id": unique("不存在"), "updates": {} }))
            .await
            .is_err()
    );
    assert!(
        character_delete(json!({ "id": unique("不存在") }))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn character_empty_name_and_duplicate_name_are_currently_accepted() {
    init_test_paths();
    // 现状特性（不是 bug 修复目标）：command 层没有空名称 / 重名校验。
    let empty = character_create(json!({ "name": "   " })).await.expect("empty name");
    assert_eq!(empty["name"], "   ");
    assert!(!empty["id"].as_str().unwrap().is_empty());
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let duplicate_name = unique("重名");
    let first = character_create(json!({ "name": &duplicate_name }))
        .await
        .expect("first");
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let second = character_create(json!({ "name": &duplicate_name }))
        .await
        .expect("second");
    assert_eq!(first["name"], second["name"]);
    assert_ne!(first["id"], second["id"], "重名角色当前靠时间戳 id 区分");
}

#[test]
fn safe_id_folds_chinese_character_names_to_the_same_path() {
    init_test_paths();
    // 已知风险点：中文角色名会被 safe_id 折叠为下划线，产生路径碰撞。
    // 实际角色 id 是 ascii 时间戳，故生产路径不受影响；此处固化该折叠行为。
    let a = paths::safe_id("小明");
    let b = paths::safe_id("小美");
    assert_eq!(a, b);
    assert_eq!(a, "__");
    assert_eq!(paths::character_dir("小明"), paths::character_dir("小美"));
    assert_eq!(paths::history_path("小明"), paths::history_path("小美"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_character_create_keeps_store_consistent() {
    init_test_paths();
    let mut handles = Vec::new();
    for index in 0..8 {
        handles.push(tokio::spawn(async move {
            character_create(json!({ "name": format!("并发-{}", index) })).await
        }));
    }
    let mut ids = Vec::new();
    for handle in handles {
        let result = handle.await.expect("join");
        assert!(result.is_ok(), "并发创建不得 panic 或返回 Err");
        ids.push(result.expect("create")["id"].as_str().unwrap().to_string());
    }
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), 8, "8 次并发创建必须得到 8 个不同 id，不得被毫秒时间戳撞掉");
    let list = character_list().await.expect("list");
    for id in &ids {
        assert!(
            list.iter().any(|item| item["id"] == *id),
            "每个成功创建的 id 都应可在 list 中找到"
        );
    }
}

// ---------------------------------------------------------------------------
// chat:history
// ---------------------------------------------------------------------------

#[tokio::test]
async fn chat_history_rejects_non_array_messages_without_wiping_history() {
    init_test_paths();
    let id = unique("hist-guard");
    let messages = vec![json!({ "id": "m1", "role": "user", "content": "你好", "timestamp": 1 })];

    let wrote = chat_history(json!({ "characterId": &id, "messages": messages }))
        .await
        .expect("正常写入");
    assert_eq!(wrote, json!(true));

    let loaded = chat_history(json!({ "characterId": &id })).await.expect("读取");
    assert_eq!(loaded.as_array().map(|list| list.len()), Some(1));

    // 审计回归：messages 不是数组时不得静默按空数组落盘
    assert!(
        chat_history(json!({ "characterId": &id, "messages": "oops" }))
            .await
            .is_err(),
        "非数组 messages 必须返回 Err"
    );
    let after = chat_history(json!({ "characterId": &id })).await.expect("再次读取");
    assert_eq!(
        after.as_array().map(|list| list.len()),
        Some(1),
        "参数错误不得清空已有历史"
    );
}

// ---------------------------------------------------------------------------
// settings / kv
// ---------------------------------------------------------------------------

#[tokio::test]
async fn settings_load_save_roundtrip_and_missing_field_defaults() {
    let base = init_test_paths();
    write_json(&paths::settings_path(), &json!({ "theme": "dark" }));
    let loaded = settings_get().await.expect("settings_get");
    assert_eq!(loaded["theme"], "dark");

    let updated = settings_update(json!({ "volume": 0.5 }))
        .await
        .expect("settings_update");
    assert_eq!(updated["theme"], "dark", "未提交的字段必须保留");
    assert_eq!(updated["volume"], 0.5);
    let disk: Value =
        serde_json::from_slice(&fs::read(paths::settings_path()).expect("读 settings.json"))
            .unwrap();
    assert_eq!(disk, updated);
    assert_eq!(disk["fontSize"], Value::Null, "缺失字段没有硬编码默认值");

    assert!(kv_set("answer".to_string(), json!(42)).await.expect("kv_set"));
    assert_eq!(kv_get("answer".to_string()).await.expect("kv_get"), json!(42));
    assert_eq!(kv_get("missing".to_string()).await.expect("kv_get"), Value::Null);

    let profile = user_save_profile(json!({ "name": "小张", "avatar": "🤖" }))
        .await
        .expect("save profile");
    assert_eq!(profile["name"], "小张");
    assert_eq!(user_load_profile().await.expect("load profile"), profile);
    assert!(
        !base.join("global").join("unexpected-file").exists(),
        "KV 写入不应产生额外文件"
    );
}

/// 朋友圈封面签名（2026-12-12）：纯增量字段——不传保留、空串清空、往返一致。
#[tokio::test]
async fn user_profile_signature_is_additive_and_clearable() {
    init_test_paths();
    let _ = user_save_profile(json!({ "name": "小絮", "avatar": "🌸", "signature": "未若柳絮因风起" }))
        .await
        .expect("save profile with signature");
    let profile = user_load_profile().await.expect("load profile");
    assert_eq!(profile["signature"], "未若柳絮因风起");

    // 只改昵称（不传 signature）时签名必须保留
    let _ = user_save_profile(json!({ "name": "絮" })).await.expect("save name only");
    let profile = user_load_profile().await.expect("load profile");
    assert_eq!(profile["name"], "絮");
    assert_eq!(profile["signature"], "未若柳絮因风起");

    // 空串表示清空签名
    let _ = user_save_profile(json!({ "signature": "" })).await.expect("clear signature");
    let profile = user_load_profile().await.expect("load profile");
    assert_eq!(profile["signature"], "");
}

#[tokio::test]
async fn corrupt_json_falls_back_without_panic() {
    init_test_paths();
    fs::write(paths::settings_path(), "{ this is not json ").expect("写损坏 settings");
    fs::write(paths::kv_path(), "[[[broken").expect("写损坏 kv");
    assert_eq!(settings_get().await.expect("settings_get"), Value::Null);
    assert_eq!(kv_get("anything".to_string()).await.expect("kv_get"), Value::Null);
    let profile = user_load_profile().await.expect("profile");
    assert_eq!(profile["avatar"], "👤");
    assert_eq!(profile["name"], "");
}

#[tokio::test]
async fn settings_rejects_non_object_patch_and_kv_key_stays_inside_json() {
    let base = init_test_paths();
    fs::write(paths::settings_path(), "{}").expect("seed settings");
    assert!(settings_update(json!([1, 2, 3])).await.is_err());
    assert!(settings_update(json!("oops")).await.is_err());
    assert!(settings_update(json!({})).await.is_ok());

    // KV 键里的 "../" 只是 JSON 键名，不会变成文件系统路径。
    assert!(kv_set("../escape".to_string(), json!("x")).await.is_ok());
    let store: Value =
        serde_json::from_slice(&fs::read(paths::kv_path()).expect("读 kv.json")).unwrap();
    assert_eq!(store["../escape"], json!("x"));
    assert!(
        !base.parent().unwrap().join("escape").exists(),
        "路径越界的 KV 键不得在 app_data_dir 之外创建文件"
    );
}

// ---------------------------------------------------------------------------
// avatar
// ---------------------------------------------------------------------------

#[tokio::test]
async fn avatar_base64_roundtrip_png_and_jpeg() {
    init_test_paths();
    use base64::Engine;
    let engine = base64::engine::general_purpose::STANDARD;
    let id = unique("avatar-roundtrip");
    let bytes = b"\x89PNG\r\n\x1a\nfake-but-stable-payload".to_vec();
    let data_url = format!("data:image/png;base64,{}", engine.encode(&bytes));
    let saved = avatar_save(json!({ "id": &id, "dataUrl": &data_url }))
        .await
        .expect("avatar_save");
    assert_eq!(saved["success"], true);
    assert!(saved["path"].as_str().unwrap().contains(&format!("{}.png", id)));

    let loaded = avatar_load(json!({ "id": &id })).await.expect("avatar_load");
    let loaded_url = loaded["dataUrl"].as_str().unwrap();
    assert!(loaded_url.starts_with("data:image/png;base64,"));
    let decoded = engine
        .decode(loaded_url.split_once(',').unwrap().1)
        .expect("decode");
    assert_eq!(decoded, bytes);

    let jpeg_id = unique("avatar-jpeg");
    let saved = avatar_save(json!({
        "id": &jpeg_id,
        "dataUrl": format!("data:image/jpeg;base64,{}", engine.encode(b"jpeg-bytes"))
    }))
    .await
    .expect("jpeg save");
    assert!(saved["path"].as_str().unwrap().ends_with(".jpg"));
    let loaded = avatar_load(json!({ "id": &jpeg_id })).await.expect("jpeg load");
    assert!(loaded["dataUrl"]
        .as_str()
        .unwrap()
        .starts_with("data:image/jpeg;base64,"));
}

#[tokio::test]
async fn avatar_rejects_invalid_payloads_and_traversal_parent() {
    let base = init_test_paths();
    assert!(avatar_save(json!({ "dataUrl": "data:image/png;base64,AAAA" }))
        .await
        .is_err());
    assert!(avatar_save(json!({ "id": "x" })).await.is_err());
    assert!(
        avatar_save(json!({ "id": "x", "dataUrl": "data:image/png,not-base64" }))
            .await
            .is_err()
    );
    assert!(
        avatar_save(json!({ "id": "x", "dataUrl": "data:image/png;base64,@@@" }))
            .await
            .is_err(),
        "非法 base64 必须报错"
    );
    // 路径穿越防护：id 经 safe_id 净化后写入 avatars 目录内，不越界、不 panic。
    // 审计修复前裸 id 会拼出 ../ 路径；修复后统一 safe_id，因此这里断言成功但落点在目录内。
    let traversal = "../moli-traversal-missing/avatar";
    let result = avatar_save(json!({
        "id": traversal,
        "dataUrl": "data:image/png;base64,AAAA"
    }))
    .await;
    assert!(result.is_ok(), "净化后的 id 应能正常写入");
    assert!(!base.parent().unwrap().join("moli-traversal-missing").exists());
    // 净化后的文件必须落在 avatars 目录里，而不是父目录
    let avatars_dir = base.join("avatars");
    let escaped = paths::safe_id(traversal);
    assert!(avatars_dir.join(format!("{}.png", escaped)).is_file());
    assert!(!base.join(format!("{}.png", traversal)).exists());
    assert!(
        avatar_load(json!({ "id": unique("no-such-avatar") }))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn avatar_oversized_image_is_written_without_panic() {
    init_test_paths();
    use base64::Engine;
    let id = unique("avatar-big");
    let size = 10 * 1024 * 1024 + 1;
    let bytes = vec![0u8; size];
    let data_url = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    );
    let result = avatar_save(json!({ "id": &id, "dataUrl": &data_url })).await;
    assert!(result.is_ok(), "超大图当前没有大小上限，但不得 panic");
    let loaded = avatar_load(json!({ "id": &id })).await.expect("load big");
    let encoded = loaded["dataUrl"].as_str().unwrap().split_once(',').unwrap().1;
    assert_eq!(
        base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .expect("decode big")
            .len(),
        size
    );
}

// ---------------------------------------------------------------------------
// extra
// ---------------------------------------------------------------------------
#[tokio::test]
async fn extra_emoji_and_notification_commands_roundtrip() {
    init_test_paths();
    let id = unique("emoji");
    let default = emoji_get_config(id.clone()).await.expect("emoji default");
    assert_eq!(default["frequencyMode"], "follow_user");

    let config = json!({ "frequencyMode": "random", "emoji": "🌸" });
    assert_eq!(
        emoji_update_config(id.clone(), config.clone())
            .await
            .expect("emoji update"),
        config
    );
    assert_eq!(emoji_get_config(id.clone()).await.expect("emoji get"), config);

    let settings = json!({ "enabled": true, "quietHours": ["23:00", "07:00"] });
    assert!(notification_settings_updated(settings.clone())
        .await
        .expect("notification settings"));
    let stored: Value = serde_json::from_slice(&fs::read(paths::kv_path()).expect("kv"))
        .unwrap();
    assert_eq!(stored["notification.settings"], settings);
    assert!(notification_clicked(json!({ "id": "n1" }))
        .await
        .expect("clicked"));
    assert!(notification_hidden(json!({})).await.expect("hidden"));
}

// ---------------------------------------------------------------------------
// 第三轮审计回归：头像回读 mime、kv 快照缓存
// ---------------------------------------------------------------------------

/// 审计回归：webp / gif 头像存进去再读回来，dataUrl 的 mime 必须对得上。
/// 修复前除 jpg 外一律标成 image/png，页面里是空白。
#[tokio::test]
async fn avatar_webp_and_gif_roundtrip_keep_mime() {
    init_test_paths();
    use base64::Engine;
    let engine = base64::engine::general_purpose::STANDARD;

    for (mime, expected_prefix) in [
        ("gif", "data:image/gif;base64,"),
        ("webp", "data:image/webp;base64,"),
    ] {
        let id = unique("avatar-mime");
        avatar_save(json!({
            "id": &id,
            "dataUrl": format!("data:image/{};base64,{}", mime, engine.encode(b"bytes"))
        }))
        .await
        .expect("save");
        let loaded = avatar_load(json!({ "id": &id })).await.expect("load");
        assert!(
            loaded["dataUrl"].as_str().unwrap().starts_with(expected_prefix),
            "{} 头像回读的 mime 不对：{}",
            mime,
            loaded["dataUrl"]
        );
    }
}

/// 审计回归：kv 改成进程内快照后，(1) 自己写完立刻能读到新值，
/// (2) 外部进程改了 kv.json 也要能感知（靠长度/mtime 指纹，不能读成死缓存）。
#[tokio::test]
async fn kv_snapshot_sees_own_writes_and_external_changes() {
    init_test_paths();
    let key = unique("kv-cache");
    kv_set(key.clone(), json!({ "version": 1 }))
        .await
        .expect("set");
    assert_eq!(kv_get(key.clone()).await.expect("get")["version"], 1);

    // 外部写入（模拟旧 Electron 版共用同一份 kv.json）：长度变化必须让缓存失效
    let mut store: Value =
        serde_json::from_slice(&fs::read(paths::kv_path()).expect("kv file")).unwrap();
    store[key.clone()] = json!({ "version": 2, "note": "written outside" });
    write_json(&paths::kv_path(), &store);

    assert_eq!(
        kv_get(key.clone()).await.expect("get after external write")["version"],
        2,
        "外部改动后仍读到旧快照，说明缓存没有做失效"
    );
}

