use std::sync::{Arc, RwLock};

use crate::error::{AppError, Result};

#[cfg_attr(
    not(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "linux",
        target_os = "android",
        test,
        feature = "test-utils"
    )),
    allow(dead_code)
)]
const ACCOUNT_PREFIX: &str = "s3-sync-secret";

#[cfg_attr(
    not(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "linux",
        target_os = "android",
        test,
        feature = "test-utils"
    )),
    allow(dead_code)
)]
const PASSPHRASE_ACCOUNT_PREFIX: &str = "sync-passphrase";

#[cfg_attr(
    not(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "linux",
        target_os = "android",
        test,
        feature = "test-utils"
    )),
    allow(dead_code)
)]
pub(crate) fn account_for_sync(book: Option<&str>) -> String {
    match book {
        Some(id) => format!("{ACCOUNT_PREFIX}-{id}"),
        None => ACCOUNT_PREFIX.to_string(),
    }
}

#[cfg_attr(
    not(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "linux",
        target_os = "android",
        test,
        feature = "test-utils"
    )),
    allow(dead_code)
)]
pub(crate) fn account_for_passphrase(book: Option<&str>) -> String {
    match book {
        Some(id) => format!("{PASSPHRASE_ACCOUNT_PREFIX}-{id}"),
        None => PASSPHRASE_ACCOUNT_PREFIX.to_string(),
    }
}

pub trait SyncSecretBackend: Send + Sync {
    fn store(&self, secret: &str, book: Option<&str>) -> Result<()>;
    fn load(&self, book: Option<&str>) -> Result<Option<String>>;
    fn delete(&self, book: Option<&str>) -> Result<()>;

    fn store_account(&self, _account: &str, _secret: &str) -> Result<()> {
        Err(unavailable("当前凭据存储后端不支持按账户名写入"))
    }

    fn load_account(&self, _account: &str) -> Result<Option<String>> {
        Err(unavailable("当前凭据存储后端不支持按账户名读取"))
    }

    fn delete_account(&self, _account: &str) -> Result<()> {
        Err(unavailable("当前凭据存储后端不支持按账户名删除"))
    }
}

struct SystemBackend;

static TEST_BACKEND: RwLock<Option<Arc<dyn SyncSecretBackend>>> = RwLock::new(None);

thread_local! {
    static TEST_BACKEND_LOCAL: std::cell::RefCell<Option<Arc<dyn SyncSecretBackend>>> =
        const { std::cell::RefCell::new(None) };
}

fn backend() -> Arc<dyn SyncSecretBackend> {
    let local = TEST_BACKEND_LOCAL
        .try_with(|cell| cell.borrow().clone())
        .unwrap_or_default();
    if let Some(backend) = local {
        return backend;
    }
    if let Ok(guard) = TEST_BACKEND.read()
        && let Some(backend) = guard.as_ref()
    {
        return Arc::clone(backend);
    }
    Arc::new(SystemBackend)
}

pub fn store(secret: &str, book: Option<&str>) -> Result<()> {
    backend().store(secret, book)
}

pub fn load(book: Option<&str>) -> Result<Option<String>> {
    backend().load(book)
}

pub fn delete(book: Option<&str>) -> Result<()> {
    backend().delete(book)
}

pub fn store_passphrase(passphrase: &str, book: Option<&str>) -> Result<()> {
    backend().store_account(&account_for_passphrase(book), passphrase)
}

pub fn load_passphrase(book: Option<&str>) -> Result<Option<String>> {
    backend().load_account(&account_for_passphrase(book))
}

pub fn delete_passphrase(book: Option<&str>) -> Result<()> {
    backend().delete_account(&account_for_passphrase(book))
}

#[cfg(any(test, feature = "test-utils"))]
pub fn install_test_backend(backend: Arc<dyn SyncSecretBackend>) {
    TEST_BACKEND_LOCAL.with(|cell| {
        *cell.borrow_mut() = Some(Arc::clone(&backend));
    });
    if let Ok(mut guard) = TEST_BACKEND.write() {
        *guard = Some(backend);
    }
}

