use chrono::NaiveDate;
use rusqlite::Connection;

use super::model::{BudgetInput, BudgetPeriod};
use crate::{
    BudgetCommand, annual_budget_total_cents, budget_annual_summary,
    budget_annual_summary_for_year, budget_progress_rows, budget_progress_rows_for_year,
    create_budget, delete_budget, list_budgets, replay_command, update_budget,
};
use ledger_infra::db::now_iso;
use ledger_infra::error::{AppError, ErrClass};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::amount::{Measure, TransactionKind, signed_amount};

fn setup() -> Connection {
    ledger_test_support::open_bare()
}

#[test]
fn budget_period_parse_rejects_unknown_with_code() {
    let err = "quarterly".parse::<BudgetPeriod>().unwrap_err();
    let wire = serde_json::to_value(&err).unwrap();
    assert_eq!(wire["kind"], "Invalid");
    assert_eq!(wire["code"], "budget.period-unknown");
    assert_eq!(wire["params"], serde_json::json!(["quarterly"]));
    assert_eq!(err.to_string(), "未知预算周期: quarterly");
}

fn first_expense_category_id(conn: &Connection) -> String {
    conn.query_row(
        "SELECT id FROM categories WHERE kind='expense' AND parent_id IS NULL ORDER BY created_at LIMIT 1",
        [],
        |r| r.get(0),
    )
    .unwrap()
}

fn first_expense_subcategory_id(conn: &Connection, parent_id: &str) -> String {
    conn.query_row(
        "SELECT id FROM categories WHERE parent_id=?1 ORDER BY created_at LIMIT 1",
        rusqlite::params![parent_id],
        |r| r.get(0),
    )
    .unwrap()
}

fn insert_budget(
    conn: &Connection,
    id: &str,
    category_id: &str,
    period: &str,
    amount_cents: i64,
    start_date: &str,
) {
    let now = now_iso();
    conn.execute(
        "INSERT INTO budgets (id,category_id,period,amount_cents,start_date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,0)",
        rusqlite::params![id, category_id, period, amount_cents, start_date, now, now, 1, device_id(conn).unwrap()],
    ).unwrap();
}

fn today() -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 7, 15).unwrap()
}

fn insert_dummy_account(conn: &Connection) {
    ledger_test_support::seed_account(conn, "dummy", "虚拟账户", "cash", "CNY", 0);
}

struct TxRow {
    id: &'static str,
    kind: TransactionKind,
    amount: i64,
    category_id: String,
    date: &'static str,
}

fn insert_tx(conn: &Connection, r: &TxRow) {
    let now = now_iso();
    conn.execute(
        "INSERT INTO transactions \
         (id,kind,amount_cents,currency_code,amount_native_cents,account_id,to_account_id,\
         category_id,refund_of_transaction_id,note,date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,'CNY',?3,'dummy',NULL,?4,NULL,NULL,?5,?6,?7,1,?8,0)",
        rusqlite::params![r.id, r.kind.as_str(), r.amount, r.category_id, r.date, now, now, device_id(conn).unwrap()],
    )
    .unwrap();
}

fn expense_net_sum(rows: &[TxRow], prefix: &str) -> i64 {
    rows.iter()
        .filter(|r| r.date.starts_with(prefix))
        .map(|r| signed_amount(r.kind, r.amount, Measure::ExpenseNet))
        .sum()
}

fn all_kinds_fixture(category_id: &str) -> Vec<TxRow> {
    let category_id = category_id.to_string();
    vec![
        TxRow {
            id: "k-income",
            kind: TransactionKind::Income,
            amount: 5000,
            category_id: category_id.clone(),
            date: "2026-07-05",
        },
        TxRow {
            id: "k-expense",
            kind: TransactionKind::Expense,
            amount: 1200,
            category_id: category_id.clone(),
            date: "2026-07-06",
        },
        TxRow {
            id: "k-refund",
            kind: TransactionKind::Refund,
            amount: 300,
            category_id: category_id.clone(),
            date: "2026-07-07",
        },
        TxRow {
            id: "k-transfer",
            kind: TransactionKind::Transfer,
            amount: 800,
            category_id: category_id.clone(),
            date: "2026-07-08",
        },
        TxRow {
            id: "k-buy",
            kind: TransactionKind::Buy,
            amount: 2000,
            category_id: category_id.clone(),
            date: "2026-07-09",
        },
        TxRow {
            id: "k-sell",
            kind: TransactionKind::Sell,
            amount: 1500,
            category_id: category_id.clone(),
            date: "2026-07-10",
        },
        TxRow {
            id: "k-dividend",
            kind: TransactionKind::Dividend,
            amount: 60,
            category_id: category_id.clone(),
            date: "2026-07-11",
        },
        TxRow {
            id: "k-split",
            kind: TransactionKind::Split,
            amount: 9999,
            category_id,
            date: "2026-07-12",
        },
    ]
}

#[test]
fn create_budget_and_list() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-1", &cat_id, "monthly", 50000, "2026-07-01");
    let budgets = list_budgets(&conn).unwrap();
    assert_eq!(budgets.len(), 1);
    assert_eq!(budgets[0].id, "budget-1");
}

#[test]
fn delete_budget_soft_deletes() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    create_budget(
        &conn,
        &budget_input(&cat_id, Some(BudgetPeriod::Monthly), 50000),
    )
    .unwrap();
    let budgets = list_budgets(&conn).unwrap();
    assert_eq!(budgets.len(), 1);
    assert!(
        !budgets[0].is_deleted,
        "在用行的 is_deleted 投影必须读出 false"
    );
    let id = budgets[0].id.clone();

    delete_budget(&conn, &id).unwrap();

    assert!(
        list_budgets(&conn).unwrap().is_empty(),
        "软删后公开读回不得再含该行"
    );
}

fn budget_input(category_id: &str, period: Option<BudgetPeriod>, amount_cents: i64) -> BudgetInput {
    BudgetInput {
        category_id: category_id.into(),
        period,
        amount_cents,
        start_date: "2026-07-01".into(),
    }
}

