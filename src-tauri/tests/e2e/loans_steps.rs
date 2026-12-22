use cucumber::{given, then, when};

use ledger_loan::{
    CreateLoanInput, CreateLoanMode, DisbursementTarget, PayOccurrenceInput, PrepayInput,
    PrepaymentStrategy, RepaymentMethod, apply_rate_change, create_loan, execute_prepayment,
    get_loan, list_loans, list_occurrences, pay_occurrence, repair_missing_leg, settle_loan,
};
use ledger_transaction::delete_transaction_internal;

use crate::world::LedgerWorld;

fn loan_id(world: &LedgerWorld) -> String {
    world
        .asset
        .loan_last_id
        .clone()
        .unwrap_or_else(|| panic!("尚未创建贷款"))
}

fn bank_id(world: &LedgerWorld) -> String {
    world
        .asset
        .loan_bank_account_id
        .clone()
        .unwrap_or_else(|| panic!("尚未创建扣款账户"))
}

fn interest_category_id(world: &LedgerWorld) -> String {
    world
        .asset
        .loan_interest_category_id
        .clone()
        .unwrap_or_else(|| panic!("尚未查找利息分类"))
}

fn debt_balance(world: &LedgerWorld) -> i64 {
    let conn = world_conn!(world);
    let loan = get_loan(&conn, &loan_id(world)).expect("读取贷款失败");
    ledger_accounts::balance::compute_balance(&conn, &loan.debt_account_id).expect("计算余额失败")
}

fn parse_method(raw: &str) -> RepaymentMethod {
    RepaymentMethod::parse(raw).unwrap_or_else(|e| panic!("非法还款方式 {raw}: {e}"))
}

fn parse_strategy(raw: &str) -> PrepaymentStrategy {
    PrepaymentStrategy::parse(raw).unwrap_or_else(|e| panic!("非法预付策略 {raw}: {e}"))
}

#[given(expr = "贷款前置 扣款账户 {string} 利息分类 {string}")]
fn loan_prerequisites(world: &mut LedgerWorld, account_name: String, category_name: String) {
    let bank = ledger_accounts::create_account(
        &world_conn!(world),
        ledger_accounts::AccountInput {
            name: account_name,
            kind: ledger_accounts::AccountType::Bank,
            currency_code: "CNY".into(),
            initial_balance_cents: Some(0),
            credit_limit_cents: None,
            statement_day: None,
            due_day: None,
        },
    )
    .expect("创建扣款账户失败");
    let category_id: String = {
        let conn = world_conn!(world);
        conn.query_row(
            "SELECT id FROM categories WHERE name=?1 AND is_deleted=0",
            [&category_name],
            |r| r.get(0),
        )
        .expect("查找利息分类失败")
    };
    world.asset.loan_bank_account_id = Some(bank);
    world.asset.loan_interest_category_id = Some(category_id);
}

#[when(
    expr = "创建新贷款 名称 {string} 本金 {int} 利率bps {int} 期数 {int} 方式 {string} 首期日期 {string}"
)]
fn create_new_loan(
    world: &mut LedgerWorld,
    name: String,
    principal: i64,
    rate_bps: i64,
    periods: i64,
    method: String,
    first_date: String,
) {
    let input = CreateLoanInput {
        name,
        repayment_method: parse_method(&method),
        annual_rate_bps: rate_bps,
        total_periods: periods,
        repayment_day: 20,
        first_repayment_date: first_date,
        interest_category_id: interest_category_id(world),
        default_payment_account_id: bank_id(world),
        mode: CreateLoanMode::NewDebtNewLoan {
            debt_account_name: "住房贷款债务".into(),
            currency_code: "CNY".into(),
            principal_cents: principal,
            disbursement: DisbursementTarget::FundingAccount {
                account_id: bank_id(world),
                date: "2026-12-01".into(),
            },
        },
    };
    let result = create_loan(&world_conn!(world), input, &mut || {}).expect("创建新贷款失败");
    world.asset.loan_last_id = Some(result.loan_id.clone());
    let first = list_occurrences(&world_conn!(world), &result.loan_id)
        .expect("读取期次失败")
        .into_iter()
        .next()
        .expect("应有首期计划");
    world.asset.loan_first_planned_payment_cents = Some(first.planned_payment_cents);
}

