// 插件运行时（1.1.0）：解析、校验、安装、卸载、启停。
//
// 安全边界（必须写在代码里）：
// 1. 只接受 theme / prompt / sticker-pack 三类插件，未知类型拒装。
// 2. zip 解压防 zip-slip；包内只允许固定文件名与 assets/ 一层文件。
// 3. 单图 ≤ 2 MB、字体 ≤ 3 MB；扩展名白名单 png/jpg/jpeg/webp/gif 与 ttf/otf/woff/woff2，
//    资源文件放根目录或 assets/ 一层子目录（与 xuyu-plugins 的校验脚本、manifest-spec 一致）。
// 4. 安装先解到 .staging-*，全部校验通过才替换正式目录；失败回滚不留半装目录。
// 5. 卸载提示词包前检查角色引用，被引用就拦下并列出角色名。

pub mod prompt_pack;
pub mod sticker_pack;
pub mod theme;

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::store::json_store;
use crate::store::paths;

const MAX_PLUGIN_BYTES: u64 = 20 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_FONT_BYTES: u64 = 3 * 1024 * 1024;
const MAX_JSON_BYTES: u64 = 256 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 256;
const MAX_PLUGINS: usize = 200;

/// 同一时刻只允许一个安装/卸载动作，避免两个请求同时改 plugins 目录。
static INSTALL_LOCK: Mutex<()> = Mutex::new(());

pub fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PluginEntry {
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub prompt: Option<String>,
    #[serde(default)]
    pub sticker_pack: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub min_app_version: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub homepage: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub entry: Option<PluginEntry>,
    #[serde(default)]
    pub permissions: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub author: String,
    pub description: String,
    pub homepage: String,
    pub min_app_version: String,
    pub enabled: bool,
    pub local: bool,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prompt: Option<prompt_pack::PromptPackPayload>,
}

fn now_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or(0)
}

fn entry_name(manifest: &PluginManifest) -> Result<String, String> {
    let expected = match manifest.kind.as_str() {
        "theme" => "theme.json",
        "prompt" => "prompt.json",
        "sticker-pack" => "sticker.json",
        other => return Err(format!("未知插件类型：{}（只支持 theme / prompt / sticker-pack）", other)),
    };
    match &manifest.entry {
        Some(entry) => {
            let declared = match manifest.kind.as_str() {
                "theme" => entry.theme.as_deref(),
                "prompt" => entry.prompt.as_deref(),
                _ => entry.sticker_pack.as_deref(),
            };
            match declared {
                Some(path) if path.trim() == expected => Ok(expected.to_string()),
                Some(path) => Err(format!("entry 必须指向 {}，实际为 {}", expected, path)),
                None => Err(format!("entry 里缺少 {} 字段", manifest.kind)),
            }
        }
        None => Ok(expected.to_string()),
    }
}

fn parse_version(value: &str) -> Vec<u32> {
    value
        .split('.')
        .map(|part| part.trim().parse::<u32>().unwrap_or(0))
        .collect()
}

fn version_gt(a: &str, b: &str) -> bool {
    let left = parse_version(a);
    let right = parse_version(b);
    for index in 0..left.len().max(right.len()) {
        let l = *left.get(index).unwrap_or(&0);
        let r = *right.get(index).unwrap_or(&0);
        if l != r {
            return l > r;
        }
    }
    false
}

/// 插件 id 同时被当作目录名，必须严格限制字符集，避免路径穿越。
pub fn is_valid_plugin_id(id: &str) -> bool {
    if id.len() < 2 || id.len() > 64 {
        return false;
    }
    let mut chars = id.chars();
    let Some(first) = chars.next() else { return false };
    if !first.is_ascii_alphanumeric() {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && !id.contains("..")
}

pub fn validate_manifest(manifest: &PluginManifest) -> Result<(), String> {
    if !is_valid_plugin_id(&manifest.id) {
        return Err(format!("插件 id 不合法：{}（只允许字母、数字、. _ -，且不能包含 ..）", manifest.id));
    }
    let name = manifest.name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err("插件名称必须为 1~40 个字符".to_string());
    }
    if manifest.version.trim().is_empty() {
        return Err("plugin.json 缺少 version 字段".to_string());
    }
    if parse_version(&manifest.version).len() < 2 {
        return Err(format!("插件版本号不合法：{}", manifest.version));
    }
    if !matches!(manifest.kind.as_str(), "theme" | "prompt" | "sticker-pack") {
        return Err(format!(
            "未知插件类型：{}（只支持 theme / prompt / sticker-pack，脚本类插件一律拒装）",
            manifest.kind
        ));
    }
    if let Some(min) = manifest.min_app_version.as_deref() {
        if !min.trim().is_empty() && version_gt(min, app_version()) {
            return Err(format!(
                "插件需要 絮语 Xuyu {} 或更高版本，当前版本 {}，暂不兼容",
                min,
                app_version()
            ));
        }
    }
    entry_name(manifest)?;
    Ok(())
}

/// 包内相对路径校验：拒绝绝对路径、盘符、反斜杠、`..`、隐藏文件。
pub fn validate_rel_asset_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("资源路径不能为空".to_string());
    }
    if trimmed.len() > 200 {
        return Err("资源路径过长".to_string());
    }
    if trimmed.contains('\\') {
        return Err(format!("资源路径必须用 / 分隔，不能用反斜杠：{}", raw));
    }
    if trimmed.starts_with('/') || trimmed.starts_with('~') {
        return Err(format!("资源必须是包内相对路径，不能是绝对路径：{}", raw));
    }
    if trimmed.chars().nth(1) == Some(':') {
        return Err(format!("资源路径不能带盘符：{}", raw));
    }
    let path = Path::new(trimmed);
    for component in path.components() {
        match component {
            Component::Normal(part) => {
                let text = part.to_string_lossy();
                if text.is_empty() || text.starts_with('.') {
                    return Err(format!("资源路径含非法片段：{}", raw));
                }
            }
            _ => return Err(format!("资源路径不能包含 .. 或绝对路径：{}", raw)),
        }
    }
    Ok(path.to_path_buf())
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .map(|value| value.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

fn mime_for_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "woff2" => Some("font/woff2"),
        _ => None,
    }
}