fn budget_count(conn: &Connection) -> i64 {
    conn.query_row("SELECT COUNT(*) FROM budgets", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn create_budget_rejects_missing_category() {
    let conn = setup();
    let err = create_budget(&conn, &budget_input("no-such-cat", None, 1000)).unwrap_err();
    assert!(
        matches!(
            err,
            AppError::Coded {
                class: ErrClass::NotFound,
                ..
            }
        ),
        "{err:?}"
    );
}

#[test]
fn create_budget_rejects_duplicate_category_regardless_of_period() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-dup", &cat_id, "monthly", 50000, "2026-07-01");
    for period in [BudgetPeriod::Monthly, BudgetPeriod::Yearly] {
        let err = create_budget(&conn, &budget_input(&cat_id, Some(period), 1000)).unwrap_err();
        assert!(
            matches!(err, AppError::Coded { ref code, .. } if code == "budget.duplicate-category"),
            "{period:?}: {err:?}"
        );
    }
    let (amount, start): (i64, String) = conn
        .query_row(
            "SELECT amount_cents,start_date FROM budgets WHERE id='budget-dup'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(amount, 50000, "原预算金额不得被覆盖");
    assert_eq!(start, "2026-07-01", "原预算开始日期不得被改");
    assert_eq!(budget_count(&conn), 1, "不得插入第二行");
}

#[test]
fn create_budget_rejects_duplicate_category_when_existing_is_yearly() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(
        &conn,
        "budget-dup-y",
        &cat_id,
        "yearly",
        100000,
        "2026-01-01",
    );
    for period in [BudgetPeriod::Monthly, BudgetPeriod::Yearly] {
        let err = create_budget(&conn, &budget_input(&cat_id, Some(period), 1000)).unwrap_err();
        assert!(
            matches!(err, AppError::Coded { ref code, .. } if code == "budget.duplicate-category"),
            "{period:?}: {err:?}"
        );
    }
}

fn insert_expense_category(conn: &Connection, id: &str, name: &str, parent_id: Option<&str>) {
    let now = now_iso();
    conn.execute(
        "INSERT INTO categories (id,name,kind,parent_id,icon,sort_order,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,'expense',?3,NULL,0,?4,?4,1,?5,0)",
        rusqlite::params![id, name, parent_id, now, device_id(conn).unwrap()],
    )
    .unwrap();
}

#[test]
fn create_budget_rejects_parent_child_period_mismatch() {
    let conn = setup();
    insert_expense_category(&conn, "p1", "父一", None);
    insert_expense_category(&conn, "c1", "子一", Some("p1"));
    create_budget(
        &conn,
        &budget_input("p1", Some(BudgetPeriod::Monthly), 10000),
    )
    .unwrap();
    let err =
        create_budget(&conn, &budget_input("c1", Some(BudgetPeriod::Yearly), 5000)).unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "budget.period-mismatch"),
        "{err:?}"
    );

    insert_expense_category(&conn, "p2", "父二", None);
    insert_expense_category(&conn, "c2", "子二", Some("p2"));
    create_budget(&conn, &budget_input("c2", Some(BudgetPeriod::Yearly), 5000)).unwrap();
    let err = create_budget(
        &conn,
        &budget_input("p2", Some(BudgetPeriod::Monthly), 10000),
    )
    .unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "budget.period-mismatch"),
        "{err:?}"
    );
}

#[test]
fn create_budget_rejects_sibling_period_mismatch_and_ignores_other_roots() {
    let conn = setup();
    insert_expense_category(&conn, "p-sib", "兄弟父", None);
    insert_expense_category(&conn, "s1", "兄", Some("p-sib"));
    insert_expense_category(&conn, "s2", "弟", Some("p-sib"));
    insert_expense_category(&conn, "other-root", "另一根", None);

    create_budget(
        &conn,
        &budget_input("s1", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    let err =
        create_budget(&conn, &budget_input("s2", Some(BudgetPeriod::Yearly), 4000)).unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "budget.period-mismatch"),
        "{err:?}"
    );

    create_budget(
        &conn,
        &budget_input("other-root", Some(BudgetPeriod::Yearly), 50000),
    )
    .unwrap();
}

