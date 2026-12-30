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

use std::path::Path;

use ledger_app_core::cross_book_summary::{
    CrossBookBookStatus, CrossBookInvestmentSummary, collect_other_books,
    read_active_book_and_merge,
};
use ledger_app_core::read_entry::read_entry;
use ledger_infra::db::book_registry;
use ledger_infra::db::data_location::{self, Boot, DB_FILE_NAME};
use ledger_infra::db::encryption::enable_encryption_for_file;
use ledger_infra::db::{
    DbState, open_connection_in, open_connection_readonly_in, run_db, schema_version,
};
use ledger_infra::error::AppError;
use ledger_integration_test_support::{
    ScratchDir, isolate_home, seed_account, seed_exchange_rate, seed_instrument, seed_market_price,
};
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::{TransactionInput, create_transaction_internal};

const REGISTRY_UNAVAILABLE_MESSAGE: &str = "账本注册表尚未就绪，请重启应用后再试";

fn device_db(tag: &str) -> (Boot, DbState, ScratchDir) {
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_app_core::hooks::install_transaction_wiring();
    let dir = ScratchDir::new(&format!("crossbook-it-{tag}"));
    let boot = data_location::boot(&dir);
    let db = ledger_infra::db::open_db_in(&dir).unwrap();
    (boot, db, dir)
}

async fn create_book(
    default_dir: &Path,
    boot: Option<&Boot>,
    name: &str,
) -> ledger_infra::error::Result<book_registry::Book> {
    let default_dir = default_dir.to_path_buf();
    let boot = boot.cloned();
    let name = name.to_string();
    run_db("create_book", move || {
        data_location::mutable_registry(boot.as_ref())?;
        book_registry::create_book_entry(&default_dir, &name)
    })
    .await
}

async fn cross_book_investment_summary(
    default_dir: &Path,
    db: &DbState,
) -> ledger_infra::error::Result<CrossBookInvestmentSummary> {
    let default_dir = default_dir.to_path_buf();
    let registry = run_db(
        "cross_book_summary:registry",
        move || match book_registry::read_registry(&default_dir) {
            book_registry::RegistryRead::Resolved(registry) => Ok(registry),
            _ => Err(AppError::coded(
                "book.registry-unavailable",
                REGISTRY_UNAVAILABLE_MESSAGE,
            )),
        },
    )
    .await?;
    let books = registry.books;
    let active_id = registry.active_id;

    let active_schema_version = read_entry(
        "cross_book_summary:schema_version",
        db.read_handle(),
        ledger_infra::db::schema_version,
    )
    .await?;

    let (rows, readings) = run_db("cross_book_summary:books", move || {
        let (rows, readings) = collect_other_books(&books, &active_id, active_schema_version);
        Ok((rows, readings))
    })
    .await?;

    read_entry("cross_book_summary", db.read_handle(), move |conn| {
        read_active_book_and_merge(readings, rows, conn)
    })
    .await
}

fn buy_input(account_id: &str, instrument_id: &str) -> TransactionInput {
    TransactionInput {
        funding: Vec::new(),
        merchant_name: None,
        policy_id: None,
        loan_id: None,
        kind: TransactionKind::Buy,
        amount_cents: 0,
        currency_code: "CNY".into(),
        account_id: Some(account_id.into()),
        to_account_id: None,
        funding_account_id: None,
        category_id: None,
        merchant_id: None,
        refund_of_transaction_id: None,
        source_order_no: None,
        note: None,
        date: "2026-01-10".into(),
        instrument_id: Some(instrument_id.into()),
        quantity: Some(10.0),
        price_cents: Some(1_000_000),
        fee_cents: Some(0),
        to_instrument_id: None,
        to_quantity: None,
        out_amount_cents: None,
        in_amount_cents: None,
        idempotency_key: None,
        origin: None,
        fx_rate: None,
        purchases: Vec::new(),
    }
}

fn refresh_balances(conn: &rusqlite::Connection) {
    ledger_accounts::balance::refresh_all_account_balances(conn).unwrap();
}

fn file_bytes(path: &Path) -> Vec<u8> {
    std::fs::read(path).unwrap_or_default()
}

fn status_of<'a>(summary: &'a CrossBookInvestmentSummary, name: &str) -> &'a CrossBookBookStatus {
    &summary
        .books
        .iter()
        .find(|b| b.name == name)
        .unwrap_or_else(|| panic!("汇总应含账本 {name}"))
        .status
}

