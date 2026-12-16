// 2026-12-08 优化审计回归：
// 1. 角色列表顺序稳定（原先 HashMap 随机序遍历，聊天列表每次启动都变）；
// 2. kv 写入 null 等价于删除键（前端 kvDelete 依赖它，原先后端永远留脏键）；
// 3. 删除角色时清掉它的聊天记录与情感状态（原先只删 config.yaml）。

use xuyu_tauri_lib::commands::character::{
    character_create, character_delete, character_list,
};
use xuyu_tauri_lib::commands::settings::{kv_get, kv_set};
use xuyu_tauri_lib::store::paths;
use serde_json::{json, Value};
use std::fs;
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

fn init_test_paths() {
    let root = std::env::temp_dir().join(unique("moli-audit-paths"));
    let _ = fs::create_dir_all(root.join("global"));
    fs::write(
        root.join("global").join("models.yaml"),
        "providers: {}\ndefault:\n  provider: deepseek\n  model: deepseek-chat\n",
    )
    .expect("写 models.yaml");
    paths::init(&root);
}

#[tokio::test]
async fn character_list_is_ordered_by_created_at() {
    init_test_paths();
    let mut created = Vec::new();
    for index in 0..3 {
        let character = character_create(json!({ "name": format!("顺序-{}", index) }))
            .await
            .expect("create");
        created.push(character["id"].as_str().unwrap().to_string());
        // 时间戳是毫秒级，留出间隔避免同毫秒
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    let list = character_list().await.expect("list");
    let ids: Vec<String> = list
        .iter()
        .filter_map(|item| item["id"].as_str().map(|id| id.to_string()))
        .collect();
    let positions: Vec<usize> = created
        .iter()
        .map(|id| ids.iter().position(|item| item == id).expect("id in list"))
        .collect();
    assert!(
        positions.windows(2).all(|pair| pair[0] < pair[1]),
        "列表必须按创建时间升序稳定返回: {:?}",
        positions
    );
    // 连续两次 list 顺序一致（旧实现依赖 HashMap 顺序，理论上可能抖动）
    let again = character_list().await.expect("list again");
    let signature = |items: &[Value]| {
        items
            .iter()
            .map(|item| {
                format!(
                    "{}|{}",
                    item["id"].as_str().unwrap_or(""),
                    item["createdAt"].as_str().unwrap_or("")
                )
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(signature(&list), signature(&again));
}

#[tokio::test]
async fn kv_set_null_removes_key_from_disk() {
    init_test_paths();
    assert!(kv_set("keep".to_string(), json!(1)).await.expect("set keep"));
    assert!(kv_set("drop".to_string(), json!(2)).await.expect("set drop"));
    assert_eq!(kv_get("drop".to_string()).await.expect("get drop"), json!(2));

    assert!(kv_set("drop".to_string(), Value::Null)
        .await
        .expect("delete drop"));
    assert_eq!(
        kv_get("drop".to_string()).await.expect("get missing"),
        Value::Null,
        "删除后读取必须为空"
    );
    assert_eq!(kv_get("keep".to_string()).await.expect("get keep"), json!(1));

    let disk: Value = serde_json::from_slice(&fs::read(paths::kv_path()).expect("读 kv.json")).unwrap();
    assert!(disk.get("drop").is_none(), "磁盘上也不能留这个键: {}", disk);
    assert_eq!(disk["keep"], json!(1));
}

#[tokio::test]
async fn deleting_character_purges_history_and_emotion_files() {
    init_test_paths();
    let character = character_create(json!({ "name": unique("待删除") }))
        .await
        .expect("create");
    let id = character["id"].as_str().unwrap().to_string();

    let history = paths::history_path(&id);
    let emotion = paths::emotion_path(&id);
    fs::write(&history, "[]").expect("写历史");
    fs::write(&emotion, "{}").expect("写情感");
    assert!(history.is_file() && emotion.is_file());

    assert!(character_delete(json!({ "id": &id })).await.expect("delete"));
    assert!(!history.exists(), "删除角色后聊天记录必须清掉");
    assert!(!emotion.exists(), "删除角色后情感状态必须清掉");
    assert!(
        !paths::memory_character_dir(&id).join("persona.json").is_file(),
        "记忆目录里的角色数据也不应保留"
    );
}
