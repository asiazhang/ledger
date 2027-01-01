#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::todo,
        clippy::unimplemented,
        clippy::unreachable
    )
)]

use std::sync::Arc;

use crate::boot::passphrase_cache::account_for as passphrase_account_for;
use crate::boot::sync_secret_store::{
    MemoryBackend, SyncSecretBackend, account_for_passphrase, account_for_sync, delete_passphrase,
    load, load_passphrase, scope_test_backend, store, store_passphrase,
};

#[test]
fn sync_secret_account_is_distinct_from_passphrase_account() {
    assert_eq!(account_for_sync(None), "s3-sync-secret");
    assert_eq!(
        account_for_sync(Some("3f2a9c4e-8b1d-4c2a-9f3e-5a7b8c9d0e1f")),
        "s3-sync-secret-3f2a9c4e-8b1d-4c2a-9f3e-5a7b8c9d0e1f"
    );
    assert_eq!(account_for_passphrase(None), "sync-passphrase");
    assert_eq!(
        account_for_passphrase(Some("book-1")),
        "sync-passphrase-book-1"
    );
    assert_ne!(
        account_for_sync(Some("book-1")),
        passphrase_account_for(Some("book-1")),
        "同步密钥条目须与主口令条目分户可辨"
    );
    assert_ne!(
        account_for_passphrase(Some("book-1")),
        passphrase_account_for(Some("book-1")),
        "同步口令条目须与主口令条目分户可辨"
    );
    assert_ne!(
        account_for_passphrase(Some("book-1")),
        account_for_sync(Some("book-1")),
        "同步口令条目须与 S3 密钥条目分户可辨"
    );
    assert_ne!(account_for_sync(None), passphrase_account_for(None));
}

#[test]
fn sync_passphrase_roundtrips_separately_from_sync_secret() {
    let backend = Arc::new(MemoryBackend::new());
    let _scope = scope_test_backend(Arc::clone(&backend) as Arc<dyn SyncSecretBackend>);
    store("s3-key", Some("book-a")).unwrap();
    store_passphrase("sync-pass-a", Some("book-a")).unwrap();
    store_passphrase("sync-pass-b", Some("book-b")).unwrap();

    assert_eq!(load(Some("book-a")).unwrap(), Some("s3-key".to_string()));
    assert_eq!(
        load_passphrase(Some("book-a")).unwrap(),
        Some("sync-pass-a".to_string())
    );
    assert_eq!(
        load_passphrase(Some("book-b")).unwrap(),
        Some("sync-pass-b".to_string())
    );
    delete_passphrase(Some("book-a")).unwrap();
    assert_eq!(load_passphrase(Some("book-a")).unwrap(), None);
    assert_eq!(load(Some("book-a")).unwrap(), Some("s3-key".to_string()));
}

#[test]
fn memory_backend_roundtrips_per_book_and_counts_reads() {
    let backend = MemoryBackend::new();
    assert_eq!(backend.load(Some("book-a")).unwrap(), None);

    backend.store("secret-a", Some("book-a")).unwrap();
    backend.store("secret-b", Some("book-b")).unwrap();

    assert_eq!(
        backend.load(Some("book-a")).unwrap(),
        Some("secret-a".to_string())
    );
    assert_eq!(
        backend.load(Some("book-b")).unwrap(),
        Some("secret-b".to_string())
    );
    assert_eq!(backend.load_count(), 3, "每次 load 计一次读取");

    backend.delete(Some("book-a")).unwrap();
    assert_eq!(backend.load(Some("book-a")).unwrap(), None);
}

#[test]
fn scoped_test_backend_is_isolated_per_thread() {
    use std::sync::{Arc, Barrier};

    let barrier = Arc::new(Barrier::new(2));
    let mut handles = Vec::new();
    for (book, secret) in [("book-a", "secret-a"), ("book-b", "secret-b")] {
        let barrier = Arc::clone(&barrier);
        handles.push(std::thread::spawn(move || {
            let _scope =
                scope_test_backend(Arc::new(MemoryBackend::new()) as Arc<dyn SyncSecretBackend>);
            store(secret, Some(book)).unwrap();
            barrier.wait();
            assert_eq!(
                load(Some(book)).unwrap(),
                Some(secret.to_string()),
                "线程内应只读到本作用域凭据库写入的条目"
            );
            let other_book = if book == "book-a" { "book-b" } else { "book-a" };
            assert_eq!(
                load(Some(other_book)).unwrap(),
                None,
                "他线程作用域写入的条目不得串入本线程"
            );
        }));
    }
    for handle in handles {
        handle.join().unwrap();
    }
}

#[test]
fn memory_backend_failure_injection_blocks_store_and_load() {
    let backend = MemoryBackend::new();
    backend.set_fail_store(true);
    assert!(backend.store("secret", None).is_err(), "注入失败须报错");
    assert_eq!(backend.entry(None), None, "失败时不得写入条目");

    backend.set_fail_store(false);
    backend.store("secret", None).unwrap();
    backend.set_fail_load(true);
    assert!(backend.load(None).is_err(), "注入失败须报错");
}
