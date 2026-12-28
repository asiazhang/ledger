use std::collections::HashMap;
use std::sync::Mutex;

use rusqlite::Connection;

use ledger_infra::db::sync_secret_store;
use ledger_infra::settings::{self, SettingKey};

use super::channel::{SyncChannelConfig, configured_channel_stored};

pub const SECRET_STORE_DEGRADED_WARNING: &str = "sync-channel.secret-store-degraded";
pub(crate) const SECRET_LOAD_FAILED_WARNING: &str = "sync-channel.secret-load-failed";

#[derive(Debug, Clone, Default)]
struct BookSecret {
    secret: Option<String>,
    warning: Option<String>,
}

#[derive(Default, Clone)]
struct SecretState {
    books: HashMap<Option<String>, BookSecret>,
    active_book: Option<Option<String>>,
}

static SECRET_STATE: std::sync::LazyLock<Mutex<SecretState>> =
    std::sync::LazyLock::new(|| Mutex::new(SecretState::default()));

#[cfg(test)]
thread_local! {
    static SECRET_STATE_LOCAL: std::cell::RefCell<Option<SecretState>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(crate) struct ScopedSecretStateForTest {
    previous: Option<SecretState>,
}

#[cfg(test)]
impl Drop for ScopedSecretStateForTest {
    fn drop(&mut self) {
        let previous = self.previous.take();
        let _ = SECRET_STATE_LOCAL.try_with(|cell| {
            *cell.borrow_mut() = previous;
        });
    }
}

#[cfg(test)]
pub(crate) fn scope_secret_state_for_test() -> ScopedSecretStateForTest {
    let previous =
        SECRET_STATE_LOCAL.with(|cell| cell.borrow_mut().replace(SecretState::default()));
    ScopedSecretStateForTest { previous }
}

fn with_state<R>(use_state: impl FnOnce(&mut SecretState) -> R) -> R {
    #[cfg(test)]
    {
        let scoped = SECRET_STATE_LOCAL
            .try_with(|cell| cell.borrow().is_some())
            .unwrap_or(false);
        if scoped {
            return SECRET_STATE_LOCAL.with(|cell| {
                let mut slot = cell.borrow_mut();
                use_state(slot.as_mut().expect("作用域状态已安装"))
            });
        }
    }
    use_state(&mut SECRET_STATE.lock().unwrap_or_else(|e| e.into_inner()))
}

fn active_key(state: &SecretState) -> Option<String> {
    state.active_book.clone().unwrap_or(None)
}

fn book_entry<'a>(state: &'a mut SecretState, book: Option<&str>) -> &'a mut BookSecret {
    state.books.entry(book.map(str::to_string)).or_default()
}

fn remember_book_secret(book: Option<&str>, secret: Option<String>, warning: Option<&str>) {
    with_state(|state| {
        state.active_book = Some(book.map(str::to_string));
        let entry = book_entry(state, book);
        entry.secret = secret;
        entry.warning = warning.map(str::to_string);
    });
}

fn set_book_warning(book: Option<&str>, warning: Option<&str>) {
    with_state(|state| {
        book_entry(state, book).warning = warning.map(str::to_string);
    });
}

pub fn remember_sync_secret(secret: Option<String>) {
    with_state(|state| {
        let key = active_key(state);
        state.active_book = Some(key.clone());
        book_entry(state, key.as_deref()).secret = secret;
    });
}

pub fn current_sync_secret() -> Option<String> {
    with_state(|state| {
        let key = active_key(state);
        state.books.get(&key).and_then(|entry| entry.secret.clone())
    })
}

pub fn forget_sync_secret() {
    with_state(|state| {
        let key = active_key(state);
        if let Some(entry) = state.books.get_mut(&key) {
            entry.secret = None;
        }
    });
}

pub fn current_secret_warning() -> Option<String> {
    with_state(|state| {
        let key = active_key(state);
        state
            .books
            .get(&key)
            .and_then(|entry| entry.warning.clone())
    })
}

#[cfg(test)]
pub(crate) fn secret_warning_for_book(book: Option<&str>) -> Option<String> {
    with_state(|state| {
        state
            .books
            .get(&book.map(str::to_string))
            .and_then(|entry| entry.warning.clone())
    })
}

pub fn apply_remembered_secret(config: &mut SyncChannelConfig) {
    if config.secret_key.is_empty() {
        config.secret_key = current_sync_secret().unwrap_or_default();
    }
}

pub(crate) fn degrade_keeps_plain(mac_or_windows: bool, is_release: bool) -> bool {
    !mac_or_windows || !is_release
}

