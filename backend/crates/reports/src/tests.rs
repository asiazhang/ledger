use rusqlite::Connection;

use crate::{category_shares_rows, merchant_shares_report, monthly_summary_rows};
use ledger_infra::db::now_iso;
use ledger_sync_protocol::device::device_id;
use ledger_transaction::amount::{Measure, TransactionKind, contributing_kinds, signed_amount};

fn setup() -> Connection {
    ledger_currencies::install_base_currency_hook();
    ledger_test_support::open_bare()
}

fn insert_account(conn: &Connection, id: &str) {
    ledger_test_support::seed_account(conn, id, "测试账户", "cash", "CNY", 0);
}

struct TxRow {
    id: &'static str,
    kind: TransactionKind,
    amount: i64,
    category_id: Option<String>,
    date: &'static str,
}

fn insert_tx(conn: &Connection, r: &TxRow) {
    let now = now_iso();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,'CNY',?3,'acc',NULL,?4,NULL,NULL,?5,?6,?7,1,?8,0)",
        rusqlite::params![r.id, r.kind.as_str(), r.amount, r.category_id, r.date, now, now, device_id(conn).unwrap()],
    )
    .unwrap();
}

fn measure_sum(rows: &[TxRow], month: &str, measure: Measure) -> i64 {
    rows.iter()
        .filter(|r| r.date.starts_with(month))
        .map(|r| signed_amount(r.kind, r.amount, measure))
        .sum()
}

fn all_kinds_fixture(category_id: Option<&str>) -> Vec<TxRow> {
    let category_id = category_id.map(|s| s.to_string());
    vec![
        TxRow {
            id: "k-income",
            kind: TransactionKind::Income,
            amount: 5000,
            category_id: category_id.clone(),
            date: "2026-01-05",
        },
        TxRow {
            id: "k-expense",
            kind: TransactionKind::Expense,
            amount: 1200,
            category_id: category_id.clone(),
            date: "2026-01-06",
        },
        TxRow {
            id: "k-refund",
            kind: TransactionKind::Refund,
            amount: 300,
            category_id: category_id.clone(),
            date: "2026-01-07",
        },
        TxRow {
            id: "k-transfer",
            kind: TransactionKind::Transfer,
            amount: 800,
            category_id: category_id.clone(),
            date: "2026-01-08",
        },
        TxRow {
            id: "k-buy",
            kind: TransactionKind::Buy,
            amount: 2000,
            category_id: category_id.clone(),
            date: "2026-01-09",
        },
        TxRow {
            id: "k-sell",
            kind: TransactionKind::Sell,
            amount: 1500,
            category_id: category_id.clone(),
            date: "2026-01-10",
        },
        TxRow {
            id: "k-dividend",
            kind: TransactionKind::Dividend,
            amount: 60,
            category_id: category_id.clone(),
            date: "2026-01-11",
        },
        TxRow {
            id: "k-split",
            kind: TransactionKind::Split,
            amount: 9999,
            category_id,
            date: "2026-01-12",
        },
    ]
}

#[test]
fn monthly_summary_empty_when_no_transactions() {
    let conn = setup();
    insert_account(&conn, "acc");
    let rows = monthly_summary_rows(&conn, 2026, None, None).unwrap();
    assert!(rows.is_empty());
}

#[test]
fn monthly_summary_columns_match_measures_for_all_kinds() {
    let conn = setup();
    insert_account(&conn, "acc");
    let fixture = all_kinds_fixture(None);
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = monthly_summary_rows(&conn, 2026, None, None).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].month, "2026-01");
    assert_eq!(
        rows[0].income_cents,
        measure_sum(&fixture, "2026-01", Measure::IncomeNet),
        "income 列应为 income_net 口径（含分红）"
    );
    assert_eq!(rows[0].income_cents, 5060, "收入 + 分红 = 5000 + 60");
    assert_eq!(
        rows[0].expense_cents,
        measure_sum(&fixture, "2026-01", Measure::ExpenseNet)
            + measure_sum(&fixture, "2026-01", Measure::RefundGross),
        "expense 列应为毛支出 = expense_net + refund_gross"
    );
    assert_eq!(rows[0].expense_cents, 1200, "毛支出不含退款冲减");
    assert_eq!(
        rows[0].refund_cents,
        measure_sum(&fixture, "2026-01", Measure::RefundGross),
        "refund 列应为 refund_gross 口径"
    );
    assert_eq!(rows[0].refund_cents, 300);
}

#[test]
fn monthly_summary_groups_by_month_and_filters_by_year() {
    let conn = setup();
    insert_account(&conn, "acc");
    let fixture = vec![
        TxRow {
            id: "t1",
            kind: TransactionKind::Income,
            amount: 1000,
            category_id: None,
            date: "2025-12-31",
        },
        TxRow {
            id: "t2",
            kind: TransactionKind::Expense,
            amount: 500,
            category_id: None,
            date: "2026-01-20",
        },
        TxRow {
            id: "t3",
            kind: TransactionKind::Income,
            amount: 2000,
            category_id: None,
            date: "2026-02-10",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows_2025 = monthly_summary_rows(&conn, 2025, None, None).unwrap();
    assert_eq!(rows_2025.len(), 1);
    assert_eq!(rows_2025[0].income_cents, 1000);

    let rows_2026 = monthly_summary_rows(&conn, 2026, None, None).unwrap();
    assert_eq!(rows_2026.len(), 2);
    assert_eq!(rows_2026[0].month, "2026-01");
    assert_eq!(rows_2026[0].expense_cents, 500);
    assert_eq!(rows_2026[1].month, "2026-02");
    assert_eq!(rows_2026[1].income_cents, 2000);
}

#[test]
fn monthly_summary_excludes_deleted() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_tx(
        &conn,
        &TxRow {
            id: "t1",
            kind: TransactionKind::Income,
            amount: 1000,
            category_id: None,
            date: "2026-01-15",
        },
    );
    conn.execute("UPDATE transactions SET is_deleted=1 WHERE id='t1'", [])
        .unwrap();
    assert!(
        monthly_summary_rows(&conn, 2026, None, None)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn monthly_summary_period_overrides_legacy_year() {
    let conn = setup();
    insert_account(&conn, "acc");
    let fixture = vec![
        TxRow {
            id: "t-last-year",
            kind: TransactionKind::Expense,
            amount: 800,
            category_id: None,
            date: "2025-12-31",
        },
        TxRow {
            id: "t-jan",
            kind: TransactionKind::Expense,
            amount: 500,
            category_id: None,
            date: "2026-01-20",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = monthly_summary_rows(&conn, 2025, Some("2026-01-01"), Some("2026-12-31")).unwrap();
    assert_eq!(rows.len(), 1, "期间优先于遗留 year，2025 年流水不计入");
    assert_eq!(rows[0].month, "2026-01");
    assert_eq!(rows[0].expense_cents, 500);
}

fn first_category_id(conn: &Connection, kind: &str) -> String {
    conn.query_row(
        "SELECT id FROM categories WHERE kind=?1 AND parent_id IS NULL ORDER BY created_at LIMIT 1",
        [kind],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn category_shares_expense_net_subtracts_refund() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "expense");
    let fixture = all_kinds_fixture(Some(&cat_id));
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = category_shares_rows(&conn, "expense", None, None, None, None).unwrap();
    assert_eq!(rows.len(), 1, "只有 expense/refund 计入净值口径");
    let expected = measure_sum(&fixture, "2026-01", Measure::ExpenseNet);
    assert_eq!(
        rows[0].amount_cents, expected,
        "分类聚合应为 expense_net 口径"
    );
    assert_eq!(rows[0].amount_cents, 900, "1200 − 300 退款");
}

#[test]
fn category_shares_income_net_includes_dividend() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "income");
    let fixture = all_kinds_fixture(Some(&cat_id));
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = category_shares_rows(&conn, "income", None, None, None, None).unwrap();
    assert_eq!(rows.len(), 1, "只有 income/dividend 计入净值口径");
    let expected = measure_sum(&fixture, "2026-01", Measure::IncomeNet);
    assert_eq!(
        rows[0].amount_cents, expected,
        "分类聚合应为 income_net 口径"
    );
    assert_eq!(rows[0].amount_cents, 5060, "收入 + 分红");
}

#[test]
fn category_shares_filters_by_month() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "expense");
    let fixture = vec![
        TxRow {
            id: "t1",
            kind: TransactionKind::Expense,
            amount: 1000,
            category_id: Some(cat_id.clone()),
            date: "2026-01-15",
        },
        TxRow {
            id: "t2",
            kind: TransactionKind::Expense,
            amount: 2000,
            category_id: Some(cat_id.clone()),
            date: "2026-02-10",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows_jan =
        category_shares_rows(&conn, "expense", Some("2026-01"), None, None, None).unwrap();
    assert_eq!(rows_jan.len(), 1);
    assert_eq!(rows_jan[0].amount_cents, 1000);
}

#[test]
fn category_shares_default_spans_all_years() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "expense");
    let fixture = vec![
        TxRow {
            id: "t-old",
            kind: TransactionKind::Expense,
            amount: 800,
            category_id: Some(cat_id.clone()),
            date: "2025-12-31",
        },
        TxRow {
            id: "t-new",
            kind: TransactionKind::Expense,
            amount: 1000,
            category_id: Some(cat_id.clone()),
            date: "2026-01-20",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = category_shares_rows(&conn, "expense", None, None, None, None).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].amount_cents, 1800, "缺省不传年份 = 全时段合计");
}

#[test]
fn category_shares_income_filters_by_year() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "income");
    let fixture = vec![
        TxRow {
            id: "t-old",
            kind: TransactionKind::Income,
            amount: 2000,
            category_id: Some(cat_id.clone()),
            date: "2025-05-01",
        },
        TxRow {
            id: "t-new",
            kind: TransactionKind::Income,
            amount: 1000,
            category_id: Some(cat_id.clone()),
            date: "2026-02-20",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = category_shares_rows(&conn, "income", None, Some(2026), None, None).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].amount_cents, 1000);
}

