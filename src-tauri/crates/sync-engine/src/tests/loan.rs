use super::super::{DomainCommand, OpOutcome, parked_ops, read_ops};
use super::common::{seed_device, wire_in, wire_out};
use ledger_integration_test_support as test_support;
use ledger_loan::{
    CreateLoanInput, CreateLoanMode, DisbursementTarget, LoanCommand, PayOccurrenceInput,
    PrepaymentStrategy, RepaymentMethod, apply_rate_change, cancel_paid_occurrence, create_loan,
    execute_prepayment, list_occurrences, pay_occurrence, settle_loan,
};
use ledger_sync_protocol::command::ReplayEffect;
use rusqlite::{Connection, params};

fn seed_category(conn: &Connection) {
    conn.execute(
        "INSERT INTO categories (id,name,kind,icon,created_at,updated_at,version,device_id,is_deleted) \
         VALUES ('cat-interest','cat-interest','expense',NULL,'2024-06-15T12:00:00Z','2024-06-15T12:00:00Z',1,'seed',0)",
        [],
    )
    .unwrap();
}

fn make_funding(conn: &Connection) -> String {
    ledger_accounts::create_account(
        conn,
        ledger_accounts::AccountInput {
            name: "工资卡".into(),
            kind: ledger_accounts::AccountType::Bank,
            currency_code: "CNY".into(),
            initial_balance_cents: Some(5_000_000),
            credit_limit_cents: None,
            statement_day: None,
            due_day: None,
        },
    )
    .unwrap()
}

fn loan_input(funding: &str) -> CreateLoanInput {
    CreateLoanInput {
        name: "住房贷款".into(),
        repayment_method: RepaymentMethod::EqualPayment,
        annual_rate_bps: 1200,
        total_periods: 12,
        repayment_day: 31,
        first_repayment_date: "2025-01-31".into(),
        interest_category_id: "cat-interest".into(),
        default_payment_account_id: funding.into(),
        mode: CreateLoanMode::NewDebtNewLoan {
            debt_account_name: "住房贷款债务".into(),
            currency_code: "CNY".into(),
            principal_cents: 1_000_000,
            disbursement: DisbursementTarget::FundingAccount {
                account_id: funding.into(),
                date: "2025-01-01".into(),
            },
        },
    }
}

type OccRow = (i64, String, i64, i64, i64);

type PrepayRow = (String, i64, i64);

#[derive(Debug, PartialEq)]
struct LoanSnapshot {
    status: String,
    debt_balance: i64,
    funding_balance: i64,
    occurrences: Vec<OccRow>,
    rate_events: i64,
    prepayments: Vec<PrepayRow>,
}

fn snapshot(conn: &Connection, loan_id: &str, debt_id: &str, funding: &str) -> LoanSnapshot {
    let status: String = conn
        .query_row("SELECT status FROM loans WHERE id=?1", [loan_id], |r| {
            r.get(0)
        })
        .unwrap();
    let debt_balance = ledger_accounts::balance::cached_balance(conn, debt_id).unwrap();
    let funding_balance = ledger_accounts::balance::cached_balance(conn, funding).unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT period_number,status,planned_payment_cents,planned_principal_cents,planned_interest_cents \
             FROM loan_occurrences WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number",
        )
        .unwrap();
    let occs: Vec<OccRow> = stmt
        .query_map([loan_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    drop(stmt);
    let rate_events: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM loan_rate_changes WHERE loan_id=?1 AND is_deleted=0",
            [loan_id],
            |r| r.get(0),
        )
        .unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT kind,principal_cents,is_deleted FROM loan_prepayments WHERE loan_id=?1 ORDER BY created_at,id",
        )
        .unwrap();
    let prepayments: Vec<PrepayRow> = stmt
        .query_map([loan_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    LoanSnapshot {
        status,
        debt_balance,
        funding_balance,
        occurrences: occs,
        rate_events,
        prepayments,
    }
}

fn setup_synced_loan() -> (Connection, Connection, String, String, String) {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");
    seed_category(&conn_a);
    seed_category(&conn_b);
    let funding = make_funding(&conn_a);
    let created = create_loan(&conn_a, loan_input(&funding), &mut || {}).unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));
    (
        conn_a,
        conn_b,
        created.loan_id,
        created.debt_account_id,
        funding,
    )
}

