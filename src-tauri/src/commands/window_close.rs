use std::sync::atomic::{AtomicBool, Ordering};

use tauri::State;

pub const WINDOW_CLOSE_REQUESTED_EVENT: &str = "window:close-requested";

#[derive(Default)]
pub struct WindowCloseApproved {
    approved: AtomicBool,
}

impl WindowCloseApproved {
    pub fn is_approved(&self) -> bool {
        self.approved.load(Ordering::SeqCst)
    }

    fn approve(&self) {
        self.approved.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn confirm_window_close(
    window: tauri::Window,
    approved: State<'_, WindowCloseApproved>,
) -> Result<(), String> {
    approved.approve();
    window.close().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn approved_flag_defaults_false_and_latches_true() {
        let state = WindowCloseApproved::default();
        assert!(!state.is_approved());
        state.approve();
        assert!(state.is_approved());
    }
}