#[test]
fn category_shares_month_and_year_combine() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "expense");
    let fixture = vec![
        TxRow {
            id: "t-jan",
            kind: TransactionKind::Expense,
            amount: 1000,
            category_id: Some(cat_id.clone()),
            date: "2026-01-15",
        },
        TxRow {
            id: "t-feb",
            kind: TransactionKind::Expense,
            amount: 2000,
            category_id: Some(cat_id.clone()),
            date: "2026-02-10",
        },
        TxRow {
            id: "t-last-year-jan",
            kind: TransactionKind::Expense,
            amount: 4000,
            category_id: Some(cat_id),
            date: "2025-01-15",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows =
        category_shares_rows(&conn, "expense", Some("2026-01"), Some(2026), None, None).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].amount_cents, 1000, "同年同月才计入");
}

#[test]
fn category_shares_filters_by_period_range() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "expense");
    let fixture = vec![
        TxRow {
            id: "t-in-range",
            kind: TransactionKind::Expense,
            amount: 1000,
            category_id: Some(cat_id.clone()),
            date: "2026-01-15",
        },
        TxRow {
            id: "t-refund-in-range",
            kind: TransactionKind::Refund,
            amount: 300,
            category_id: Some(cat_id.clone()),
            date: "2026-06-01",
        },
        TxRow {
            id: "t-out-of-range",
            kind: TransactionKind::Expense,
            amount: 800,
            category_id: Some(cat_id),
            date: "2025-12-31",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = category_shares_rows(
        &conn,
        "expense",
        None,
        None,
        Some("2026-01-01"),
        Some("2026-12-31"),
    )
    .unwrap();
    assert_eq!(rows.len(), 1, "界外（2025-12-31）支出不计入");
    assert_eq!(rows[0].amount_cents, 700, "1000 − 300，界内退款冲减");
}

#[test]
fn category_shares_period_single_sided_bounds() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "expense");
    let fixture = vec![
        TxRow {
            id: "t-early",
            kind: TransactionKind::Expense,
            amount: 400,
            category_id: Some(cat_id.clone()),
            date: "2025-11-01",
        },
        TxRow {
            id: "t-late",
            kind: TransactionKind::Expense,
            amount: 900,
            category_id: Some(cat_id),
            date: "2026-03-01",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }

    let from_only =
        category_shares_rows(&conn, "expense", None, None, Some("2026-01-01"), None).unwrap();
    assert_eq!(from_only.len(), 1, "仅 from 也按期间过滤（早于边界不计）");
    assert_eq!(from_only[0].amount_cents, 900);

    let to_only =
        category_shares_rows(&conn, "expense", None, None, None, Some("2025-12-31")).unwrap();
    assert_eq!(to_only.len(), 1, "仅 to 也按期间过滤（晚于边界不计）");
    assert_eq!(to_only[0].amount_cents, 400);
}

#[test]
fn category_shares_period_overrides_legacy_month_year() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "expense");
    let fixture = vec![
        TxRow {
            id: "t-jan",
            kind: TransactionKind::Expense,
            amount: 1000,
            category_id: Some(cat_id.clone()),
            date: "2026-01-15",
        },
        TxRow {
            id: "t-feb",
            kind: TransactionKind::Expense,
            amount: 2000,
            category_id: Some(cat_id),
            date: "2026-02-10",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = category_shares_rows(
        &conn,
        "expense",
        Some("2026-01"),
        Some(2025),
        Some("2026-02-01"),
        Some("2026-02-28"),
    )
    .unwrap();
    assert_eq!(rows.len(), 1, "期间优先于遗留 month/year");
    assert_eq!(rows[0].amount_cents, 2000, "只计期间内（二月）支出");
}

#[test]
fn category_shares_income_filters_by_period_range() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "income");
    let fixture = vec![
        TxRow {
            id: "t-old",
            kind: TransactionKind::Income,
            amount: 2000,
            category_id: Some(cat_id.clone()),
            date: "2025-05-01",
        },
        TxRow {
            id: "t-new",
            kind: TransactionKind::Income,
            amount: 1000,
            category_id: Some(cat_id),
            date: "2026-02-20",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let rows = category_shares_rows(
        &conn,
        "income",
        None,
        None,
        Some("2026-01-01"),
        Some("2026-12-31"),
    )
    .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].amount_cents, 1000);
}

#[test]
fn category_shares_unclassified_shows_default_name() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_tx(
        &conn,
        &TxRow {
            id: "t1",
            kind: TransactionKind::Expense,
            amount: 500,
            category_id: None,
            date: "2026-01-15",
        },
    );
    let rows = category_shares_rows(&conn, "expense", None, None, None, None).unwrap();
    assert_eq!(rows[0].category_name, "未分类");
}

fn insert_merchant(conn: &Connection, id: &str) {
    let now = now_iso();
    conn.execute(
        "INSERT INTO merchants (id,name,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,?4,1,?5,0)",
        rusqlite::params![id, format!("商户-{id}"), now, now, device_id(conn).unwrap()],
    )
    .unwrap();
}

struct MerchantTxRow {
    id: &'static str,
    kind: TransactionKind,
    amount: i64,
    merchant_id: &'static str,
    date: &'static str,
}

fn insert_merchant_tx(conn: &Connection, r: &MerchantTxRow) {
    let now = now_iso();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,merchant_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,'CNY',?3,'acc',NULL,NULL,?4,NULL,NULL,?5,?6,?7,1,?8,0)",
        rusqlite::params![r.id, r.kind.as_str(), r.amount, r.merchant_id, r.date, now, now, device_id(conn).unwrap()],
    )
    .unwrap();
}

fn merchant_measure_sum(rows: &[MerchantTxRow], month: &str, measure: Measure) -> i64 {
    rows.iter()
        .filter(|r| r.date.starts_with(month))
        .map(|r| signed_amount(r.kind, r.amount, measure))
        .sum()
}

fn merchant_count(rows: &[MerchantTxRow], month: &str, measure: Measure) -> i64 {
    rows.iter()
        .filter(|r| r.date.starts_with(month))
        .filter(|r| contributing_kinds(measure).contains(&r.kind.as_str()))
        .count() as i64
}

#[test]
fn merchant_shares_expense_net_subtracts_refund() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_merchant(&conn, "m-jd");
    let fixture = vec![
        MerchantTxRow {
            id: "t1",
            kind: TransactionKind::Expense,
            amount: 2000,
            merchant_id: "m-jd",
            date: "2026-03-05",
        },
        MerchantTxRow {
            id: "t2",
            kind: TransactionKind::Refund,
            amount: 300,
            merchant_id: "m-jd",
            date: "2026-03-08",
        },
    ];
    for r in &fixture {
        insert_merchant_tx(&conn, r);
    }
    let rows = merchant_shares_report(&conn, 2026, None, None, None)
        .unwrap()
        .rows;
    assert_eq!(rows.len(), 1, "退款归属同一商户，不新增行");
    let expected = merchant_measure_sum(&fixture, "2026-03", Measure::ExpenseNet);
    assert_eq!(
        rows[0].amount_cents, expected,
        "商户聚合应为 expense_net 口径"
    );
    assert_eq!(rows[0].amount_cents, 1700, "2000 − 300 退款冲减");
    assert_eq!(
        rows[0].transaction_count,
        merchant_count(&fixture, "2026-03", Measure::ExpenseNet),
        "笔数与金额同口径：退款笔数也计入"
    );
    assert_eq!(rows[0].transaction_count, 2, "支出 1 笔 + 退款 1 笔 = 2 笔");
}

#[test]
fn merchant_shares_only_expense_kinds_contribute() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_merchant(&conn, "m-jd");
    let fixture = vec![
        MerchantTxRow {
            id: "t-income",
            kind: TransactionKind::Income,
            amount: 5000,
            merchant_id: "m-jd",
            date: "2026-03-01",
        },
        MerchantTxRow {
            id: "t-expense",
            kind: TransactionKind::Expense,
            amount: 1200,
            merchant_id: "m-jd",
            date: "2026-03-02",
        },
        MerchantTxRow {
            id: "t-refund",
            kind: TransactionKind::Refund,
            amount: 300,
            merchant_id: "m-jd",
            date: "2026-03-03",
        },
        MerchantTxRow {
            id: "t-transfer",
            kind: TransactionKind::Transfer,
            amount: 800,
            merchant_id: "m-jd",
            date: "2026-03-04",
        },
        MerchantTxRow {
            id: "t-buy",
            kind: TransactionKind::Buy,
            amount: 2000,
            merchant_id: "m-jd",
            date: "2026-03-05",
        },
        MerchantTxRow {
            id: "t-sell",
            kind: TransactionKind::Sell,
            amount: 1500,
            merchant_id: "m-jd",
            date: "2026-03-06",
        },
        MerchantTxRow {
            id: "t-dividend",
            kind: TransactionKind::Dividend,
            amount: 60,
            merchant_id: "m-jd",
            date: "2026-03-07",
        },
        MerchantTxRow {
            id: "t-split",
            kind: TransactionKind::Split,
            amount: 9999,
            merchant_id: "m-jd",
            date: "2026-03-08",
        },
    ];
    for r in &fixture {
        insert_merchant_tx(&conn, r);
    }
    let rows = merchant_shares_report(&conn, 2026, None, None, None)
        .unwrap()
        .rows;
    assert_eq!(rows.len(), 1);
    assert_eq!(
        rows[0].amount_cents,
        merchant_measure_sum(&fixture, "2026-03", Measure::ExpenseNet),
        "只有 expense/refund 进消费口径"
    );
    assert_eq!(rows[0].amount_cents, 900);
    assert_eq!(
        rows[0].transaction_count,
        merchant_count(&fixture, "2026-03", Measure::ExpenseNet),
        "笔数只统计 expense/refund，无全 kind 混入"
    );
    assert_eq!(rows[0].transaction_count, 2, "仅支出 1 笔 + 退款 1 笔");
}

#[test]
fn merchant_shares_excludes_unmerchant_transactions() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_tx(
        &conn,
        &TxRow {
            id: "t-no-merchant",
            kind: TransactionKind::Expense,
            amount: 500,
            category_id: None,
            date: "2026-03-05",
        },
    );
    insert_merchant(&conn, "m-jd");
    insert_merchant_tx(
        &conn,
        &MerchantTxRow {
            id: "t-income-with-merchant",
            kind: TransactionKind::Income,
            amount: 9000,
            merchant_id: "m-jd",
            date: "2026-03-06",
        },
    );
    let rows = merchant_shares_report(&conn, 2026, None, None, None)
        .unwrap()
        .rows;
    assert!(rows.is_empty(), "无商户支出与带商户收入都不进消费排行");
}

