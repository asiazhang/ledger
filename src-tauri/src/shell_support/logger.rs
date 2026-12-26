use tauri::{AppHandle, Manager, Runtime};

pub use ledger_app_core::logger::{
    LogLevel, apply_persisted_level, filter_for_level, log_dir, persisted_level, set_level,
    set_persisted_level,
};

pub fn apply_persisted_level_via_state<R: Runtime>(
    app: &AppHandle<R>,
) -> ledger_infra::error::Result<()> {
    let state = app.state::<ledger_infra::db::DbState>();
    ledger_app_core::logger::apply_persisted_level_in(&state)
}

pub fn init(app_handle: &tauri::AppHandle) {
    #[allow(clippy::expect_used)]
    let dir = app_handle.path().app_log_dir().expect("获取日志目录失败");
    ledger_app_core::logger::init_in(dir);
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use ledger_infra::test_utils::{CaptureLayer, CapturedEvent, ensure_global_max_level};
    use tracing_subscriber::EnvFilter;
    use tracing_subscriber::layer::SubscriberExt;
    use tracing_subscriber::reload;

    fn capture_with_level(level: LogLevel, f: impl FnOnce()) -> Vec<CapturedEvent> {
        ensure_global_max_level();
        let layer = CaptureLayer::new();
        let captured = Arc::clone(&layer.events);
        let subscriber = tracing_subscriber::registry()
            .with(filter_for_level(level))
            .with(layer);
        tracing::subscriber::with_default(subscriber, f);
        captured.lock().unwrap().clone()
    }

    #[test]
    fn debug_level_captures_debug() {
        let events = capture_with_level(LogLevel::Debug, || tracing::debug!("调试信息"));
        assert!(
            events.iter().any(|e| e.level == tracing::Level::DEBUG),
            "debug 档应捕获 debug! 事件，实际: {events:?}"
        );
    }

    #[test]
    fn info_level_suppresses_debug() {
        let events = capture_with_level(LogLevel::Info, || tracing::debug!("不应被记录"));
        assert!(
            !events.iter().any(|e| e.level == tracing::Level::DEBUG),
            "info 档应抑制 debug! 事件，实际: {events:?}"
        );
    }

    #[test]
    fn trace_level_allows_trace() {
        let events = capture_with_level(LogLevel::Trace, || tracing::trace!("追踪信息"));
        assert!(
            events.iter().any(|e| e.level == tracing::Level::TRACE),
            "trace 档应放行 trace! 事件，实际: {events:?}"
        );
    }

    #[test]
    fn reload_layer_switches_filter_at_runtime() {
        ensure_global_max_level();
        let (filter_layer, handle) = reload::Layer::new(EnvFilter::new("info"));
        let layer = CaptureLayer::new();
        let captured = Arc::clone(&layer.events);
        let subscriber = tracing_subscriber::registry()
            .with(filter_layer)
            .with(layer);
        tracing::subscriber::with_default(subscriber, || {
            tracing::debug!("info 档：此条应被丢弃");
            handle.reload(filter_for_level(LogLevel::Debug)).unwrap();
            tracing::debug!("debug 档：此条应被捕获");
        });
        let events = captured.lock().unwrap().clone();
        let debug_events: Vec<_> = events
            .iter()
            .filter(|e| e.level == tracing::Level::DEBUG)
            .collect();
        assert_eq!(
            debug_events.len(),
            1,
            "重载到 debug 档后应放行一条 debug! 事件，实际: {events:?}"
        );
        assert!(
            debug_events
                .iter()
                .any(|e| e.fields.iter().any(|(k, _)| k == "message")),
            "被捕获的 debug! 应含 message 字段，实际: {events:?}"
        );
    }

    #[test]
    fn level_directives_round_trip() {
        for level in [
            LogLevel::Error,
            LogLevel::Warn,
            LogLevel::Info,
            LogLevel::Debug,
            LogLevel::Trace,
        ] {
            assert_eq!(level.directive().parse::<LogLevel>().unwrap(), level);
        }
        assert!("verbose".parse::<LogLevel>().is_err());
    }

    fn migrated_conn() -> rusqlite::Connection {
        crate::test_support::open()
    }

    #[test]
    fn persisted_level_falls_back_when_stored_value_outside_closed_set() {
        let conn = migrated_conn();
        ledger_infra::settings::set(
            &conn,
            ledger_infra::settings::SettingKey::LogLevel,
            &"verbose",
        )
        .expect("写入闭集外字符串");
        assert_eq!(persisted_level(&conn), LogLevel::Info);
    }
}
