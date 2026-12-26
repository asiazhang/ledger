use std::sync::{Arc, OnceLock};

#[cfg(feature = "tauri-runtime")]
use tauri::{AppHandle, Emitter};

pub const LEDGER_CHANGED: &str = "ledger:changed";

pub const BACKUPS_CHANGED: &str = "ledger:backups-changed";

pub const PRICES_CHANGED: &str = "ledger:prices-changed";

pub const SCHEDULED_CATCH_UP: &str = "ledger:scheduled-catch-up";

static EVENT_APP: OnceLock<Arc<dyn EventSink>> = OnceLock::new();

pub trait SignalEmitter: Send + Sync {
    fn post(&self, event: &'static str);
}

pub trait EventSink: SignalEmitter {
    fn post_usize(&self, event: &'static str, value: usize);
}

pub fn init_event_sink(sink: Arc<dyn EventSink>) {
    let _ = EVENT_APP.set(sink);
}

pub fn current_event_sink() -> Option<Arc<dyn EventSink>> {
    EVENT_APP.get().cloned()
}

#[cfg(feature = "tauri-runtime")]
pub fn init_event_app(app: &AppHandle) {
    init_event_sink(Arc::new(app.clone()));
}

#[cfg(feature = "tauri-runtime")]
pub fn post_emit_with<R: tauri::Runtime>(
    app: &AppHandle<R>,
    action: impl FnOnce() + Send + 'static,
) {
    let _ = app.run_on_main_thread(action);
}

#[cfg(feature = "tauri-runtime")]
impl<R: tauri::Runtime> SignalEmitter for AppHandle<R> {
    fn post(&self, event: &'static str) {
        let handle = self.clone();
        post_emit_with(self, move || {
            let _ = handle.emit(event, ());
        });
    }
}

#[cfg(feature = "tauri-runtime")]
impl<R: tauri::Runtime> EventSink for AppHandle<R> {
    fn post_usize(&self, event: &'static str, value: usize) {
        let handle = self.clone();
        post_emit_with(self, move || {
            let _ = handle.emit(event, value);
        });
    }
}

#[cfg(feature = "tauri-runtime")]
pub fn emit_backups_changed(app: &AppHandle) {
    app.post(BACKUPS_CHANGED);
}

pub fn emit_backups_changed_current() {
    if let Some(sink) = EVENT_APP.get() {
        sink.post(BACKUPS_CHANGED);
    }
}

#[cfg(any(test, feature = "test-utils"))]
pub(crate) static SCHEDULED_CATCH_UP_EMISSIONS: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

#[cfg(any(test, feature = "test-utils"))]
pub(crate) static SCHEDULED_CATCH_UP_LAST_EXECUTED: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

pub fn emit_scheduled_catch_up_current(executed: usize) {
    #[cfg(any(test, feature = "test-utils"))]
    {
        SCHEDULED_CATCH_UP_EMISSIONS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        SCHEDULED_CATCH_UP_LAST_EXECUTED.store(executed, std::sync::atomic::Ordering::Relaxed);
    }
    if let Some(sink) = EVENT_APP.get() {
        sink.post_usize(SCHEDULED_CATCH_UP, executed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_name_is_generic() {
        assert_eq!(LEDGER_CHANGED, "ledger:changed");
    }

    #[test]
    fn backups_changed_event_name() {
        assert_eq!(BACKUPS_CHANGED, "ledger:backups-changed");
        assert!(BACKUPS_CHANGED.starts_with("ledger:"));
    }

    #[test]
    fn prices_changed_event_name() {
        assert_eq!(PRICES_CHANGED, "ledger:prices-changed");
        assert!(PRICES_CHANGED.starts_with("ledger:"));
    }

    #[test]
    fn scheduled_catch_up_event_name() {
        assert_eq!(SCHEDULED_CATCH_UP, "ledger:scheduled-catch-up");
        assert!(SCHEDULED_CATCH_UP.starts_with("ledger:"));
    }

    #[test]
    fn emit_scheduled_catch_up_current_without_handle_is_silent() {
        if EVENT_APP.get().is_none() {
            emit_scheduled_catch_up_current(3);
        }
    }

    #[test]
    fn emit_backups_changed_current_without_handle_is_silent() {
        if EVENT_APP.get().is_none() {
            emit_backups_changed_current();
        }
    }
}