#[test]
fn create_budget_allows_same_period_over_allocation() {
    let conn = setup();
    insert_expense_category(&conn, "p-over", "超额父", None);
    insert_expense_category(&conn, "c-over-1", "超额子1", Some("p-over"));
    insert_expense_category(&conn, "c-over-2", "超额子2", Some("p-over"));

    create_budget(
        &conn,
        &budget_input("p-over", Some(BudgetPeriod::Monthly), 10000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("c-over-1", Some(BudgetPeriod::Monthly), 8000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("c-over-2", Some(BudgetPeriod::Monthly), 7000),
    )
    .unwrap();
    assert_eq!(budget_count(&conn), 3);
}

#[test]
fn create_budget_allows_sibling_period_mismatch_when_parent_deleted() {
    let conn = setup();
    insert_expense_category(&conn, "p-del", "已删父", None);
    insert_expense_category(&conn, "s-del-1", "子甲", Some("p-del"));
    insert_expense_category(&conn, "s-del-2", "子乙", Some("p-del"));
    conn.execute("UPDATE categories SET is_deleted=1 WHERE id='p-del'", [])
        .unwrap();

    create_budget(
        &conn,
        &budget_input("s-del-1", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("s-del-2", Some(BudgetPeriod::Yearly), 4000),
    )
    .unwrap();
    assert_eq!(budget_count(&conn), 2);
}

#[test]
fn create_budget_defaults_to_monthly() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    let id = create_budget(&conn, &budget_input(&cat_id, None, 1000)).unwrap();
    let period: String = conn
        .query_row("SELECT period FROM budgets WHERE id=?1", [&id], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(period, "monthly");
}

#[test]
fn create_budget_allows_recreate_after_soft_delete() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-old", &cat_id, "monthly", 50000, "2026-07-01");
    conn.execute("UPDATE budgets SET is_deleted=1 WHERE id='budget-old'", [])
        .unwrap();
    create_budget(
        &conn,
        &budget_input(&cat_id, Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    assert_eq!(budget_count(&conn), 2);
}

#[test]
fn update_budget_changes_amount_and_bumps_version() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(
        &conn,
        "budget-edit",
        &cat_id,
        "monthly",
        50000,
        "2026-07-01",
    );
    update_budget(&conn, "budget-edit", 80000, None).unwrap();
    let (amount, version): (i64, i64) = conn
        .query_row(
            "SELECT amount_cents,version FROM budgets WHERE id='budget-edit'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(amount, 80000);
    assert_eq!(version, 2, "编辑应 version+1");
    assert_eq!(budget_count(&conn), 1, "编辑不得新增行");
}

#[test]
fn update_budget_rejects_missing_or_deleted_budget() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(
        &conn,
        "budget-gone",
        &cat_id,
        "monthly",
        50000,
        "2026-07-01",
    );
    conn.execute("UPDATE budgets SET is_deleted=1 WHERE id='budget-gone'", [])
        .unwrap();
    let err = update_budget(&conn, "budget-gone", 1000, None).unwrap_err();
    assert!(
        matches!(
            err,
            AppError::Coded {
                class: ErrClass::NotFound,
                ..
            }
        ),
        "{err:?}"
    );
    let err = update_budget(&conn, "no-such-budget", 1000, None).unwrap_err();
    assert!(
        matches!(
            err,
            AppError::Coded {
                class: ErrClass::NotFound,
                ..
            }
        ),
        "{err:?}"
    );
}

#[test]
fn update_budget_rejects_when_category_deleted() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(
        &conn,
        "budget-orphan",
        &cat_id,
        "monthly",
        50000,
        "2026-07-01",
    );
    conn.execute(
        "UPDATE categories SET is_deleted=1 WHERE id=?1",
        rusqlite::params![cat_id],
    )
    .unwrap();
    let err = update_budget(&conn, "budget-orphan", 1000, None).unwrap_err();
    assert!(
        matches!(
            err,
            AppError::Coded {
                class: ErrClass::NotFound,
                ..
            }
        ),
        "{err:?}"
    );
}

#[test]
fn update_budget_changes_period() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(
        &conn,
        "budget-period",
        &cat_id,
        "monthly",
        50000,
        "2026-07-01",
    );
    update_budget(&conn, "budget-period", 60000, Some(BudgetPeriod::Yearly)).unwrap();
    let (period, amount, version): (String, i64, i64) = conn
        .query_row(
            "SELECT period,amount_cents,version FROM budgets WHERE id='budget-period'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(period, "yearly");
    assert_eq!(amount, 60000);
    assert_eq!(version, 2, "编辑应 version+1");
    assert_eq!(budget_count(&conn), 1, "编辑不得新增行");
}

#[test]
fn update_budget_none_period_keeps_current_period() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(
        &conn,
        "budget-keep",
        &cat_id,
        "yearly",
        100000,
        "2026-01-01",
    );
    update_budget(&conn, "budget-keep", 120000, None).unwrap();
    let (period, amount): (String, i64) = conn
        .query_row(
            "SELECT period,amount_cents FROM budgets WHERE id='budget-keep'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(period, "yearly", "None 应保持现周期");
    assert_eq!(amount, 120000);
}

#[test]
fn update_budget_rejects_conflicting_branch_period_and_keeps_rows() {
    let conn = setup();
    insert_expense_category(&conn, "p-upd", "更新父", None);
    insert_expense_category(&conn, "c-upd-1", "更新子1", Some("p-upd"));
    insert_expense_category(&conn, "c-upd-2", "更新子2", Some("p-upd"));
    insert_budget(
        &conn,
        "budget-upd-p",
        "p-upd",
        "monthly",
        50000,
        "2026-07-01",
    );
    insert_budget(
        &conn,
        "budget-upd-c1",
        "c-upd-1",
        "monthly",
        20000,
        "2026-07-01",
    );
    insert_budget(
        &conn,
        "budget-upd-c2",
        "c-upd-2",
        "monthly",
        15000,
        "2026-07-01",
    );

    for target_id in ["budget-upd-p", "budget-upd-c1", "budget-upd-c2"] {
        let err = update_budget(&conn, target_id, 99999, Some(BudgetPeriod::Yearly)).unwrap_err();
        assert!(
            matches!(err, AppError::Coded { ref code, .. } if code == "budget.period-mismatch"),
            "{target_id}: {err:?}"
        );
    }

    let rows: Vec<(String, String, i64)> = conn
        .prepare(
            "SELECT id,period,amount_cents FROM budgets WHERE id LIKE 'budget-upd-%' ORDER BY id",
        )
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(
        rows,
        vec![
            ("budget-upd-c1".into(), "monthly".into(), 20000),
            ("budget-upd-c2".into(), "monthly".into(), 15000),
            ("budget-upd-p".into(), "monthly".into(), 50000),
        ],
        "被拒编辑不得改动任何一行"
    );
}

#[test]
fn update_budget_rejects_sibling_period_conflict_without_parent_budget() {
    let conn = setup();
    insert_expense_category(&conn, "p-sib-u", "无预算父", None);
    insert_expense_category(&conn, "s-u-1", "兄弟1", Some("p-sib-u"));
    insert_expense_category(&conn, "s-u-2", "兄弟2", Some("p-sib-u"));
    insert_budget(&conn, "b-su-1", "s-u-1", "monthly", 20000, "2026-07-01");
    insert_budget(&conn, "b-su-2", "s-u-2", "monthly", 15000, "2026-07-01");

    let err = update_budget(&conn, "b-su-1", 25000, Some(BudgetPeriod::Yearly)).unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "budget.period-mismatch"),
        "{err:?}"
    );
}

#[test]
fn replay_budget_commands_enforce_category_and_branch_guards() {
    let conn = setup();
    insert_expense_category(&conn, "p-rep", "重放父", None);
    insert_expense_category(&conn, "c-rep-1", "重放子1", Some("p-rep"));
    insert_expense_category(&conn, "c-rep-2", "重放子2", Some("p-rep"));

    replay_command(
        &conn,
        &BudgetCommand::Create {
            id: "rep-p".into(),
            category_id: "p-rep".into(),
            period: BudgetPeriod::Monthly,
            amount_cents: 50000,
            start_date: "2026-07-01".into(),
        },
    )
    .unwrap();

    let dup_err = replay_command(
        &conn,
        &BudgetCommand::Create {
            id: "rep-p-dup".into(),
            category_id: "p-rep".into(),
            period: BudgetPeriod::Yearly,
            amount_cents: 100000,
            start_date: "2026-01-01".into(),
        },
    )
    .unwrap_err();
    assert!(
        matches!(dup_err, AppError::Coded { ref code, .. } if code == "budget.duplicate-category"),
        "{dup_err:?}"
    );

    let mismatch_err = replay_command(
        &conn,
        &BudgetCommand::Create {
            id: "rep-c1-bad".into(),
            category_id: "c-rep-1".into(),
            period: BudgetPeriod::Yearly,
            amount_cents: 20000,
            start_date: "2026-01-01".into(),
        },
    )
    .unwrap_err();
    assert!(
        matches!(mismatch_err, AppError::Coded { ref code, .. } if code == "budget.period-mismatch"),
        "{mismatch_err:?}"
    );

    replay_command(
        &conn,
        &BudgetCommand::Create {
            id: "rep-c1".into(),
            category_id: "c-rep-1".into(),
            period: BudgetPeriod::Monthly,
            amount_cents: 20000,
            start_date: "2026-07-01".into(),
        },
    )
    .unwrap();

    let upd_err = replay_command(
        &conn,
        &BudgetCommand::Update {
            id: "rep-c1".into(),
            amount_cents: 20000,
            period: Some(BudgetPeriod::Yearly),
        },
    )
    .unwrap_err();
    assert!(
        matches!(upd_err, AppError::Coded { ref code, .. } if code == "budget.period-mismatch"),
        "{upd_err:?}"
    );
}

#[test]
fn update_budget_same_period_excludes_self() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(
        &conn,
        "budget-self",
        &cat_id,
        "monthly",
        50000,
        "2026-07-01",
    );
    update_budget(&conn, "budget-self", 70000, Some(BudgetPeriod::Monthly)).unwrap();
    let amount: i64 = conn
        .query_row(
            "SELECT amount_cents FROM budgets WHERE id='budget-self'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(amount, 70000);
}

