use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::str::FromStr;

use ledger_app_core::agent::{AgentModelOption, AgentProvider, AgentThinkingOption};
use ledger_app_core::ledger_infra::error::{AppError, Result as AppResult};
use serde::{Deserialize, Serialize};

const PROVIDER_PREFS_VERSION: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct ProviderPrefsFile {
    pub(super) version: u32,
    #[serde(default)]
    pub(super) executable_paths: BTreeMap<String, String>,
    #[serde(default)]
    pub(super) enabled: BTreeMap<String, bool>,
    #[serde(default)]
    pub(super) enabled_models: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub(super) custom_models: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub(super) cached_models: BTreeMap<String, Vec<AgentModelOption>>,
    #[serde(default)]
    pub(super) cached_thinking_options: BTreeMap<String, Vec<AgentThinkingOption>>,
}

impl Default for ProviderPrefsFile {
    fn default() -> Self {
        Self {
            version: PROVIDER_PREFS_VERSION,
            executable_paths: BTreeMap::new(),
            enabled: BTreeMap::new(),
            enabled_models: BTreeMap::new(),
            custom_models: BTreeMap::new(),
            cached_models: BTreeMap::new(),
            cached_thinking_options: BTreeMap::new(),
        }
    }
}

pub(super) fn load_provider_prefs(prefs_path: &Path) -> ProviderPrefsFile {
    let Ok(raw) = fs::read_to_string(prefs_path) else {
        return ProviderPrefsFile::default();
    };
    if raw.trim().is_empty() {
        return ProviderPrefsFile::default();
    }
    let Ok(mut parsed) = serde_json::from_str::<ProviderPrefsFile>(&raw) else {
        tracing::warn!(path = %prefs_path.display(), "AI 工具偏好文件解析失败，按空配置处理");
        return ProviderPrefsFile::default();
    };
    parsed.executable_paths = parsed
        .executable_paths
        .into_iter()
        .filter(|(k, v)| AgentProvider::from_str(k).is_ok() && !v.trim().is_empty())
        .map(|(k, v)| (k, v.trim().to_owned()))
        .collect();
    parsed
        .enabled
        .retain(|k, _| AgentProvider::from_str(k).is_ok());
    parsed
        .enabled_models
        .retain(|k, _| AgentProvider::from_str(k).is_ok());
    parsed
        .custom_models
        .retain(|k, _| AgentProvider::from_str(k).is_ok());
    parsed
        .cached_models
        .retain(|k, _| AgentProvider::from_str(k).is_ok());
    parsed
        .cached_thinking_options
        .retain(|k, _| AgentProvider::from_str(k).is_ok());
    parsed
}

pub(super) fn save_provider_prefs(prefs_path: &Path, prefs: &ProviderPrefsFile) -> AppResult<()> {
    let parent = prefs_path
        .parent()
        .ok_or_else(|| AppError::Io("AI 工具偏好文件路径缺少父目录".to_owned()))?;
    fs::create_dir_all(parent)?;
    let mut payload = prefs.clone();
    payload.version = PROVIDER_PREFS_VERSION;
    let serialized = serde_json::to_vec_pretty(&payload)?;
    let tmp_name = format!(
        ".provider_prefs.{}.{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let tmp_path = parent.join(tmp_name);
    let mut file = File::create(&tmp_path)?;
    if let Err(err) = file.write_all(&serialized).and_then(|()| file.sync_all()) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    drop(file);
    if let Err(err) = fs::rename(&tmp_path, prefs_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    Ok(())
}

pub(super) fn dedup_strings(items: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in items {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_owned()) {
            out.push(trimmed.to_owned());
        }
    }
    out
}