/// 读取包内资源并转成 data URL：这样前端不需要 asset 协议权限，也不会漏读。
pub fn asset_to_data_url(
    dir: &Path,
    raw: &str,
    allowed_ext: &[&str],
    max_bytes: u64,
    label: &str,
) -> Result<String, String> {
    let rel = validate_rel_asset_path(raw)?;
    let ext = extension_of(&rel);
    if !allowed_ext.contains(&ext.as_str()) {
        return Err(format!(
            "{}只允许 {} 格式，实际为 .{}",
            label,
            allowed_ext.join(" / "),
            ext
        ));
    }
    let Some(mime) = mime_for_extension(&ext) else {
        return Err(format!("{}格式不受支持：.{}", label, ext));
    };
    let full = dir.join(&rel);
    let meta = fs::metadata(&full).map_err(|_| format!("{}不存在：{}", label, raw))?;
    if !meta.is_file() {
        return Err(format!("{}不是文件：{}", label, raw));
    }
    if meta.len() == 0 {
        return Err(format!("{}是空文件：{}", label, raw));
    }
    if meta.len() > max_bytes {
        return Err(format!(
            "{}超过 {} MB 上限（实际 {:.1} MB）",
            label,
            max_bytes / 1024 / 1024,
            meta.len() as f64 / 1024.0 / 1024.0
        ));
    }
    let bytes = fs::read(&full).map_err(|error| format!("读取{}失败：{}", label, error))?;
    Ok(format!(
        "data:{};base64,{}",
        mime,
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

pub fn read_json_value(path: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(path).map_err(|error| format!("读取 {} 失败：{}", path.display(), error))?;
    serde_json::from_str(&text).map_err(|error| format!("{} 不是合法 JSON：{}", path.display(), error))
}

fn read_manifest(dir: &Path) -> Result<PluginManifest, String> {
    let value = read_json_value(&dir.join("plugin.json"))?;
    let object = value.as_object().ok_or_else(|| "plugin.json 必须是 JSON 对象".to_string())?;
    for key in object.keys() {
        if ![
            "id",
            "name",
            "version",
            "type",
            "minAppVersion",
            "author",
            "homepage",
            "description",
            "entry",
            "permissions",
        ]
        .contains(&key.as_str())
        {
            return Err(format!("plugin.json 不支持字段「{}」", key));
        }
    }
    let manifest: PluginManifest =
        serde_json::from_value(value).map_err(|error| format!("plugin.json 结构不正确：{}", error))?;
    validate_manifest(&manifest)?;
    Ok(manifest)
}

fn load_state(root: &Path) -> HashMap<String, bool> {
    let path = root.join("state.json");
    json_store::read::<HashMap<String, bool>>(&path)
}

fn save_state(root: &Path, state: &HashMap<String, bool>) -> Result<(), String> {
    json_store::write(&root.join("state.json"), state).map_err(|error| error.to_string())
}

fn prompt_payload(dir: &Path, manifest: &PluginManifest) -> Result<prompt_pack::PromptPackPayload, String> {
    let name = entry_name(manifest)?;
    let text = fs::read_to_string(dir.join(name))
        .map_err(|error| format!("读取 prompt.json 失败：{}", error))?;
    prompt_pack::parse_and_validate(&text)
}

fn build_info(
    manifest: &PluginManifest,
    dir: &Path,
    enabled: bool,
) -> Result<PluginInfo, String> {
    let prompt = if manifest.kind == "prompt" {
        Some(prompt_payload(dir, manifest)?)
    } else {
        None
    };
    Ok(PluginInfo {
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        kind: manifest.kind.clone(),
        author: manifest.author.clone().unwrap_or_default(),
        description: manifest.description.clone().unwrap_or_default(),
        homepage: manifest.homepage.clone().unwrap_or_default(),
        min_app_version: manifest.min_app_version.clone().unwrap_or_default(),
        enabled,
        local: manifest.author.as_deref().unwrap_or("") == "local",
        path: dir.to_string_lossy().to_string(),
        prompt,
    })
}

pub fn list_plugins_in(root: &Path) -> Result<Vec<PluginInfo>, String> {
    let state = load_state(root);
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(_) => return Ok(Vec::new()),
    };
    let mut plugins: Vec<PluginInfo> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if !path.is_dir() || name.starts_with('.') {
            continue;
        }
        let manifest = match read_manifest(&path) {
            Ok(manifest) => manifest,
            Err(_) => continue,
        };
        let enabled = *state.get(&manifest.id).unwrap_or(&false);
        match build_info(&manifest, &path, enabled) {
            Ok(info) => plugins.push(info),
            Err(_) => continue,
        }
    }
    plugins.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
    Ok(plugins)
}

pub fn list_plugins() -> Result<Vec<PluginInfo>, String> {
    list_plugins_in(&paths::plugins_dir())
}

fn plugin_dir_in(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !is_valid_plugin_id(id) {
        return Err(format!("插件 id 不合法：{}", id));
    }
    let dir = root.join(id);
    if !dir.is_dir() {
        return Err(format!("插件未安装：{}", id));
    }
    Ok(dir)
}

pub fn plugin_theme_payload_in(root: &Path, id: &str) -> Result<theme::ThemePayload, String> {
    let dir = plugin_dir_in(root, id)?;
    let manifest = read_manifest(&dir)?;
    if manifest.kind != "theme" {
        return Err(format!("{} 不是美化插件", id));
    }
    let name = entry_name(&manifest)?;
    let text = fs::read_to_string(dir.join(name)).map_err(|error| format!("读取 theme.json 失败：{}", error))?;
    theme::parse_and_validate(&text, &dir)
}

/// 读取已安装表情包的贴纸清单（供安装后导入 sticker_store；标签随包分发）。
pub fn sticker_pack_items(
    id: &str,
) -> Result<
    Vec<(String, Vec<u8>, String, Vec<String>, Vec<String>, Vec<String>, String)>,
    String,
> {
    let dir = plugin_dir_in(&paths::plugins_dir(), id)?;
    let manifest = read_manifest(&dir)?;
    if manifest.kind != "sticker-pack" {
        return Err(format!("{} 不是表情包插件", id));
    }
    let text = fs::read_to_string(dir.join("sticker.json"))
        .map_err(|error| format!("读取 sticker.json 失败：{}", error))?;
    sticker_pack::import_items(&text, &dir)
}

/// 受控删除：只清理插件目录内已知的两层结构（文件 + assets/ 一层），不递归任意目录。
fn remove_plugin_dir(dir: &Path) {
    if !dir.is_dir() {
        return;
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                let _ = fs::remove_file(&path);
            } else if path.is_dir() {
                if let Ok(children) = fs::read_dir(&path) {
                    for child in children.flatten() {
                        let child_path = child.path();
                        if child_path.is_file() {
                            let _ = fs::remove_file(&child_path);
                        }
                    }
                }
                let _ = fs::remove_dir(&path);
            }
        }
    }
    let _ = fs::remove_dir(dir);
}

/// 包内资源文件的扩展名白名单（主题包的背景图/气泡图/字体），与 xuyu-plugins 校验脚本一致。
const RESOURCE_EXTS: [&str; 9] = ["png", "jpg", "jpeg", "webp", "gif", "ttf", "otf", "woff", "woff2"];

fn entry_limit(name: &str) -> u64 {
    match extension_of(Path::new(name)).as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "gif" => MAX_IMAGE_BYTES,
        "woff2" | "woff" | "ttf" | "otf" => MAX_FONT_BYTES,
        "json" => MAX_JSON_BYTES,
        _ => 128 * 1024,
    }
}

fn check_archive_entry(name: &str) -> Result<(), String> {
    if name.contains('\\') {
        return Err(format!("插件包内路径不能用反斜杠：{}", name));
    }
    if matches!(name, "plugin.json" | "theme.json" | "prompt.json" | "sticker.json" | "README.md") {
        return Ok(());
    }
    // 资源文件：根目录扁平放置，或 assets/ 一层子目录（如 assets/chat-bg.png）。
    // 隐藏文件、多级目录与白名单之外的扩展名一律拒收。
    let file_name = name.strip_prefix("assets/").unwrap_or(name);
    let allowed = !file_name.is_empty()
        && !file_name.contains('/')
        && !file_name.starts_with('.')
        && RESOURCE_EXTS.contains(&extension_of(Path::new(file_name)).as_str());
    if !allowed {
        return Err(format!("插件包内不允许的文件：{}", name));
    }
    Ok(())
}