#[test]
fn update_command_old_payload_without_period_deserializes_as_none() {
    let cmd: BudgetCommand =
        serde_json::from_str(r#"{"action":"update","id":"b1","amount_cents":100}"#).unwrap();
    match cmd {
        BudgetCommand::Update {
            id,
            amount_cents,
            period,
        } => {
            assert_eq!(id, "b1");
            assert_eq!(amount_cents, 100);
            assert_eq!(period, None, "旧载荷缺 period 字段应反序列化为 None");
        }
        other => panic!("应为 Update 命令: {other:?}"),
    }
    let cmd: BudgetCommand = serde_json::from_str(
        r#"{"action":"update","id":"b1","amount_cents":100,"period":"yearly"}"#,
    )
    .unwrap();
    assert!(matches!(
        cmd,
        BudgetCommand::Update {
            period: Some(BudgetPeriod::Yearly),
            ..
        }
    ));
}

#[test]
fn budget_progress_zero_when_no_transactions() {
    let conn = setup();
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-3", &cat_id, "monthly", 50000, "2026-07-01");
    let results = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].budget.amount_cents, 50000);
    assert_eq!(results[0].spent_cents, 0);
    assert!(!results[0].over_budget);
}

#[test]
fn budget_progress_spent_matches_expense_net_for_all_kinds() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-4", &cat_id, "monthly", 50000, "2026-07-01");
    let fixture = all_kinds_fixture(&cat_id);
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let results = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(
        results[0].spent_cents,
        expense_net_sum(&fixture, "2026-07"),
        "spent 应为 expense_net 口径"
    );
    assert_eq!(results[0].spent_cents, 900, "1200 − 300 退款");
    assert!(!results[0].over_budget);
}

#[test]
fn budget_progress_at_limit_is_not_over_budget() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    create_budget(
        &conn,
        &budget_input(&cat_id, Some(BudgetPeriod::Monthly), 2000),
    )
    .unwrap();
    let fixture = vec![TxRow {
        id: "tx-limit",
        kind: TransactionKind::Expense,
        amount: 2000,
        category_id: cat_id,
        date: "2026-07-10",
    }];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let results = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(results[0].spent_cents, 2000);
    assert!(!results[0].over_budget, "恰好等于限额不算超标（严格大于）");
    assert!(!results[0].budget.is_deleted);
    assert_eq!(results.len(), 1);
}

#[test]
fn budget_progress_ignores_historical_start_date() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-9", &cat_id, "monthly", 50000, "2025-01-15");
    let fixture = vec![
        TxRow {
            id: "tx9a",
            kind: TransactionKind::Expense,
            amount: 3000,
            category_id: cat_id.clone(),
            date: "2025-01-20",
        },
        TxRow {
            id: "tx9b",
            kind: TransactionKind::Expense,
            amount: 800,
            category_id: cat_id,
            date: "2026-07-02",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let results = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(results[0].spent_cents, 800, "旧 start_date 不参与窗口");
}

#[test]
fn budget_progress_yearly_sums_whole_current_year() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-10", &cat_id, "yearly", 100000, "2026-03-01");
    let fixture = vec![
        TxRow {
            id: "tx10a",
            kind: TransactionKind::Expense,
            amount: 2000,
            category_id: cat_id.clone(),
            date: "2026-01-10",
        },
        TxRow {
            id: "tx10b",
            kind: TransactionKind::Refund,
            amount: 500,
            category_id: cat_id.clone(),
            date: "2026-03-10",
        },
        TxRow {
            id: "tx10c",
            kind: TransactionKind::Expense,
            amount: 1200,
            category_id: cat_id.clone(),
            date: "2026-07-02",
        },
        TxRow {
            id: "tx10d",
            kind: TransactionKind::Expense,
            amount: 5000,
            category_id: cat_id,
            date: "2025-12-31",
        },
    ];
    for r in &fixture {
        insert_tx(&conn, r);
    }
    let results = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(
        results[0].spent_cents,
        expense_net_sum(&fixture, "2026"),
        "年预算应为当前自然年全年累计"
    );
    assert_eq!(results[0].spent_cents, 2700, "2000 + 1200 − 500 退款");
}

#[test]
fn budget_progress_excludes_deleted() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-8", &cat_id, "monthly", 50000, "2026-07-01");
    insert_tx(
        &conn,
        &TxRow {
            id: "tx7",
            kind: TransactionKind::Expense,
            amount: 3000,
            category_id: cat_id,
            date: "2026-07-15",
        },
    );
    conn.execute("UPDATE transactions SET is_deleted=1 WHERE id='tx7'", [])
        .unwrap();
    let results = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(results[0].spent_cents, 0);
}

fn other_top_expense_category_id(conn: &Connection, exclude: &str) -> String {
    conn.query_row(
        "SELECT id FROM categories WHERE kind='expense' AND parent_id IS NULL AND id<>?1 \
         ORDER BY created_at LIMIT 1",
        rusqlite::params![exclude],
        |r| r.get(0),
    )
    .unwrap()
}

fn insert_expense_tx(
    conn: &Connection,
    id: &'static str,
    category_id: &str,
    amount: i64,
    date: &'static str,
) {
    insert_tx(
        conn,
        &TxRow {
            id,
            kind: TransactionKind::Expense,
            amount,
            category_id: category_id.to_string(),
            date,
        },
    );
}

#[test]
fn annual_budget_total_annualizes_monthly_and_adds_yearly() {
    let conn = setup();
    let parent_id = first_expense_category_id(&conn);
    let child_id = first_expense_subcategory_id(&conn, &parent_id);
    let yearly_id = other_top_expense_category_id(&conn, &parent_id);
    insert_budget(
        &conn,
        "budget-a1",
        &parent_id,
        "monthly",
        50000,
        "2026-07-01",
    );
    insert_budget(
        &conn,
        "budget-a2",
        &child_id,
        "monthly",
        20000,
        "2026-07-01",
    );
    insert_budget(
        &conn,
        "budget-a3",
        &yearly_id,
        "yearly",
        120000,
        "2026-07-01",
    );
    assert_eq!(
        annual_budget_total_cents(&conn).unwrap(),
        50000 * 12 + 120000,
        "父子并存只取父预算年化 + 独立年预算"
    );
}

#[test]
fn annual_summary_envelope_branch_effective_totals_and_spent() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "env-p", "餐饮", None);
    insert_expense_category(&conn, "env-c1", "外卖", Some("env-p"));
    insert_expense_category(&conn, "env-c2", "聚餐", Some("env-p"));

    create_budget(
        &conn,
        &budget_input("env-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("env-c1", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-env-c1", "env-c1", 800, "2026-07-02");
    insert_expense_tx(&conn, "tx-env-p", "env-p", 500, "2026-07-03");
    insert_expense_tx(&conn, "tx-env-c2", "env-c2", 400, "2026-07-04");

    assert_eq!(annual_budget_total_cents(&conn).unwrap(), 36000);
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.annual_budget_total_cents, 36000);
    assert_eq!(summary.spent_cents, 1700);
    assert!(!summary.over_budget);
}