#[test]
fn merchant_shares_no_merchant_excluded_from_count() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_merchant(&conn, "m-tt");
    insert_tx(
        &conn,
        &TxRow {
            id: "t-no-merchant",
            kind: TransactionKind::Expense,
            amount: 900,
            category_id: None,
            date: "2026-03-05",
        },
    );
    insert_merchant_tx(
        &conn,
        &MerchantTxRow {
            id: "t-income",
            kind: TransactionKind::Income,
            amount: 9000,
            merchant_id: "m-tt",
            date: "2026-03-06",
        },
    );
    insert_merchant_tx(
        &conn,
        &MerchantTxRow {
            id: "t-expense",
            kind: TransactionKind::Expense,
            amount: 700,
            merchant_id: "m-tt",
            date: "2026-03-07",
        },
    );
    let rows = merchant_shares_report(&conn, 2026, None, None, None)
        .unwrap()
        .rows;
    assert_eq!(rows.len(), 1, "仅 m-tt 的支出成行");
    assert_eq!(rows[0].merchant_id, "m-tt", "无商户支出不带入任何商户行");
    assert_eq!(rows[0].amount_cents, 700, "无商户支出不进金额");
    assert_eq!(
        rows[0].transaction_count, 1,
        "无商户支出与带商户收入都不计入笔数，与金额同口径"
    );
}

#[test]
fn merchant_shares_orders_desc() {
    let conn = setup();
    insert_account(&conn, "acc");
    for id in ["m-a", "m-b", "m-c"] {
        insert_merchant(&conn, id);
    }
    let fixture = vec![
        MerchantTxRow {
            id: "t1",
            kind: TransactionKind::Expense,
            amount: 100,
            merchant_id: "m-a",
            date: "2026-03-05",
        },
        MerchantTxRow {
            id: "t2",
            kind: TransactionKind::Expense,
            amount: 300,
            merchant_id: "m-b",
            date: "2026-03-06",
        },
        MerchantTxRow {
            id: "t3",
            kind: TransactionKind::Expense,
            amount: 200,
            merchant_id: "m-c",
            date: "2026-03-07",
        },
    ];
    for r in &fixture {
        insert_merchant_tx(&conn, r);
    }
    let rows = merchant_shares_report(&conn, 2026, None, None, None)
        .unwrap()
        .rows;
    let names: Vec<&str> = rows.iter().map(|r| r.merchant_id.as_str()).collect();
    assert_eq!(names, vec!["m-b", "m-c", "m-a"], "应按净额降序");
}

#[test]
fn merchant_shares_filters_by_year() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_merchant(&conn, "m-jd");
    let fixture = vec![
        MerchantTxRow {
            id: "t-old",
            kind: TransactionKind::Expense,
            amount: 1000,
            merchant_id: "m-jd",
            date: "2025-12-31",
        },
        MerchantTxRow {
            id: "t-new",
            kind: TransactionKind::Expense,
            amount: 700,
            merchant_id: "m-jd",
            date: "2026-01-02",
        },
    ];
    for r in &fixture {
        insert_merchant_tx(&conn, r);
    }
    let rows = merchant_shares_report(&conn, 2026, None, None, None)
        .unwrap()
        .rows;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].amount_cents, 700);
    assert_eq!(rows[0].transaction_count, 1, "仅 2026 年这笔支出计入笔数");
}

#[test]
fn merchant_shares_filters_by_period() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_merchant(&conn, "m-jd");
    insert_merchant(&conn, "m-tt");
    let fixture = vec![
        MerchantTxRow {
            id: "t-old",
            kind: TransactionKind::Expense,
            amount: 800,
            merchant_id: "m-jd",
            date: "2025-12-31",
        },
        MerchantTxRow {
            id: "t-jan",
            kind: TransactionKind::Expense,
            amount: 1000,
            merchant_id: "m-jd",
            date: "2026-01-05",
        },
        MerchantTxRow {
            id: "t-feb",
            kind: TransactionKind::Expense,
            amount: 700,
            merchant_id: "m-tt",
            date: "2026-02-10",
        },
    ];
    for r in &fixture {
        insert_merchant_tx(&conn, r);
    }
    let rows = merchant_shares_report(&conn, 0, Some("2026-01-01"), Some("2026-12-31"), None)
        .unwrap()
        .rows;
    assert_eq!(rows.len(), 2, "界外（2025-12-31）支出不计入");
    assert_eq!(rows[0].merchant_id, "m-jd");
    assert_eq!(rows[0].amount_cents, 1000);
    assert_eq!(rows[0].transaction_count, 1, "期间内该商户 1 笔支出");
    assert_eq!(rows[1].merchant_id, "m-tt");
    assert_eq!(rows[1].amount_cents, 700);
    assert_eq!(rows[1].transaction_count, 1, "期间内该商户 1 笔支出");
}

#[test]
fn merchant_shares_includes_soft_deleted_merchant_history() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_merchant(&conn, "m-jd");
    insert_merchant_tx(
        &conn,
        &MerchantTxRow {
            id: "t1",
            kind: TransactionKind::Expense,
            amount: 1000,
            merchant_id: "m-jd",
            date: "2026-03-05",
        },
    );
    conn.execute("UPDATE merchants SET is_deleted=1 WHERE id='m-jd'", [])
        .unwrap();
    let rows = merchant_shares_report(&conn, 2026, None, None, None)
        .unwrap()
        .rows;
    assert_eq!(rows.len(), 1, "软删商户的历史消费照常进排行");
    assert_eq!(rows[0].amount_cents, 1000);
    assert_eq!(rows[0].transaction_count, 1, "软删商户的历史引用照常计数");
}

#[test]
fn merchant_shares_transaction_count_refunds_counted() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_merchant(&conn, "m-jd");
    let fixture = vec![
        MerchantTxRow {
            id: "t1",
            kind: TransactionKind::Expense,
            amount: 1000,
            merchant_id: "m-jd",
            date: "2026-03-01",
        },
        MerchantTxRow {
            id: "t2",
            kind: TransactionKind::Expense,
            amount: 500,
            merchant_id: "m-jd",
            date: "2026-03-02",
        },
        MerchantTxRow {
            id: "t3",
            kind: TransactionKind::Refund,
            amount: 200,
            merchant_id: "m-jd",
            date: "2026-03-03",
        },
        MerchantTxRow {
            id: "t4",
            kind: TransactionKind::Refund,
            amount: 100,
            merchant_id: "m-jd",
            date: "2026-03-04",
        },
    ];
    for r in &fixture {
        insert_merchant_tx(&conn, r);
    }
    let rows = merchant_shares_report(&conn, 2026, None, None, None)
        .unwrap()
        .rows;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].amount_cents, 1200, "1000+500−200−100");
    assert_eq!(
        rows[0].transaction_count,
        merchant_count(&fixture, "2026-03", Measure::ExpenseNet),
        "笔数与金额同源（同一矩阵）"
    );
    assert_eq!(
        rows[0].transaction_count, 4,
        "支出 2 笔 + 退款 2 笔，退还不冲减笔数"
    );
}

fn insert_ranking_fixture(conn: &Connection) {
    insert_account(conn, "acc");
    let rows = [
        ("t-a", "m-a", 100),
        ("t-b", "m-b", 300),
        ("t-c", "m-c", 200),
        ("t-d", "m-d", 500),
        ("t-e", "m-e", 400),
    ];
    for (tid, mid, amount) in rows {
        insert_merchant(conn, mid);
        insert_merchant_tx(
            conn,
            &MerchantTxRow {
                id: tid,
                kind: TransactionKind::Expense,
                amount,
                merchant_id: mid,
                date: "2026-03-05",
            },
        );
    }
}

#[test]
fn merchant_shares_top_n_truncates_after_sort() {
    let conn = setup();
    insert_ranking_fixture(&conn);
    let report = merchant_shares_report(&conn, 2026, None, None, Some(2)).unwrap();
    let ids: Vec<&str> = report.rows.iter().map(|r| r.merchant_id.as_str()).collect();
    assert_eq!(ids, vec!["m-d", "m-e"], "top_n=2 取净额前两名，排序不乱");
    assert!(
        report.rows.iter().all(|r| r.transaction_count == 1),
        "截断只取前 N 行，不丢失/篡改各行笔数（fixture 每商户 1 笔）"
    );
    assert_eq!(report.total_cents, 1500, "合计仍全量，与截断无关");
}

#[test]
fn merchant_shares_top_n_at_or_above_count_returns_all() {
    let conn = setup();
    insert_ranking_fixture(&conn);
    for n in [5, 10] {
        let report = merchant_shares_report(&conn, 2026, None, None, Some(n)).unwrap();
        assert_eq!(report.rows.len(), 5, "top_n={n} ≥ 商户数，全量返回");
    }
}

#[test]
fn merchant_shares_none_top_n_returns_full() {
    let conn = setup();
    insert_ranking_fixture(&conn);
    let report = merchant_shares_report(&conn, 2026, None, None, None).unwrap();
    assert_eq!(report.rows.len(), 5, "None = 全量（既有行为不变）");
}

#[test]
fn merchant_shares_total_cents_ignores_top_n() {
    let conn = setup();
    insert_ranking_fixture(&conn);
    let truncated = merchant_shares_report(&conn, 2026, None, None, Some(2)).unwrap();
    assert_eq!(truncated.total_cents, 1500, "合计覆盖全部商户，与截断无关");
    assert_eq!(
        truncated
            .rows
            .iter()
            .map(|r| r.transaction_count)
            .sum::<i64>(),
        2,
        "截断行笔数照常透传（fixture 前两名各 1 笔）"
    );
    let full = merchant_shares_report(&conn, 2026, None, None, None).unwrap();
    assert_eq!(full.total_cents, 1500);
    assert_eq!(
        full.rows.iter().map(|r| r.transaction_count).sum::<i64>(),
        5,
        "全量 5 商户各 1 笔"
    );
}

#[test]
fn merchant_shares_top_n_zero_yields_empty_rows_with_total() {
    let conn = setup();
    insert_ranking_fixture(&conn);
    let report = merchant_shares_report(&conn, 2026, None, None, Some(0)).unwrap();
    assert!(report.rows.is_empty(), "top_n=0 = 空 rows（防御边界）");
    assert_eq!(report.total_cents, 1500, "合计仍全量");
    let report = merchant_shares_report(&conn, 2026, None, None, Some(-1)).unwrap();
    assert!(report.rows.is_empty(), "负 top_n 防御性归空集");
    assert_eq!(report.total_cents, 1500, "合计仍全量");
}