#[test]
fn loan_lifecycle_ops_replay_and_converge() {
    let (conn_a, conn_b, loan_id, debt_id, funding) = setup_synced_loan();
    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding),
        snapshot(&conn_b, &loan_id, &debt_id, &funding),
        "建档重放后双端一致"
    );

    let occs = list_occurrences(&conn_a, &loan_id).unwrap();
    pay_occurrence(
        &conn_a,
        &occs[0].id,
        PayOccurrenceInput {
            actual_payment_cents: None,
            actual_interest_cents: None,
            date: None,
        },
        &mut || {},
    )
    .unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));
    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding),
        snapshot(&conn_b, &loan_id, &debt_id, &funding),
        "还款一期后双端一致"
    );

    apply_rate_change(&conn_a, &loan_id, "2025-03-31", 1800, None, &mut || {}).unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));
    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding),
        snapshot(&conn_b, &loan_id, &debt_id, &funding),
        "调息事件重算后双端一致"
    );

    execute_prepayment(
        &conn_a,
        &loan_id,
        ledger_loan::PrepayInput {
            prepayment_date: "2025-02-15".into(),
            principal_cents: 100_000,
            strategy: PrepaymentStrategy::ReducePayment,
            accrued_interest_cents: 0,
            fee_cents: 0,
            fee_category_id: None,
            payment_account_id: None,
        },
        &mut || {},
    )
    .unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));
    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding),
        snapshot(&conn_b, &loan_id, &debt_id, &funding),
        "部分提前还款后双端一致"
    );

    settle_loan(
        &conn_a,
        &loan_id,
        "2025-02-20",
        0,
        0,
        None,
        None,
        &mut || {},
    )
    .unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));
    let snap_a = snapshot(&conn_a, &loan_id, &debt_id, &funding);
    let snap_b = snapshot(&conn_b, &loan_id, &debt_id, &funding);
    assert_eq!(snap_a, snap_b, "全部结清后双端一致");
    assert_eq!(snap_b.status, "paid_off");
    assert_eq!(snap_b.debt_balance, 0, "债务余额精确归零");

    let local_on_b: i64 = read_ops(&conn_b)
        .unwrap()
        .iter()
        .filter(|op| op.device_id == "dev-b")
        .count() as i64;
    assert_eq!(local_on_b, 0, "重放端零新产出本地 op");

    let loan_ops: Vec<_> = read_ops(&conn_a)
        .unwrap()
        .into_iter()
        .filter(|op| op.command.subject().0 == "loan")
        .collect();
    assert!(!loan_ops.is_empty(), "贷款语义命令必须在册");
    assert!(
        loan_ops
            .iter()
            .all(|op| op.command.subject().1.as_deref() == Some(loan_id.as_str())),
        "全部贷款命令 subject 恒为贷款编号"
    );
}

#[test]
fn loan_command_subject_is_always_loan_id() {
    let cmd = DomainCommand::Loan(LoanCommand::Delete {
        loan_id: "loan-42".into(),
    });
    let (entity, subject) = cmd.subject();
    assert_eq!(entity, "loan");
    assert_eq!(subject.as_deref(), Some("loan-42"));
}