fn extract_zip(bytes: &[u8], staging: &Path) -> Result<(), String> {
    let mut archive =
        zip::ZipArchive::new(Cursor::new(bytes)).map_err(|error| format!("不是合法的 .xuyu-plugin 压缩包：{}", error))?;
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(format!("插件包文件数超过上限（{}）", MAX_ARCHIVE_ENTRIES));
    }
    let mut total: u64 = 0;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| format!("读取插件包条目失败：{}", error))?;
        let enclosed = entry
            .enclosed_name()
            .ok_or_else(|| "插件包含非法路径（zip-slip）".to_string())?;
        let name = enclosed.to_string_lossy().replace('\\', "/");
        if entry.is_dir() {
            continue;
        }
        check_archive_entry(&name)?;
        let limit = entry_limit(&name);
        let mut buffer = Vec::new();
        entry
            .by_ref()
            .take(limit + 1)
            .read_to_end(&mut buffer)
            .map_err(|error| format!("解压 {} 失败：{}", name, error))?;
        if buffer.len() as u64 > limit {
            return Err(format!(
                "{} 超过大小上限（{} MB）",
                name,
                limit / 1024 / 1024
            ));
        }
        total += buffer.len() as u64;
        if total > MAX_PLUGIN_BYTES {
            return Err("插件包解压后总体积超过 20 MB".to_string());
        }
        let target = staging.join(&*enclosed);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        fs::write(&target, &buffer).map_err(|error| format!("写入 {} 失败：{}", name, error))?;
    }
    Ok(())
}

fn validate_plugin_dir(dir: &Path) -> Result<PluginManifest, String> {
    let manifest = read_manifest(dir)?;
    let entry = entry_name(&manifest)?;
    let entry_path = dir.join(&entry);
    if !entry_path.is_file() {
        return Err(format!("插件包缺少 {}", entry));
    }
    let text = fs::read_to_string(&entry_path)
        .map_err(|error| format!("读取 {} 失败：{}", entry, error))?;
    match manifest.kind.as_str() {
        "theme" => {
            theme::parse_and_validate(&text, dir)?;
            theme::validate_asset_paths(&text, dir)?;
        }
        "prompt" => {
            prompt_pack::parse_and_validate(&text)?;
        }
        "sticker-pack" => {
            sticker_pack::parse_and_validate(&text)?;
            sticker_pack::validate_asset_paths(&text, dir)?;
        }
        _ => return Err("未知插件类型".to_string()),
    }
    Ok(manifest)
}

pub fn install_zip_in(root: &Path, bytes: &[u8]) -> Result<PluginInfo, String> {
    let _guard = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let installed = list_plugins_in(root)?;
    if installed.len() >= MAX_PLUGINS {
        return Err(format!("已安装插件数量达到上限（{}）", MAX_PLUGINS));
    }    let nanos = now_nanos();
    let staging = root.join(format!(".staging-{}", nanos));
    fs::create_dir_all(&staging).map_err(|error| error.to_string())?;

    let outcome = (|| -> Result<PluginManifest, String> {
        extract_zip(bytes, &staging)?;
        validate_plugin_dir(&staging)
    })();

    let manifest = match outcome {
        Ok(manifest) => manifest,
        Err(error) => {
            remove_plugin_dir(&staging);
            return Err(error);
        }
    };

    let final_dir = root.join(&manifest.id);
    let backup = if final_dir.exists() {
        let backup_dir = root.join(format!(".trash-{}", nanos));
        fs::rename(&final_dir, &backup_dir).map_err(|error| {
            remove_plugin_dir(&staging);
            format!("替换旧版本失败：{}", error)
        })?;
        Some(backup_dir)
    } else {
        None
    };

    if let Err(error) = fs::rename(&staging, &final_dir) {
        if let Some(backup_dir) = &backup {
            let _ = fs::rename(backup_dir, &final_dir);
        }
        remove_plugin_dir(&staging);
        return Err(format!("安装插件失败：{}", error));
    }
    if let Some(backup_dir) = backup {
        remove_plugin_dir(&backup_dir);
    }

    let mut state = load_state(root);
    let default_enabled = manifest.kind == "prompt";
    let enabled = *state.get(&manifest.id).unwrap_or(&default_enabled);
    state.insert(manifest.id.clone(), enabled);
    save_state(root, &state)?;

    build_info(&manifest, &final_dir, enabled)
}

pub fn install_zip(bytes: &[u8]) -> Result<PluginInfo, String> {
    install_zip_in(&paths::plugins_dir(), bytes)
}

fn character_refs(id: &str) -> Result<Vec<String>, String> {
    let characters = crate::store::character_store::manager().list()?;
    Ok(characters
        .into_iter()
        .filter(|character| character.prompt_packs.iter().any(|pack| pack == id))
        .map(|character| character.name)
        .collect())
}

pub fn uninstall_in(root: &Path, id: &str, refs: &[String]) -> Result<bool, String> {
    let _guard = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    let dir = plugin_dir_in(root, id)?;
    let manifest = read_manifest(&dir)?;
    if manifest.kind == "prompt" && !refs.is_empty() {
        return Err(format!(
            "提示词包「{}」仍被以下角色启用：{}。请先在角色详情里取消启用，再卸载。",
            manifest.name,
            refs.join("、")
        ));
    }
    remove_plugin_dir(&dir);
    let mut state = load_state(root);
    state.remove(id);
    save_state(root, &state)?;
    Ok(true)
}

pub fn uninstall(id: &str) -> Result<bool, String> {
    let refs = character_refs(id)?;
    uninstall_in(&paths::plugins_dir(), id, &refs)
}

pub fn set_enabled_in(root: &Path, id: &str, enabled: bool, refs: &[String]) -> Result<bool, String> {
    let dir = plugin_dir_in(root, id)?;
    let manifest = read_manifest(&dir)?;
    if manifest.kind == "prompt" && !enabled && !refs.is_empty() {
        return Err(format!(
            "提示词包「{}」仍被以下角色启用：{}。请先在角色详情里取消启用。",
            manifest.name,
            refs.join("、")
        ));
    }
    let mut state = load_state(root);
    state.insert(id.to_string(), enabled);
    save_state(root, &state)?;
    Ok(enabled)
}

pub fn set_enabled(id: &str, enabled: bool) -> Result<bool, String> {
    let refs = character_refs(id)?;
    set_enabled_in(&paths::plugins_dir(), id, enabled, &refs)
}

fn read_settings(path: &Path) -> Value {
    json_store::read_value(path)
}

fn write_settings(path: &Path, settings: &Value) -> Result<(), String> {
    json_store::write(path, settings).map_err(|error| error.to_string())
}

fn disable_installed_theme_plugins(root: &Path, state: &mut HashMap<String, bool>) {
    // 扫描磁盘而不是只看 state：手工放入或 state 缺失的插件主题也要被停用，
    // 否则插件中心会出现两套主题同时显示为“已启用”。
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let mut ids: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .collect();
    for id in state.keys() {
        if !ids.contains(id) {
            ids.push(id.clone());
        }
    }
    for id in ids {
        let dir = root.join(&id);
        if !dir.join("plugin.json").is_file() {
            continue;
        }
        if let Ok(manifest) = read_manifest(&dir) {
            if manifest.kind == "theme" {
                state.insert(id, false);
            }
        }
    }
}