#[test]
fn annual_summary_over_allocated_uses_parent_budget_as_branch_effective() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "ov-p", "餐饮", None);
    insert_expense_category(&conn, "ov-a", "子A", Some("ov-p"));
    insert_expense_category(&conn, "ov-b", "子B", Some("ov-p"));

    create_budget(
        &conn,
        &budget_input("ov-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("ov-a", Some(BudgetPeriod::Monthly), 2000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("ov-b", Some(BudgetPeriod::Monthly), 1500),
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-ov-a", "ov-a", 1200, "2026-07-02");
    insert_expense_tx(&conn, "tx-ov-b", "ov-b", 700, "2026-07-03");
    insert_expense_tx(&conn, "tx-ov-p", "ov-p", 100, "2026-07-04");

    assert_eq!(annual_budget_total_cents(&conn).unwrap(), 36000);
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.annual_budget_total_cents, 36000);
    assert_eq!(summary.spent_cents, 2000);
}

#[test]
fn annual_summary_unbudgeted_parent_counts_only_budgeted_children() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "up-p", "父无预算", None);
    insert_expense_category(&conn, "up-a", "子A", Some("up-p"));
    insert_expense_category(&conn, "up-b", "子B未设", Some("up-p"));

    create_budget(
        &conn,
        &budget_input("up-a", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-up-a", "up-a", 600, "2026-07-02");
    insert_expense_tx(&conn, "tx-up-p", "up-p", 500, "2026-07-03");
    insert_expense_tx(&conn, "tx-up-b", "up-b", 400, "2026-07-04");

    assert_eq!(annual_budget_total_cents(&conn).unwrap(), 12000);
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.annual_budget_total_cents, 12000);
    assert_eq!(summary.spent_cents, 600);
}

#[test]
fn annual_summary_deleted_parent_and_orphan_budget_count_as_standalone_branches() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "dp-p", "已删父", None);
    insert_expense_category(&conn, "dp-a", "留存子A", Some("dp-p"));
    insert_expense_category(&conn, "dp-b", "留存子B未设", Some("dp-p"));
    insert_expense_category(&conn, "orph-c", "已删孤立分类", None);

    create_budget(
        &conn,
        &budget_input("dp-a", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("orph-c", Some(BudgetPeriod::Yearly), 5000),
    )
    .unwrap();
    conn.execute(
        "UPDATE categories SET is_deleted=1 WHERE id IN ('dp-p', 'orph-c')",
        [],
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-dp-a", "dp-a", 600, "2026-07-02");
    insert_expense_tx(&conn, "tx-dp-b", "dp-b", 400, "2026-07-03");
    insert_expense_tx(&conn, "tx-orph", "orph-c", 300, "2026-07-04");

    assert_eq!(annual_budget_total_cents(&conn).unwrap(), 17000);
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.annual_budget_total_cents, 17000);
    assert_eq!(summary.spent_cents, 900);
}

#[test]
fn annual_summary_deleted_parent_with_orphan_budget_does_not_absorb_active_child() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "dpo-p", "已删父有预算", None);
    insert_expense_category(&conn, "dpo-a", "活跃子有预算", Some("dpo-p"));
    insert_expense_category(&conn, "dpo-b", "活跃子无预算", Some("dpo-p"));

    insert_budget(&conn, "b-dpo-p", "dpo-p", "monthly", 3000, "2026-07-01");
    insert_budget(&conn, "b-dpo-a", "dpo-a", "monthly", 1000, "2026-07-01");
    conn.execute("UPDATE categories SET is_deleted=1 WHERE id='dpo-p'", [])
        .unwrap();
    insert_expense_tx(&conn, "tx-dpo-p", "dpo-p", 200, "2026-07-01");
    insert_expense_tx(&conn, "tx-dpo-a", "dpo-a", 300, "2026-07-02");
    insert_expense_tx(&conn, "tx-dpo-b", "dpo-b", 400, "2026-07-03");

    assert_eq!(annual_budget_total_cents(&conn).unwrap(), 48000);
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.spent_cents, 500);
}

#[test]
fn annual_summary_counts_each_transaction_once_with_parent_and_child_budgets() {
    let conn = setup();
    insert_dummy_account(&conn);
    let parent_id = first_expense_category_id(&conn);
    let child_id = first_expense_subcategory_id(&conn, &parent_id);
    insert_budget(
        &conn,
        "budget-b1",
        &parent_id,
        "monthly",
        50000,
        "2026-07-01",
    );
    insert_budget(
        &conn,
        "budget-b2",
        &child_id,
        "monthly",
        10000,
        "2026-07-01",
    );
    insert_expense_tx(&conn, "tx-b1", &child_id, 2000, "2026-03-04");
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.spent_cents, 2000, "父预算与子预算并存只计一次");
}

#[test]
fn annual_summary_counts_child_spending_only_for_child_budget() {
    let conn = setup();
    insert_dummy_account(&conn);
    let parent_id = first_expense_category_id(&conn);
    let child_id = first_expense_subcategory_id(&conn, &parent_id);
    insert_budget(&conn, "budget-c1", &child_id, "yearly", 10000, "2026-07-01");
    insert_expense_tx(&conn, "tx-c1", &child_id, 1500, "2026-05-05");
    insert_expense_tx(&conn, "tx-c2", &parent_id, 900, "2026-05-06");
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.spent_cents, 1500, "父分类自身支出不进子分类预算");
}

#[test]
fn annual_summary_excludes_categories_without_budget() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    let other_id = other_top_expense_category_id(&conn, &cat_id);
    insert_budget(&conn, "budget-d1", &cat_id, "monthly", 50000, "2026-07-01");
    insert_expense_tx(&conn, "tx-d1", &other_id, 3000, "2026-04-01");
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.spent_cents, 0, "未设预算分类的支出不进汇总");
}

#[test]
fn annual_summary_window_is_current_natural_year() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-e1", &cat_id, "yearly", 100000, "2026-07-01");
    insert_expense_tx(&conn, "tx-e1", &cat_id, 2000, "2025-12-31");
    insert_expense_tx(&conn, "tx-e2", &cat_id, 1500, "2026-01-02");
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.spent_cents, 1500, "只累计 today 所在自然年");
}

#[test]
fn annual_summary_uses_expense_net_and_flags_over_budget() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "budget-f1", &cat_id, "yearly", 1000, "2026-07-01");
    insert_expense_tx(&conn, "tx-f1", &cat_id, 2000, "2026-02-02");
    insert_tx(
        &conn,
        &TxRow {
            id: "tx-f2",
            kind: TransactionKind::Refund,
            amount: 600,
            category_id: cat_id.clone(),
            date: "2026-02-03",
        },
    );
    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.spent_cents, 1400, "2000 − 600 退款");
    assert_eq!(summary.annual_budget_total_cents, 1000);
    assert!(summary.over_budget);
}

