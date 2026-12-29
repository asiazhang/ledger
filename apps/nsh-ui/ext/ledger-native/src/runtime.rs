use std::path::PathBuf;
use std::sync::Arc;

use ledger_app_core::app_info::app_build_info;
use ledger_app_core::ledger_backup::create_pre_update_backup;
use ledger_app_core::ledger_infra::db::run_db;
use ledger_app_core::ledger_infra::error::AppError;
use ledger_app_core::logger;
use ledger_app_core::runtime::{AppPaths, AppRuntime, BootPhase};
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    check_gate, event_bus, finish_json, finish_string, set_runtime, to_js_error, to_json,
    try_runtime,
};

const APP_ID: &str = "com.zhangheng.ledger";
const LEGACY_DATA_MARKERS: &[&str] = &["ledger.db", "data_location.json", "books"];

fn has_any_marker(dir: &std::path::Path, markers: &[&str]) -> bool {
    markers.iter().any(|name| dir.join(name).exists())
}

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
pub(crate) fn resolve_android_data_dir(nsh_data_dir: PathBuf) -> PathBuf {
    if has_any_marker(&nsh_data_dir, &["ledger.db", "data_location.json"]) {
        return nsh_data_dir;
    }
    let is_app_dir = nsh_data_dir.file_name().is_some_and(|name| name == APP_ID);
    let Some(nsh_parent) = nsh_data_dir.parent() else {
        return nsh_data_dir;
    };
    let is_nsh_parent = nsh_parent.file_name().is_some_and(|name| name == "nsh");
    if is_app_dir
        && is_nsh_parent
        && let Some(legacy_dir) = nsh_parent.parent()
        && has_any_marker(legacy_dir, LEGACY_DATA_MARKERS)
    {
        return legacy_dir.to_path_buf();
    }
    nsh_data_dir
}

fn resolve_platform_data_dir(nsh_data_dir: PathBuf) -> PathBuf {
    if cfg!(target_os = "android") {
        resolve_android_data_dir(nsh_data_dir)
    } else {
        nsh_data_dir
    }
}

#[cfg_attr(
    all(any(target_os = "android", target_os = "ios"), not(test)),
    allow(dead_code)
)]
pub(crate) fn should_start_api_server(is_mobile: bool, requested: Option<bool>) -> bool {
    !is_mobile && requested.unwrap_or(true)
}