/// 主题单选：内置 3 套与插件主题在同一列表里单选。
/// 返回 { theme, payload? }，payload 只在选中插件主题时下发。
pub fn select_theme_in(
    root: &Path,
    settings_path: &Path,
    theme_id: &str,
) -> Result<Value, String> {
    let mut state = load_state(root);
    if theme_id == "default" || theme_id == "dark" || theme_id == "pink" {
        disable_installed_theme_plugins(root, &mut state);
        save_state(root, &state)?;
        let mut settings = read_settings(settings_path);
        if !settings.is_object() {
            settings = json!({});
        }
        settings["theme"] = json!(theme_id);
        write_settings(settings_path, &settings)?;
        return Ok(json!({ "theme": theme_id }));
    }

    let Some(plugin_id) = theme_id.strip_prefix("plugin:") else {
        return Err(format!("未知主题：{}", theme_id));
    };
    let dir = plugin_dir_in(root, plugin_id)?;
    let manifest = read_manifest(&dir)?;
    if manifest.kind != "theme" {
        return Err("只有美化插件可以作为主题启用".to_string());
    }
    disable_installed_theme_plugins(root, &mut state);
    state.insert(plugin_id.to_string(), true);
    save_state(root, &state)?;

    let mut settings = read_settings(settings_path);
    if !settings.is_object() {
        settings = json!({});
    }
    settings["theme"] = json!(theme_id);
    write_settings(settings_path, &settings)?;

    let payload = plugin_theme_payload_in(root, plugin_id)?;
    Ok(json!({ "theme": theme_id, "payload": payload }))
}

pub fn select_theme(theme_id: &str) -> Result<Value, String> {
    select_theme_in(
        &paths::plugins_dir(),
        &paths::settings_path(),
        theme_id,
    )
}

fn write_pack_files(
    dir: &Path,
    manifest: &PluginManifest,
    payload: &prompt_pack::PromptPackPayload,
) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let manifest_value = json!({
        "id": manifest.id,
        "name": manifest.name,
        "version": manifest.version,
        "type": manifest.kind,
        "minAppVersion": manifest.min_app_version,
        "author": manifest.author,
        "homepage": manifest.homepage,
        "description": manifest.description,
        "entry": { "prompt": "prompt.json" },
        "permissions": []
    });
    json_store::write(&dir.join("plugin.json"), &manifest_value).map_err(|error| error.to_string())?;
    json_store::write(&dir.join("prompt.json"), &prompt_pack::to_json(payload))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// 新建本地提示词包（用户自己写的规则，author = local，可导出分享）。
pub fn create_local_pack_in(
    root: &Path,
    name: &str,
    rules: &str,
    order: i32,
) -> Result<PluginInfo, String> {
    let _guard = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    let payload = prompt_pack::parse_and_validate(
        &json!({ "name": name, "rules": rules, "order": order }).to_string(),
    )?;
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let id = format!("local.pack-{}", now_nanos());
    let manifest = PluginManifest {
        id: id.clone(),
        name: payload.name.clone(),
        version: "1.0.0".to_string(),
        kind: "prompt".to_string(),
        min_app_version: Some(app_version().to_string()),
        author: Some("local".to_string()),
        homepage: None,
        description: Some("本地提示词包".to_string()),
        entry: None,
        permissions: Vec::new(),
    };
    let dir = root.join(&id);
    write_pack_files(&dir, &manifest, &payload)?;
    let mut state = load_state(root);
    state.insert(id.clone(), true);
    save_state(root, &state)?;
    build_info(&manifest, &dir, true)
}

pub fn create_local_pack(name: &str, rules: &str, order: i32) -> Result<PluginInfo, String> {
    create_local_pack_in(&paths::plugins_dir(), name, rules, order)
}

pub fn update_local_pack_in(
    root: &Path,
    id: &str,
    name: &str,
    rules: &str,
    order: i32,
) -> Result<PluginInfo, String> {
    let _guard = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    let dir = plugin_dir_in(root, id)?;
    let mut manifest = read_manifest(&dir)?;
    if manifest.author.as_deref() != Some("local") {
        return Err("只能编辑本地包；别人分享的包请先「复制为我的人」".to_string());
    }
    let payload = prompt_pack::parse_and_validate(
        &json!({ "name": name, "rules": rules, "order": order }).to_string(),
    )?;
    manifest.name = payload.name.clone();
    write_pack_files(&dir, &manifest, &payload)?;
    let state = load_state(root);
    build_info(&manifest, &dir, *state.get(id).unwrap_or(&true))
}

pub fn update_local_pack(
    id: &str,
    name: &str,
    rules: &str,
    order: i32,
) -> Result<PluginInfo, String> {
    update_local_pack_in(&paths::plugins_dir(), id, name, rules, order)
}

/// 把任意提示词包复制成本地包，允许用户改成自己的规则。
pub fn fork_prompt_pack_in(root: &Path, id: &str, new_name: &str) -> Result<PluginInfo, String> {
    let dir = plugin_dir_in(root, id)?;
    let manifest = read_manifest(&dir)?;
    if manifest.kind != "prompt" {
        return Err("只能复制提示词包".to_string());
    }
    let payload = prompt_payload(&dir, &manifest)?;
    let name = if new_name.trim().is_empty() {
        format!("{}（我的版本）", payload.name)
    } else {
        new_name.trim().to_string()
    };
    create_local_pack_in(root, &name, &payload.rules, payload.order)
}

pub fn fork_prompt_pack(id: &str, new_name: &str) -> Result<PluginInfo, String> {
    fork_prompt_pack_in(&paths::plugins_dir(), id, new_name)
}

fn collect_plugin_files(dir: &Path) -> Vec<(String, PathBuf)> {
    let mut files: Vec<(String, PathBuf)> = Vec::new();
    for name in ["plugin.json", "theme.json", "prompt.json", "sticker.json", "README.md"] {
        let path = dir.join(name);
        if path.is_file() {
            files.push((name.to_string(), path));
        }
    }
    if let Ok(entries) = fs::read_dir(dir.join("assets")) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                files.push((
                    format!("assets/{}", entry.file_name().to_string_lossy()),
                    path,
                ));
            }
        }
    }
    files
}

/// 导出 `.xuyu-plugin`（zip）；路径由调用方（保存对话框）给出。
pub fn export_plugin_in(root: &Path, id: &str, target: &Path) -> Result<String, String> {
    let dir = plugin_dir_in(root, id)?;
    read_manifest(&dir)?;
    let file = fs::File::create(target).map_err(|error| format!("创建导出文件失败：{}", error))?;
    let mut writer = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for (name, path) in collect_plugin_files(&dir) {
        let bytes = fs::read(&path).map_err(|error| format!("读取 {} 失败：{}", name, error))?;
        writer
            .start_file(name, options)
            .map_err(|error| format!("写入压缩包失败：{}", error))?;
        writer
            .write_all(&bytes)
            .map_err(|error| format!("写入压缩包失败：{}", error))?;
    }
    writer
        .finish()
        .map_err(|error| format!("收尾压缩包失败：{}", error))?;
    Ok(target.to_string_lossy().to_string())
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| format!("初始化网络客户端失败：{}", error))
}

async fn fetch_bytes(url: &str) -> Result<Vec<u8>, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("下载地址必须以 http:// 或 https:// 开头".to_string());
    }
    let response = http_client()?
        .get(url)
        .send()
        .await
        .map_err(|error| format!("下载插件失败：{}", error))?;
    if !response.status().is_success() {
        return Err(format!("下载插件失败：HTTP {}", response.status().as_u16()));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("读取插件内容失败：{}", error))?;
    if bytes.len() as u64 > MAX_PLUGIN_BYTES {
        return Err("插件包超过 20 MB，已拒绝下载".to_string());
    }
    Ok(bytes.to_vec())
}

pub async fn install_url_in(root: &Path, url: &str) -> Result<PluginInfo, String> {
    let bytes = fetch_bytes(url).await?;
    let root = root.to_path_buf();
    tokio::task::spawn_blocking(move || install_zip_in(&root, &bytes))
        .await
        .map_err(|error| format!("安装任务失败：{}", error))?
}