fn plaintext_degrade_allowed() -> bool {
    degrade_keeps_plain(
        cfg!(any(target_os = "macos", target_os = "windows")),
        !cfg!(debug_assertions),
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretPersist {
    Stored,
    Degraded { keeps_plain: bool },
}

pub fn apply_persist_outcome(config: &mut SyncChannelConfig, persist: &SecretPersist) {
    match persist {
        SecretPersist::Stored => config.secret_key.clear(),
        SecretPersist::Degraded { keeps_plain: true } => {}
        SecretPersist::Degraded { keeps_plain: false } => config.secret_key.clear(),
    }
}

pub fn store_sync_secret(secret: &str, book: Option<&str>) -> SecretPersist {
    match sync_secret_store::store(secret, book) {
        Ok(()) => {
            remember_book_secret(book, Some(secret.to_string()), None);
            SecretPersist::Stored
        }
        Err(error) => {
            tracing::warn!(code = SECRET_STORE_DEGRADED_WARNING, error = %error, "同步密钥无法写入系统凭据存储，降级保留");
            remember_book_secret(
                book,
                Some(secret.to_string()),
                Some(SECRET_STORE_DEGRADED_WARNING),
            );
            SecretPersist::Degraded {
                keeps_plain: plaintext_degrade_allowed(),
            }
        }
    }
}

pub fn load_sync_secret(conn: &Connection, book: Option<&str>) {
    with_state(|state| {
        state.active_book = Some(book.map(str::to_string));
        let entry = book_entry(state, book);
        entry.secret = None;
        entry.warning = None;
    });
    let stored = match configured_channel_stored(conn) {
        Ok(stored) => stored,
        Err(error) => {
            tracing::warn!(code = SECRET_LOAD_FAILED_WARNING, error = %error, "同步通道配置读取失败，密钥加载跳过");
            set_book_warning(book, Some(SECRET_LOAD_FAILED_WARNING));
            return;
        }
    };
    let Some(mut config) = stored else {
        set_book_warning(book, None);
        return;
    };
    if !config.secret_key.is_empty() {
        let legacy_secret = config.secret_key.clone();
        let persist = store_sync_secret(&legacy_secret, book);
        let was_stored = matches!(persist, SecretPersist::Stored);
        apply_persist_outcome(&mut config, &persist);
        if (was_stored || config.secret_key.is_empty())
            && let Err(error) = settings::set(conn, SettingKey::SyncChannelConfig, &config)
        {
            tracing::warn!(code = SECRET_LOAD_FAILED_WARNING, error = %error, "同步密钥迁入凭据存储后 settings 回写失败");
            set_book_warning(book, Some(SECRET_LOAD_FAILED_WARNING));
        }
        return;
    }
    match sync_secret_store::load(book) {
        Ok(Some(secret)) => {
            remember_book_secret(book, Some(secret), None);
        }
        Ok(None) => {
            set_book_warning(book, None);
        }
        Err(error) => {
            tracing::warn!(code = SECRET_LOAD_FAILED_WARNING, error = %error, "同步密钥无法从系统凭据存储读取");
            set_book_warning(book, Some(SECRET_LOAD_FAILED_WARNING));
        }
    }
}

pub fn clear_sync_secret(book: Option<&str>) {
    if let Err(error) = sync_secret_store::delete(book) {
        tracing::warn!(error = %error, "同步密钥凭据条目清理失败");
    }
    with_state(|state| {
        let key = book.map(str::to_string);
        state.books.remove(&key);
        if state.active_book.as_ref() == Some(&key) {
            state.active_book = None;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use ledger_infra::db::sync_secret_store::{
        MemoryBackend, SyncSecretBackend, scope_test_backend,
    };
    use ledger_integration_test_support as test_support;
    use std::sync::Arc;

    fn config_with_secret(secret: &str) -> SyncChannelConfig {
        SyncChannelConfig {
            secret_key: secret.to_string(),
            ..SyncChannelConfig::default()
        }
    }

    #[test]
    fn plaintext_degrade_matrix() {
        assert!(
            degrade_keeps_plain(false, true),
            "Linux 发布构建允许降级保留"
        );
        assert!(
            degrade_keeps_plain(false, false),
            "Linux 开发构建允许降级保留"
        );
        assert!(
            degrade_keeps_plain(true, false),
            "macOS/Windows 开发构建允许降级保留"
        );
        assert!(
            !degrade_keeps_plain(true, true),
            "macOS/Windows 发布构建不得走明文降级"
        );
    }

    #[test]
    fn book_secrets_and_warnings_are_isolated_and_clearable() {
        let _state_scope = scope_secret_state_for_test();
        let backend = Arc::new(MemoryBackend::new());
        let _backend_scope = scope_test_backend(backend.clone() as Arc<dyn SyncSecretBackend>);

        let conn_a = test_support::open();
        settings::set(
            &conn_a,
            SettingKey::SyncChannelConfig,
            &config_with_secret("a-secret"),
        )
        .unwrap();
        load_sync_secret(&conn_a, Some("book-a"));
        assert_eq!(
            backend.entry(Some("book-a")),
            Some("a-secret".to_string()),
            "遗留明文应迁入 book-a 凭据条目"
        );
        let stored_a = configured_channel_stored(&conn_a).unwrap().unwrap();
        assert!(stored_a.secret_key.is_empty(), "迁移后 settings 不留明文");
        assert_eq!(current_sync_secret(), Some("a-secret".to_string()));
        assert_eq!(secret_warning_for_book(Some("book-a")), None);

        let conn_b = test_support::open();
        settings::set(
            &conn_b,
            SettingKey::SyncChannelConfig,
            &config_with_secret("b-secret"),
        )
        .unwrap();
        backend.set_fail_store(true);
        load_sync_secret(&conn_b, Some("book-b"));
        assert_eq!(backend.entry(Some("book-b")), None, "降级时凭据条目不落库");
        assert_eq!(
            secret_warning_for_book(Some("book-b")),
            Some(SECRET_STORE_DEGRADED_WARNING.to_string())
        );
        assert_eq!(
            secret_warning_for_book(Some("book-a")),
            None,
            "book-b 的降级告警不得串扰 book-a"
        );
        assert_eq!(current_sync_secret(), Some("b-secret".to_string()));
        backend.set_fail_store(false);

        clear_sync_secret(Some("book-a"));
        assert_eq!(backend.entry(Some("book-a")), None);
        assert_eq!(secret_warning_for_book(Some("book-a")), None);
        {
            let state = SECRET_STATE.lock().unwrap_or_else(|e| e.into_inner());
            assert!(
                !state.books.contains_key(&Some("book-a".to_string())),
                "clear 应清净 book-a 内存条目"
            );
        }
        assert_eq!(
            secret_warning_for_book(Some("book-b")),
            Some(SECRET_STORE_DEGRADED_WARNING.to_string()),
            "清 book-a 不得影响 book-b 告警"
        );
        assert_eq!(
            current_sync_secret(),
            Some("b-secret".to_string()),
            "清非活动账本不得移动活动游标"
        );

        clear_sync_secret(Some("book-b"));
        assert_eq!(current_sync_secret(), None, "清活动账本应清空游标");
        assert_eq!(secret_warning_for_book(Some("book-b")), None);
    }

    #[test]
    fn credential_load_failure_warns_for_that_book_only() {
        let _state_scope = scope_secret_state_for_test();
        let backend = Arc::new(MemoryBackend::new());
        let _backend_scope = scope_test_backend(backend.clone() as Arc<dyn SyncSecretBackend>);
        backend.set_fail_load(true);

        let conn = test_support::open();
        settings::set(
            &conn,
            SettingKey::SyncChannelConfig,
            &config_with_secret(""),
        )
        .unwrap();
        load_sync_secret(&conn, Some("book-load-fail"));
        assert_eq!(current_sync_secret(), None);
        assert_eq!(
            secret_warning_for_book(Some("book-load-fail")),
            Some(SECRET_LOAD_FAILED_WARNING.to_string())
        );
        assert_eq!(secret_warning_for_book(Some("book-other")), None);
        backend.set_fail_load(false);
    }

    #[test]
    fn scoped_state_and_backend_are_isolated_across_threads() {
        use std::sync::Barrier;

        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for (book, secret) in [("book-a", "secret-a"), ("book-b", "secret-b")] {
            let barrier = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                let _state_scope = scope_secret_state_for_test();
                let backend = Arc::new(MemoryBackend::new());
                let _backend_scope =
                    scope_test_backend(backend.clone() as Arc<dyn SyncSecretBackend>);
                store_sync_secret(secret, Some(book));
                barrier.wait();
                assert_eq!(
                    current_sync_secret(),
                    Some(secret.to_string()),
                    "线程内活动游标应指向本作用域账本"
                );
                assert_eq!(backend.entry(Some(book)), Some(secret.to_string()));
                let other_book = if book == "book-a" { "book-b" } else { "book-a" };
                assert_eq!(
                    backend.entry(Some(other_book)),
                    None,
                    "他线程凭据条目不得串入本线程凭据库"
                );
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
    }
}