pub(crate) fn update_surface_payload(os: &str, arch: &str, appimage: bool) -> serde_json::Value {
    if os == "android" {
        serde_json::json!({
            "platform": os,
            "arch": arch,
            "appimage": false,
            "managedBy": "nsh/android",
            "apkSelfUpdate": true,
        })
    } else {
        serde_json::json!({
            "platform": os,
            "arch": arch,
            "appimage": appimage,
            "managedBy": "nsh/desktop",
        })
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub(crate) fn ai_prompt_for_runtime(rt: &AppRuntime) -> String {
    if rt.external_access.is_enabled() {
        rt.assemble_ai_prompt()
    } else {
        String::new()
    }
}

#[module]
#[doc = "原生桥接元信息与连通性探针模块。"]
pub struct NativeBridge;

#[module]
impl NativeBridge {
    #[doc = "返回原生扩展 crate 名称。"]
    pub fn crate_name() -> String {
        env!("CARGO_PKG_NAME").to_owned()
    }

    #[doc = "返回原生扩展版本号。"]
    pub fn version() -> String {
        env!("CARGO_PKG_VERSION").to_owned()
    }

    #[doc = "返回输入文本的拼音首字母串（小写，与后端搜索同源）。"]
    pub fn pinyin_initials(text: String) -> String {
        ledger_app_core::ledger_transaction::pinyin_initials(&text)
    }

    #[doc = "返回输入文本逐字的多音字候选首字母列表（小写去重，用于搜索匹配）。"]
    pub fn pinyin_initial_groups(text: String) -> Vec<String> {
        ledger_app_core::ledger_transaction::pinyin_initial_groups(&text)
    }

    #[doc = "连通性探针，原样回显输入内容。"]
    pub async fn ping(echo: String) -> String {
        format!("pong:{echo}")
    }
}

#[module]
#[doc = "应用运行时生命周期、事件总线与自更新控制模块。"]
pub struct LedgerRuntime;

#[module]
impl LedgerRuntime {
    #[doc = "返回当前持久化数据目录路径。"]
    pub fn data_dir() -> Result<String, JsError> {
        if let Some(rt) = try_runtime() {
            return Ok(rt.default_data_dir().to_string_lossy().into_owned());
        }
        let dir = nsh_core::data_dir().ok_or_else(|| {
            to_js_error(AppError::coded(
                "runtime.data-dir-unavailable",
                "无法获取系统持久化数据目录",
            ))
        })?;
        Ok(resolve_platform_data_dir(dir)
            .to_string_lossy()
            .into_owned())
    }

    #[doc = "返回日志目录路径。"]
    pub fn log_dir() -> Result<String, JsError> {
        if let Some(dir) = logger::maybe_log_dir() {
            return Ok(dir.to_string_lossy().into_owned());
        }
        let base = nsh_core::data_dir()
            .map(resolve_platform_data_dir)
            .ok_or_else(|| {
                to_js_error(AppError::coded(
                    "runtime.log-dir-unavailable",
                    "无法获取日志目录",
                ))
            })?;
        Ok(base.join("logs").to_string_lossy().into_owned())
    }

    #[doc = "返回应用构建信息。"]
    pub fn app_build_info() -> Result<JsonValue, JsError> {
        finish_json(Ok(app_build_info()))
    }

    #[doc = "初始化应用运行时并返回启动状态。"]
    pub async fn bootstrap(
        override_data_dir: Option<String>,
        start_api_server: Option<bool>,
    ) -> Result<JsonValue, JsError> {
        let base_dir = match override_data_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(path) => PathBuf::from(path),
            None => nsh_core::data_dir()
                .map(resolve_platform_data_dir)
                .ok_or_else(|| {
                    to_js_error(AppError::coded(
                        "runtime.data-dir-unavailable",
                        "无法获取系统持久化数据目录（严禁落入 cache_dir）",
                    ))
                })?,
        };
        let bus = event_bus();
        let rt = match try_runtime() {
            Some(existing) => existing,
            None => {
                let paths = AppPaths {
                    log_dir: base_dir.join("logs"),
                    default_data_dir: base_dir,
                };
                let created = Arc::new(AppRuntime::new(
                    paths,
                    env!("CARGO_PKG_VERSION"),
                    bus.clone(),
                    bus.clone(),
                    bus.clone(),
                ));
                let init_rt = Arc::clone(&created);
                let phase = run_db("bootstrap", move || init_rt.initialize())
                    .await
                    .map_err(to_js_error)?;
                set_runtime(Arc::clone(&created)).map_err(to_js_error)?;
                crate::agent::initialize_agent_service(&created, Arc::clone(&bus));
                #[cfg(not(any(target_os = "android", target_os = "ios")))]
                if should_start_api_server(false, start_api_server) {
                    let status_bus = bus.clone();
                    created.start_api_server(move |status| {
                        status_bus.push_api_server_status(status);
                    });
                }
                #[cfg(any(target_os = "android", target_os = "ios"))]
                let _ = start_api_server;
                if phase == BootPhase::Ready {
                    crate::agent::sync_active_book_fingerprint(&created).await;
                    created.start_core_background_services();
                }
                created
            }
        };
        finish_json(Ok(rt.get_boot_status()))
    }

    #[doc = "查询当前启动状态。"]
    pub fn get_boot_status() -> Result<JsonValue, JsError> {
        let rt = check_gate("get_boot_status").map_err(to_js_error)?;
        finish_json(Ok(rt.get_boot_status()))
    }

    #[doc = "重启应用运行时并返回新启动阶段。"]
    pub async fn restart_app() -> Result<JsonValue, JsError> {
        let rt = check_gate("restart_app").map_err(to_js_error)?;
        crate::agent::teardown_current_agent_sessions(&rt).await;
        let phase = rt.restart().await.map_err(to_js_error)?;
        if phase == BootPhase::Ready {
            crate::agent::sync_active_book_fingerprint(&rt).await;
        }
        to_json(serde_json::json!({ "phase": phase.as_str() })).map_err(to_js_error)
    }

    #[doc = "启动失败后执行重置恢复并返回备份路径。"]
    pub async fn reset_after_startup_failure() -> Result<String, JsError> {
        let rt = check_gate("reset_after_startup_failure").map_err(to_js_error)?;
        crate::agent::teardown_current_agent_sessions(&rt).await;
        let result = rt.reset_after_startup_failure().await;
        if result.is_ok() {
            crate::agent::sync_active_book_fingerprint(&rt).await;
        }
        finish_string(result)
    }

    #[doc = "获取本地 HTTP API 对应的 AI 导入提示词（外部开关关闭时返回空串，移动端不可用）。"]
    pub fn get_ai_prompt() -> Result<String, JsError> {
        let rt = check_gate("get_ai_prompt").map_err(to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            Ok(ai_prompt_for_runtime(&rt))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = rt;
            Err(to_js_error(AppError::coded(
                "api-server.disabled-on-mobile",
                "移动端不启动本地 HTTP API 服务",
            )))
        }
    }

    #[doc = "查询是否允许外部 AI 客户端通过提示词令牌访问本地 HTTP API。"]
    pub fn is_external_access_enabled() -> Result<bool, JsError> {
        let rt = check_gate("is_external_access_enabled").map_err(to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            Ok(rt.external_access.is_enabled())
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = rt;
            Ok(false)
        }
    }

    #[doc = "切换是否允许外部 AI 客户端通过提示词令牌访问本地 HTTP API（移动端不可用）。"]
    pub fn set_external_access_enabled(enabled: bool) -> Result<bool, JsError> {
        let rt = check_gate("set_external_access_enabled").map_err(to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            rt.external_access.set_enabled(enabled);
            Ok(rt.external_access.is_enabled())
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, enabled);
            Err(to_js_error(AppError::coded(
                "api-server.disabled-on-mobile",
                "移动端不启动本地 HTTP API 服务",
            )))
        }
    }

    #[doc = "查询本地 HTTP API 服务状态。"]
    pub fn get_api_server_status() -> Result<JsonValue, JsError> {
        let rt = check_gate("get_api_server_status").map_err(to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            finish_json(Ok(rt.api_server_state.snapshot(rt.gate.is_locked())))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            finish_json(Ok(serde_json::json!({
                "address": "",
                "state": "failed",
                "reason": "api-server.disabled-on-mobile",
                "locked": rt.gate.is_locked(),
            })))
        }
    }

    #[doc = "将前端错误消息写入后端日志。"]
    pub fn log_frontend_error(message: String) {
        logger::log_frontend_error(&message);
    }

    #[doc = "返回当前事件总线最新序号。"]
    pub fn latest_event_seq() -> f64 {
        event_bus().latest_seq() as f64
    }

    #[doc = "等待并拉取指定序号之后的运行时事件批次。"]
    pub async fn wait_events(
        after_seq: f64,
        timeout_ms: Option<f64>,
    ) -> Result<JsonValue, JsError> {
        let cursor = if after_seq.is_finite() && after_seq >= 0.0 {
            after_seq as u64
        } else {
            0
        };
        let timeout = timeout_ms
            .filter(|v| v.is_finite() && *v >= 0.0)
            .map(|v| v as u64)
            .unwrap_or(15_000);
        let batch = event_bus().wait_events_after(cursor, timeout).await;
        finish_json(Ok(batch))
    }

    #[doc = "执行应用退出前收尾清理。"]
    pub async fn prepare_exit() -> Result<(), JsError> {
        let Some(rt) = try_runtime() else {
            return Ok(());
        };
        crate::agent::teardown_current_agent_sessions(&rt).await;
        run_db("prepare_exit", move || {
            rt.prepare_exit();
            Ok(())
        })
        .await
        .map_err(to_js_error)
    }

    #[doc = "创建更新前安全备份。"]
    pub async fn create_pre_update_backup(current_version: String) -> Result<JsonValue, JsError> {
        let rt = check_gate("update.pre-update-backup").map_err(to_js_error)?;
        let db = rt.write_handle().map_err(to_js_error)?;
        let target_dir = rt.effective_db_dir();
        let res = db
            .run_raw("update.pre-update-backup", move |conn| {
                create_pre_update_backup(conn, &target_dir, &current_version)
            })
            .await;
        finish_json(res)
    }

    #[doc = "设置是否启用自动更新。"]
    pub fn set_auto_update_enabled(enabled: bool) -> Result<(), JsError> {
        let rt = check_gate("set_auto_update_enabled").map_err(to_js_error)?;
        rt.set_auto_update_enabled(enabled);
        Ok(())
    }

    #[doc = "查询是否启用自动更新。"]
    pub fn is_auto_update_enabled() -> Result<bool, JsError> {
        let rt = check_gate("is_auto_update_enabled").map_err(to_js_error)?;
        Ok(rt.is_auto_update_enabled())
    }

    #[doc = "返回当前平台的更新宿主描述信息。"]
    pub fn get_update_surface() -> Result<JsonValue, JsError> {
        let _rt = check_gate("get_update_surface").map_err(to_js_error)?;
        let packaged = std::env::var_os("APPIMAGE").is_some();
        finish_json(Ok(update_surface_payload(
            std::env::consts::OS,
            std::env::consts::ARCH,
            packaged,
        )))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn scratch_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ledger-native-runtime-{label}-{}-{nanos}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn resolve_android_data_dir_reuses_legacy_files_dir_with_existing_data() {
        let root = scratch_dir("legacy");
        let nsh_dir = root.join("nsh").join(APP_ID);
        fs::create_dir_all(&nsh_dir).unwrap();
        fs::write(root.join("ledger.db"), b"legacy-db").unwrap();

        assert_eq!(resolve_android_data_dir(nsh_dir), root);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resolve_android_data_dir_detects_registry_or_books_in_legacy_dir() {
        let root_registry = scratch_dir("registry");
        let nsh_registry = root_registry.join("nsh").join(APP_ID);
        fs::write(root_registry.join("data_location.json"), b"{}").unwrap();
        assert_eq!(resolve_android_data_dir(nsh_registry), root_registry);
        let _ = fs::remove_dir_all(&root_registry);

        let root_books = scratch_dir("books");
        let nsh_books = root_books.join("nsh").join(APP_ID);
        fs::create_dir_all(root_books.join("books")).unwrap();
        assert_eq!(resolve_android_data_dir(nsh_books), root_books);
        let _ = fs::remove_dir_all(&root_books);
    }

    #[test]
    fn resolve_android_data_dir_prefers_initialized_nsh_dir_and_fresh_installs() {
        let root = scratch_dir("initialized");
        let nsh_dir = root.join("nsh").join(APP_ID);
        fs::create_dir_all(&nsh_dir).unwrap();
        fs::write(root.join("ledger.db"), b"legacy-db").unwrap();
        fs::write(nsh_dir.join("ledger.db"), b"nsh-db").unwrap();

        assert_eq!(resolve_android_data_dir(nsh_dir.clone()), nsh_dir);

        let fresh_root = scratch_dir("fresh");
        let fresh_nsh = fresh_root.join("nsh").join(APP_ID);
        assert_eq!(resolve_android_data_dir(fresh_nsh.clone()), fresh_nsh);

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&fresh_root);
    }

    #[test]
    fn resolve_android_data_dir_ignores_unexpected_parent_layout() {
        let root = scratch_dir("other");
        let nested = root.join("custom").join(APP_ID);
        fs::write(root.join("ledger.db"), b"unrelated").unwrap();

        assert_eq!(resolve_android_data_dir(nested.clone()), nested);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn api_server_policy_always_disabled_on_mobile() {
        assert!(!should_start_api_server(true, None));
        assert!(!should_start_api_server(true, Some(true)));
        assert!(!should_start_api_server(true, Some(false)));
        assert!(should_start_api_server(false, None));
        assert!(should_start_api_server(false, Some(true)));
        assert!(!should_start_api_server(false, Some(false)));
    }

    #[test]
    fn update_surface_payload_distinguishes_android_from_desktop() {
        let android = update_surface_payload("android", "aarch64", false);
        assert_eq!(android["platform"], "android");
        assert_eq!(android["managedBy"], "nsh/android");
        assert_eq!(android["apkSelfUpdate"], true);
        assert_eq!(android["appimage"], false);

        let linux = update_surface_payload("linux", "x86_64", true);
        assert_eq!(linux["managedBy"], "nsh/desktop");
        assert_eq!(linux["appimage"], true);
        assert!(linux.get("apkSelfUpdate").is_none());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn get_ai_prompt_hides_token_when_external_access_disabled() {
        let dir = scratch_dir("external-access");
        let bus = std::sync::Arc::new(crate::support::NativeEventBus::new());
        let rt = AppRuntime::new(
            AppPaths {
                default_data_dir: dir.clone(),
                log_dir: dir.join("logs"),
            },
            "0.1.0",
            bus.clone(),
            bus.clone(),
            bus,
        );
        assert!(!rt.external_access.is_enabled());
        assert_eq!(ai_prompt_for_runtime(&rt), "");

        rt.external_access.set_enabled(true);
        let enabled_prompt = ai_prompt_for_runtime(&rt);
        assert!(enabled_prompt.contains("Authorization: Bearer "));
        let token = enabled_prompt
            .split("Authorization: Bearer ")
            .nth(1)
            .and_then(|s| s.split(|c: char| !c.is_ascii_hexdigit()).next())
            .unwrap();
        assert_eq!(token.len(), 64);

        rt.external_access.set_enabled(false);
        let disabled_again = ai_prompt_for_runtime(&rt);
        assert_eq!(disabled_again, "");
        assert!(!disabled_again.contains(token));
        let _ = fs::remove_dir_all(&dir);
    }
}