#[test]
fn merchant_shares_top_n_keeps_name_tiebreak_at_boundary() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_merchant(&conn, "m-b");
    insert_merchant(&conn, "m-a");
    insert_merchant(&conn, "m-c");
    let rows = [
        ("t-b", "m-b", 300),
        ("t-a", "m-a", 300),
        ("t-c", "m-c", 100),
    ];
    for (tid, mid, amount) in rows {
        insert_merchant_tx(
            &conn,
            &MerchantTxRow {
                id: tid,
                kind: TransactionKind::Expense,
                amount,
                merchant_id: mid,
                date: "2026-03-05",
            },
        );
    }
    let report = merchant_shares_report(&conn, 2026, None, None, Some(2)).unwrap();
    let ids: Vec<&str> = report.rows.iter().map(|r| r.merchant_id.as_str()).collect();
    assert_eq!(ids, vec!["m-a", "m-b"], "同额按名称序决胜，截断边界稳定");
    assert_eq!(report.total_cents, 700);
    assert_eq!(
        report.rows.iter().map(|r| r.transaction_count).sum::<i64>(),
        2,
        "笔数随行透传（前两名各 1 笔）"
    );
}

use crate::query_report_date_range;

#[test]
fn date_range_spans_earliest_to_latest_date() {
    let conn = setup();
    insert_account(&conn, "acc");
    for (id, date) in [
        ("t-old", "2024-03-01"),
        ("t-mid", "2025-08-15"),
        ("t-new", "2026-01-20"),
    ] {
        insert_tx(
            &conn,
            &TxRow {
                id,
                kind: TransactionKind::Expense,
                amount: 100,
                category_id: None,
                date,
            },
        );
    }
    let range = query_report_date_range(&conn).unwrap();
    assert_eq!(
        (range.min_date.as_deref(), range.max_date.as_deref()),
        (Some("2024-03-01"), Some("2026-01-20")),
        "起点为最早流水日期，终点为最新流水日期"
    );
}

#[test]
fn date_range_end_expanded_by_future_data() {
    let conn = setup();
    insert_account(&conn, "acc");
    for (id, date) in [("t-past", "2025-05-01"), ("t-future", "2027-11-30")] {
        insert_tx(
            &conn,
            &TxRow {
                id,
                kind: TransactionKind::Income,
                amount: 100,
                category_id: None,
                date,
            },
        );
    }
    let range = query_report_date_range(&conn).unwrap();
    assert_eq!(
        (range.min_date.as_deref(), range.max_date.as_deref()),
        (Some("2025-05-01"), Some("2027-11-30")),
        "未来日期流水如实撑大终点"
    );
}

#[test]
fn date_range_counts_all_kinds_by_date() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_tx(
        &conn,
        &TxRow {
            id: "t-transfer",
            kind: TransactionKind::Transfer,
            amount: 800,
            category_id: None,
            date: "2023-07-01",
        },
    );
    let range = query_report_date_range(&conn).unwrap();
    assert_eq!(
        (range.min_date.as_deref(), range.max_date.as_deref()),
        (Some("2023-07-01"), Some("2023-07-01")),
        "任何 kind 的未删交易日期都参与范围（转账也一样）"
    );
}