pub async fn install_url(url: &str) -> Result<PluginInfo, String> {
    install_url_in(&paths::plugins_dir(), url).await
}

pub async fn fetch_registry(url: &str) -> Result<Value, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("市场地址必须以 http:// 或 https:// 开头".to_string());
    }
    let response = http_client()?
        .get(url)
        .send()
        .await
        .map_err(|error| format!("拉取插件市场失败：{}", error))?;
    if !response.status().is_success() {
        return Err(format!(
            "拉取插件市场失败：HTTP {}（请检查地址是否可访问）",
            response.status().as_u16()
        ));
    }
    let text = response
        .text()
        .await
        .map_err(|error| format!("读取插件市场内容失败：{}", error))?;
    let value: Value =
        serde_json::from_str(&text).map_err(|error| format!("插件市场不是合法 JSON：{}", error))?;
    let has_plugins = value
        .get("plugins")
        .map(Value::is_array)
        .unwrap_or_else(|| value.is_array());
    if !has_plugins {
        return Err("插件市场格式不正确：缺少 plugins 数组".to_string());
    }
    Ok(value)
}

// P1：拉取活动公告 notices.json（顶层数组或 { notices: [...] } 都接受，前端再解析）。
pub async fn fetch_notices(url: &str) -> Result<Value, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("公告地址必须以 http:// 或 https:// 开头".to_string());
    }
    let response = http_client()?
        .get(url)
        .send()
        .await
        .map_err(|error| format!("拉取公告失败：{}", error))?;
    if !response.status().is_success() {
        return Err(format!("拉取公告失败：HTTP {}", response.status().as_u16()));
    }
    let text = response
        .text()
        .await
        .map_err(|error| format!("读取公告内容失败：{}", error))?;
    serde_json::from_str(&text).map_err(|error| format!("公告不是合法 JSON：{}", error))
}

fn mime_from_bytes(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xFF, 0xD8]) {
        return Some("image/jpeg");
    }
    if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    None
}

pub fn save_bubble_in(root: &Path, settings_path: &Path, data_url: &str, slice: u32) -> Result<Value, String> {
    if !(1..=64).contains(&slice) {
        return Err("slice 必须在 1~64 之间".to_string());
    }
    let Some((_, encoded)) = data_url.split_once(";base64,") else {
        return Err("气泡图必须是 base64 data URL".to_string());
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "气泡图 base64 解码失败".to_string())?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err("气泡图超过 2 MB，请换一张更小的图".to_string());
    }
    if mime_from_bytes(&bytes).is_none() {
        return Err("气泡图只支持 png / jpg / webp".to_string());
    }
    let dir = root.join("assets");
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    fs::write(dir.join("bubble.png"), &bytes).map_err(|error| format!("保存气泡图失败：{}", error))?;

    let mut settings = read_settings(settings_path);
    if !settings.is_object() {
        settings = json!({});
    }
    settings["bubbleSlice"] = json!(slice);
    write_settings(settings_path, &settings)?;
    Ok(json!({ "exists": true, "slice": slice }))
}

pub fn save_bubble(data_url: &str, slice: u32) -> Result<Value, String> {
    save_bubble_in(&paths::base(), &paths::settings_path(), data_url, slice)
}

pub fn clear_bubble_in(root: &Path) -> Result<bool, String> {
    let path = root.join("assets").join("bubble.png");
    if path.is_file() {
        fs::remove_file(&path).map_err(|error| format!("删除气泡图失败：{}", error))?;
    }
    Ok(true)
}

pub fn clear_bubble() -> Result<bool, String> {
    clear_bubble_in(&paths::base())
}

pub fn bubble_info_in(root: &Path, settings_path: &Path) -> Result<Value, String> {
    let path = root.join("assets").join("bubble.png");
    let slice = read_settings(settings_path)
        .get("bubbleSlice")
        .and_then(Value::as_u64)
        .unwrap_or(8);
    if !path.is_file() {
        return Ok(json!({ "exists": false, "slice": slice }));
    }
    let bytes = fs::read(&path).map_err(|error| format!("读取气泡图失败：{}", error))?;
    let mime = mime_from_bytes(&bytes).unwrap_or("image/png");
    Ok(json!({
        "exists": true,
        "slice": slice,
        "dataUrl": format!("data:{};base64,{}", mime, base64::engine::general_purpose::STANDARD.encode(bytes))
    }))
}

pub fn bubble_info() -> Result<Value, String> {
    bubble_info_in(&paths::base(), &paths::settings_path())
}

