use ledger_test_support::{ScratchDir, ScratchFile};

use crate::db::{open_connection, open_connection_with_passphrase};

fn temp_dir(tag: &str) -> ScratchDir {
    ScratchDir::new(&format!("db-readonly-{tag}"))
}

fn seeded_db(tag: &str, account: &str, balance: i64) -> ScratchFile {
    let file = ScratchFile::new(
        &format!("db-readonly-{tag}"),
        crate::db::connection::DB_FILE_NAME,
    );
    let mut conn = open_connection(&file).unwrap();
    crate::test_utils::init_test_db(&mut conn);
    ledger_test_support::seed_account(&conn, account, "现金", "cash", "CNY", balance);
    file
}

fn plaintext_db(tag: &str) -> ScratchFile {
    seeded_db(tag, "acct-1", 12345)
}

#[test]
fn readonly_connection_reads_committed_row_and_rejects_writes() {
    let db = plaintext_db("rw");
    let conn = crate::db::open_connection_readonly(&db).unwrap();
    let balance: i64 = conn
        .query_row(
            "SELECT initial_balance_cents FROM accounts WHERE id = 'acct-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(balance, 12345, "只读连接应读到已提交的行");
    let err = conn
        .execute("DELETE FROM accounts WHERE id = 'acct-1'", [])
        .unwrap_err();
    assert!(
        matches!(err, rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ReadOnly),
        "只读连接上的写入应被 ReadOnly 拒绝，实际 {err:?}"
    );
}

fn all_slots<'a>(
    write_label: &str,
    write: &'a std::sync::Arc<std::sync::Mutex<rusqlite::Connection>>,
    read_prefix: &str,
    reads: &'a [std::sync::Arc<std::sync::Mutex<rusqlite::Connection>>],
) -> Vec<(
    String,
    &'a std::sync::Arc<std::sync::Mutex<rusqlite::Connection>>,
)> {
    let mut slots = Vec::with_capacity(1 + reads.len());
    slots.push((write_label.to_string(), write));
    for (idx, slot) in reads.iter().enumerate() {
        slots.push((format!("{read_prefix}-{idx}"), slot));
    }
    slots
}

#[test]
fn paired_connections_share_concurrent_busy_timeout() {
    let dir = temp_dir("busy");
    let state = crate::db::open_db_in(&dir).unwrap();
    assert_eq!(state.read_conns.len(), crate::db::READ_POOL_SIZE);
    for (label, conn) in all_slots("write", &state.conn, "read", &state.read_conns) {
        let busy_ms: i64 = conn
            .lock()
            .unwrap()
            .query_row("PRAGMA busy_timeout", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            busy_ms,
            crate::db::CONCURRENT_BUSY_TIMEOUT.as_millis() as i64,
            "{label} 连接应持同源并发 busy 容让，实际 {busy_ms}ms"
        );
    }
}

#[test]
fn readonly_encrypted_connection_needs_passphrase() {
    let dir = temp_dir("enc");
    let db = dir.join(crate::db::connection::DB_FILE_NAME);
    {
        let mut conn = open_connection_with_passphrase(&db, "主口令-正确").unwrap();
        crate::test_utils::init_test_db(&mut conn);
    }
    let conn = crate::db::open_connection_readonly_with_passphrase(&db, "主口令-正确").unwrap();
    let count: i64 = conn
        .query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))
        .unwrap();
    assert!(count > 0, "凭正确口令的只读连接应可读密文库");

    let wrong = crate::db::open_connection_readonly_with_passphrase(&db, "主口令-错误");
    let err = wrong.expect_err("错误口令的只读建连应在挂载探针即失败");
    assert_eq!(
        err.code(),
        Some("encryption.passphrase-incorrect"),
        "错误口令应报合并口径码化错误，实际: {err}"
    );
}