#[cfg(any(test, feature = "test-utils"))]
pub fn uninstall_test_backend() {
    TEST_BACKEND_LOCAL.with(|cell| {
        *cell.borrow_mut() = None;
    });
    if let Ok(mut guard) = TEST_BACKEND.write() {
        *guard = None;
    }
}

#[cfg(any(test, feature = "test-utils"))]
pub struct ScopedTestBackend {
    previous: Option<Arc<dyn SyncSecretBackend>>,
}

#[cfg(any(test, feature = "test-utils"))]
impl Drop for ScopedTestBackend {
    fn drop(&mut self) {
        let previous = self.previous.take();
        let _ = TEST_BACKEND_LOCAL.try_with(|cell| {
            *cell.borrow_mut() = previous;
        });
    }
}

#[cfg(any(test, feature = "test-utils"))]
pub fn scope_test_backend(backend: Arc<dyn SyncSecretBackend>) -> ScopedTestBackend {
    let previous = TEST_BACKEND_LOCAL.with(|cell| cell.borrow_mut().replace(backend));
    ScopedTestBackend { previous }
}

#[cfg(any(test, feature = "test-utils"))]
#[derive(Default)]
pub struct MemoryBackend {
    entries: RwLock<std::collections::HashMap<String, String>>,
    loads: std::sync::atomic::AtomicUsize,
    stores: std::sync::atomic::AtomicUsize,
    fail_store: std::sync::atomic::AtomicBool,
    fail_load: std::sync::atomic::AtomicBool,
}

#[cfg(any(test, feature = "test-utils"))]
impl MemoryBackend {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn load_count(&self) -> usize {
        self.loads.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub fn store_count(&self) -> usize {
        self.stores.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub fn set_fail_store(&self, fail: bool) {
        self.fail_store
            .store(fail, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn set_fail_load(&self, fail: bool) {
        self.fail_load
            .store(fail, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn seed(&self, secret: &str, book: Option<&str>) {
        if let Ok(mut entries) = self.entries.write() {
            entries.insert(account_for_sync(book), secret.to_string());
        }
    }

    pub fn entry(&self, book: Option<&str>) -> Option<String> {
        self.entries
            .read()
            .ok()
            .and_then(|entries| entries.get(&account_for_sync(book)).cloned())
    }

    pub fn passphrase_entry(&self, book: Option<&str>) -> Option<String> {
        self.entries
            .read()
            .ok()
            .and_then(|entries| entries.get(&account_for_passphrase(book)).cloned())
    }

    pub fn seed_passphrase(&self, passphrase: &str, book: Option<&str>) {
        if let Ok(mut entries) = self.entries.write() {
            entries.insert(account_for_passphrase(book), passphrase.to_string());
        }
    }
}

#[cfg(any(test, feature = "test-utils"))]
impl SyncSecretBackend for MemoryBackend {
    fn store(&self, secret: &str, book: Option<&str>) -> Result<()> {
        self.store_account(&account_for_sync(book), secret)
    }

    fn load(&self, book: Option<&str>) -> Result<Option<String>> {
        self.load_account(&account_for_sync(book))
    }

    fn delete(&self, book: Option<&str>) -> Result<()> {
        self.delete_account(&account_for_sync(book))
    }

    fn store_account(&self, account: &str, secret: &str) -> Result<()> {
        self.stores
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        if self.fail_store.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(unavailable("测试凭据库拒绝写入"));
        }
        if let Ok(mut entries) = self.entries.write() {
            entries.insert(account.to_string(), secret.to_string());
        }
        Ok(())
    }

    fn load_account(&self, account: &str) -> Result<Option<String>> {
        self.loads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        if self.fail_load.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(unavailable("测试凭据库拒绝读取"));
        }
        Ok(self
            .entries
            .read()
            .ok()
            .and_then(|entries| entries.get(account).cloned()))
    }

    fn delete_account(&self, account: &str) -> Result<()> {
        if let Ok(mut entries) = self.entries.write() {
            entries.remove(account);
        }
        Ok(())
    }
}

fn unavailable(message: &str) -> AppError {
    AppError::coded("sync-secret.unavailable", message)
}

#[cfg(not(any(
    target_os = "macos",
    target_os = "windows",
    target_os = "linux",
    target_os = "android"
)))]
mod platform {
    use super::{SyncSecretBackend, unavailable};
    use crate::error::Result;