/// 拉取服务商列表并写入本地覆盖表；网络或格式错误都会返回可读文案。
pub async fn update_providers(url: &str) -> Result<Value, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("服务商列表地址必须以 http:// 或 https:// 开头".to_string());
    }
    let response = http_client()?
        .get(url)
        .send()
        .await
        .map_err(|error| format!("拉取服务商列表失败：{}（请检查网络或地址）", error))?;
    if !response.status().is_success() {
        return Err(format!(
            "拉取服务商列表失败：HTTP {}（地址可能已失效）",
            response.status().as_u16()
        ));
    }
    let text = response
        .text()
        .await
        .map_err(|error| format!("读取服务商列表失败：{}", error))?;
    let value: Value =
        serde_json::from_str(&text).map_err(|error| format!("服务商列表不是合法 JSON：{}", error))?;
    let Some(map) = value.as_object() else {
        return Err("服务商列表必须是 JSON 对象（key 为服务商 id）".to_string());
    };
    if map.len() > MAX_PLUGINS {
        return Err("服务商条目过多".to_string());
    }
    let mut clean = serde_json::Map::new();
    for (key, raw) in map {
        if !is_valid_plugin_id(key) {
            return Err(format!("服务商 id 不合法：{}", key));
        }
        let Some(item) = raw.as_object() else {
            return Err(format!("服务商「{}」的配置必须是对象", key));
        };
        let name = item.get("name").and_then(Value::as_str).unwrap_or("").trim();
        if name.is_empty() {
            return Err(format!("服务商「{}」缺少 name", key));
        }
        let models = item
            .get("models")
            .and_then(Value::as_array)
            .map(|values| {
                values
                    .iter()
                    .filter_map(Value::as_str)
                    .take(300)
                    .map(|value| json!(value))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        clean.insert(
            key.clone(),
            json!({
                "name": name,
                "baseUrl": item.get("baseUrl").and_then(Value::as_str).unwrap_or(""),
                "defaultModel": item.get("defaultModel").and_then(Value::as_str).unwrap_or(""),
                "models": models,
                "auth": item.get("auth").and_then(Value::as_str).unwrap_or("bearer"),
                "compat": item.get("compat").and_then(Value::as_bool).unwrap_or(true)
            }),
        );
    }
    let merged = Value::Object(clean);
    json_store::write(&paths::provider_overrides_path(), &merged)
        .map_err(|error| format!("保存服务商覆盖表失败：{}", error))?;
    Ok(merged)
}

pub fn load_provider_overrides() -> Value {
    json_store::read_value(&paths::provider_overrides_path())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "xuyu-plugin-{}-{}-{}",
            tag,
            std::process::id(),
            now_nanos()
        ));
        fs::create_dir_all(dir.join("global")).unwrap();
        dir
    }

    fn plugin_zip(files: &[(&str, &str)]) -> Vec<u8> {
        let mut buffer = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut buffer);
            let options = zip::write::SimpleFileOptions::default();
            for (name, content) in files {
                writer.start_file(*name, options).unwrap();
                writer.write_all(content.as_bytes()).unwrap();
            }
            writer.finish().unwrap();
        }
        buffer.into_inner()
    }

    #[test]
    fn relative_asset_path_rejects_traversal_and_absolute() {
        assert!(validate_rel_asset_path("assets/ok.png").is_ok());
        assert!(validate_rel_asset_path("../evil.png").is_err());
        assert!(validate_rel_asset_path("assets/../../evil.png").is_err());
        assert!(validate_rel_asset_path("C:/evil.png").is_err());
        assert!(validate_rel_asset_path("/etc/passwd").is_err());
        assert!(validate_rel_asset_path("assets\\evil.png").is_err());
    }

    #[test]
    fn theme_whitelist_rejects_unknown_color_and_bad_metric() {
        let dir = temp_root("theme");
        let ok = r##"{ "colors": { "primary-color": "#FF6B9D" }, "metrics": { "bubble-radius": "12px" } }"##;
        let payload = theme::parse_and_validate(ok, &dir).unwrap();
        assert_eq!(payload.colors.get("primary-color").unwrap(), "#FF6B9D");
        assert_eq!(payload.metrics.get("bubble-radius").unwrap(), "12px");

        let bad_color = r##"{ "colors": { "make-it-fixed": "#fff" } }"##;
        assert!(theme::parse_and_validate(bad_color, &dir).is_err());

        let bad_value = r##"{ "colors": { "primary-color": "url(javascript:alert(1))" } }"##;
        assert!(theme::parse_and_validate(bad_value, &dir).is_err());

        let bad_metric = r##"{ "metrics": { "message-gap": "8em" } }"##;
        assert!(theme::parse_and_validate(bad_metric, &dir).is_err());
    }

    #[test]
    fn theme_motion_accepts_presets_and_rejects_unknown() {
        let dir = temp_root("motion");
        let ok = r##"{ "motion": { "bubble-enter": "jelly", "toggle": "glass", "background-flow": "sheen", "speed": "slow" } }"##;
        let payload = theme::parse_and_validate(ok, &dir).unwrap();
        assert_eq!(payload.motion.get("bubble-enter").unwrap(), "jelly");
        assert_eq!(payload.motion.get("toggle").unwrap(), "glass");
        assert_eq!(payload.motion.get("speed").unwrap(), "slow");

        // 向后兼容：没有 motion 字段 = 不带动效，旧包照常可装
        let plain = theme::parse_and_validate(r#"{ "colors": {} }"#, &dir).unwrap();
        assert!(plain.motion.is_empty());

        // 未知键、未知预设、CSS 逃逸写法一律拒绝
        assert!(theme::parse_and_validate(r#"{ "motion": { "cursor": "jelly" } }"#, &dir).is_err());
        assert!(theme::parse_and_validate(r#"{ "motion": { "bubble-enter": "bounce 1s" } }"#, &dir).is_err());
        assert!(theme::parse_and_validate(r#"{ "motion": { "toggle": "default;} body{" } }"#, &dir).is_err());
    }

    #[test]
    fn theme_bubble_width_accepts_default_24_and_rejects_out_of_range() {
        // 回归用例：width 是气泡图 border-image-width（像素宽），默认 24；
        // 原 40~600 校验把默认值 24 都拒掉，导致全部主题包必装失败（2026-12-12 修复）
        let dir = temp_root("bubblewidth");
        for name in ["bubble-self.png", "bubble-other.png"] {
            fs::write(dir.join(name), b"fake-png").unwrap();
        }
        let theme_json = |width: u32| {
            format!(r##"{{"colors":{{}},"bubble":{{"self":{{"image":"bubble-self.png","width":{width}}}}}}}"##)
        };
        let ok = theme::parse_and_validate(&theme_json(24), &dir).unwrap();
        assert_eq!(ok.bubble_self.unwrap().width, 24);
        // 不写 width 时按默认 24 放行
        let default_ok = theme::parse_and_validate(
            r##"{"colors":{},"bubble":{"self":{"image":"bubble-self.png"}}}"##,
            &dir,
        )
        .unwrap();
        assert_eq!(default_ok.bubble_self.unwrap().width, 24);
        // 越界仍然拒绝
        assert!(theme::parse_and_validate(&theme_json(0), &dir).is_err());
        assert!(theme::parse_and_validate(&theme_json(601), &dir).is_err());
    }

    /// 2026-12-12 契约扩展：layout 布局规则——合法接受、越界拒绝、逃逸写法拒绝。
    #[test]
    fn theme_layout_accepts_rules_and_rejects_out_of_range_or_escape() {
        let dir = temp_root("layout");
        let ok = r##"{ "layout": { "sidebar-width": "280px", "sidebar-gap": "8px", "list-gap": "6px", "list-item-radius": "12px", "density": "cozy" } }"##;
        let payload = theme::parse_and_validate(ok, &dir).unwrap();
        assert_eq!(payload.layout.get("sidebar-width").unwrap(), "280px");
        assert_eq!(payload.layout.get("density").unwrap(), "cozy");

        // 越界拒绝
        assert!(theme::parse_and_validate(
            r##"{ "layout": { "sidebar-width": "90px" } }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "layout": { "list-gap": "64px" } }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "layout": { "density": "huge" } }"##,
            &dir
        )
        .is_err());
        // 未知键 / 非法格式 / 逃逸写法拒绝
        assert!(theme::parse_and_validate(
            r##"{ "layout": { "custom-css": "1px" } }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "layout": { "list-gap": "8em" } }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "layout": { "list-gap": "url(evil)" } }"##,
            &dir
        )
        .is_err());
    }

    /// 2026-12-12 契约扩展：components 组件槽位——固定按钮宇宙内增删改可接受，
    /// 未知槽位 / 越界样式 / CSS 逃逸写法一律拒绝。
    #[test]
    fn theme_components_accepts_slots_and_rejects_unknown() {
        let dir = temp_root("components");
        let ok = r##"{ "components": {
            "toolbar": [
                { "id": "emoji", "visible": true, "order": 2, "size": "22px", "color": "#5B6CE8", "radius": "10px" },
                { "id": "red-packet", "visible": false }
            ],
            "actionRow": [ { "id": "send", "order": 1, "color": "#FFFFFF" } ]
        } }"##;
        let payload = theme::parse_and_validate(ok, &dir).unwrap();
        assert_eq!(payload.components.toolbar.len(), 2);
        assert_eq!(payload.components.toolbar[0].id, "emoji");
        assert_eq!(payload.components.toolbar[0].order, Some(2));
        assert_eq!(payload.components.toolbar[1].visible, Some(false));
        assert_eq!(payload.components.action_row[0].id, "send");

        // 未知槽位 / 未知字段拒绝
        assert!(theme::parse_and_validate(
            r##"{ "components": { "toolbar": [ { "id": "run-script" } ] } }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "components": { "toolbar": [ { "id": "emoji", "onclick": "x" } ] } }"##,
            &dir
        )
        .is_err());
        // 分组不许串（send 不在 toolbar，emoji 不在 actionRow）
        assert!(theme::parse_and_validate(
            r##"{ "components": { "toolbar": [ { "id": "send" } ] } }"##,
            &dir
        )
        .is_err());
        // 越界样式 / 逃逸写法拒绝
        assert!(theme::parse_and_validate(
            r##"{ "components": { "toolbar": [ { "id": "emoji", "size": "200px" } ] } }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "components": { "toolbar": [ { "id": "emoji", "color": "url(x)" } ] } }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "components": { "toolbar": [ { "id": "emoji", "order": 500 } ] } }"##,
            &dir
        )
        .is_err());
    }

    /// 2026-12-12 契约扩展：params 可调参数声明——默认值/范围/说明合法接受；
    /// 越界、target 逃逸、类型错配、未知字段拒绝。
    #[test]
    fn theme_params_accepts_declaration_and_rejects_bad_target_or_escape() {
        let dir = temp_root("params");
        let ok = r##"{ "params": [
            { "key": "bubble-radius", "label": "气泡圆角", "desc": "聊天气泡的圆角大小",
              "type": "number", "target": "metrics.bubble-radius",
              "default": "16px", "min": "0px", "max": "32px", "step": "1px" },
            { "key": "density", "label": "界面密度", "type": "enum", "target": "layout.density",
              "options": ["compact", "cozy", "relaxed"], "default": "cozy" },
            { "key": "accent", "label": "主色", "type": "color", "target": "colors.primary-color",
              "default": "#5B6CE8" }
        ] }"##;
        let payload = theme::parse_and_validate(ok, &dir).unwrap();
        assert_eq!(payload.params.len(), 3);
        assert_eq!(payload.params[0].key, "bubble-radius");
        assert_eq!(payload.params[0].default, "16px");
        assert_eq!(payload.params[2].param_type, "color");

        // default 越出 min~max 拒绝
        assert!(theme::parse_and_validate(
            r##"{ "params": [ { "key": "r", "label": "圆角", "type": "number",
                "target": "metrics.bubble-radius", "default": "64px", "min": "0px", "max": "32px" } ] }"##,
            &dir
        )
        .is_err());
        // target 指向白名单外 / 格式错误拒绝（逃逸）
        assert!(theme::parse_and_validate(
            r##"{ "params": [ { "key": "r", "label": "圆角", "type": "number",
                "target": "metrics.evil-key", "default": "1px" } ] }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "params": [ { "key": "r", "label": "圆角", "type": "number",
                "target": "styles[\"body\"]", "default": "1px" } ] }"##,
            &dir
        )
        .is_err());
        // 类型错配（color 指向 metrics）拒绝
        assert!(theme::parse_and_validate(
            r##"{ "params": [ { "key": "r", "label": "圆角", "type": "color",
                "target": "metrics.bubble-radius", "default": "#fff" } ] }"##,
            &dir
        )
        .is_err());
        // enum default 不在 options 拒绝；选项含逃逸写法拒绝
        assert!(theme::parse_and_validate(
            r##"{ "params": [ { "key": "d", "label": "密度", "type": "enum", "target": "layout.density",
                "options": ["compact", "cozy"], "default": "relaxed" } ] }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "params": [ { "key": "d", "label": "密度", "type": "enum", "target": "layout.density",
                "options": ["compact", "expression(1)"], "default": "compact" } ] }"##,
            &dir
        )
        .is_err());
        // key 重复 / 未知字段拒绝
        assert!(theme::parse_and_validate(
            r##"{ "params": [
                { "key": "a", "label": "一", "type": "color", "target": "colors.primary-color", "default": "#fff" },
                { "key": "a", "label": "二", "type": "color", "target": "colors.primary-hover", "default": "#fff" }
            ] }"##,
            &dir
        )
        .is_err());
        assert!(theme::parse_and_validate(
            r##"{ "params": [ { "key": "a", "label": "一", "type": "color", "target": "colors.primary-color",
                "default": "#fff", "exec": "cmd" } ] }"##,
            &dir
        )
        .is_err());
    }

    /// 全流程代码级验证：安装 → 启用主题 → 载荷含新契约字段 → 卸载。
    #[test]
    fn theme_lifecycle_install_select_payload_uninstall() {
        let root = temp_root("lifecycle");
        let settings = root.join("global").join("settings.json");
        let theme_json = r##"{
            "name": "柔光", "colors": { "primary-color": "#5B6CE8" },
            "metrics": { "bubble-radius": "16px" },
            "motion": { "toggle": "soft", "background-flow": "mist", "bubble-enter": "settle" },
            "layout": { "sidebar-width": "280px", "density": "relaxed" },
            "components": { "toolbar": [ { "id": "sticker", "order": 1, "size": "20px" } ] },
            "params": [ { "key": "bubble-radius", "label": "气泡圆角", "type": "number",
                "target": "metrics.bubble-radius", "default": "16px", "min": "0px", "max": "32px" } ]
        }"##;
        let bytes = plugin_zip(&[
            (
                "plugin.json",
                r#"{"id":"com.xuyu.soft","name":"柔光","version":"1.0.0","type":"theme","entry":{"theme":"theme.json"}}"#,
            ),
            ("theme.json", theme_json),
        ]);
        let info = install_zip_in(&root, &bytes).unwrap();
        assert_eq!(info.kind, "theme");

        select_theme_in(&root, &settings, "plugin:com.xuyu.soft").unwrap();
        let payload = plugin_theme_payload_in(&root, "com.xuyu.soft").unwrap();
        assert_eq!(payload.layout.get("density").unwrap(), "relaxed");
        assert_eq!(payload.components.toolbar[0].id, "sticker");
        assert_eq!(payload.params[0].target, "metrics.bubble-radius");
        assert_eq!(payload.motion.get("toggle").unwrap(), "soft");

        assert!(uninstall_in(&root, "com.xuyu.soft", &[]).unwrap());
        assert!(plugin_theme_payload_in(&root, "com.xuyu.soft").is_err());
    }

    #[test]
    fn theme_pack_with_root_assets_installs() {
        // 回归用例：主题包的背景/气泡/字体放根目录必须能装（此前误只放行 assets/ 导致拒装）
        let root = temp_root("rootassets");
        let bytes = plugin_zip(&[
            (
                "plugin.json",
                r#"{"id":"com.you.glass","name":"玻璃","version":"1.0.0","type":"theme","entry":{"theme":"theme.json"}}"#,
            ),
            (
                "theme.json",
                // 注意：JSON 内含十六进制颜色 "#5B6CE8"，会出现 "#" 序列，
                // 原始字符串必须用 r##"..."##，否则 r#"..."# 会被提前终止
                r##"{"name":"玻璃","colors":{"primary-color":"#5B6CE8"},"bubble":{"self":{"image":"bubble-self.png","slice":16,"width":200}},"background":{"chat":"chat-bg.jpg"},"font":{"family":"Sora","file":"font.woff2"}}"##,
            ),
            ("bubble-self.png", "fake-png"),
            ("bubble-other.png", "fake-png"),
            ("chat-bg.jpg", "fake-jpg"),
            ("font.woff2", "fake-woff2"),
            ("assets/extra.png", "fake-png"),
        ]);
        let info = install_zip_in(&root, &bytes).unwrap();
        assert_eq!(info.kind, "theme");

        // 白名单之外的文件仍然拒收：未知扩展名、隐藏文件、多级目录
        for evil in ["payload.js", ".hidden.png", "assets/sub/x.png"] {
            let bad = plugin_zip(&[
                ("plugin.json", r#"{"id":"com.evil.pack","name":"坏","version":"1.0.0","type":"prompt"}"#),
                ("prompt.json", r#"{"name":"x","rules":"y"}"#),
                (evil, "pwned"),
            ]);
            let error = install_zip_in(&root, &bad).unwrap_err();
            assert!(error.contains("不允许"), "{} 应被拒收，实际错误：{}", evil, error);
        }
    }

    #[test]
    fn zip_slip_is_rejected_and_leaves_no_plugin_dir() {
        let root = temp_root("slip");
        let bytes = plugin_zip(&[
            ("plugin.json", r#"{"id":"com.evil.slip","name":"坏包","version":"1.0.0","type":"prompt"}"#),
            ("prompt.json", r#"{"name":"x","rules":"y"}"#),
            ("../evil.txt", "pwned"),
        ]);
        let error = install_zip_in(&root, &bytes).unwrap_err();
        assert!(error.contains("zip-slip") || error.contains("不允许"), "实际错误：{}", error);
        assert!(!root.join("com.evil.slip").exists(), "失败后不得留下安装目录");
        let leftovers: Vec<String> = fs::read_dir(&root)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .filter(|name| name.starts_with(".staging"))
            .collect();
        assert!(leftovers.is_empty(), "不得留下 staging 目录：{:?}", leftovers);
    }

    #[test]
    fn valid_prompt_plugin_installs_and_lists() {
        let root = temp_root("install");
        let bytes = plugin_zip(&[
            (
                "plugin.json",
                r#"{"id":"com.you.pack","name":"傲娇补丁","version":"1.0.0","type":"prompt","author":"you","entry":{"prompt":"prompt.json"}}"#,
            ),
            ("prompt.json", r#"{"name":"傲娇补丁","rules":["不许直接说喜欢"],"order":5}"#),
        ]);
        let info = install_zip_in(&root, &bytes).unwrap();
        assert_eq!(info.kind, "prompt");
        assert!(info.enabled);
        let plugins = list_plugins_in(&root).unwrap();
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].id, "com.you.pack");
        assert_eq!(plugins[0].prompt.as_ref().unwrap().rules, "不许直接说喜欢");
    }

    #[test]
    fn unknown_type_is_rejected() {
        let root = temp_root("type");
        let bytes = plugin_zip(&[
            ("plugin.json", r#"{"id":"com.evil.script","name":"脚本","version":"1.0.0","type":"script"}"#),
        ]);
        let error = install_zip_in(&root, &bytes).unwrap_err();
        assert!(error.contains("未知插件类型"), "实际错误：{}", error);
    }

    #[test]
    fn uninstall_prompt_pack_is_blocked_while_referenced() {
        let root = temp_root("refs");
        let bytes = plugin_zip(&[
            ("plugin.json", r#"{"id":"com.you.ref","name":"引用包","version":"1.0.0","type":"prompt"}"#),
            ("prompt.json", r#"{"name":"引用包","rules":"规则"}"#),
        ]);
        install_zip_in(&root, &bytes).unwrap();
        let error = uninstall_in(&root, "com.you.ref", &["小薇".to_string()]).unwrap_err();
        assert!(error.contains("小薇"), "错误里必须列出角色名：{}", error);
        assert!(root.join("com.you.ref").is_dir(), "被引用时不能删目录");
        assert!(uninstall_in(&root, "com.you.ref", &[]).unwrap());
        assert!(!root.join("com.you.ref").exists());
    }

    #[test]
    fn theme_selection_is_single_choice() {
        let root = temp_root("theme-select");
        let settings = root.join("global").join("settings.json");
        for (id, name) in [("com.you.a", "A"), ("com.you.b", "B")] {
            let manifest = json!({
                "id": id, "name": name, "version": "1.0.0", "type": "theme",
                "entry": { "theme": "theme.json" }
            });
            let dir = root.join(id);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("plugin.json"), manifest.to_string()).unwrap();
            fs::write(dir.join("theme.json"), r##"{ "colors": { "primary-color": "#123456" } }"##).unwrap();
        }
        select_theme_in(&root, &settings, "plugin:com.you.a").unwrap();
        let state = load_state(&root);
        assert_eq!(state.get("com.you.a"), Some(&true));
        assert_eq!(state.get("com.you.b"), Some(&false));

        select_theme_in(&root, &settings, "plugin:com.you.b").unwrap();
        let state = load_state(&root);
        assert_eq!(state.get("com.you.a"), Some(&false), "启用 B 必须自动停用 A");
        assert_eq!(state.get("com.you.b"), Some(&true));

        select_theme_in(&root, &settings, "dark").unwrap();
        let state = load_state(&root);
        assert_eq!(state.get("com.you.b"), Some(&false), "切回内置主题必须停用插件主题");
        let saved = read_settings(&settings);
        assert_eq!(saved.get("theme").and_then(Value::as_str), Some("dark"));
    }

    #[test]
    fn local_pack_can_be_created_updated_and_forked() {
        let root = temp_root("local");
        let pack = create_local_pack_in(&root, "我的规则", "说话更直接", 3).unwrap();
        assert!(pack.local);
        let updated = update_local_pack_in(&root, &pack.id, "我的规则2", "说话更简短", 1).unwrap();
        assert_eq!(updated.name, "我的规则2");
        assert_eq!(updated.prompt.as_ref().unwrap().rules, "说话更简短");

        let fork = fork_prompt_pack_in(&root, &pack.id, "").unwrap();
        assert_ne!(fork.id, pack.id);
        assert!(fork.name.contains("我的版本"));
    }

    #[test]
    fn export_writes_a_zip_that_can_be_reinstalled() {
        let root = temp_root("export");
        let pack = create_local_pack_in(&root, "导出包", "规则一", 0).unwrap();
        let target = root.join("out.xuyu-plugin");
        export_plugin_in(&root, &pack.id, &target).unwrap();
        let bytes = fs::read(&target).unwrap();
        assert_eq!(&bytes[0..2], b"PK");
        let other = temp_root("export-back");
        let info = install_zip_in(&other, &bytes).unwrap();
        assert_eq!(info.name, "导出包");
    }

    #[test]
    fn sticker_pack_installs_with_tags_and_rejects_missing_image() {
        let root = temp_root("stickerpack");
        let png: &[u8] = b"\x89PNG-fake";
        let manifest_json =
            r#"{"id":"com.xuyu.stk","name":"贴纸包","version":"1.0.0","type":"sticker-pack","entry":{"stickerPack":"sticker.json"}}"#;
        let sticker_json = r#"{"name":"贴纸包","stickers":[{"file":"a.png","name":"开心","emotion":["开心"],"scene":["日常"],"keywords":["耶"],"group":"默认"}]}"#;
        let mut buffer = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut buffer);
            let options = zip::write::SimpleFileOptions::default();
            writer
                .start_file("plugin.json", options)
                .unwrap();
            writer.write_all(manifest_json.as_bytes()).unwrap();
            writer.start_file("sticker.json", options).unwrap();
            writer.write_all(sticker_json.as_bytes()).unwrap();
            writer.start_file("a.png", options).unwrap();
            writer.write_all(png).unwrap();
            writer.finish().unwrap();
        }
        let info = install_zip_in(&root, &buffer.into_inner()).unwrap();
        assert_eq!(info.kind, "sticker-pack");

        // 图片缺失的包必须拒装
        let bad_manifest = r#"{"id":"com.xuyu.stk2","name":"坏包","version":"1.0.0","type":"sticker-pack"}"#;
        let bad_sticker = r#"{"name":"坏包","stickers":[{"file":"missing.png","name":"x"}]}"#;
        let mut bad = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut bad);
            let options = zip::write::SimpleFileOptions::default();
            writer.start_file("plugin.json", options).unwrap();
            writer.write_all(bad_manifest.as_bytes()).unwrap();
            writer.start_file("sticker.json", options).unwrap();
            writer.write_all(bad_sticker.as_bytes()).unwrap();
            writer.finish().unwrap();
        }
        let error = install_zip_in(&root, &bad.into_inner()).unwrap_err();
        assert!(error.contains("不存在"), "实际错误：{}", error);
    }
}