#[test]
fn readonly_encrypted_pool_rejects_wrong_passphrase_and_reads_concurrently() {
    let dir = temp_dir("enc-pool");
    let db = dir.join(crate::db::connection::DB_FILE_NAME);
    {
        let mut conn = open_connection_with_passphrase(&db, "主口令-正确").unwrap();
        crate::test_utils::init_test_db(&mut conn);
        ledger_test_support::seed_account(&conn, "acct-enc", "密文现金", "cash", "CNY", 54321);
    }
    let wrong = crate::db::open_readonly_pool_with_passphrase(
        &db,
        "主口令-错误",
        crate::db::READ_POOL_SIZE,
    );
    let err = wrong.expect_err("错误口令的只读连接池应在初始化时失败");
    assert_eq!(err.code(), Some("encryption.passphrase-incorrect"));

    let readers = crate::db::open_readonly_pool_with_passphrase(
        &db,
        "主口令-正确",
        crate::db::READ_POOL_SIZE,
    )
    .unwrap();
    assert_eq!(readers.len(), crate::db::READ_POOL_SIZE);
    for (idx, conn) in readers.iter().enumerate() {
        let busy_ms: i64 = conn
            .query_row("PRAGMA busy_timeout", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            busy_ms,
            crate::db::CONCURRENT_BUSY_TIMEOUT.as_millis() as i64,
            "enc-read-{idx} 应配置 busy_timeout"
        );
        let fk: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk, 1, "enc-read-{idx} 应开启 foreign_keys");
        let err = conn
            .execute("DELETE FROM accounts WHERE id = 'acct-enc'", [])
            .unwrap_err();
        assert!(
            matches!(err, rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ReadOnly),
            "enc-read-{idx} 必须拒绝写入"
        );
    }

    let writer = open_connection_with_passphrase(&db, "主口令-正确").unwrap();
    let state = crate::db::DbState::from_parts(writer, readers).unwrap();
    let facade = crate::db::DbFacade::start(&state).unwrap();
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<String>();
    let (release_txs, release_rxs): (Vec<_>, Vec<_>) = (0..crate::db::READ_POOL_SIZE)
        .map(|_| std::sync::mpsc::channel::<()>())
        .unzip();
    std::thread::scope(|scope| {
        let handles: Vec<_> = release_rxs
            .into_iter()
            .map(|rx| {
                let entered_tx = entered_tx.clone();
                let facade = &facade;
                scope.spawn(move || {
                    ledger_test_support::block_on(facade.run_read("enc_read", move |conn| {
                        let name = std::thread::current()
                            .name()
                            .unwrap_or("unnamed")
                            .to_string();
                        entered_tx.send(name.clone()).unwrap();
                        rx.recv_timeout(crate::test_utils::GATED_TIMEOUT).unwrap();
                        let balance: i64 = conn.query_row(
                            "SELECT initial_balance_cents FROM accounts WHERE id = 'acct-enc'",
                            [],
                            |r| r.get(0),
                        )?;
                        Ok((name, balance))
                    }))
                    .unwrap()
                })
            })
            .collect();
        drop(entered_tx);
        for _ in 0..crate::db::READ_POOL_SIZE {
            entered_rx
                .recv_timeout(crate::test_utils::GATED_TIMEOUT)
                .expect("密文池全部 3 条只读连接应在 WAL 下并发进入");
        }
        for tx in release_txs {
            tx.send(()).unwrap();
        }
        let mut names = Vec::new();
        for handle in handles {
            let (name, balance) = handle.join().unwrap();
            assert_eq!(balance, 54321);
            names.push(name);
        }
        names.sort();
        assert_eq!(names, vec!["db-read-0", "db-read-1", "db-read-2"]);
    });
}

#[test]
fn read_slot_replacement_and_placeholderization() {
    let db = plaintext_db("slot");
    let state = crate::db::open_db_in(db.parent().unwrap()).unwrap();
    let cloned = state.read_conns.clone();

    state.placeholderize_read_conn().unwrap();
    for (idx, slot) in cloned.iter().enumerate() {
        let guard = slot.lock().unwrap();
        assert!(
            guard
                .query_row::<i64, _, _>("SELECT count(*) FROM accounts", [], |r| r.get(0))
                .is_err(),
            "占位化后读槽 {idx} 应报错（占位内存库无业务表）"
        );
    }

    state
        .replace_read_conns(crate::db::open_readonly_pool(&db, crate::db::READ_POOL_SIZE).unwrap())
        .unwrap();
    for (idx, slot) in cloned.iter().enumerate() {
        let balance: i64 = {
            let guard = slot.lock().unwrap();
            guard
                .query_row(
                    "SELECT initial_balance_cents FROM accounts WHERE id = 'acct-1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!(balance, 12345, "换回后读槽 {idx} 应读到真实库");
    }
}

#[test]
fn swap_pair_swaps_both_slots_visible_via_held_clones() {
    let old_db = seeded_db("swap-old", "acct-old", 1111);
    let new_db = seeded_db("swap-new", "acct-new", 2222);
    let state = crate::db::open_db_in(old_db.parent().unwrap()).unwrap();
    let write_clone = state.conn.clone();
    let read_clones = state.read_conns.clone();

    state
        .swap_pair(
            crate::db::open_connection_in(new_db.parent().unwrap()).unwrap(),
            crate::db::open_readonly_pool_in(new_db.parent().unwrap(), crate::db::READ_POOL_SIZE)
                .unwrap(),
        )
        .unwrap();

    for (slot_name, slot) in all_slots("写槽", &write_clone, "读槽", &read_clones) {
        let guard = slot.lock().unwrap();
        let balance: i64 = guard
            .query_row(
                "SELECT initial_balance_cents FROM accounts WHERE id = 'acct-new'",
                [],
                |r| r.get(0),
            )
            .unwrap_or_else(|e| panic!("{slot_name} 应指向新库（acct-new 可读），实际 {e}"));
        assert_eq!(balance, 2222, "{slot_name} 读到的应为新库数据");
        assert!(
            guard
                .query_row::<i64, _, _>(
                    "SELECT initial_balance_cents FROM accounts WHERE id = 'acct-old'",
                    [],
                    |r| r.get(0),
                )
                .is_err(),
            "{slot_name} 不应再看到旧库数据（acct-old 仅存在于旧库）"
        );
    }
}

#[test]
fn swap_pair_rejects_mismatched_pool_size_without_mutating_slots() {
    let old_db = seeded_db("swap-mismatch-old", "acct-old", 1111);
    let new_db = seeded_db("swap-mismatch-new", "acct-new", 2222);
    let state = crate::db::open_db_in(old_db.parent().unwrap()).unwrap();
    let err = state
        .swap_pair(
            crate::db::open_connection_in(new_db.parent().unwrap()).unwrap(),
            vec![crate::db::open_connection_readonly_in(new_db.parent().unwrap()).unwrap()],
        )
        .unwrap_err();
    assert!(matches!(err, crate::error::AppError::Db(_)));
    let guard = state.conn.lock().unwrap();
    let balance: i64 = guard
        .query_row(
            "SELECT initial_balance_cents FROM accounts WHERE id = 'acct-old'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(balance, 1111);
}