#[test]
fn spending_rhythm_deducts_linked_refund_and_buckets_weekdays() {
    let conn = setup();
    insert_account(&conn, "acc");
    let now = now_iso();
    let dev = device_id(&conn).unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('e1','expense',5000,'CNY',5000,'acc',NULL,NULL,NULL,'大额消费','2026-08-03',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('r1','refund',1200,'CNY',1200,'acc',NULL,NULL,'e1','部分退款','2026-08-05',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('e2','expense',900,'CNY',900,'acc',NULL,NULL,NULL,'全额退','2026-08-06',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('r2','refund',900,'CNY',900,'acc',NULL,NULL,'e2',NULL,'2026-08-06',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();

    let report =
        crate::spending_rhythm_report(&conn, "2026-08-01", "2026-08-31", Some(10)).unwrap();
    assert_eq!(report.days_in_period, 31);
    assert_eq!(report.active_month_count, 1);
    assert_eq!(report.total_net_expense_cents, 3800);
    assert_eq!(report.peak_date.as_deref(), Some("2026-08-03"));
    assert_eq!(report.peak_amount_cents, 5000);
    assert_eq!(report.weekday_rows.len(), 7);
    assert_eq!(
        report.weekday_rows.iter().map(|r| r.day_count).sum::<i64>(),
        31
    );
    assert_eq!(
        report
            .weekday_rows
            .iter()
            .map(|r| r.amount_cents)
            .sum::<i64>(),
        3800
    );
    assert_eq!(report.top_expenses.len(), 1);
    assert_eq!(report.top_expenses[0].transaction_id, "e1");
    assert_eq!(report.top_expenses[0].net_amount_cents, 3800);
    assert_eq!(report.top_expenses[0].refund_cents, 1200);
}

#[test]
fn spending_rhythm_rejects_invalid_date_with_code() {
    let conn = setup();
    let err = crate::spending_rhythm_report(&conn, "bad-date", "2026-08-31", None).unwrap_err();
    assert!(err.is_code("reports.date-invalid"));
}

#[test]
fn spending_rhythm_breaks_cutoff_ties_by_id_asc_after_deferred_join() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "acc", "现金", "cash", "CNY", 0);
    let now = now_iso();
    let dev = device_id(&conn).unwrap();
    for (id, date, amount) in [
        ("tx-top", "2026-08-05", 9000),
        ("tx-tie-c", "2026-08-03", 5000),
        ("tx-tie-a", "2026-08-03", 6000),
        ("tx-tie-b", "2026-08-03", 5000),
        ("tx-tie-d", "2026-08-03", 5000),
        ("tx-low", "2026-08-04", 1000),
    ] {
        conn.execute(
            "INSERT INTO transactions \
             (id,kind,amount_cents,currency_code,amount_native_cents,account_id,date,created_at,updated_at,version,device_id,is_deleted) \
             VALUES (?1,'expense',?2,'CNY',?2,'acc',?3,?4,?4,1,?5,0)",
            rusqlite::params![id, amount, date, now, dev],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,refund_of_transaction_id,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('ref-a','refund',1000,'CNY',1000,'acc','tx-tie-a','2026-08-04',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();

    let report = crate::spending_rhythm_report(&conn, "2026-08-01", "2026-08-31", Some(3)).unwrap();
    let ids: Vec<&str> = report
        .top_expenses
        .iter()
        .map(|r| r.transaction_id.as_str())
        .collect();
    assert_eq!(ids, vec!["tx-top", "tx-tie-a", "tx-tie-b"]);
    assert_eq!(report.top_expenses[1].refund_cents, 1000);
    assert_eq!(report.top_expenses[1].net_amount_cents, 5000);
}

#[test]
fn account_flow_summary_attributes_split_funding_and_derived_refund_and_conserves_totals() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "acc-a", "银行卡", "bank", "CNY", 0);
    ledger_test_support::seed_account(&conn, "acc-b", "钱包", "ewallet", "CNY", 0);
    conn.execute("UPDATE accounts SET is_archived=1 WHERE id='acc-b'", [])
        .unwrap();
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('i1','income',10000,'CNY',10000,'acc-a',NULL,NULL,NULL,NULL,'2026-09-01',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('e-split','expense',1000,'CNY',1000,NULL,NULL,NULL,NULL,NULL,'2026-09-05',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transaction_fundings (transaction_id,sort,account_id,amount_cents,label) \
         VALUES ('e-split',0,'acc-a',700,NULL),('e-split',1,'acc-b',300,NULL)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('r-derived','refund',100,'CNY',100,NULL,NULL,NULL,'e-split',NULL,'2026-09-06',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('tr','transfer',5000,'CNY',5000,'acc-a','acc-b',NULL,NULL,NULL,'2026-09-07',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();

    let monthly =
        monthly_summary_rows(&conn, 2026, Some("2026-09-01"), Some("2026-09-30")).unwrap();
    let flow = crate::account_flow_summary_report(&conn, "2026-09-01", "2026-09-30").unwrap();
    assert_eq!(flow.total_income_cents, monthly[0].income_cents);
    assert_eq!(
        flow.total_expense_cents,
        monthly[0].expense_cents - monthly[0].refund_cents
    );
    let acc_a = flow.rows.iter().find(|r| r.account_id == "acc-a").unwrap();
    let acc_b = flow.rows.iter().find(|r| r.account_id == "acc-b").unwrap();
    assert_eq!(acc_a.income_cents, 10000);
    assert_eq!(acc_a.expense_cents, 630);
    assert!(!acc_a.is_archived);
    assert_eq!(acc_b.expense_cents, 270);
    assert!(acc_b.is_archived);
    assert_eq!(acc_b.transaction_count, 2);
}

struct RawTxSeed<'a> {
    id: &'a str,
    kind: &'a str,
    amount: i64,
    category_id: Option<&'a str>,
    policy_id: Option<&'a str>,
    refund_of: Option<&'a str>,
    date: &'a str,
}

fn insert_raw_tx(conn: &Connection, seed: RawTxSeed<'_>) {
    let now = now_iso();
    let dev = device_id(conn).unwrap();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,policy_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,'CNY',?3,'acc',NULL,?4,?5,?6,NULL,?7,?8,?8,1,?9,0)",
        rusqlite::params![
            seed.id,
            seed.kind,
            seed.amount,
            seed.category_id,
            seed.policy_id,
            seed.refund_of,
            seed.date,
            now,
            dev
        ],
    )
    .unwrap();
}

#[test]
fn cash_flow_sankey_top8_dividend_surplus_deficit_and_conservation() {
    let conn = setup();
    insert_account(&conn, "acc");
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    conn.execute(
        "INSERT INTO categories (id,name,kind,parent_id,sort_order,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('c-salary','工资','income',NULL,0,?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    for i in 1..=9 {
        let cat_id = format!("c-e{i}");
        let tx_id = format!("e-{i}");
        conn.execute(
            "INSERT INTO categories (id,name,kind,parent_id,sort_order,created_at,updated_at,version,device_id,is_deleted) \
             VALUES (?1,?2,'expense',NULL,?3,?4,?4,1,?5,0)",
            rusqlite::params![cat_id, format!("支出{i}"), i, now, dev],
        )
        .unwrap();
        insert_raw_tx(
            &conn,
            RawTxSeed {
                id: &tx_id,
                kind: "expense",
                amount: i * 100,
                category_id: Some(&cat_id),
                policy_id: None,
                refund_of: None,
                date: "2026-04-10",
            },
        );
    }
    conn.execute(
        "INSERT INTO categories (id,name,kind,parent_id,sort_order,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('c-e9-sub','子支出9','expense','c-e9',0,?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "e-9-sub",
            kind: "expense",
            amount: 50,
            category_id: Some("c-e9-sub"),
            policy_id: None,
            refund_of: None,
            date: "2026-04-11",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "inc-1",
            kind: "income",
            amount: 10_000,
            category_id: Some("c-salary"),
            policy_id: None,
            refund_of: None,
            date: "2026-04-01",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "div-1",
            kind: "dividend",
            amount: 500,
            category_id: None,
            policy_id: None,
            refund_of: None,
            date: "2026-04-15",
        },
    );

    let surplus = crate::cash_flow_sankey_report(&conn, "2026-04-01", "2026-04-30").unwrap();
    assert_eq!(surplus.total_income_cents, 10_500);
    assert_eq!(surplus.total_expense_cents, 4_550);
    assert_eq!(surplus.surplus_cents, 5_950);
    assert_eq!(surplus.deficit_cents, 0);
    assert_eq!(
        surplus.inflows.iter().map(|n| n.amount_cents).sum::<i64>(),
        surplus.pool_total_cents
    );
    assert_eq!(
        surplus.outflows.iter().map(|n| n.amount_cents).sum::<i64>(),
        surplus.pool_total_cents
    );
    assert!(surplus.inflows.iter().any(|n| n.node_type == "dividend"));
    assert!(
        surplus
            .outflows
            .iter()
            .any(|n| n.node_type == "other" && n.other_count == 1)
    );
    assert!(
        surplus
            .outflows
            .iter()
            .any(|n| n.node_type == "surplus" && n.amount_cents == 5_950)
    );

    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "e-def",
            kind: "expense",
            amount: 2_000,
            category_id: Some("c-e1"),
            policy_id: None,
            refund_of: None,
            date: "2026-05-10",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "r-neg",
            kind: "refund",
            amount: 300,
            category_id: Some("c-e2"),
            policy_id: None,
            refund_of: None,
            date: "2026-05-12",
        },
    );
    let deficit = crate::cash_flow_sankey_report(&conn, "2026-05-01", "2026-05-31").unwrap();
    assert_eq!(deficit.total_income_cents, 0);
    assert_eq!(deficit.total_expense_cents, 1_700);
    assert_eq!(deficit.deficit_cents, 1_700);
    assert_eq!(deficit.surplus_cents, 0);
    assert!(deficit.inflows.iter().any(|n| n.node_type == "net_refund"));
    assert!(
        deficit
            .inflows
            .iter()
            .any(|n| n.node_type == "deficit" && n.amount_cents == 1_700)
    );
    assert_eq!(
        deficit.inflows.iter().map(|n| n.amount_cents).sum::<i64>(),
        deficit.pool_total_cents
    );
    assert_eq!(
        deficit.outflows.iter().map(|n| n.amount_cents).sum::<i64>(),
        deficit.pool_total_cents
    );

    let err = crate::cash_flow_sankey_report(&conn, "invalid", "2026-05-31").unwrap_err();
    assert!(err.is_code("reports.date-invalid"));
}

#[test]
fn fixed_vs_variable_classifies_policy_subscription_installment_and_offsets_refunds() {
    let conn = setup();
    insert_account(&conn, "acc");
    insert_account(&conn, "acc-2");
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    conn.execute(
        "INSERT INTO insurers (id,name,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('ins-1','人保',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO policies (id,insurer_id,policy_number,product_name,start_date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('pol-1','ins-1','P001','重疾险','2026-01-01',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO scheduled_transactions \
         (id,kind,status,account_id,amount_cents,currency_code,recurrence_type,recurrence_interval,start_date,note,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('sch-sub','subscription','cancelled','acc',3000,'CNY','monthly',1,'2026-01-01','云盘',?1,?1,1,?2,0), \
                ('sch-inst','installment','active','acc',5000,'CNY','monthly',1,'2026-01-01','手机分期',?1,?1,1,?2,0), \
                ('sch-trf','scheduled_transfer','active','acc',8000,'CNY','monthly',1,'2026-01-01','定投',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();

    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "e-pol",
            kind: "expense",
            amount: 10_000,
            category_id: None,
            policy_id: Some("pol-1"),
            refund_of: None,
            date: "2026-01-10",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "e-sub",
            kind: "expense",
            amount: 3_000,
            category_id: None,
            policy_id: None,
            refund_of: None,
            date: "2026-02-10",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "e-inst",
            kind: "expense",
            amount: 5_000,
            category_id: None,
            policy_id: None,
            refund_of: None,
            date: "2026-02-12",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "e-var",
            kind: "expense",
            amount: 4_000,
            category_id: None,
            policy_id: None,
            refund_of: None,
            date: "2026-02-15",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "r-pol",
            kind: "refund",
            amount: 2_000,
            category_id: None,
            policy_id: None,
            refund_of: Some("e-pol"),
            date: "2026-02-20",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "r-unlinked",
            kind: "refund",
            amount: 500,
            category_id: None,
            policy_id: None,
            refund_of: None,
            date: "2026-02-22",
        },
    );
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('trf-1','transfer',8000,'CNY',8000,'acc','acc-2','2026-02-01',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO scheduled_transaction_occurrences \
         (id,scheduled_transaction_id,scheduled_date,status,transaction_id,amount_cents,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('occ-pol','sch-sub','2026-01-10','completed','e-pol',10000,?1,?1,1,?2,0), \
                ('occ-sub','sch-sub','2026-02-10','completed','e-sub',3000,?1,?1,1,?2,0), \
                ('occ-inst','sch-inst','2026-02-12','completed','e-inst',5000,?1,?1,1,?2,0), \
                ('occ-trf','sch-trf','2026-02-01','completed','trf-1',8000,?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();

    let feb = crate::fixed_vs_variable_report(&conn, "2026-02-01", "2026-02-28").unwrap();
    assert_eq!(feb.fixed_total_cents, 6_000);
    assert_eq!(feb.variable_total_cents, 3_500);
    assert_eq!(feb.total_net_expense_cents, 9_500);
    assert_eq!(
        feb.sources.iter().map(|s| s.net_expense_cents).sum::<i64>(),
        feb.fixed_total_cents
    );
    let monthly =
        monthly_summary_rows(&conn, 2026, Some("2026-02-01"), Some("2026-02-28")).unwrap();
    assert_eq!(
        feb.total_net_expense_cents,
        monthly[0].expense_cents - monthly[0].refund_cents
    );
    assert!(
        feb.sources
            .iter()
            .any(|s| s.source_kind == "policy" && s.refund_cents == 2_000)
    );
    assert!(
        feb.sources
            .iter()
            .any(|s| s.source_kind == "subscription" && s.net_expense_cents == 3_000)
    );
    assert!(
        feb.sources
            .iter()
            .any(|s| s.source_kind == "installment" && s.net_expense_cents == 5_000)
    );
    assert!(
        !feb.sources
            .iter()
            .any(|s| s.source_kind == "scheduled_transfer")
    );

    let full = crate::fixed_vs_variable_report(&conn, "2026-01-01", "2026-02-28").unwrap();
    let pol_matches: Vec<_> = full
        .sources
        .iter()
        .filter(|s| s.source_id == "pol-1")
        .collect();
    assert_eq!(pol_matches.len(), 1);
    assert_eq!(pol_matches[0].source_kind, "policy");
    assert_eq!(pol_matches[0].gross_expense_cents, 10_000);
    assert_eq!(pol_matches[0].refund_cents, 2_000);
    assert_eq!(pol_matches[0].net_expense_cents, 8_000);

    let err = crate::fixed_vs_variable_report(&conn, "bad", "2026-02-28").unwrap_err();
    assert!(err.is_code("reports.date-invalid"));
}

#[test]
fn balance_sheet_matches_dashboard_overview_with_archived_hidden_unpriced_and_physical_assets() {
    let conn = setup();
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    ledger_test_support::seed_account(&conn, "bs-cash", "现金", "cash", "CNY", 10_000);
    ledger_test_support::seed_account(&conn, "bs-bank", "旧卡", "bank", "CNY", 20_000);
    conn.execute("UPDATE accounts SET is_archived=1 WHERE id='bs-bank'", [])
        .unwrap();
    ledger_test_support::seed_account(&conn, "bs-usd", "美元卡", "bank", "USD", 5_000);
    ledger_test_support::seed_account(&conn, "bs-inv", "券商", "investment", "CNY", 15_000);
    ledger_test_support::seed_account(
        &conn,
        "bs-inv-hidden",
        "隐藏券商",
        "investment",
        "CNY",
        999_999,
    );
    conn.execute(
        "UPDATE accounts SET is_hidden=1 WHERE id='bs-inv-hidden'",
        [],
    )
    .unwrap();
    ledger_test_support::seed_account(&conn, "bs-debt", "房贷", "debt", "CNY", -40_000);
    ledger_test_support::seed_account(&conn, "bs-credit", "信用卡", "credit", "CNY", -3_000);

    ledger_test_support::seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    ledger_test_support::seed_instrument(&conn, "i-priced", "000001", "有价基金", "CNY", "unknown");
    ledger_test_support::seed_instrument(
        &conn,
        "i-unpriced",
        "000002",
        "无价基金",
        "CNY",
        "unknown",
    );
    ledger_test_support::seed_market_price(&conn, "i-priced", 200, "CNY");
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES \
         ('tx-1','buy',15000,'CNY',15000,'bs-inv',NULL,NULL,NULL,NULL,'2026-06-01',?1,?1,1,?2,0), \
         ('tx-2','buy',1000,'CNY',1000,'bs-inv',NULL,NULL,NULL,NULL,'2026-06-01',?1,?1,1,?2,0), \
         ('tx-3','buy',8000,'CNY',8000,'bs-inv-hidden',NULL,NULL,NULL,NULL,'2026-06-01',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO security_transactions \
         (transaction_id,instrument_id,action,quantity,price_cents,fee_cents) \
         VALUES \
         ('tx-1','i-priced','buy',10000,150,0), \
         ('tx-2','i-unpriced','buy',1000,100,0), \
         ('tx-3','i-priced','buy',5000,160,0)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO security_lots \
         (id,account_id,instrument_id,buy_transaction_id,initial_quantity,remaining_quantity,cost_per_unit_cents,currency_code,\
          created_at,updated_at,version,device_id) \
         VALUES \
         ('lot-vis','bs-inv','i-priced','tx-1',10000,10000,150,'CNY',?1,?1,1,?2), \
         ('lot-unp','bs-inv','i-unpriced','tx-2',1000,1000,100,'CNY',?1,?1,1,?2), \
         ('lot-hid','bs-inv-hidden','i-priced','tx-3',5000,5000,160,'CNY',?1,?1,1,?2)",
        rusqlite::params![now, dev],
    )
    .unwrap();

    conn.execute(
        "INSERT INTO physical_assets \
         (id,name,status,disposal_date,is_deleted,version,device_id,created_at,updated_at) \
         VALUES \
         ('pa-hold','金条','holding',NULL,0,1,?2,?1,?1), \
         ('pa-disp','旧车','disposed','2026-09-15',0,1,?2,?1,?1)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO physical_asset_valuations \
         (id,asset_id,valuation_date,amount_cents,currency_code,device_id,created_at) \
         VALUES \
         ('pv-1','pa-hold','2026-06-01',25000,'CNY',?2,?1), \
         ('pv-2','pa-disp','2026-06-01',50000,'CNY',?2,?1)",
        rusqlite::params![now, dev],
    )
    .unwrap();

    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let overview = ledger_dashboard::query_dashboard_overview(&conn).unwrap();
    let sheet = crate::balance_sheet_report(&conn).unwrap();

    assert_eq!(sheet.native_currency, overview.native_currency);
    assert_eq!(
        sheet.accounts_balance_cents,
        overview.accounts_balance_cents
    );
    assert_eq!(
        sheet.holdings_market_value_cents,
        overview.holdings_market_value_cents
    );
    assert_eq!(
        sheet.physical_assets_value_cents,
        overview.physical_assets_value_cents
    );
    assert_eq!(sheet.net_worth_cents, overview.net_worth_cents);
    assert_eq!(
        sheet.total_assets_cents - sheet.total_liabilities_cents,
        sheet.net_worth_cents
    );
    assert_eq!(sheet.unpriced_holding_count, 1);
    assert_eq!(sheet.hidden_holdings_native_cents, 10_000);
    assert_eq!(sheet.physical_assets_value_cents, 25_000);

    let bank_bucket = sheet
        .buckets
        .iter()
        .find(|b| b.key == crate::BalanceSheetBucketKey::Bank)
        .unwrap();
    assert!(
        bank_bucket
            .accounts
            .iter()
            .any(|a| a.account_id == "bs-bank" && a.is_archived)
    );
    let inv_bucket = sheet
        .buckets
        .iter()
        .find(|b| b.key == crate::BalanceSheetBucketKey::Investment)
        .unwrap();
    let hid = inv_bucket
        .accounts
        .iter()
        .find(|a| a.account_id == "bs-inv-hidden")
        .unwrap();
    assert!(hid.is_hidden);
    assert_eq!(hid.native_balance_cents, 0);
    assert_eq!(hid.holdings_native_cents, 10_000);
}

#[test]
fn balance_sheet_fails_closed_when_fx_rate_missing() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "bs-usd", "美元卡", "bank", "USD", 5_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let err = crate::balance_sheet_report(&conn).unwrap_err();
    assert!(err.is_code("fx.rate-missing"));
}

#[test]
fn balance_sheet_reconciles_dashboard_overview_and_detects_cache_divergence() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "bs-cash", "现金", "cash", "CNY", 10_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let _ = ledger_dashboard::query_dashboard_overview(&conn).unwrap();
    conn.execute(
        "UPDATE net_worth_cache SET net_worth_cents = 999999, accounts_balance_cents = 999999 WHERE id = 1",
        [],
    )
    .unwrap();

    let err = crate::balance_sheet_report(&conn).unwrap_err();
    assert!(err.is_code("reports.balance-sheet-mismatch"));
}

#[test]
fn balance_sheet_and_net_worth_trend_run_safely_on_query_only_connection() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "bs-cash", "现金", "cash", "CNY", 10_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    conn.execute_batch("PRAGMA query_only = ON;").unwrap();

    let sheet = crate::balance_sheet_report(&conn).unwrap();
    assert_eq!(sheet.net_worth_cents, 10_000);
    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
    let trend = crate::net_worth_trend_report_on(&conn, "2026-01-01", "2026-12-31", today).unwrap();
    assert_eq!(trend.points.last().unwrap().net_worth_cents, 10_000);
}