    impl SyncSecretBackend for super::SystemBackend {
        fn store(&self, _secret: &str, _book: Option<&str>) -> Result<()> {
            Err(unavailable("当前平台没有可用的系统凭据存储"))
        }

        fn load(&self, _book: Option<&str>) -> Result<Option<String>> {
            Ok(None)
        }

        fn delete(&self, _book: Option<&str>) -> Result<()> {
            Ok(())
        }

        fn store_account(&self, _account: &str, _secret: &str) -> Result<()> {
            Err(unavailable("当前平台没有可用的系统凭据存储"))
        }

        fn load_account(&self, _account: &str) -> Result<Option<String>> {
            Ok(None)
        }

        fn delete_account(&self, _account: &str) -> Result<()> {
            Ok(())
        }
    }
}

#[cfg(target_os = "android")]
mod platform {
    use super::{SyncSecretBackend, account_for_sync, unavailable};
    use crate::boot::android_keystore;
    use crate::boot::passphrase_cache::KEYCHAIN_SERVICE;
    use crate::error::Result;

    fn storage_key(account: &str) -> String {
        format!("{KEYCHAIN_SERVICE}:{account}")
    }

    impl SyncSecretBackend for super::SystemBackend {
        fn store(&self, secret: &str, book: Option<&str>) -> Result<()> {
            self.store_account(&account_for_sync(book), secret)
        }

        fn load(&self, book: Option<&str>) -> Result<Option<String>> {
            self.load_account(&account_for_sync(book))
        }

        fn delete(&self, book: Option<&str>) -> Result<()> {
            self.delete_account(&account_for_sync(book))
        }

        fn store_account(&self, account: &str, secret: &str) -> Result<()> {
            android_keystore::store_secret(&storage_key(account), secret.as_bytes())
                .map_err(|e| unavailable(&format!("无法把同步凭据存入 Android Keystore：{e}")))
        }

        fn load_account(&self, account: &str) -> Result<Option<String>> {
            android_keystore::load_secret(&storage_key(account))
                .map(|opt| opt.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()))
                .map_err(|e| unavailable(&format!("无法读取 Android Keystore 中的同步凭据：{e}")))
        }