#[test]
fn progress_for_past_year_annualizes_monthly_budget_without_mutating_amount_cents() {
    let conn = setup();
    insert_dummy_account(&conn);
    let parent_id = first_expense_category_id(&conn);
    let child_id = first_expense_subcategory_id(&conn, &parent_id);
    let yearly_id = other_top_expense_category_id(&conn, &parent_id);
    insert_budget(&conn, "b-m", &parent_id, "monthly", 1000, "2026-07-01");
    insert_budget(&conn, "b-y", &yearly_id, "yearly", 5000, "2026-07-01");
    insert_expense_tx(&conn, "tx-25-a", &parent_id, 5000, "2025-01-10");
    insert_expense_tx(&conn, "tx-25-b", &child_id, 8000, "2025-11-20");
    insert_expense_tx(&conn, "tx-26-a", &parent_id, 9999, "2026-07-10");
    insert_expense_tx(&conn, "tx-25-y", &yearly_id, 3000, "2025-06-01");
    insert_tx(
        &conn,
        &TxRow {
            id: "tx-25-refund",
            kind: TransactionKind::Refund,
            amount: 1000,
            category_id: yearly_id.clone(),
            date: "2025-06-15",
        },
    );

    let rows = budget_progress_rows_for_year(&conn, today(), Some(2025)).unwrap();
    let monthly_row = rows.iter().find(|r| r.budget.id == "b-m").unwrap();
    assert_eq!(monthly_row.budget.amount_cents, 1000);
    assert_eq!(monthly_row.target_cents, 12000);
    assert_eq!(monthly_row.spent_cents, 13000);
    assert!(monthly_row.over_budget);

    let yearly_row = rows.iter().find(|r| r.budget.id == "b-y").unwrap();
    assert_eq!(yearly_row.budget.amount_cents, 5000);
    assert_eq!(yearly_row.target_cents, 5000);
    assert_eq!(yearly_row.spent_cents, 2000);
    assert!(!yearly_row.over_budget);
}

#[test]
fn progress_for_current_year_keeps_monthly_window_and_target() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "b-m", &cat_id, "monthly", 1000, "2026-07-01");
    insert_expense_tx(&conn, "tx-prev-month", &cat_id, 500, "2026-06-10");
    insert_expense_tx(&conn, "tx-curr-month", &cat_id, 700, "2026-07-10");

    let rows_explicit = budget_progress_rows_for_year(&conn, today(), Some(2026)).unwrap();
    let rows_default = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(rows_explicit[0].target_cents, 1000);
    assert_eq!(rows_explicit[0].spent_cents, 700);
    assert!(!rows_explicit[0].over_budget);
    assert_eq!(rows_default[0].target_cents, 1000);
    assert_eq!(rows_default[0].spent_cents, 700);
}

#[test]
fn progress_rejects_future_and_invalid_year_with_code() {
    let conn = setup();

    let future_err = budget_progress_rows_for_year(&conn, today(), Some(2027)).unwrap_err();
    let future_wire = serde_json::to_value(&future_err).unwrap();
    assert_eq!(future_wire["kind"], "Invalid");
    assert_eq!(future_wire["code"], "budget.year-in-future");
    assert_eq!(future_wire["params"], serde_json::json!(["2027"]));

    for invalid in [0, -1, 10000] {
        let err = budget_progress_rows_for_year(&conn, today(), Some(invalid)).unwrap_err();
        let wire = serde_json::to_value(&err).unwrap();
        assert_eq!(wire["kind"], "Invalid");
        assert_eq!(wire["code"], "budget.year-invalid");
        assert_eq!(wire["params"], serde_json::json!([invalid.to_string()]));
    }
}

#[test]
fn annual_summary_for_past_year_dedups_parent_child_and_handles_empty_year() {
    let conn = setup();
    insert_dummy_account(&conn);
    let parent_id = first_expense_category_id(&conn);
    let child_id = first_expense_subcategory_id(&conn, &parent_id);
    let yearly_id = other_top_expense_category_id(&conn, &parent_id);
    insert_budget(&conn, "b-p", &parent_id, "monthly", 1000, "2026-07-01");
    insert_budget(&conn, "b-c", &child_id, "monthly", 500, "2026-07-01");
    insert_budget(&conn, "b-y", &yearly_id, "yearly", 5000, "2026-07-01");
    insert_expense_tx(&conn, "tx-25-c", &child_id, 18000, "2025-03-04");
    insert_expense_tx(&conn, "tx-26-c", &child_id, 4000, "2026-03-04");

    let summary_2025 = budget_annual_summary_for_year(&conn, today(), Some(2025)).unwrap();
    assert_eq!(summary_2025.annual_budget_total_cents, 17000);
    assert_eq!(summary_2025.spent_cents, 18000);
    assert!(summary_2025.over_budget);

    let rows_2023 = budget_progress_rows_for_year(&conn, today(), Some(2023)).unwrap();
    let monthly_2023 = rows_2023.iter().find(|r| r.budget.id == "b-p").unwrap();
    assert_eq!(monthly_2023.target_cents, 12000);
    assert_eq!(monthly_2023.spent_cents, 0);
    assert!(!monthly_2023.over_budget);

    let summary_2023 = budget_annual_summary_for_year(&conn, today(), Some(2023)).unwrap();
    assert_eq!(summary_2023.annual_budget_total_cents, 17000);
    assert_eq!(summary_2023.spent_cents, 0);
    assert!(!summary_2023.over_budget);

    let future_err = budget_annual_summary_for_year(&conn, today(), Some(2030)).unwrap_err();
    let future_wire = serde_json::to_value(&future_err).unwrap();
    assert_eq!(future_wire["code"], "budget.year-in-future");
    assert_eq!(future_wire["params"], serde_json::json!(["2030"]));
}

