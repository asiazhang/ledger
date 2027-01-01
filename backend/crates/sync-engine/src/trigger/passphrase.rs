use std::collections::HashMap;
use std::sync::Mutex;

use ledger_infra::db::sync_secret_store;

#[derive(Default, Clone)]
struct PassphraseState {
    books: HashMap<Option<String>, Option<String>>,
    active_book: Option<Option<String>>,
}

static SYNC_PASSPHRASE_STATE: std::sync::LazyLock<Mutex<PassphraseState>> =
    std::sync::LazyLock::new(|| Mutex::new(PassphraseState::default()));

#[cfg(test)]
thread_local! {
    static SYNC_PASSPHRASE_STATE_LOCAL: std::cell::RefCell<Option<PassphraseState>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(crate) struct ScopedPassphraseStateForTest {
    previous: Option<PassphraseState>,
}

#[cfg(test)]
impl Drop for ScopedPassphraseStateForTest {
    fn drop(&mut self) {
        let previous = self.previous.take();
        let _ = SYNC_PASSPHRASE_STATE_LOCAL.try_with(|cell| {
            *cell.borrow_mut() = previous;
        });
    }
}

#[cfg(test)]
pub(crate) fn scope_passphrase_state_for_test() -> ScopedPassphraseStateForTest {
    let previous = SYNC_PASSPHRASE_STATE_LOCAL
        .with(|cell| cell.borrow_mut().replace(PassphraseState::default()));
    ScopedPassphraseStateForTest { previous }
}

fn with_state<R>(use_state: impl FnOnce(&mut PassphraseState) -> R) -> R {
    #[cfg(test)]
    {
        let scoped = SYNC_PASSPHRASE_STATE_LOCAL
            .try_with(|cell| cell.borrow().is_some())
            .unwrap_or(false);
        if scoped {
            return SYNC_PASSPHRASE_STATE_LOCAL.with(|cell| {
                let mut slot = cell.borrow_mut();
                use_state(slot.as_mut().expect("作用域状态已安装"))
            });
        }
    }
    use_state(
        &mut SYNC_PASSPHRASE_STATE
            .lock()
            .unwrap_or_else(|e| e.into_inner()),
    )
}

fn active_key(state: &PassphraseState) -> Option<String> {
    state.active_book.clone().unwrap_or(None)
}

pub fn remember_sync_passphrase(book: Option<&str>, passphrase: Option<String>) {
    with_state(|state| {
        let key = book.map(str::to_string);
        state.active_book = Some(key.clone());
        state
            .books
            .insert(key, passphrase.filter(|p| !p.is_empty()));
    });
}

pub fn current_sync_passphrase() -> Option<String> {
    with_state(|state| {
        let key = active_key(state);
        state.books.get(&key).and_then(Clone::clone)
    })
}

pub fn forget_sync_passphrase() {
    with_state(|state| {
        let key = active_key(state);
        state.books.insert(key, None);
    });
}

pub fn store_sync_passphrase(passphrase: &str, book: Option<&str>) -> bool {
    let normalized = if passphrase.is_empty() {
        None
    } else {
        Some(passphrase.to_string())
    };
    remember_sync_passphrase(book, normalized.clone());
    let Some(value) = normalized else {
        return false;
    };
    match sync_secret_store::store_passphrase(&value, book) {
        Ok(()) => true,
        Err(error) => {
            tracing::warn!(error = %error, "同步口令无法写入系统凭据存储，仅保留在当前进程内存");
            false
        }
    }
}

pub fn load_sync_passphrase(book: Option<&str>) -> Option<String> {
    match sync_secret_store::load_passphrase(book) {
        Ok(value) => {
            let normalized = value.filter(|p| !p.is_empty());
            remember_sync_passphrase(book, normalized.clone());
            normalized
        }
        Err(error) => {
            tracing::warn!(error = %error, "同步口令无法从系统凭据存储读取");
            remember_sync_passphrase(book, None);
            None
        }
    }
}

pub fn clear_sync_passphrase(book: Option<&str>) {
    if let Err(error) = sync_secret_store::delete_passphrase(book) {
        tracing::warn!(error = %error, "同步口令凭据条目清理失败");
    }
    with_state(|state| {
        let key = book.map(str::to_string);
        state.books.remove(&key);
        if state.active_book.as_ref() == Some(&key) {
            state.active_book = None;
        }
    });
}
