use std::sync::{Arc, OnceLock};

pub const LEDGER_CHANGED: &str = "ledger:changed";

pub const BACKUPS_CHANGED: &str = "ledger:backups-changed";

pub const PRICES_CHANGED: &str = "ledger:prices-changed";

pub const SCHEDULED_CATCH_UP: &str = "ledger:scheduled-catch-up";

pub trait SignalEmitter: Send + Sync {
    fn post(&self, event: &'static str);
}

pub trait EventSink: SignalEmitter {
    fn emit_usize(&self, event: &'static str, payload: usize);
}

static EVENT_SINK: OnceLock<Arc<dyn EventSink>> = OnceLock::new();

pub fn init_event_sink(sink: Arc<dyn EventSink>) {
    let _ = EVENT_SINK.set(sink);
}

pub fn current_event_sink() -> Option<Arc<dyn EventSink>> {
    EVENT_SINK.get().cloned()
}

pub fn emit_backups_changed(emitter: &dyn SignalEmitter) {
    emitter.post(BACKUPS_CHANGED);
}

pub fn emit_backups_changed_current() {
    if let Some(sink) = EVENT_SINK.get() {
        emit_backups_changed(sink.as_ref());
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
    if let Some(sink) = EVENT_SINK.get() {
        sink.emit_usize(SCHEDULED_CATCH_UP, executed);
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
        if EVENT_SINK.get().is_none() {
            emit_scheduled_catch_up_current(3);
        }
    }

    #[test]
    fn emit_backups_changed_current_without_handle_is_silent() {
        if EVENT_SINK.get().is_none() {
            emit_backups_changed_current();
        }
    }
}