#[test]
fn net_worth_trend_excludes_disposed_physical_asset_from_disposal_date_and_anchors_live_net_worth()
{
    let conn = setup();
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    ledger_test_support::seed_account(&conn, "nw-cash", "现金", "cash", "CNY", 100_000);
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('nw-e1','expense',20000,'CNY',20000,'nw-cash',NULL,NULL,NULL,NULL,'2026-09-20',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO physical_assets \
         (id,name,status,disposal_date,is_deleted,version,device_id,created_at,updated_at) \
         VALUES \
         ('pa-keep','设备','holding',NULL,0,1,?2,?1,?1), \
         ('pa-sold','自行车','disposed','2026-09-15',0,1,?2,?1,?1)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO physical_asset_valuations \
         (id,asset_id,valuation_date,amount_cents,currency_code,device_id,created_at) \
         VALUES \
         ('pv-keep','pa-keep','2026-06-01',30000,'CNY',?2,?1), \
         ('pv-sold','pa-sold','2026-06-01',50000,'CNY',?2,?1)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
    let trend = crate::net_worth_trend_report_on(&conn, "2026-08-01", "2026-12-31", today).unwrap();
    assert_eq!(trend.granularity, crate::NetWorthGranularity::Month);

    let aug = trend
        .points
        .iter()
        .find(|p| p.date == "2026-08-31")
        .unwrap();
    let sep = trend
        .points
        .iter()
        .find(|p| p.date == "2026-09-30")
        .unwrap();
    assert_eq!(aug.physical_assets_value_cents, 80_000);
    assert_eq!(aug.accounts_balance_cents, 100_000);
    assert_eq!(sep.physical_assets_value_cents, 30_000);
    assert_eq!(sep.accounts_balance_cents, 80_000);

    let overview = ledger_dashboard::query_dashboard_overview(&conn).unwrap();
    let last = trend.points.last().unwrap();
    assert!(last.is_current_anchor);
    assert_eq!(last.net_worth_cents, overview.net_worth_cents);

    let quarter_trend =
        crate::net_worth_trend_report_on(&conn, "2024-01-01", "2026-12-31", today).unwrap();
    assert_eq!(
        quarter_trend.granularity,
        crate::NetWorthGranularity::Quarter
    );

    let year_trend =
        crate::net_worth_trend_report_on(&conn, "2020-01-01", "2026-12-31", today).unwrap();
    assert_eq!(year_trend.granularity, crate::NetWorthGranularity::Year);
}

#[test]
fn net_worth_trend_tolerates_missing_historical_price_and_fx_without_failing() {
    let conn = setup();
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    ledger_test_support::seed_account(&conn, "nw-usd", "美元卡", "bank", "USD", 10_000);
    ledger_test_support::seed_account(&conn, "nw-inv", "券商", "investment", "CNY", 50_000);
    ledger_test_support::seed_instrument(
        &conn,
        "i-noprice",
        "000099",
        "缺历史价基金",
        "CNY",
        "unknown",
    );
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('nw-buy','buy',10000,'CNY',10000,'nw-inv',NULL,NULL,NULL,NULL,'2026-08-10',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO security_transactions \
         (transaction_id,instrument_id,action,quantity,price_cents,fee_cents) \
         VALUES ('nw-buy','i-noprice','buy',1000,1000,0)",
        [],
    )
    .unwrap();
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
    let trend = crate::net_worth_trend_report_on(&conn, "2026-08-01", "2026-10-31", today).unwrap();
    assert!(!trend.points.is_empty());
    assert!(trend.missing_fx_total > 0);
    assert!(trend.missing_price_total > 0);
}

#[test]
fn net_worth_trend_fails_closed_when_account_balance_cache_row_missing() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "nw-miss", "缺缓存账户", "cash", "CNY", 10_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    conn.execute(
        "DELETE FROM account_balance_cache WHERE account_id = 'nw-miss'",
        [],
    )
    .unwrap();

    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
    let err =
        crate::net_worth_trend_report_on(&conn, "2026-08-01", "2026-10-31", today).unwrap_err();
    assert!(
        err.is_code("balance.cache-row-missing"),
        "期望 balance.cache-row-missing，实际 {err:?}"
    );
}