#[tokio::test]
async fn cross_book_summary_command_surface_journey() {
    isolate_home();
    let (boot, db, dir) = device_db("journey");
    let default_dir = ScratchDir::new("crossbook-it-default");
    let default_dir = default_dir.path();

    let err = cross_book_investment_summary(default_dir, &db)
        .await
        .unwrap_err();
    assert!(
        err.is_code("book.registry-unavailable"),
        "注册表不可用应码化拒绝，实际 {err:?}"
    );

    {
        let conn = open_connection_in(&dir).unwrap();
        seed_account(&conn, "acc-inv", "投资账户", "investment", "CNY", 100_000);
        seed_instrument(&conn, "inst-a", "IA", "标的A", "CNY", "sh");
        seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
        create_transaction_internal(&conn, buy_input("acc-inv", "inst-a")).unwrap();
        seed_market_price(&conn, "inst-a", 1_200_000, "CNY");
        refresh_balances(&conn);
    }

    let active_version = {
        let conn = open_connection_readonly_in(&dir).unwrap();
        schema_version(&conn).unwrap()
    };

    let empty = create_book(default_dir, Some(&boot), "空账本")
        .await
        .unwrap();
    let usd = create_book(default_dir, Some(&boot), "美股账本")
        .await
        .unwrap();
    let locked = create_book(default_dir, Some(&boot), "密码本")
        .await
        .unwrap();
    let stale = create_book(default_dir, Some(&boot), "旧版本")
        .await
        .unwrap();

    {
        let conn = open_connection_in(&usd.dir).unwrap();
        seed_account(&conn, "acc-usd", "美股现金", "investment", "USD", 10_000);
        conn.execute(
            "INSERT INTO app_settings(key, value) VALUES('ledger.base_currency', '\"USD\"') \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [],
        )
        .unwrap();
        refresh_balances(&conn);
    }
    {
        let conn = open_connection_in(&locked.dir).unwrap();
        drop(conn);
        enable_encryption_for_file(&locked.dir.join(DB_FILE_NAME), "pw-1234").unwrap();
    }
    {
        let conn = open_connection_in(&stale.dir).unwrap();
        drop(conn);
        let raw = rusqlite::Connection::open(stale.dir.join(DB_FILE_NAME)).unwrap();
        raw.pragma_update(None, "user_version", active_version - 1)
            .unwrap();
    }

    let err = cross_book_investment_summary(default_dir, &db)
        .await
        .unwrap_err();
    assert!(
        err.is_code("fx.rate-missing"),
        "缺汇率应报 fx.rate-missing，实际 {err:?}"
    );

    {
        let conn = open_connection_in(&dir).unwrap();
        seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    }

    let mut before = std::collections::BTreeMap::new();
    for (name, book_dir) in [
        ("active", dir.path().to_path_buf()),
        ("empty", empty.dir.clone()),
        ("usd", usd.dir.clone()),
        ("locked", locked.dir.clone()),
        ("stale", stale.dir.clone()),
    ] {
        before.insert(name, file_bytes(&book_dir.join(DB_FILE_NAME)));
    }

    let summary = cross_book_investment_summary(default_dir, &db)
        .await
        .expect("汇总应成功");

    for (name, book_dir) in [
        ("active", dir.path()),
        ("empty", empty.dir.as_path()),
        ("usd", usd.dir.as_path()),
        ("locked", locked.dir.as_path()),
        ("stale", stale.dir.as_path()),
    ] {
        assert_eq!(
            before.get(name).unwrap(),
            &file_bytes(&book_dir.join(DB_FILE_NAME)),
            "账本 {name} 的库文件应零变化"
        );
    }

    assert_eq!(summary.target_currency, "CNY");
    assert!(summary.converted);

    assert_eq!(summary.books.len(), 5);
    assert_eq!(
        status_of(&summary, "默认账本"),
        &CrossBookBookStatus::Included
    );
    assert_eq!(
        status_of(&summary, "空账本"),
        &CrossBookBookStatus::NotInitialized
    );
    assert_eq!(
        status_of(&summary, "美股账本"),
        &CrossBookBookStatus::Included
    );
    assert_eq!(status_of(&summary, "密码本"), &CrossBookBookStatus::Locked);
    assert_eq!(
        status_of(&summary, "旧版本"),
        &CrossBookBookStatus::SchemaMismatch
    );

    assert_eq!(summary.market_value_cents, 120_000);
    assert_eq!(summary.unrealized_pnl_cents, 20_000);
    assert_eq!(summary.cumulative_pnl_cents, 20_000);
    assert_eq!(summary.investable_assets_cents, 190_000);
}

#[tokio::test]
async fn demo_book_excluded_from_cross_book_summary() {
    isolate_home();
    let (boot, db, dir) = device_db("demo-exclusion");
    let default_dir = ScratchDir::new("crossbook-it-demo");
    let default_dir = default_dir.path();

    {
        let conn = open_connection_in(&dir).unwrap();
        seed_account(&conn, "acc-inv", "投资账户", "investment", "CNY", 100_000);
        seed_instrument(&conn, "inst-a", "IA", "标的A", "CNY", "sh");
        seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
        create_transaction_internal(&conn, buy_input("acc-inv", "inst-a")).unwrap();
        seed_market_price(&conn, "inst-a", 1_200_000, "CNY");
        refresh_balances(&conn);
    }

    let demo = {
        let default_dir = default_dir.to_path_buf();
        let boot = boot.clone();
        run_db("create_demo_book", move || {
            data_location::mutable_registry(Some(&boot))?;
            book_registry::create_book_entry_with_kind(
                &default_dir,
                "演示账本",
                Some(book_registry::DEMO_BOOK_KIND),
            )
        })
        .await
        .unwrap()
    };
    {
        let conn = open_connection_in(&demo.dir).unwrap();
        seed_account(&conn, "acc-demo", "演示投资", "investment", "CNY", 50_000);
        seed_instrument(&conn, "inst-demo", "ID", "演示标的", "CNY", "sh");
        seed_exchange_rate(&conn, "CNY", "CNY", 1.0);
        create_transaction_internal(&conn, buy_input("acc-demo", "inst-demo")).unwrap();
        seed_market_price(&conn, "inst-demo", 2_000_000, "CNY");
        refresh_balances(&conn);
    }

    let summary = cross_book_investment_summary(default_dir, &db)
        .await
        .unwrap();
    assert_eq!(summary.books.len(), 1);
    assert!(!summary.books.iter().any(|b| b.name == "演示账本"));
    assert_eq!(summary.market_value_cents, 120_000);
    assert_eq!(summary.unrealized_pnl_cents, 20_000);
    assert_eq!(summary.cumulative_pnl_cents, 20_000);
    assert_eq!(summary.investable_assets_cents, 120_000);
}