#[test]
fn budget_queries_avoid_correlated_subqueries_and_substr_date_filters() {
    let conn = setup();
    insert_dummy_account(&conn);
    let cat_id = first_expense_category_id(&conn);
    insert_budget(&conn, "b-plan-1", &cat_id, "monthly", 1000, "2026-01-01");
    conn.execute_batch("ANALYZE;").unwrap();

    let progress_raw = super::progress::budget_progress_sql();
    assert!(
        !progress_raw.contains("substr("),
        "budget_progress SQL 不应使用 substr 日期过滤: {progress_raw}"
    );
    let progress_sql = format!("EXPLAIN QUERY PLAN {progress_raw}");
    let mut stmt = conn.prepare(&progress_sql).unwrap();
    let progress_plan = stmt
        .query_map(
            rusqlite::params!["2026-07-01", "2026-07-31", "2026-01-01", "2026-12-31", 0i64],
            |r| r.get::<_, String>(3),
        )
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
        .join(" | ");
    assert!(
        !progress_plan.contains("CORRELATED"),
        "budget_progress 不应含逐预算相关子查询: {progress_plan}"
    );

    let annual_raw = super::annual_summary::annual_summary_spent_sql();
    assert!(
        !annual_raw.contains("substr("),
        "budget_annual_summary SQL 不应使用 substr 日期过滤: {annual_raw}"
    );
    let annual_sql = format!("EXPLAIN QUERY PLAN {annual_raw}");
    let mut stmt2 = conn.prepare(&annual_sql).unwrap();
    let annual_plan = stmt2
        .query_map(rusqlite::params!["2026-01-01", "2026-12-31"], |r| {
            r.get::<_, String>(3)
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
        .join(" | ");
    assert!(
        !annual_plan.contains("CORRELATED"),
        "budget_annual_summary 不应含逐行相关 EXISTS: {annual_plan}"
    );
    assert!(
        annual_plan.contains("idx_transactions_category_covering"),
        "budget_annual_summary 应走分类覆盖索引: {annual_plan}"
    );
}

#[test]
fn progress_reports_unallocated_pool_and_tree_metadata() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "tp-p", "餐饮", None);
    insert_expense_category(&conn, "tp-c1", "外卖", Some("tp-p"));
    insert_expense_category(&conn, "tp-c2", "聚餐", Some("tp-p"));
    create_budget(
        &conn,
        &budget_input("tp-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("tp-c1", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-tp-c1", "tp-c1", 800, "2026-07-02");
    insert_expense_tx(&conn, "tx-tp-p", "tp-p", 500, "2026-07-03");
    insert_expense_tx(&conn, "tx-tp-c2", "tp-c2", 400, "2026-07-04");

    let rows = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(rows.len(), 2);

    let parent = rows
        .iter()
        .find(|r| r.budget.category_id == "tp-p")
        .unwrap();
    assert_eq!(parent.parent_id, None);
    assert_eq!(parent.parent_name, None);
    assert_eq!(parent.target_cents, 3000);
    assert_eq!(parent.spent_cents, 1700);
    assert_eq!(parent.over_allocated_cents, 0);
    let pool = parent.unallocated_pool.as_ref().unwrap();
    assert_eq!(pool.target_cents, 2000);
    assert_eq!(pool.spent_cents, 900);
    assert!(!pool.over_budget);

    let child = rows
        .iter()
        .find(|r| r.budget.category_id == "tp-c1")
        .unwrap();
    assert_eq!(child.parent_id.as_deref(), Some("tp-p"));
    assert_eq!(child.parent_name.as_deref(), Some("餐饮"));
    assert_eq!(child.target_cents, 1000);
    assert_eq!(child.spent_cents, 800);
    assert_eq!(child.over_allocated_cents, 0);
    assert_eq!(child.unallocated_pool, None);
}

#[test]
fn progress_reports_over_allocated_and_exact_allocation() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "oa-p", "超额父", None);
    insert_expense_category(&conn, "oa-a", "超额子A", Some("oa-p"));
    insert_expense_category(&conn, "oa-b", "超额子B", Some("oa-p"));
    create_budget(
        &conn,
        &budget_input("oa-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("oa-a", Some(BudgetPeriod::Monthly), 2000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("oa-b", Some(BudgetPeriod::Monthly), 1500),
    )
    .unwrap();

    insert_expense_category(&conn, "ex-p", "满额父", None);
    insert_expense_category(&conn, "ex-a", "满额子A", Some("ex-p"));
    insert_expense_category(&conn, "ex-b", "满额子B", Some("ex-p"));
    create_budget(
        &conn,
        &budget_input("ex-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("ex-a", Some(BudgetPeriod::Monthly), 1500),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("ex-b", Some(BudgetPeriod::Monthly), 1500),
    )
    .unwrap();

    let rows = budget_progress_rows(&conn, today()).unwrap();
    let oa_parent = rows
        .iter()
        .find(|r| r.budget.category_id == "oa-p")
        .unwrap();
    assert_eq!(oa_parent.target_cents, 3000);
    assert_eq!(oa_parent.over_allocated_cents, 500);
    assert_eq!(oa_parent.unallocated_pool, None);

    let ex_parent = rows
        .iter()
        .find(|r| r.budget.category_id == "ex-p")
        .unwrap();
    assert_eq!(ex_parent.target_cents, 3000);
    assert_eq!(ex_parent.over_allocated_cents, 0);
    assert_eq!(ex_parent.unallocated_pool, None);
}

#[test]
fn progress_unallocated_pool_handles_refund_and_over_budget() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "pr-p", "餐饮", None);
    insert_expense_category(&conn, "pr-c1", "外卖", Some("pr-p"));
    insert_expense_category(&conn, "pr-c2", "聚餐", Some("pr-p"));
    create_budget(
        &conn,
        &budget_input("pr-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("pr-c1", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-pr-c1", "pr-c1", 200, "2026-07-02");
    insert_expense_tx(&conn, "tx-pr-p", "pr-p", 2500, "2026-07-03");
    insert_tx(
        &conn,
        &TxRow {
            id: "tx-pr-c2-ref",
            kind: TransactionKind::Refund,
            amount: 300,
            category_id: "pr-c2".into(),
            date: "2026-07-04",
        },
    );

    let rows = budget_progress_rows(&conn, today()).unwrap();
    let parent = rows
        .iter()
        .find(|r| r.budget.category_id == "pr-p")
        .unwrap();
    assert_eq!(parent.spent_cents, 2400);
    assert!(!parent.over_budget);
    let pool = parent.unallocated_pool.as_ref().unwrap();
    assert_eq!(pool.target_cents, 2000);
    assert_eq!(pool.spent_cents, 2200);
    assert!(pool.over_budget);
}

#[test]
fn progress_unbudgeted_parent_exposes_parent_info_without_synthetic_row() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "up2-p", "餐饮汇总", None);
    insert_expense_category(&conn, "up2-a", "早餐", Some("up2-p"));
    create_budget(
        &conn,
        &budget_input("up2-a", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-up2-a", "up2-a", 600, "2026-07-02");
    insert_expense_tx(&conn, "tx-up2-p", "up2-p", 500, "2026-07-03");

    let rows = budget_progress_rows(&conn, today()).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].budget.category_id, "up2-a");
    assert_eq!(rows[0].parent_id.as_deref(), Some("up2-p"));
    assert_eq!(rows[0].parent_name.as_deref(), Some("餐饮汇总"));
    assert_eq!(rows[0].target_cents, 1000);
    assert_eq!(rows[0].spent_cents, 600);
}