#[test]
fn dashboard_net_worth_snapshot_runs_fingerprint_once_and_matches_standalone_reports() {
    use rusqlite::trace::{TraceEvent, TraceEventCodes};
    use std::sync::atomic::{AtomicUsize, Ordering};

    static FINGERPRINT_HITS: AtomicUsize = AtomicUsize::new(0);
    fn count_fingerprint(event: TraceEvent<'_>) {
        if let TraceEvent::Stmt(_, sql) = event
            && sql.contains("FROM account_balance_cache")
            && sql.contains("FROM physical_asset_valuations")
        {
            FINGERPRINT_HITS.fetch_add(1, Ordering::SeqCst);
        }
    }

    let mut conn = setup();
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    ledger_test_support::seed_account(&conn, "sn-cash", "现金", "cash", "CNY", 10_000);
    ledger_test_support::seed_account(&conn, "sn-usd", "美元卡", "bank", "USD", 5_000);
    ledger_test_support::seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    conn.execute(
        "INSERT INTO physical_assets \
         (id,name,status,disposal_date,is_deleted,version,device_id,created_at,updated_at) \
         VALUES ('pa-sn','金条','holding',NULL,0,1,?2,?1,?1)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO physical_asset_valuations \
         (id,asset_id,valuation_date,amount_cents,currency_code,device_id,created_at) \
         VALUES ('pv-sn','pa-sn','2026-06-01',25000,'CNY',?2,?1)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
    FINGERPRINT_HITS.store(0, Ordering::SeqCst);
    conn.trace_v2(TraceEventCodes::SQLITE_TRACE_STMT, Some(count_fingerprint))
        .unwrap();
    conn.execute_batch("PRAGMA query_only = ON;").unwrap();

    let snapshot =
        crate::dashboard_net_worth_snapshot_on(&conn, "2026-08-01", "2026-12-31", today).unwrap();
    assert_eq!(
        FINGERPRINT_HITS.load(Ordering::SeqCst),
        1,
        "概览聚合快照应只执行一次 current_fingerprint 全表扫描"
    );

    let overview = ledger_dashboard::read_dashboard_overview(&conn).unwrap();
    let sheet = crate::balance_sheet_report(&conn).unwrap();
    let trend = crate::net_worth_trend_report_on(&conn, "2026-08-01", "2026-12-31", today).unwrap();

    assert_eq!(snapshot.balance_sheet.as_of_date, "2026-12-20");
    assert_eq!(snapshot.overview.native_currency, overview.native_currency);
    assert_eq!(snapshot.overview.net_worth_cents, overview.net_worth_cents);
    assert_eq!(
        snapshot.overview.accounts_balance_cents,
        overview.accounts_balance_cents
    );
    assert_eq!(
        snapshot.overview.holdings_market_value_cents,
        overview.holdings_market_value_cents
    );
    assert_eq!(
        snapshot.overview.physical_assets_value_cents,
        overview.physical_assets_value_cents
    );
    assert_eq!(snapshot.balance_sheet.buckets, sheet.buckets);
    assert_eq!(
        snapshot.balance_sheet.total_assets_cents,
        sheet.total_assets_cents
    );
    assert_eq!(
        snapshot.balance_sheet.total_liabilities_cents,
        sheet.total_liabilities_cents
    );
    assert_eq!(
        snapshot.balance_sheet.net_worth_cents,
        sheet.net_worth_cents
    );
    assert_eq!(snapshot.net_worth_trend, trend);
    assert!(
        snapshot
            .net_worth_trend
            .points
            .last()
            .unwrap()
            .is_current_anchor
    );
}

#[test]
fn net_worth_trend_rolls_back_accurately_with_future_dated_transactions() {
    let conn = setup();
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    ledger_test_support::seed_account(&conn, "nw-cash", "现金", "cash", "CNY", 100_000);
    ledger_test_support::seed_account(&conn, "nw-bank", "银行卡", "bank", "CNY", 50_000);
    ledger_test_support::seed_account(&conn, "nw-inv", "券商", "investment", "CNY", 0);
    ledger_test_support::seed_account(&conn, "nw-hid", "隐藏账户", "cash", "CNY", 999_999);
    conn.execute("UPDATE accounts SET is_hidden = 1 WHERE id = 'nw-hid'", [])
        .unwrap();

    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          funding_account_id,category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES \
         ('tx-aug','income',10000,'CNY',10000,'nw-cash',NULL,NULL,NULL,NULL,NULL,'2026-08-10',?1,?1,1,?2,0),\
         ('tx-sep-xfer','transfer',20000,'CNY',20000,'nw-cash','nw-bank',NULL,NULL,NULL,NULL,'2026-09-10',?1,?1,1,?2,0),\
         ('tx-sep-fund','buy',5000,'CNY',5000,'nw-inv',NULL,'nw-bank',NULL,NULL,NULL,'2026-09-15',?1,?1,1,?2,0),\
         ('tx-sep-multi','expense',8000,'CNY',8000,NULL,NULL,NULL,NULL,NULL,NULL,'2026-09-20',?1,?1,1,?2,0),\
         ('tx-oct-del','expense',12000,'CNY',12000,'nw-cash',NULL,NULL,NULL,NULL,NULL,'2026-10-05',?1,?1,1,?2,1),\
         ('tx-nov','expense',15000,'CNY',15000,'nw-cash',NULL,NULL,NULL,NULL,NULL,'2026-11-10',?1,?1,1,?2,0),\
         ('tx-future','income',40000,'CNY',40000,'nw-cash',NULL,NULL,NULL,NULL,NULL,'2027-01-15',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transaction_fundings (transaction_id, sort, account_id, amount_cents, label) \
         VALUES ('tx-sep-multi', 0, 'nw-cash', 3000, NULL), ('tx-sep-multi', 1, 'nw-bank', 5000, NULL)",
        [],
    )
    .unwrap();
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
    let bal_on = |report: &crate::NetWorthTrendReport, d: &str| {
        report
            .points
            .iter()
            .find(|p| p.date == d)
            .unwrap()
            .accounts_balance_cents
    };
    let trend = crate::net_worth_trend_report_on(&conn, "2026-08-01", "2026-12-31", today).unwrap();
    assert_eq!(bal_on(&trend, "2026-08-31"), 160_000);
    assert_eq!(bal_on(&trend, "2026-09-30"), 147_000);
    assert_eq!(bal_on(&trend, "2026-10-31"), 147_000);
    assert_eq!(bal_on(&trend, "2026-11-30"), 132_000);
    assert!(trend.points.last().unwrap().is_current_anchor);

    let past = crate::net_worth_trend_report_on(&conn, "2026-08-01", "2026-10-31", today).unwrap();
    assert_eq!(bal_on(&past, "2026-08-31"), 160_000);
    assert_eq!(bal_on(&past, "2026-09-30"), 147_000);
    assert_eq!(bal_on(&past, "2026-10-31"), 147_000);
}

#[test]
fn net_worth_trend_price_history_lookup_semantics() {
    let conn = setup();
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    ledger_test_support::seed_account(&conn, "nw-inv", "券商", "investment", "CNY", 0);
    ledger_test_support::seed_instrument(&conn, "i-stale", "000001", "陈旧价", "CNY", "sh");
    ledger_test_support::seed_instrument(&conn, "i-fwd-hit", "000002", "8周内命中", "CNY", "sh");
    ledger_test_support::seed_instrument(&conn, "i-fwd-miss", "000003", "超8周缺失", "CNY", "sh");
    ledger_test_support::seed_instrument(&conn, "i-sold", "000004", "已清仓", "CNY", "sh");

    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
          category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES \
         ('tx-stale','buy',1000,'CNY',1000,'nw-inv',NULL,NULL,NULL,NULL,'2025-01-10',?1,?1,1,?2,0),\
         ('tx-hit','buy',1000,'CNY',1000,'nw-inv',NULL,NULL,NULL,NULL,'2026-06-15',?1,?1,1,?2,0),\
         ('tx-miss','buy',1000,'CNY',1000,'nw-inv',NULL,NULL,NULL,NULL,'2026-06-15',?1,?1,1,?2,0),\
         ('tx-sold-b','buy',1000,'CNY',1000,'nw-inv',NULL,NULL,NULL,NULL,'2026-01-10',?1,?1,1,?2,0),\
         ('tx-sold-s','sell',1000,'CNY',1000,'nw-inv',NULL,NULL,NULL,NULL,'2026-05-10',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO security_transactions \
         (transaction_id,instrument_id,action,quantity,price_cents,fee_cents) \
         VALUES \
         ('tx-stale','i-stale','buy',100,1000,0),\
         ('tx-hit','i-fwd-hit','buy',100,1000,0),\
         ('tx-miss','i-fwd-miss','buy',100,1000,0),\
         ('tx-sold-b','i-sold','buy',100,1000,0),\
         ('tx-sold-s','i-sold','sell',100,1000,0)",
        [],
    )
    .unwrap();
    ledger_test_support::seed_price_history(
        &conn,
        "p-stale",
        "i-stale",
        "2025-01-10",
        12_300,
        "CNY",
    );
    ledger_test_support::seed_price_history(
        &conn,
        "p-hit",
        "i-fwd-hit",
        "2026-08-25",
        25_000,
        "CNY",
    );
    ledger_test_support::seed_price_history(
        &conn,
        "p-miss",
        "i-fwd-miss",
        "2026-08-26",
        99_900,
        "CNY",
    );
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();

    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
    let trend = crate::net_worth_trend_report_on(&conn, "2026-06-01", "2026-06-30", today).unwrap();
    assert_eq!(trend.points.len(), 1);
    let jun = &trend.points[0];
    assert_eq!(jun.date, "2026-06-30");
    assert_eq!(jun.holdings_market_value_cents, 37_300);
    assert_eq!(jun.missing_price_count, 1);
    assert_eq!(trend.missing_price_total, 1);
}

#[test]
fn dashboard_net_worth_snapshot_shares_one_read_snapshot() {
    use ledger_test_support::ScratchDir;
    use ledger_test_support::snapshot_probe::{self, InjectionOutcome};

    ledger_currencies::install_base_currency_hook();
    let dir = ScratchDir::new("dashboard-snapshot-read-probe");
    let mut conn = ledger_test_support::open_file_bare(dir.path());
    ledger_test_support::seed_account(&conn, "sp-cash", "现金", "cash", "CNY", 100_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let _ = ledger_dashboard::query_dashboard_overview(&conn).unwrap();

    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
    snapshot_probe::arm(
        &mut conn,
        dir.path(),
        "a.is_hidden",
        &[
            "UPDATE account_balance_cache SET balance_cents = balance_cents + 50000 \
             WHERE account_id = 'sp-cash'",
            "UPDATE accounts SET updated_at = '2099-01-01T00:00:00Z', version = version + 1 \
             WHERE id = 'sp-cash'",
        ],
    );

    let snapshot =
        crate::dashboard_net_worth_snapshot_on(&conn, "2026-08-01", "2026-12-31", today).unwrap();
    let outcome = snapshot_probe::outcome();
    assert!(
        outcome != InjectionOutcome::NotFired,
        "探针未命中 balance_sheet 读取（marker 漂移或未臂装），断言失去意义：{outcome:?}"
    );
    assert_eq!(snapshot.overview.net_worth_cents, 100_000);
    assert_eq!(snapshot.balance_sheet.net_worth_cents, 100_000);
    assert_eq!(
        snapshot
            .net_worth_trend
            .points
            .last()
            .unwrap()
            .net_worth_cents,
        100_000
    );
}

#[test]
fn dashboard_net_worth_snapshot_fails_closed_on_missing_fx_and_cache_divergence() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "sn-usd", "美元卡", "bank", "USD", 5_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn).unwrap();
    let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();

    let err = crate::dashboard_net_worth_snapshot_on(&conn, "2026-08-01", "2026-12-31", today)
        .unwrap_err();
    assert!(err.is_code("fx.rate-missing"));

    let conn2 = setup();
    ledger_test_support::seed_account(&conn2, "sn-cash", "现金", "cash", "CNY", 10_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn2).unwrap();
    let _ = ledger_dashboard::query_dashboard_overview(&conn2).unwrap();
    conn2
        .execute(
            "UPDATE net_worth_cache SET net_worth_cents = 999999, accounts_balance_cents = 999999 WHERE id = 1",
            [],
        )
        .unwrap();

    let err = crate::dashboard_net_worth_snapshot_on(&conn2, "2026-08-01", "2026-12-31", today)
        .unwrap_err();
    assert!(err.is_code("reports.balance-sheet-mismatch"));
}