#[test]
fn dual_offline_auto_execute_same_occurrence_charges_once() {
    let (conn_a, conn_b, loan_id, debt_id, funding) = setup_synced_loan();
    let due = chrono::NaiveDate::parse_from_str("2025-01-31", "%Y-%m-%d").unwrap();
    let sum_a = ledger_loan::auto_run::run_catch_up(&conn_a, true, due);
    let sum_b = ledger_loan::auto_run::run_catch_up(&conn_b, true, due);
    assert_eq!(sum_a.executed, 1);
    assert_eq!(sum_b.executed, 1);

    wire_in(&conn_b, &wire_out(&conn_a));
    wire_in(&conn_a, &wire_out(&conn_b));

    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding),
        snapshot(&conn_b, &loan_id, &debt_id, &funding),
        "双端离线自动落账同一期后双端一致"
    );
    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding).debt_balance,
        -921_151,
        "仅一期本金被偿还，无双扣"
    );
    let payment_leg = ledger_loan::payment_leg_id(&loan_id, 1);
    for conn in [&conn_a, &conn_b] {
        let legs: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM transactions WHERE id=?1 AND is_deleted=0",
                params![payment_leg],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(legs, 1, "确定性月供腿仅一套");
    }
}

#[test]
fn missing_account_op_parks_then_delivers() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");
    seed_category(&conn_a);
    seed_category(&conn_b);
    let funding = make_funding(&conn_a);
    let created = create_loan(&conn_a, loan_input(&funding), &mut || {}).unwrap();

    let all_wire = wire_out(&conn_a);
    let without_accounts: Vec<String> = all_wire
        .iter()
        .filter(|raw| {
            let v: serde_json::Value = serde_json::from_str(raw).unwrap();
            v["command"]["entity"].as_str() != Some("account")
        })
        .cloned()
        .collect();
    let reports = wire_in(&conn_b, &without_accounts);
    assert!(
        reports.iter().any(
            |r| matches!(&r.outcome, OpOutcome::Parked { code, .. } if code == "account.not-found")
        ),
        "缺失账户依赖应入 ParkedOp: {reports:?}"
    );
    assert_eq!(parked_ops(&conn_b).unwrap().len(), 1);

    wire_in(&conn_b, &all_wire);
    assert!(
        parked_ops(&conn_b).unwrap().is_empty(),
        "账户 op 到达后重投递应出队"
    );
    let status: String = conn_b
        .query_row(
            "SELECT status FROM loans WHERE id=?1",
            [&created.loan_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(status, "active", "建档命令重投递成功");
    assert_eq!(
        ledger_accounts::balance::cached_balance(&conn_b, &created.debt_account_id).unwrap(),
        -1_000_000,
        "债务账户与放款腿在重放端落地"
    );
}

#[test]
fn repair_ops_replay_and_converge() {
    let (conn_a, conn_b, loan_id, debt_id, funding) = setup_synced_loan();
    let occs = list_occurrences(&conn_a, &loan_id).unwrap();
    pay_occurrence(
        &conn_a,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut || {},
    )
    .unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));

    let payment_leg = ledger_loan::payment_leg_id(&loan_id, 1);
    conn_a
        .execute(
            "UPDATE transactions SET is_deleted=1, version=version+1 WHERE id=?1",
            params![payment_leg],
        )
        .unwrap();
    ledger_accounts::balance::refresh_account_balances(
        &conn_a,
        &[funding.as_str(), debt_id.as_str()],
    )
    .unwrap();
    let repaired = ledger_loan::repair_missing_leg(
        &conn_a,
        &occs[0].id,
        ledger_loan::ReconcileLeg::Payment,
        &mut || {},
    )
    .unwrap();
    assert!(repaired.resurrected, "软删腿应被复活修复");
    wire_in(&conn_b, &wire_out(&conn_a));
    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding),
        snapshot(&conn_b, &loan_id, &debt_id, &funding),
        "补齐缺腿修复后双端一致"
    );
    let alive_on_b: i64 = conn_b
        .query_row(
            "SELECT is_deleted FROM transactions WHERE id=?1",
            params![payment_leg],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(alive_on_b, 0, "重放端月供腿同步复活");

    conn_a
        .execute(
            "UPDATE transactions SET amount_cents=amount_cents+500, version=version+1 WHERE id=?1",
            params![payment_leg],
        )
        .unwrap();
    ledger_accounts::balance::refresh_account_balances(
        &conn_a,
        &[funding.as_str(), debt_id.as_str()],
    )
    .unwrap();
    ledger_loan::repair_amount_drift(
        &conn_a,
        &occs[0].id,
        ledger_loan::RepairDriftMode::RestorePlanned,
        &mut || {},
    )
    .unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));
    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding),
        snapshot(&conn_b, &loan_id, &debt_id, &funding),
        "金额偏离修复后双端一致"
    );
    for conn in [&conn_a, &conn_b] {
        let pointed_tx: String = conn
            .query_row(
                "SELECT payment_tx_id FROM loan_occurrences WHERE loan_id=?1 AND period_number=1",
                params![loan_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_ne!(pointed_tx, payment_leg, "期次指针应已换到修复新腿");
        let amount: i64 = conn
            .query_row(
                "SELECT amount_cents FROM transactions WHERE id=?1 AND is_deleted=0",
                params![pointed_tx],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(amount, occs[0].planned_payment_cents, "修复腿金额回计划值");
    }
    let local_on_b: i64 = read_ops(&conn_b)
        .unwrap()
        .iter()
        .filter(|op| op.device_id == "dev-b")
        .count() as i64;
    assert_eq!(local_on_b, 0, "修复重放端零新产出本地 op");
}

#[test]
fn cancel_delivered_before_pay_never_resurrects() {
    let (conn_a, conn_b, loan_id, debt_id, funding) = setup_synced_loan();
    let occs = list_occurrences(&conn_a, &loan_id).unwrap();
    pay_occurrence(
        &conn_a,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut || {},
    )
    .unwrap();
    cancel_paid_occurrence(&conn_a, &occs[0].id, &mut || {}).unwrap();
    let find_wire = |pred: fn(&LoanCommand) -> bool| {
        read_ops(&conn_a)
            .unwrap()
            .into_iter()
            .find(|op| match &op.command {
                DomainCommand::Loan(cmd) => pred(cmd),
                _ => false,
            })
            .map(|op| serde_json::to_string(&op).unwrap())
            .expect("语义命令必须在册")
    };
    let pay_wire = find_wire(|cmd| matches!(cmd, LoanCommand::PayOccurrence { .. }));
    let cancel_wire = find_wire(|cmd| matches!(cmd, LoanCommand::CancelPaidOccurrence { .. }));
    wire_in(&conn_b, &[cancel_wire]);
    let reports = wire_in(&conn_b, &[pay_wire]);
    assert!(
        reports.iter().all(|r| r.outcome != OpOutcome::Applied),
        "迟到还款不得被应用: {reports:?}"
    );
    assert_eq!(
        snapshot(&conn_a, &loan_id, &debt_id, &funding),
        snapshot(&conn_b, &loan_id, &debt_id, &funding),
        "逆序投递后双端一致"
    );
    let payment_leg = ledger_loan::payment_leg_id(&loan_id, 1);
    let legs_on_b: i64 = conn_b
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE id=?1 AND is_deleted=0",
            params![payment_leg],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(legs_on_b, 0, "已撤销腿不得复活");
    let occ_status: String = conn_b
        .query_row(
            "SELECT status FROM loan_occurrences WHERE loan_id=?1 AND period_number=1",
            params![loan_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(occ_status, "pending", "期次保持待还");
}

#[test]
fn revoked_legs_are_never_resurrected_by_replay() {
    let (conn_a, conn_b, loan_id, _debt_id, _funding) = setup_synced_loan();
    let occs = list_occurrences(&conn_a, &loan_id).unwrap();
    pay_occurrence(
        &conn_a,
        &occs[0].id,
        PayOccurrenceInput::default(),
        &mut || {},
    )
    .unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));

    cancel_paid_occurrence(&conn_a, &occs[0].id, &mut || {}).unwrap();
    wire_in(&conn_b, &wire_out(&conn_a));

    let payment_leg = ledger_loan::payment_leg_id(&loan_id, 1);
    let deleted_on_b: i64 = conn_b
        .query_row(
            "SELECT is_deleted FROM transactions WHERE id=?1",
            params![payment_leg],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(deleted_on_b, 1, "撤销后月供腿在重放端已软删");

    let pay_cmd = read_ops(&conn_a)
        .unwrap()
        .into_iter()
        .find_map(|op| match op.command {
            DomainCommand::Loan(cmd @ LoanCommand::PayOccurrence { .. }) => Some(cmd),
            _ => None,
        })
        .expect("还款语义命令必须在册");
    let effect = ledger_loan::replay_command(&conn_b, &pay_cmd).unwrap();
    assert_eq!(effect, ReplayEffect::IdempotentHit);
    let deleted_after: i64 = conn_b
        .query_row(
            "SELECT is_deleted FROM transactions WHERE id=?1",
            params![payment_leg],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(deleted_after, 1, "已撤销腿的确定性编号被占位，绝不复活");
    let occ_status: String = conn_b
        .query_row(
            "SELECT status FROM loan_occurrences WHERE loan_id=?1 AND period_number=1",
            params![loan_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(occ_status, "pending", "期次保持已撤销后的待还状态");
}

#[test]
fn replay_leg_currency_and_category_guards_park() {
    let (_conn_a, conn_b, loan_id, _debt_id, funding) = setup_synced_loan();
    let make_leg = |id: &str, currency: &str, category: Option<&str>| ledger_loan::LegCommandRow {
        id: id.to_string(),
        row: ledger_transaction::NormalizedTransaction {
            kind: ledger_transaction::amount::TransactionKind::Expense,
            amount_cents: 100,
            currency_code: currency.to_string(),
            amount_native_cents: 100,
            fx_rate_used: None,
            fx_rate_source: None,
            account_id: Some(funding.clone()),
            to_account_id: None,
            funding_account_id: None,
            funding: Vec::new(),
            purchases: Vec::new(),
            category_id: category.map(str::to_string),
            merchant_id: None,
            policy_id: None,
            loan_id: Some(loan_id.clone()),
            refund_of_transaction_id: None,
            note: None,
            source_order_no: None,
            date: "2025-02-01".to_string(),
        },
    };
    let currency_cmd = LoanCommand::PayOccurrence {
        loan_id: loan_id.clone(),
        occurrence_id: "occ-x".to_string(),
        legs: vec![make_leg("replay-leg-currency", "USD", Some("cat-interest"))],
        payment_cents: 100,
        interest_cents: 100,
        principal_cents: 0,
        date: "2025-02-01".to_string(),
        occurrences: Vec::new(),
        loan_status: "active".to_string(),
    };
    let err = ledger_loan::replay_command(&conn_b, &currency_cmd).expect_err("币种不一致必须报错");
    assert_eq!(err.code(), Some("transaction.currency-mismatch"));
    let mut category_cmd = currency_cmd.clone();
    if let LoanCommand::PayOccurrence { legs, .. } = &mut category_cmd {
        *legs = vec![make_leg("replay-leg-category", "CNY", Some("missing-cat"))];
    }
    let err = ledger_loan::replay_command(&conn_b, &category_cmd).expect_err("分类不存在必须报错");
    assert_eq!(err.code(), Some("category.not-found"));
    for tx_id in ["replay-leg-currency", "replay-leg-category"] {
        let count: i64 = conn_b
            .query_row(
                "SELECT COUNT(*) FROM transactions WHERE id=?1",
                params![tx_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 0, "被守卫拒绝的腿不得落库");
    }
}