#[when(
    expr = "创建存量贷款 名称 {string} 剩余本金 {int} 利率bps {int} 期数 {int} 方式 {string} 首期日期 {string}"
)]
fn create_mid_stream_loan(
    world: &mut LedgerWorld,
    name: String,
    remaining: i64,
    rate_bps: i64,
    periods: i64,
    method: String,
    first_date: String,
) {
    let input = CreateLoanInput {
        name,
        repayment_method: parse_method(&method),
        annual_rate_bps: rate_bps,
        total_periods: periods,
        repayment_day: 20,
        first_repayment_date: first_date,
        interest_category_id: interest_category_id(world),
        default_payment_account_id: bank_id(world),
        mode: CreateLoanMode::NewDebtMidStream {
            debt_account_name: "存量贷款债务".into(),
            currency_code: "CNY".into(),
            remaining_principal_cents: remaining,
        },
    };
    let result = create_loan(&world_conn!(world), input, &mut || {}).expect("创建存量贷款失败");
    world.asset.loan_last_id = Some(result.loan_id);
}

#[when(expr = "确认还款第一期")]
fn pay_first_occurrence(world: &mut LedgerWorld) {
    let conn = world_conn!(world);
    let occ = list_occurrences(&conn, &loan_id(world))
        .expect("读取期次失败")
        .into_iter()
        .find(|o| o.status.as_str() == "pending")
        .expect("没有待还期次");
    pay_occurrence(
        &conn,
        &occ.id,
        PayOccurrenceInput {
            actual_payment_cents: None,
            actual_interest_cents: None,
            date: None,
        },
        &mut || {},
    )
    .expect("确认还款失败");
}

#[when(expr = "利率变更 生效日期 {string} 新利率bps {int}")]
fn rate_change(world: &mut LedgerWorld, effective: String, bps: i64) {
    apply_rate_change(
        &world_conn!(world),
        &loan_id(world),
        &effective,
        bps,
        None,
        &mut || {},
    )
    .expect("利率变更失败");
}

#[when(expr = "部分提前还款 本金 {int} 策略 {string} 日期 {string}")]
fn partial_prepay(world: &mut LedgerWorld, principal: i64, strategy: String, date: String) {
    let result = execute_prepayment(
        &world_conn!(world),
        &loan_id(world),
        PrepayInput {
            prepayment_date: date,
            principal_cents: principal,
            strategy: parse_strategy(&strategy),
            accrued_interest_cents: 0,
            fee_cents: 0,
            fee_category_id: None,
            payment_account_id: None,
        },
        &mut || {},
    )
    .expect("提前还款失败");
    world.asset.loan_last_prepay_remaining_periods = Some(result.remaining_periods);
}

#[when(expr = "全部提前结清 日期 {string}")]
fn settle(world: &mut LedgerWorld, date: String) {
    settle_loan(
        &world_conn!(world),
        &loan_id(world),
        &date,
        0,
        0,
        None,
        None,
        &mut || {},
    )
    .expect("全部结清失败");
}

#[when(expr = "在交易页删除第一期利息腿")]
fn delete_interest_leg(world: &mut LedgerWorld) {
    let conn = world_conn!(world);
    let occ = list_occurrences(&conn, &loan_id(world))
        .expect("读取期次失败")
        .into_iter()
        .find(|o| o.status.as_str() == "paid")
        .expect("没有已还期次");
    let interest_tx = occ.interest_tx_id.expect("已还期次应有利息腿");
    delete_transaction_internal(&conn, &interest_tx).expect("删除利息腿失败");
}

#[when(expr = "修复第一期利息腿")]
fn repair_interest_leg(world: &mut LedgerWorld) {
    let conn = world_conn!(world);
    let occ = list_occurrences(&conn, &loan_id(world))
        .expect("读取期次失败")
        .into_iter()
        .find(|o| o.status.as_str() == "paid")
        .expect("没有已还期次");
    repair_missing_leg(
        &conn,
        &occ.id,
        ledger_loan::ReconcileLeg::Interest,
        &mut || {},
    )
    .expect("修复失败");
}

#[then(expr = "贷款列表应包含 {int} 笔 状态 {string}")]
fn assert_list(world: &mut LedgerWorld, count: usize, status: String) {
    let loans = list_loans(&world_conn!(world)).expect("读取贷款列表失败");
    assert_eq!(loans.len(), count, "贷款数量不符");
    if count > 0 {
        assert_eq!(loans[0].status.as_str(), status, "贷款状态不符");
    }
}

