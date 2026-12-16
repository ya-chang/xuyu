// models.yaml 读取：保持现有 YAML 格式，apiKey 支持 ${ENV_VAR} 解析。

use serde::Deserialize;
use std::collections::HashMap;
use std::fs;

#[derive(Debug, Clone, Deserialize)]
pub struct ProviderConfig {
    #[serde(default)]
    pub name: String,
    #[serde(rename = "baseUrl", default)]
    pub base_url: String,
    #[serde(rename = "apiKey", default)]
    pub api_key: String,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(rename = "supportsCache", default)]
    pub supports_cache: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DefaultModel {
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub model: String,
    #[serde(default = "default_temperature")]
    pub temperature: f64,
    #[serde(rename = "maxTokens", default = "default_max_tokens")]
    pub max_tokens: u64,
}

fn default_temperature() -> f64 {
    0.7
}

pub(crate) fn default_max_tokens() -> u64 {
    // 2.1.3：1024 会被思考模型的 reasoning 吃光，长文回复直接截断成空
    4096
}

#[derive(Debug, Clone, Deserialize)]
pub struct ModelsConfig {
    #[serde(default)]
    pub providers: HashMap<String, ProviderConfig>,
    pub default: DefaultModel,
}

fn resolve_env(value: &str) -> String {
    if value.starts_with("${") && value.ends_with('}') && value.len() > 3 {
        let key = &value[2..value.len() - 1];
        return std::env::var(key).unwrap_or_default();
    }
    value.to_string()
}

pub fn load() -> Result<ModelsConfig, String> {
    let path = crate::store::paths::models_path();
    let content = fs::read_to_string(&path)
        .map_err(|error| format!("模型配置文件读取失败 {}: {}", path.display(), error))?;
    let mut config: ModelsConfig =
        serde_yaml::from_str(&content).map_err(|error| format!("模型配置解析失败: {}", error))?;
    for provider in config.providers.values_mut() {
        provider.api_key = resolve_env(&provider.api_key);
        // DPAPI 解密（旧明文 / ${ENV} 解析后的明文都透传），失败回退原值。
        provider.api_key = crate::store::secret::unprotect(&provider.api_key)
            .unwrap_or_else(|_| provider.api_key.clone());
    }
    Ok(config)
}

pub fn get_provider(name: &str) -> Result<ProviderConfig, String> {
    let config = load()?;
    config
        .providers
        .get(name)
        .cloned()
        .ok_or_else(|| format!("未知的模型提供商: {}", name))
}