        fn delete_account(&self, account: &str) -> Result<()> {
            android_keystore::delete_secret(&storage_key(account))
                .map_err(|e| unavailable(&format!("无法删除 Android Keystore 中的同步凭据：{e}")))
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use security_framework::passwords::{
        PasswordOptions, delete_generic_password_options, generic_password,
        set_generic_password_options,
    };
    use security_framework_sys::base::errSecItemNotFound;

    use super::{SyncSecretBackend, account_for_sync, unavailable};
    use crate::boot::passphrase_cache::KEYCHAIN_SERVICE;
    use crate::error::{AppError, Result};

    const ERR_SEC_MISSING_ENTITLEMENT: i32 = -34018;

    fn entry_options(account: &str) -> PasswordOptions {
        PasswordOptions::new_generic_password(KEYCHAIN_SERVICE, account)
    }

    fn entitlement_restricted() -> AppError {
        AppError::coded(
            "sync-secret.entitlement-restricted",
            "系统钥匙串访问受当前构建签名形态限制（缺少 Apple 证书背书的钥匙串权限）",
        )
    }

    impl SyncSecretBackend for super::SystemBackend {
        fn store(&self, secret: &str, book: Option<&str>) -> Result<()> {
            self.store_account(&account_for_sync(book), secret)
        }

        fn load(&self, book: Option<&str>) -> Result<Option<String>> {
            self.load_account(&account_for_sync(book))
        }

        fn delete(&self, book: Option<&str>) -> Result<()> {
            self.delete_account(&account_for_sync(book))
        }

        fn store_account(&self, account: &str, secret: &str) -> Result<()> {
            let _ = delete_generic_password_options(entry_options(account));
            set_generic_password_options(secret.as_bytes(), entry_options(account)).map_err(|e| {
                if e.code() == ERR_SEC_MISSING_ENTITLEMENT {
                    entitlement_restricted()
                } else {
                    unavailable(&format!("无法把同步凭据存入系统钥匙串：{}", e.code()))
                }
            })
        }

        fn load_account(&self, account: &str) -> Result<Option<String>> {
            match generic_password(entry_options(account)) {
                Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
                Err(e) if e.code() == errSecItemNotFound => Ok(None),
                Err(e) if e.code() == ERR_SEC_MISSING_ENTITLEMENT => Err(entitlement_restricted()),
                Err(e) => Err(unavailable(&format!("系统钥匙串读取失败：{}", e.code()))),
            }
        }

        fn delete_account(&self, account: &str) -> Result<()> {
            match delete_generic_password_options(entry_options(account)) {
                Ok(()) => Ok(()),
                Err(e) if e.code() == errSecItemNotFound => Ok(()),
                Err(e) => Err(unavailable(&format!("系统钥匙串删除失败：{}", e.code()))),
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::collections::HashMap;

    use secret_service::EncryptionType;
    use secret_service::blocking::SecretService;

    use super::{SyncSecretBackend, account_for_sync, unavailable};
    use crate::boot::passphrase_cache::KEYCHAIN_SERVICE;
    use crate::error::Result;

    fn attributes(account: &str) -> HashMap<&str, &str> {
        HashMap::from([("service", KEYCHAIN_SERVICE), ("account", account)])
    }

    fn connect() -> Result<SecretService<'static>> {
        SecretService::connect(EncryptionType::Dh)
            .map_err(|e| unavailable(&format!("无法连接系统凭据存储（secret-service）：{e}")))
    }

    impl SyncSecretBackend for super::SystemBackend {
        fn store(&self, secret: &str, book: Option<&str>) -> Result<()> {
            self.store_account(&account_for_sync(book), secret)
        }

        fn load(&self, book: Option<&str>) -> Result<Option<String>> {
            self.load_account(&account_for_sync(book))
        }

        fn delete(&self, book: Option<&str>) -> Result<()> {
            self.delete_account(&account_for_sync(book))
        }

        fn store_account(&self, account: &str, secret: &str) -> Result<()> {
            let service = connect()?;
            let collection = service
                .get_any_collection()
                .map_err(|e| unavailable(&format!("无法打开系统凭据存储集合：{e}")))?;
            collection
                .ensure_unlocked()
                .map_err(|e| unavailable(&format!("系统凭据存储集合已锁定：{e}")))?;
            collection
                .create_item(
                    "ledger sync credential",
                    attributes(account),
                    secret.as_bytes(),
                    true,
                    "text/plain",
                )
                .map_err(|e| unavailable(&format!("无法把同步凭据写入凭据存储：{e}")))?;
            Ok(())
        }

        fn load_account(&self, account: &str) -> Result<Option<String>> {
            let service = connect()?;
            let found = service
                .search_items(attributes(account))
                .map_err(|e| unavailable(&format!("无法在凭据存储中查找同步凭据：{e}")))?;
            if let Some(item) = found.unlocked.first() {
                let secret = item
                    .get_secret()
                    .map_err(|e| unavailable(&format!("无法读取凭据存储中的同步凭据：{e}")))?;
                return Ok(Some(String::from_utf8_lossy(&secret).into_owned()));
            }
            if !found.locked.is_empty() {
                return Err(unavailable("系统凭据存储中的同步凭据条目已锁定"));
            }
            Ok(None)
        }

        fn delete_account(&self, account: &str) -> Result<()> {
            let service = connect()?;
            let found = service
                .search_items(attributes(account))
                .map_err(|e| unavailable(&format!("无法在凭据存储中查找同步凭据：{e}")))?;
            for item in found.unlocked.iter().chain(found.locked.iter()) {
                item.delete()
                    .map_err(|e| unavailable(&format!("无法删除凭据存储中的同步凭据：{e}")))?;
            }
            Ok(())
        }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use std::ffi::c_void;

    use windows::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
        CredReadW, CredWriteW,
    };
    use windows::core::{PCWSTR, PWSTR};

    use super::{SyncSecretBackend, account_for_sync, unavailable};
    use crate::boot::passphrase_cache::KEYCHAIN_SERVICE;
    use crate::error::Result;

    const ERROR_NOT_FOUND: u32 = 1168;

    fn target_name(account: &str) -> String {
        format!("{KEYCHAIN_SERVICE}:{account}")
    }

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn is_not_found(error: &windows::core::Error) -> bool {
        error.code() == windows::core::HRESULT::from_win32(ERROR_NOT_FOUND)
    }

    impl SyncSecretBackend for super::SystemBackend {
        fn store(&self, secret: &str, book: Option<&str>) -> Result<()> {
            self.store_account(&account_for_sync(book), secret)
        }

        fn load(&self, book: Option<&str>) -> Result<Option<String>> {
            self.load_account(&account_for_sync(book))
        }

        fn delete(&self, book: Option<&str>) -> Result<()> {
            self.delete_account(&account_for_sync(book))
        }

        fn store_account(&self, account: &str, secret: &str) -> Result<()> {
            let target = target_name(account);
            let mut target_wide = wide(&target);
            let mut secret_bytes = secret.as_bytes().to_vec();
            let credential = CREDENTIALW {
                Flags: Default::default(),
                Type: CRED_TYPE_GENERIC,
                TargetName: PWSTR(target_wide.as_mut_ptr()),
                Comment: PWSTR::null(),
                LastWritten: Default::default(),
                CredentialBlobSize: secret_bytes.len() as u32,
                CredentialBlob: secret_bytes.as_mut_ptr(),
                Persist: CRED_PERSIST_LOCAL_MACHINE,
                AttributeCount: 0,
                Attributes: std::ptr::null_mut(),
                TargetAlias: PWSTR::null(),
                UserName: PWSTR::null(),
            };
            unsafe { CredWriteW(&credential, 0) }
                .map_err(|e| unavailable(&format!("无法把同步凭据写入系统凭据库：{e}")))?;
            drop(target_wide);
            drop(secret_bytes);
            Ok(())
        }

        fn load_account(&self, account: &str) -> Result<Option<String>> {
            let target = target_name(account);
            let target_wide = wide(&target);
            let mut credential: *mut CREDENTIALW = std::ptr::null_mut();
            let result = unsafe {
                CredReadW(
                    PCWSTR(target_wide.as_ptr()),
                    CRED_TYPE_GENERIC,
                    None,
                    &mut credential,
                )
            };
            match result {
                Ok(()) => {
                    let secret = unsafe {
                        let blob = (*credential).CredentialBlob;
                        let size = (*credential).CredentialBlobSize as usize;
                        let bytes = std::slice::from_raw_parts(blob, size);
                        String::from_utf8_lossy(bytes).into_owned()
                    };
                    unsafe { CredFree(credential as *const c_void) };
                    Ok(Some(secret))
                }
                Err(e) if is_not_found(&e) => Ok(None),
                Err(e) => Err(unavailable(&format!("无法读取系统凭据库中的同步凭据：{e}"))),
            }
        }

        fn delete_account(&self, account: &str) -> Result<()> {
            let target = target_name(account);
            let target_wide = wide(&target);
            let result =
                unsafe { CredDeleteW(PCWSTR(target_wide.as_ptr()), CRED_TYPE_GENERIC, None) };
            match result {
                Ok(()) => Ok(()),
                Err(e) if is_not_found(&e) => Ok(()),
                Err(e) => Err(unavailable(&format!("无法删除系统凭据库中的同步凭据：{e}"))),
            }
        }
    }
}