#[then(expr = "债务账户余额应为 {int}")]
fn assert_debt_balance(world: &mut LedgerWorld, expected: i64) {
    assert_eq!(debt_balance(world), expected, "债务账户余额不符");
}

#[then(expr = "扣款账户余额应为 {int}")]
fn assert_bank_balance(world: &mut LedgerWorld, expected: i64) {
    let balance = ledger_accounts::balance::compute_balance(&world_conn!(world), &bank_id(world))
        .expect("计算扣款账户余额失败");
    assert_eq!(balance, expected, "扣款账户余额不符");
}

#[then(expr = "转入债务账户的月供流水应为 {int} 笔")]
fn assert_payment_transfers(world: &mut LedgerWorld, expected: i64) {
    let conn = world_conn!(world);
    let loan = get_loan(&conn, &loan_id(world)).expect("读取贷款失败");
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE is_deleted=0 AND kind='transfer' \
             AND account_id=?1 AND to_account_id=?2 AND loan_id=?3",
            rusqlite::params![bank_id(world), loan.debt_account_id, loan.id],
            |r| r.get(0),
        )
        .expect("统计月供流水失败");
    assert_eq!(count, expected, "月供转账流水笔数不符");
}

#[then(expr = "利息支出流水应存在")]
fn assert_interest_expense(world: &mut LedgerWorld) {
    let conn = world_conn!(world);
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE is_deleted=0 AND kind='expense' \
             AND category_id=?1 AND loan_id=?2",
            rusqlite::params![interest_category_id(world), loan_id(world)],
            |r| r.get(0),
        )
        .expect("统计利息流水失败");
    assert!(count >= 1, "应存在利息支出流水");
}

#[then(expr = "第一期应为已还状态")]
fn assert_first_paid(world: &mut LedgerWorld) {
    let occs = list_occurrences(&world_conn!(world), &loan_id(world)).expect("读取期次失败");
    assert_eq!(occs[0].status.as_str(), "paid", "第一期应已还");
}

#[then(expr = "待还期次数应等于提前还款后的剩余期数")]
fn assert_pending_equals_prepay_remaining(world: &mut LedgerWorld) {
    let expected = world
        .asset
        .loan_last_prepay_remaining_periods
        .expect("缺少提前还款结果");
    let pending = list_occurrences(&world_conn!(world), &loan_id(world))
        .expect("读取期次失败")
        .into_iter()
        .filter(|o| o.status.as_str() == "pending")
        .count() as i64;
    assert_eq!(pending, expected, "待还期次数与预付结果不符");
}

#[then(expr = "下一期计划月供应小于首期计划月供")]
fn assert_next_payment_below_first(world: &mut LedgerWorld) {
    let threshold = world
        .asset
        .loan_first_planned_payment_cents
        .expect("缺少首期计划月供");
    let next = list_occurrences(&world_conn!(world), &loan_id(world))
        .expect("读取期次失败")
        .into_iter()
        .find(|o| o.status.as_str() == "pending")
        .expect("没有待还期次");
    assert!(
        next.planned_payment_cents < threshold,
        "下一期计划月供 {} 应小于首期 {}",
        next.planned_payment_cents,
        threshold
    );
}

#[then(expr = "下一期计划利息应为 {int}")]
fn assert_next_interest(world: &mut LedgerWorld, expected: i64) {
    let next = list_occurrences(&world_conn!(world), &loan_id(world))
        .expect("读取期次失败")
        .into_iter()
        .find(|o| o.status.as_str() == "pending")
        .expect("没有待还期次");
    assert_eq!(next.planned_interest_cents, expected, "下一期计划利息不符");
}

#[then(expr = "待还期次数应为 {int}")]
fn assert_pending_count(world: &mut LedgerWorld, expected: i64) {
    let pending = list_occurrences(&world_conn!(world), &loan_id(world))
        .expect("读取期次失败")
        .into_iter()
        .filter(|o| o.status.as_str() == "pending")
        .count() as i64;
    assert_eq!(pending, expected, "待还期次数不符");
}

#[then(expr = "对账异常期次数应为 {int}")]
fn assert_anomalies(world: &mut LedgerWorld, expected: usize) {
    let conn = world_conn!(world);
    let rec = ledger_loan::detect_reconciliation(&conn, &loan_id(world)).expect("对账探测失败");
    assert_eq!(
        rec.anomalous_occurrences.len(),
        expected,
        "对账异常期次数不符"
    );
}