#[test]
fn spending_rhythm_top_n_zero_and_default_tiebreak() {
    let conn = setup();
    insert_account(&conn, "acc");
    let now = now_iso();
    let dev = device_id(&conn).unwrap();
    for i in 1..=12 {
        let id = format!("sr-{i:02}");
        let date = if i <= 2 { "2026-08-12" } else { "2026-08-10" };
        let amount = if i <= 2 { 5000 } else { 1000 + i * 100 };
        conn.execute(
            "INSERT INTO transactions \
             (id,kind,amount_cents,currency_code,amount_native_cents,account_id,date,created_at,updated_at,version,device_id,is_deleted) \
             VALUES (?1,'expense',?2,'CNY',?2,'acc',?3,?4,?4,1,?5,0)",
            rusqlite::params![id, amount, date, now, dev],
        )
        .unwrap();
    }

    let zero = crate::spending_rhythm_report(&conn, "2026-08-01", "2026-08-31", Some(0)).unwrap();
    assert!(zero.top_expenses.is_empty());
    assert!(zero.total_net_expense_cents > 0);
    assert_eq!(zero.peak_date.as_deref(), Some("2026-08-10"));

    let default_top =
        crate::spending_rhythm_report(&conn, "2026-08-01", "2026-08-31", None).unwrap();
    assert_eq!(default_top.top_expenses.len(), 10);
    assert_eq!(default_top.top_expenses[0].transaction_id, "sr-01");
    assert_eq!(default_top.top_expenses[1].transaction_id, "sr-02");
    assert_eq!(default_top.top_expenses[2].transaction_id, "sr-12");
}

#[test]
fn account_flow_cross_period_split_refund_and_own_funding_override() {
    let conn = setup();
    ledger_test_support::seed_account(&conn, "af-a", "A", "bank", "CNY", 0);
    ledger_test_support::seed_account(&conn, "af-b", "B", "bank", "CNY", 0);
    ledger_test_support::seed_account(&conn, "af-c", "C", "cash", "CNY", 0);
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('af-parent','expense',1000,'CNY',1000,NULL,'2026-08-20',?1,?1,1,?2,0), \
                ('af-del-parent','expense',1000,'CNY',1000,NULL,'2026-08-21',?1,?1,1,?2,1), \
                ('af-ref-cross','refund',100,'CNY',100,NULL,'2026-09-05',?1,?1,1,?2,0), \
                ('af-ref-own','refund',200,'CNY',200,NULL,'2026-09-06',?1,?1,1,?2,0), \
                ('af-ref-del','refund',300,'CNY',300,NULL,'2026-09-07',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "UPDATE transactions SET refund_of_transaction_id='af-parent' WHERE id IN ('af-ref-cross','af-ref-own')",
        [],
    )
    .unwrap();
    conn.execute(
        "UPDATE transactions SET refund_of_transaction_id='af-del-parent' WHERE id='af-ref-del'",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO transaction_fundings (transaction_id,sort,account_id,amount_cents,label) VALUES \
         ('af-parent',0,'af-a',700,NULL), \
         ('af-parent',1,'af-b',300,NULL), \
         ('af-del-parent',0,'af-a',1000,NULL), \
         ('af-ref-own',0,'af-c',200,NULL)",
        [],
    )
    .unwrap();

    let sep = crate::account_flow_summary_report(&conn, "2026-09-01", "2026-09-30").unwrap();
    let a = sep.rows.iter().find(|r| r.account_id == "af-a").unwrap();
    let b = sep.rows.iter().find(|r| r.account_id == "af-b").unwrap();
    let c = sep.rows.iter().find(|r| r.account_id == "af-c").unwrap();
    assert_eq!(a.expense_cents, -70);
    assert_eq!(a.transaction_count, 1);
    assert_eq!(b.expense_cents, -30);
    assert_eq!(b.transaction_count, 1);
    assert_eq!(c.expense_cents, -200);
    assert_eq!(c.transaction_count, 1);
    assert_eq!(sep.total_expense_cents, -300);
}

#[test]
fn fixed_vs_variable_handles_cross_period_plan_refund_and_policy_priority() {
    let conn = setup();
    insert_account(&conn, "acc");
    let now = now_iso();
    let dev = device_id(&conn).unwrap();

    conn.execute(
        "INSERT INTO insurers (id,name,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('ins-cp','平安',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO policies (id,insurer_id,policy_number,product_name,start_date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('pol-cp','ins-cp','P999','医疗险','2026-01-01',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO scheduled_transactions \
         (id,kind,status,account_id,amount_cents,currency_code,recurrence_type,recurrence_interval,start_date,note,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('sch-cp-sub','subscription','active','acc',2000,'CNY','monthly',1,'2026-01-01','会员',?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();

    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "cp-sub-exp",
            kind: "expense",
            amount: 2000,
            category_id: None,
            policy_id: None,
            refund_of: None,
            date: "2026-01-10",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "cp-both-exp",
            kind: "expense",
            amount: 5000,
            category_id: None,
            policy_id: Some("pol-cp"),
            refund_of: None,
            date: "2026-01-11",
        },
    );
    conn.execute(
        "INSERT INTO scheduled_transaction_occurrences \
         (id,scheduled_transaction_id,scheduled_date,status,transaction_id,amount_cents,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('occ-cp-sub','sch-cp-sub','2026-01-10','completed','cp-sub-exp',2000,?1,?1,1,?2,0), \
                ('occ-cp-both','sch-cp-sub','2026-01-11','completed','cp-both-exp',5000,?1,?1,1,?2,0)",
        rusqlite::params![now, dev],
    )
    .unwrap();
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "cp-sub-ref",
            kind: "refund",
            amount: 500,
            category_id: None,
            policy_id: None,
            refund_of: Some("cp-sub-exp"),
            date: "2026-03-05",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "cp-both-ref",
            kind: "refund",
            amount: 1000,
            category_id: None,
            policy_id: None,
            refund_of: Some("cp-both-exp"),
            date: "2026-03-06",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "cp-var-exp",
            kind: "expense",
            amount: 3000,
            category_id: None,
            policy_id: None,
            refund_of: None,
            date: "2026-03-10",
        },
    );

    let mar = crate::fixed_vs_variable_report(&conn, "2026-03-01", "2026-03-31").unwrap();
    assert_eq!(mar.fixed_total_cents, -1500);
    assert_eq!(mar.variable_total_cents, 3000);
    assert_eq!(mar.total_net_expense_cents, 1500);
    assert!(mar.sources.iter().any(|s| s.source_kind == "subscription"
        && s.source_id == "sch-cp-sub"
        && s.refund_cents == 500));
    assert!(
        mar.sources.iter().any(|s| s.source_kind == "policy"
            && s.source_id == "pol-cp"
            && s.refund_cents == 1000)
    );
}

#[test]
fn cash_flow_sankey_rolls_up_multilevel_subcategories_and_flips_negative_net() {
    let conn = setup();
    insert_account(&conn, "acc");
    let now = now_iso();
    let dev = device_id(&conn).unwrap();
    conn.execute_batch(&format!(
        "INSERT INTO categories (id,name,kind,parent_id,sort_order,created_at,updated_at,version,device_id,is_deleted) VALUES \
         ('sk-root','根分类','expense',NULL,0,'{now}','{now}',1,'{dev}',0), \
         ('sk-child','子分类','expense','sk-root',0,'{now}','{now}',1,'{dev}',0), \
         ('sk-grand','孙分类','expense','sk-child',0,'{now}','{now}',1,'{dev}',0);"
    ))
    .unwrap();
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "sk-e1",
            kind: "expense",
            amount: 400,
            category_id: Some("sk-grand"),
            policy_id: None,
            refund_of: None,
            date: "2026-06-01",
        },
    );
    insert_raw_tx(
        &conn,
        RawTxSeed {
            id: "sk-r1",
            kind: "refund",
            amount: 900,
            category_id: Some("sk-child"),
            policy_id: None,
            refund_of: None,
            date: "2026-06-02",
        },
    );

    let report = crate::cash_flow_sankey_report(&conn, "2026-06-01", "2026-06-30").unwrap();
    assert_eq!(report.total_expense_cents, -500);
    assert_eq!(report.surplus_cents, 500);
    assert_eq!(report.deficit_cents, 0);
    let flipped = report
        .inflows
        .iter()
        .find(|n| n.node_type == "net_refund")
        .unwrap();
    assert_eq!(flipped.category_id.as_deref(), Some("sk-root"));
    assert_eq!(flipped.amount_cents, 500);
}

#[test]
fn core_summary_year_range_respects_cross_year_boundaries() {
    let conn = setup();
    insert_account(&conn, "acc");
    let cat_id = first_category_id(&conn, "expense");
    insert_merchant(&conn, "m-edge");
    for (id, date, amount) in [
        ("cy-prev", "2025-12-31", 100),
        ("cy-start", "2026-01-01", 200),
        ("cy-end", "2026-12-31", 300),
        ("cy-next", "2027-01-01", 400),
    ] {
        insert_merchant_tx(
            &conn,
            &MerchantTxRow {
                id,
                kind: TransactionKind::Expense,
                amount,
                merchant_id: "m-edge",
                date,
            },
        );
    }
    conn.execute(
        "UPDATE transactions SET category_id=?1 WHERE id LIKE 'cy-%'",
        rusqlite::params![cat_id],
    )
    .unwrap();

    let monthly = monthly_summary_rows(&conn, 2026, None, None).unwrap();
    assert_eq!(monthly.iter().map(|m| m.expense_cents).sum::<i64>(), 500);
    assert_eq!(monthly.len(), 2);

    let cats = category_shares_rows(&conn, "expense", None, Some(2026), None, None).unwrap();
    assert_eq!(cats[0].amount_cents, 500);

    let merchants = merchant_shares_report(&conn, 2026, None, None, None).unwrap();
    assert_eq!(merchants.total_cents, 500);
}