#[test]
fn progress_past_year_computes_pool_and_over_allocated_in_annualized_target_units() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "py-p", "餐饮", None);
    insert_expense_category(&conn, "py-c1", "外卖", Some("py-p"));
    insert_expense_category(&conn, "py-c2", "聚餐", Some("py-p"));
    create_budget(
        &conn,
        &budget_input("py-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("py-c1", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-py-c1", "py-c1", 8000, "2025-02-01");
    insert_expense_tx(&conn, "tx-py-p", "py-p", 5000, "2025-03-01");
    insert_expense_tx(&conn, "tx-py-c2", "py-c2", 4000, "2025-04-01");

    insert_expense_category(&conn, "pyo-p", "交通", None);
    insert_expense_category(&conn, "pyo-a", "打车", Some("pyo-p"));
    insert_expense_category(&conn, "pyo-b", "地铁", Some("pyo-p"));
    create_budget(
        &conn,
        &budget_input("pyo-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("pyo-a", Some(BudgetPeriod::Monthly), 2000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("pyo-b", Some(BudgetPeriod::Monthly), 1500),
    )
    .unwrap();

    let rows = budget_progress_rows_for_year(&conn, today(), Some(2025)).unwrap();
    let parent = rows
        .iter()
        .find(|r| r.budget.category_id == "py-p")
        .unwrap();
    assert_eq!(parent.budget.amount_cents, 3000);
    assert_eq!(parent.target_cents, 36000);
    assert_eq!(parent.spent_cents, 17000);
    let pool = parent.unallocated_pool.as_ref().unwrap();
    assert_eq!(pool.target_cents, 24000);
    assert_eq!(pool.spent_cents, 9000);
    assert!(!pool.over_budget);

    let ov_parent = rows
        .iter()
        .find(|r| r.budget.category_id == "pyo-p")
        .unwrap();
    assert_eq!(ov_parent.budget.amount_cents, 3000);
    assert_eq!(ov_parent.target_cents, 36000);
    assert_eq!(ov_parent.over_allocated_cents, 6000);
    assert_eq!(ov_parent.unallocated_pool, None);
}

#[test]
fn progress_isolates_deleted_parent_and_keeps_deleted_child_history_under_active_parent() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "iso-dp", "已删父", None);
    insert_expense_category(&conn, "iso-dc", "留存子", Some("iso-dp"));
    insert_budget(&conn, "b-iso-dp", "iso-dp", "monthly", 3000, "2026-07-01");
    insert_budget(&conn, "b-iso-dc", "iso-dc", "monthly", 1000, "2026-07-01");
    conn.execute("UPDATE categories SET is_deleted=1 WHERE id='iso-dp'", [])
        .unwrap();
    insert_expense_tx(&conn, "tx-iso-dp", "iso-dp", 200, "2026-07-02");
    insert_expense_tx(&conn, "tx-iso-dc", "iso-dc", 300, "2026-07-03");

    insert_expense_category(&conn, "his-p", "活跃父", None);
    insert_expense_category(&conn, "his-b", "预算子", Some("his-p"));
    insert_expense_category(&conn, "his-del", "已删未设子", Some("his-p"));
    create_budget(
        &conn,
        &budget_input("his-p", Some(BudgetPeriod::Monthly), 3000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("his-b", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    insert_expense_tx(&conn, "tx-his-b", "his-b", 400, "2026-07-02");
    insert_expense_tx(&conn, "tx-his-del", "his-del", 500, "2026-07-03");
    conn.execute("UPDATE categories SET is_deleted=1 WHERE id='his-del'", [])
        .unwrap();

    let rows = budget_progress_rows(&conn, today()).unwrap();
    let dp = rows
        .iter()
        .find(|r| r.budget.category_id == "iso-dp")
        .unwrap();
    assert_eq!(dp.parent_id, None);
    assert_eq!(dp.spent_cents, 200);
    assert_eq!(dp.over_allocated_cents, 0);
    assert_eq!(dp.unallocated_pool, None);

    let dc = rows
        .iter()
        .find(|r| r.budget.category_id == "iso-dc")
        .unwrap();
    assert_eq!(dc.parent_id, None);
    assert_eq!(dc.parent_name, None);
    assert_eq!(dc.spent_cents, 300);

    let his_p = rows
        .iter()
        .find(|r| r.budget.category_id == "his-p")
        .unwrap();
    assert_eq!(his_p.spent_cents, 900);
    let pool = his_p.unallocated_pool.as_ref().unwrap();
    assert_eq!(pool.target_cents, 2000);
    assert_eq!(pool.spent_cents, 500);
}

#[test]
fn progress_excludes_deleted_child_with_orphan_budget_from_parent_pool_and_keeps_unbudgeted() {
    let conn = setup();
    insert_dummy_account(&conn);
    insert_expense_category(&conn, "orp-p", "活跃父", None);
    insert_expense_category(&conn, "orp-act", "活跃子有预算", Some("orp-p"));
    insert_expense_category(&conn, "orp-del-b", "已删子有孤立预算", Some("orp-p"));
    insert_expense_category(&conn, "orp-del-u", "已删子无预算", Some("orp-p"));

    create_budget(
        &conn,
        &budget_input("orp-p", Some(BudgetPeriod::Monthly), 5000),
    )
    .unwrap();
    create_budget(
        &conn,
        &budget_input("orp-act", Some(BudgetPeriod::Monthly), 1000),
    )
    .unwrap();
    insert_budget(
        &conn,
        "b-orp-del-b",
        "orp-del-b",
        "monthly",
        2000,
        "2026-07-01",
    );
    conn.execute(
        "UPDATE categories SET is_deleted=1 WHERE id IN ('orp-del-b', 'orp-del-u')",
        [],
    )
    .unwrap();

    insert_expense_tx(&conn, "tx-orp-p", "orp-p", 200, "2026-07-01");
    insert_expense_tx(&conn, "tx-orp-act", "orp-act", 300, "2026-07-02");
    insert_expense_tx(&conn, "tx-orp-del-b", "orp-del-b", 600, "2026-07-03");
    insert_expense_tx(&conn, "tx-orp-del-u", "orp-del-u", 400, "2026-07-04");

    let rows = budget_progress_rows(&conn, today()).unwrap();
    let parent = rows
        .iter()
        .find(|r| r.budget.category_id == "orp-p")
        .unwrap();
    assert_eq!(parent.spent_cents, 900);
    let pool = parent.unallocated_pool.as_ref().unwrap();
    assert_eq!(pool.target_cents, 4000);
    assert_eq!(pool.spent_cents, 600);

    let active_child = rows
        .iter()
        .find(|r| r.budget.category_id == "orp-act")
        .unwrap();
    assert_eq!(active_child.parent_id.as_deref(), Some("orp-p"));
    assert_eq!(active_child.spent_cents, 300);

    let orphan = rows
        .iter()
        .find(|r| r.budget.category_id == "orp-del-b")
        .unwrap();
    assert_eq!(orphan.parent_id, None);
    assert_eq!(orphan.parent_name, None);
    assert_eq!(orphan.spent_cents, 600);

    let summary = budget_annual_summary(&conn, today()).unwrap();
    assert_eq!(summary.spent_cents, parent.spent_cents + orphan.spent_cents);
    assert_eq!(summary.spent_cents, 1500);
    assert_eq!(summary.annual_budget_total_cents, 5000 * 12 + 2000 * 12);
}
