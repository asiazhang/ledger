use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension, params};

use ledger_accounts::{AccountInput, AccountType};
use ledger_infra::db::query::{query_all, query_one};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::db::{deterministic_uuid, new_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::seams::balance::{RowAccounts, refresh_affected_balances};
use ledger_transaction::write::writer;

use crate::engine::{EngineError, PlannedOccurrence, RateSegment, ScheduleInput, ScheduleTerm};
use crate::model::{
    BalanceDiscrepancy, CreateLoanInput, CreateLoanMode, CreateLoanResult, DisbursementTarget,
    Loan, LoanOccurrence, PayOccurrenceInput, PayOccurrenceResult,
};

const LOAN_COLUMNS: &str = "id,name,debt_account_id,default_payment_account_id,interest_category_id,\
     repayment_method,initial_principal_cents,annual_rate_bps,total_periods,\
     repayment_day,first_repayment_date,status,created_at,updated_at,version,\
     device_id,is_deleted";

pub(crate) const OCCURRENCE_COLUMNS: &str = "id,loan_id,period_number,due_date,planned_payment_cents,planned_principal_cents,\
     planned_interest_cents,actual_payment_cents,actual_interest_cents,status,payment_tx_id,interest_tx_id,idempotency_key,\
     created_at,updated_at,version,device_id,is_deleted";

const FUND_ACCOUNT_TYPES: [AccountType; 5] = [
    AccountType::Cash,
    AccountType::Bank,
    AccountType::Credit,
    AccountType::Ewallet,
    AccountType::Other,
];

struct AccountRow {
    kind: AccountType,
    currency_code: String,
    is_hidden: bool,
    is_deleted: bool,
}

fn read_account_row(conn: &Connection, account_id: &str) -> Result<Option<AccountRow>> {
    conn.query_row(
        "SELECT type,currency_code,is_hidden,is_deleted FROM accounts WHERE id=?1",
        params![account_id],
        |r| {
            Ok(AccountRow {
                kind: r.get(0)?,
                currency_code: r.get(1)?,
                is_hidden: r.get::<_, i64>(2)? != 0,
                is_deleted: r.get::<_, i64>(3)? != 0,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}

pub(crate) fn parse_date(raw: &str) -> Result<NaiveDate> {
    NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|_| {
        AppError::codedp(
            "loan.date-invalid",
            format!("日期格式无效，应为 YYYY-MM-DD: {raw}"),
            &[raw],
        )
    })
}

fn validate_interest_category(conn: &Connection, category_id: &str) -> Result<()> {
    let kind: Option<String> = conn
        .query_row(
            "SELECT kind FROM categories WHERE id=?1 AND is_deleted=0",
            params![category_id],
            |r| r.get(0),
        )
        .optional()?;
    if kind.as_deref() != Some("expense") {
        return Err(AppError::codedp(
            "loan.interest-category-invalid",
            format!("利息分类不存在、已删除或非支出分类: {category_id}"),
            &[category_id],
        ));
    }
    Ok(())
}

fn validate_payment_account(
    conn: &Connection,
    account_id: &str,
    debt_account_id: &str,
    currency_code: &str,
) -> Result<()> {
    let row = read_account_row(conn, account_id)?.ok_or_else(|| {
        AppError::codedp(
            "loan.payment-account-not-active",
            format!("默认扣款账户不存在或已删除: {account_id}"),
            &[account_id],
        )
    })?;
    if row.is_deleted {
        return Err(AppError::codedp(
            "loan.payment-account-not-active",
            format!("默认扣款账户不存在或已删除: {account_id}"),
            &[account_id],
        ));
    }
    if account_id == debt_account_id {
        return Err(AppError::codedp(
            "loan.payment-account-is-debt-account",
            format!("默认扣款账户不能是贷款债务账户本身: {account_id}"),
            &[account_id],
        ));
    }
    if row.is_hidden {
        return Err(AppError::codedp(
            "loan.payment-account-black-hole",
            format!("黑洞账户不能作为默认扣款账户: {account_id}"),
            &[account_id],
        ));
    }
    if !FUND_ACCOUNT_TYPES.contains(&row.kind) {
        return Err(AppError::codedp(
            "loan.payment-account-not-fund-account",
            format!("默认扣款账户不是资金账户: {account_id}"),
            &[account_id],
        ));
    }
    if row.currency_code != currency_code {
        return Err(AppError::codedp(
            "loan.payment-account-currency-mismatch",
            format!(
                "默认扣款账户币种（{}）与贷款币种（{currency_code}）不一致: {account_id}",
                row.currency_code
            ),
            &[row.currency_code.as_str(), currency_code, account_id],
        ));
    }
    Ok(())
}

fn validate_disbursement_account(
    conn: &Connection,
    account_id: &str,
    debt_account_id: &str,
    currency_code: &str,
) -> Result<()> {
    let row = read_account_row(conn, account_id)?.ok_or_else(|| {
        AppError::codedp(
            "loan.disbursement-account-not-active",
            format!("放款目标账户不存在或已删除: {account_id}"),
            &[account_id],
        )
    })?;
    if row.is_deleted {
        return Err(AppError::codedp(
            "loan.disbursement-account-not-active",
            format!("放款目标账户不存在或已删除: {account_id}"),
            &[account_id],
        ));
    }
    if account_id == debt_account_id {
        return Err(AppError::codedp(
            "loan.disbursement-account-is-debt-account",
            format!("放款目标账户不能是贷款债务账户本身: {account_id}"),
            &[account_id],
        ));
    }
    if row.is_hidden {
        return Err(AppError::codedp(
            "loan.disbursement-account-black-hole",
            format!("放款目标账户不能是隐藏账户: {account_id}"),
            &[account_id],
        ));
    }
    if row.currency_code != currency_code {
        return Err(AppError::codedp(
            "loan.disbursement-account-currency-mismatch",
            format!(
                "放款目标账户币种（{}）与贷款币种（{currency_code}）不一致: {account_id}",
                row.currency_code
            ),
            &[row.currency_code.as_str(), currency_code, account_id],
        ));
    }
    Ok(())
}

fn validate_currency_exists(conn: &Connection, currency_code: &str) -> Result<()> {
    if currency_code.trim().is_empty() {
        return Err(AppError::coded(
            "loan.currency-required",
            "贷款币种不能为空",
        ));
    }
    let exists: bool = conn
        .query_row(
            "SELECT 1 FROM currencies WHERE code=?1",
            params![currency_code],
            |_| Ok(true),
        )
        .optional()?
        .is_some();
    if !exists {
        return Err(AppError::codedp(
            "loan.currency-invalid",
            format!("未知币种: {currency_code}"),
            &[currency_code],
        ));
    }
    Ok(())
}

fn validate_common(input: &CreateLoanInput) -> Result<(NaiveDate, u32)> {
    if input.name.trim().is_empty() {
        return Err(AppError::coded("loan.name-required", "贷款名称不能为空"));
    }
    if input.annual_rate_bps < 0 {
        return Err(AppError::coded("loan.rate-invalid", "年利率不能为负"));
    }
    if !(1..=crate::engine::MAX_PERIODS).contains(&input.total_periods) {
        return Err(AppError::coded(
            "loan.periods-invalid",
            "期数必须在合法范围内",
        ));
    }
    if !(1..=31).contains(&input.repayment_day) {
        return Err(AppError::coded(
            "loan.repayment-day-invalid",
            "还款日必须在 1 到 31 之间",
        ));
    }
    let first = parse_date(&input.first_repayment_date)?;
    Ok((first, input.repayment_day as u32))
}

fn build_checked_schedule(
    input: &CreateLoanInput,
    start_principal: i64,
    first: NaiveDate,
    repayment_day: u32,
) -> Result<Vec<PlannedOccurrence>> {
    crate::engine::build_schedule(&ScheduleInput {
        method: input.repayment_method,
        start_principal_cents: start_principal,
        start_period_number: 1,
        term: ScheduleTerm::Periods(input.total_periods),
        rate_segments: vec![RateSegment {
            effective_from_period: 1,
            annual_rate_bps: input.annual_rate_bps,
        }],
        first_repayment_date: first,
        repayment_day,
    })
    .map_err(|e: EngineError| AppError::coded("loan.schedule-invalid", e.to_string()))
}

pub(crate) fn require_loan_row(
    conn: &Connection,
    loan_id: &str,
    include_deleted: bool,
) -> Result<Loan> {
    let sql = if include_deleted {
        format!("SELECT {LOAN_COLUMNS} FROM loans WHERE id=?1")
    } else {
        format!("SELECT {LOAN_COLUMNS} FROM loans WHERE id=?1 AND is_deleted=0")
    };
    query_one::<Loan, _>(conn, &sql, [loan_id])?.ok_or_else(|| {
        AppError::codedp_not_found(
            "loan.not-found",
            format!("贷款不存在: {loan_id}"),
            &[loan_id],
        )
    })
}

fn require_active_loan(conn: &Connection, loan_id: &str) -> Result<Loan> {
    let loan = require_loan_row(conn, loan_id, false)?;
    if loan.status.as_str() != "active" {
        return Err(AppError::codedp(
            "loan.not-active",
            format!("贷款已结清，不可执行该操作: {loan_id}"),
            &[loan_id],
        ));
    }
    Ok(loan)
}

pub(crate) fn require_occurrence(conn: &Connection, occurrence_id: &str) -> Result<LoanOccurrence> {
    let sql =
        format!("SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences WHERE id=?1 AND is_deleted=0");
    query_one::<LoanOccurrence, _>(conn, &sql, [occurrence_id])?.ok_or_else(|| {
        AppError::codedp_not_found(
            "loan.occurrence-not-found",
            format!("贷款期次不存在: {occurrence_id}"),
            &[occurrence_id],
        )
    })
}

pub(crate) fn debt_currency(conn: &Connection, loan: &Loan) -> Result<String> {
    let row = read_account_row(conn, &loan.debt_account_id)?.ok_or_else(|| {
        AppError::codedp(
            "loan.debt-account-not-active",
            format!("贷款债务账户不存在: {}", loan.debt_account_id),
            &[loan.debt_account_id.as_str()],
        )
    })?;
    Ok(row.currency_code)
}

pub(crate) fn remaining_from_debt_balance(conn: &Connection, debt_account_id: &str) -> Result<i64> {
    let balance = ledger_accounts::balance::cached_balance(conn, debt_account_id)?;
    Ok(-balance)
}

struct PreparedDisbursement {
    tx_id: String,
    to_account_id: String,
    pub(crate) amount_cents: i64,
    date: String,
}

struct PreparedCreate {
    loan_id: String,
    debt_account_id: String,
    currency_code: String,
    schedule: Vec<PlannedOccurrence>,
    disbursement: Option<PreparedDisbursement>,
    discrepancy: Option<BalanceDiscrepancy>,
}

fn write_create_loan(
    conn: &Connection,
    input: &CreateLoanInput,
    prepared: &PreparedCreate,
) -> Result<()> {
    let now = now_iso();
    let dev = device_id(conn)?;
    conn.execute(
        "INSERT INTO loans \
         (id,name,debt_account_id,default_payment_account_id,interest_category_id,\
         repayment_method,initial_principal_cents,annual_rate_bps,total_periods,\
         repayment_day,first_repayment_date,status,is_deleted,version,device_id,\
         created_at,updated_at) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,'active',0,1,?12,?13,?13)",
        params![
            prepared.loan_id,
            input.name,
            prepared.debt_account_id,
            input.default_payment_account_id,
            input.interest_category_id,
            input.repayment_method.as_str(),
            prepared
                .schedule
                .iter()
                .map(|r| r.planned_principal_cents)
                .sum::<i64>(),
            input.annual_rate_bps,
            input.total_periods,
            input.repayment_day,
            input.first_repayment_date,
            dev,
            now,
        ],
    )?;
    for planned in &prepared.schedule {
        let occurrence_id = deterministic_uuid(&format!(
            "loan-occurrence-row|{}|{}",
            prepared.loan_id, planned.period_number
        ));
        conn.execute(
            "INSERT INTO loan_occurrences \
             (id,loan_id,period_number,due_date,planned_payment_cents,planned_principal_cents,\
             planned_interest_cents,status,payment_tx_id,interest_tx_id,idempotency_key,\
             is_deleted,version,device_id,created_at,updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,'pending',NULL,NULL,?8,0,1,?9,?10,?10)",
            params![
                occurrence_id,
                prepared.loan_id,
                planned.period_number,
                planned.due_date.format("%Y-%m-%d").to_string(),
                planned.planned_payment_cents,
                planned.planned_principal_cents,
                planned.planned_interest_cents,
                format!(
                    "loan-occurrence|{}|{}",
                    prepared.loan_id, planned.period_number
                ),
                dev,
                now,
            ],
        )?;
    }
    if let Some(disbursement) = &prepared.disbursement {
        let norm = writer::normalize(
            conn,
            &writer::Input {
                kind: TransactionKind::Transfer,
                amount_cents: disbursement.amount_cents,
                currency_code: prepared.currency_code.clone(),
                account_id: Some(prepared.debt_account_id.clone()),
                to_account_id: Some(disbursement.to_account_id.clone()),
                funding_account_id: None,
                category_id: None,
                funding: Vec::new(),
                existing_funding: Vec::new(),
                purchases: Vec::new(),
                existing_purchases: Vec::new(),
                merchant_id: None,
                existing_merchant_id: None,
                policy_id: None,
                existing_policy_id: None,
                loan_id: Some(prepared.loan_id.clone()),
                existing_loan_id: None,
                refund_of_transaction_id: None,
                note: None,
                source_order_no: None,
                date: disbursement.date.clone(),
                fx_rate: None,
                fx_edit_baseline: None,
            },
        )?;
        writer::insert_row_with_id(conn, &disbursement.tx_id, &norm)?;
    }
    Ok(())
}

fn create_debt_account(
    conn: &Connection,
    name: &str,
    currency_code: &str,
    initial_balance_cents: i64,
) -> Result<String> {
    ledger_accounts::create_account(
        conn,
        AccountInput {
            name: name.to_string(),
            kind: AccountType::Debt,
            currency_code: currency_code.to_string(),
            initial_balance_cents: Some(initial_balance_cents),
            credit_limit_cents: None,
            statement_day: None,
            due_day: None,
        },
    )
}

pub fn create_loan(
    conn: &Connection,
    input: CreateLoanInput,
    notify: &mut dyn FnMut(),
) -> Result<CreateLoanResult> {
    let result = ensure_transaction(conn, || {
        let (first, repayment_day) = validate_common(&input)?;
        validate_interest_category(conn, &input.interest_category_id)?;
        let loan_id = new_uuid();
        let prepared = match &input.mode {
            CreateLoanMode::BindExisting {
                debt_account_id,
                remaining_principal_cents,
            } => {
                if *remaining_principal_cents <= 0 {
                    return Err(AppError::coded(
                        "loan.principal-invalid",
                        "剩余本金必须大于 0",
                    ));
                }
                let row = read_account_row(conn, debt_account_id)?.ok_or_else(|| {
                    AppError::codedp(
                        "loan.debt-account-not-active",
                        format!("绑定债务账户不存在或已删除: {debt_account_id}"),
                        &[debt_account_id.as_str()],
                    )
                })?;
                if row.is_deleted {
                    return Err(AppError::codedp(
                        "loan.debt-account-not-active",
                        format!("绑定债务账户不存在或已删除: {debt_account_id}"),
                        &[debt_account_id.as_str()],
                    ));
                }
                if row.kind != AccountType::Debt {
                    return Err(AppError::codedp(
                        "loan.debt-account-not-debt",
                        format!("绑定账户不是债务账户: {debt_account_id}"),
                        &[debt_account_id.as_str()],
                    ));
                }
                if row.is_hidden {
                    return Err(AppError::codedp(
                        "loan.debt-account-hidden",
                        format!("绑定债务账户不能是隐藏账户: {debt_account_id}"),
                        &[debt_account_id.as_str()],
                    ));
                }
                let already_bound: bool = conn
                    .query_row(
                        "SELECT 1 FROM loans WHERE debt_account_id=?1 AND is_deleted=0 AND status='active'",
                        params![debt_account_id],
                        |_| Ok(true),
                    )
                    .optional()?
                    .is_some();
                if already_bound {
                    return Err(AppError::codedp(
                        "loan.debt-account-already-bound",
                        format!("债务账户已绑定进行中的贷款: {debt_account_id}"),
                        &[debt_account_id.as_str()],
                    ));
                }
                validate_payment_account(
                    conn,
                    &input.default_payment_account_id,
                    debt_account_id,
                    &row.currency_code,
                )?;
                let debt_balance = ledger_accounts::balance::cached_balance(conn, debt_account_id)?;
                let difference = remaining_principal_cents + debt_balance;
                let discrepancy = if difference != 0 {
                    Some(BalanceDiscrepancy {
                        debt_balance_cents: debt_balance,
                        entered_remaining_principal_cents: *remaining_principal_cents,
                        difference_cents: difference,
                    })
                } else {
                    None
                };
                let schedule = build_checked_schedule(
                    &input,
                    *remaining_principal_cents,
                    first,
                    repayment_day,
                )?;
                PreparedCreate {
                    loan_id: loan_id.clone(),
                    debt_account_id: debt_account_id.clone(),
                    currency_code: row.currency_code,
                    schedule,
                    disbursement: None,
                    discrepancy,
                }
            }
            CreateLoanMode::NewDebtMidStream {
                debt_account_name,
                currency_code,
                remaining_principal_cents,
            } => {
                if *remaining_principal_cents <= 0 {
                    return Err(AppError::coded(
                        "loan.principal-invalid",
                        "剩余本金必须大于 0",
                    ));
                }
                validate_currency_exists(conn, currency_code)?;
                let schedule = build_checked_schedule(
                    &input,
                    *remaining_principal_cents,
                    first,
                    repayment_day,
                )?;
                let pending_id = new_uuid();
                validate_payment_account(
                    conn,
                    &input.default_payment_account_id,
                    &pending_id,
                    currency_code,
                )?;
                let debt_account_id = create_debt_account(
                    conn,
                    debt_account_name,
                    currency_code,
                    -*remaining_principal_cents,
                )?;
                PreparedCreate {
                    loan_id: loan_id.clone(),
                    debt_account_id,
                    currency_code: currency_code.clone(),
                    schedule,
                    disbursement: None,
                    discrepancy: None,
                }
            }
            CreateLoanMode::NewDebtNewLoan {
                debt_account_name,
                currency_code,
                principal_cents,
                disbursement,
            } => {
                if *principal_cents <= 0 {
                    return Err(AppError::coded(
                        "loan.principal-invalid",
                        "贷款本金必须大于 0",
                    ));
                }
                validate_currency_exists(conn, currency_code)?;
                let schedule =
                    build_checked_schedule(&input, *principal_cents, first, repayment_day)?;
                let pending_id = new_uuid();
                validate_payment_account(
                    conn,
                    &input.default_payment_account_id,
                    &pending_id,
                    currency_code,
                )?;
                let (target_account_id, disburse_date) = match disbursement {
                    DisbursementTarget::FundingAccount { account_id, date } => {
                        parse_date(date)?;
                        validate_disbursement_account(
                            conn,
                            account_id,
                            &pending_id,
                            currency_code,
                        )?;
                        (account_id.clone(), date.clone())
                    }
                    DisbursementTarget::BlackHole { date } => {
                        parse_date(date)?;
                        let (black_hole_id, _) =
                            ledger_accounts::ensure_black_hole_account(conn, currency_code)?;
                        (black_hole_id, date.clone())
                    }
                };
                let debt_account_id =
                    create_debt_account(conn, debt_account_name, currency_code, 0)?;
                PreparedCreate {
                    loan_id: loan_id.clone(),
                    disbursement: Some(PreparedDisbursement {
                        tx_id: deterministic_uuid(&format!("loan-disburse|{loan_id}")),
                        to_account_id: target_account_id,
                        amount_cents: *principal_cents,
                        date: disburse_date,
                    }),
                    debt_account_id,
                    currency_code: currency_code.clone(),
                    schedule,
                    discrepancy: None,
                }
            }
        };
        write_create_loan(conn, &input, &prepared)?;
        Ok(CreateLoanResult {
            loan_id: prepared.loan_id.clone(),
            debt_account_id: prepared.debt_account_id.clone(),
            discrepancy: prepared.discrepancy.clone(),
            disbursement_tx_id: prepared.disbursement.as_ref().map(|d| d.tx_id.clone()),
        })
    })?;
    notify();
    Ok(result)
}

pub(crate) struct LegSpec<'a> {
    pub(crate) tx_id: &'a str,
    pub(crate) kind: TransactionKind,
    pub(crate) amount_cents: i64,
    pub(crate) currency_code: &'a str,
    pub(crate) account_id: &'a str,
    pub(crate) to_account_id: Option<&'a str>,
    pub(crate) category_id: Option<&'a str>,
    pub(crate) loan_id: &'a str,
    pub(crate) date: &'a str,
}

pub(crate) fn insert_leg(conn: &Connection, spec: &LegSpec) -> Result<()> {
    let norm = writer::normalize(
        conn,
        &writer::Input {
            kind: spec.kind,
            amount_cents: spec.amount_cents,
            currency_code: spec.currency_code.to_string(),
            account_id: Some(spec.account_id.to_string()),
            to_account_id: spec.to_account_id.map(str::to_string),
            funding_account_id: None,
            category_id: spec.category_id.map(str::to_string),
            funding: Vec::new(),
            existing_funding: Vec::new(),
            purchases: Vec::new(),
            existing_purchases: Vec::new(),
            merchant_id: None,
            existing_merchant_id: None,
            policy_id: None,
            existing_policy_id: None,
            loan_id: Some(spec.loan_id.to_string()),
            existing_loan_id: None,
            refund_of_transaction_id: None,
            note: None,
            source_order_no: None,
            date: spec.date.to_string(),
            fx_rate: None,
            fx_edit_baseline: None,
        },
    )?;
    writer::insert_row_with_id(conn, spec.tx_id, &norm)
}

fn pending_occurrences(conn: &Connection, loan_id: &str) -> Result<Vec<LoanOccurrence>> {
    let sql = format!(
        "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
         WHERE loan_id=?1 AND status='pending' AND is_deleted=0 ORDER BY period_number"
    );
    query_all(conn, &sql, [loan_id])
}

pub(crate) fn recalc_pending(conn: &Connection, loan: &Loan) -> Result<usize> {
    let pending = pending_occurrences(conn, &loan.id)?;
    if pending.is_empty() {
        return Ok(0);
    }
    let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
    let now = now_iso();
    let dev = device_id(conn)?;
    if remaining <= 0 {
        for occ in &pending {
            conn.execute(
                "UPDATE loan_occurrences SET planned_payment_cents=0, planned_principal_cents=0, \
                 planned_interest_cents=0, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
                params![occ.id, now, dev],
            )?;
        }
        return Ok(pending.len());
    }
    let first_pending = &pending[0];
    let first_due = parse_date(&first_pending.due_date)?;
    let schedule = crate::engine::build_schedule(&ScheduleInput {
        method: loan.repayment_method,
        start_principal_cents: remaining,
        start_period_number: first_pending.period_number,
        term: ScheduleTerm::Periods(pending.len() as i64),
        rate_segments: vec![RateSegment {
            effective_from_period: first_pending.period_number,
            annual_rate_bps: loan.annual_rate_bps,
        }],
        first_repayment_date: first_due,
        repayment_day: loan.repayment_day as u32,
    })
    .map_err(|e: EngineError| AppError::coded("loan.schedule-invalid", e.to_string()))?;
    debug_assert_eq!(schedule.len(), pending.len());
    for (occ, planned) in pending.iter().zip(schedule.iter()) {
        debug_assert_eq!(occ.period_number, planned.period_number);
        conn.execute(
            "UPDATE loan_occurrences SET due_date=?2, planned_payment_cents=?3, \
             planned_principal_cents=?4, planned_interest_cents=?5, updated_at=?6, \
             version=version+1, device_id=?7 WHERE id=?1",
            params![
                occ.id,
                planned.due_date.format("%Y-%m-%d").to_string(),
                planned.planned_payment_cents,
                planned.planned_principal_cents,
                planned.planned_interest_cents,
                now,
                dev,
            ],
        )?;
    }
    Ok(pending.len())
}

pub(crate) fn maybe_mark_paid_off(conn: &Connection, loan: &Loan) -> Result<()> {
    let still_pending = !pending_occurrences(conn, &loan.id)?.is_empty();
    if still_pending {
        return Ok(());
    }
    let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
    if remaining == 0 && loan.status.as_str() == "active" {
        conn.execute(
            "UPDATE loans SET status='paid_off', updated_at=?2, version=version+1, device_id=?3 \
             WHERE id=?1 AND is_deleted=0",
            params![loan.id, now_iso(), device_id(conn)?],
        )?;
    }
    Ok(())
}

struct PayAmounts {
    payment_cents: i64,
    interest_cents: i64,
    principal_cents: i64,
    date: String,
    currency_code: String,
}

fn write_pay(
    conn: &Connection,
    loan: &Loan,
    occurrence: &LoanOccurrence,
    amounts: &PayAmounts,
) -> Result<PayOccurrenceResult> {
    let payment_cents = amounts.payment_cents;
    let interest_cents = amounts.interest_cents;
    let principal_cents = amounts.principal_cents;
    let payment_tx_id = deterministic_uuid(&format!(
        "loan-occurrence|{}|{}|payment",
        loan.id, occurrence.period_number
    ));
    let interest_tx_id = if interest_cents > 0 {
        Some(deterministic_uuid(&format!(
            "loan-occurrence|{}|{}|interest",
            loan.id, occurrence.period_number
        )))
    } else {
        None
    };
    insert_leg(
        conn,
        &LegSpec {
            tx_id: &payment_tx_id,
            kind: TransactionKind::Transfer,
            amount_cents: payment_cents,
            currency_code: &amounts.currency_code,
            account_id: &loan.default_payment_account_id,
            to_account_id: Some(&loan.debt_account_id),
            category_id: None,
            loan_id: &loan.id,
            date: &amounts.date,
        },
    )?;
    if let Some(interest_id) = &interest_tx_id {
        insert_leg(
            conn,
            &LegSpec {
                tx_id: interest_id,
                kind: TransactionKind::Expense,
                amount_cents: interest_cents,
                currency_code: &amounts.currency_code,
                account_id: &loan.debt_account_id,
                to_account_id: None,
                category_id: Some(&loan.interest_category_id),
                loan_id: &loan.id,
                date: &amounts.date,
            },
        )?;
    }
    conn.execute(
        "UPDATE loan_occurrences SET status='paid', payment_tx_id=?2, interest_tx_id=?3, \
         actual_payment_cents=?4, actual_interest_cents=?5, \
         updated_at=?6, version=version+1, device_id=?7 WHERE id=?1",
        params![
            occurrence.id,
            payment_tx_id,
            interest_tx_id,
            payment_cents,
            interest_cents,
            now_iso(),
            device_id(conn)?,
        ],
    )?;
    recalc_pending(conn, loan)?;
    maybe_mark_paid_off(conn, loan)?;
    Ok(PayOccurrenceResult {
        occurrence_id: occurrence.id.clone(),
        payment_tx_id,
        interest_tx_id,
        payment_cents,
        interest_cents,
        principal_cents,
    })
}

pub fn pay_occurrence(
    conn: &Connection,
    occurrence_id: &str,
    input: PayOccurrenceInput,
    notify: &mut dyn FnMut(),
) -> Result<PayOccurrenceResult> {
    let result = ensure_transaction(conn, || {
        let occurrence = require_occurrence(conn, occurrence_id)?;
        let loan = require_active_loan(conn, &occurrence.loan_id)?;
        if occurrence.status.as_str() != "pending" {
            return Err(AppError::codedp(
                "loan.occurrence-not-pending",
                format!("贷款期次不是待还状态: {occurrence_id}"),
                &[occurrence_id],
            ));
        }
        let currency_code = debt_currency(conn, &loan)?;
        validate_payment_account(
            conn,
            &loan.default_payment_account_id,
            &loan.debt_account_id,
            &currency_code,
        )?;
        validate_interest_category(conn, &loan.interest_category_id)?;
        let payment_cents = input
            .actual_payment_cents
            .unwrap_or(occurrence.planned_payment_cents);
        let interest_cents = input
            .actual_interest_cents
            .unwrap_or(occurrence.planned_interest_cents);
        if payment_cents <= 0 {
            return Err(AppError::coded(
                "loan.payment-invalid",
                "月供金额必须大于 0",
            ));
        }
        if interest_cents < 0 {
            return Err(AppError::coded("loan.interest-invalid", "利息金额不能为负"));
        }
        if interest_cents > payment_cents {
            return Err(AppError::coded(
                "loan.interest-exceeds-payment",
                "实扣利息不能大于实扣月供",
            ));
        }
        let date = input.date.unwrap_or_else(|| occurrence.due_date.clone());
        parse_date(&date)?;
        let principal_cents = payment_cents - interest_cents;
        write_pay(
            conn,
            &loan,
            &occurrence,
            &PayAmounts {
                payment_cents,
                interest_cents,
                principal_cents,
                date,
                currency_code,
            },
        )
    })?;
    notify();
    Ok(result)
}

struct TxAccountRefs {
    account_id: Option<String>,
    to_account_id: Option<String>,
    funding_account_id: Option<String>,
    is_deleted: i64,
}

pub(crate) fn soft_delete_leg(conn: &Connection, tx_id: &str) -> Result<()> {
    let old: Option<TxAccountRefs> = conn
        .query_row(
            "SELECT account_id,to_account_id,funding_account_id,is_deleted FROM transactions WHERE id=?1",
            params![tx_id],
            |r| {
                Ok(TxAccountRefs {
                    account_id: r.get(0)?,
                    to_account_id: r.get(1)?,
                    funding_account_id: r.get(2)?,
                    is_deleted: r.get(3)?,
                })
            },
        )
        .optional()?;
    let Some(refs) = old else {
        return Ok(());
    };
    if refs.is_deleted != 0 {
        return Ok(());
    }
    let account_id = refs.account_id;
    let to_account_id = refs.to_account_id;
    let funding_account_id = refs.funding_account_id;
    conn.execute(
        "UPDATE transactions SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
        params![tx_id, now_iso(), device_id(conn)?],
    )?;
    refresh_affected_balances(
        conn,
        Some(RowAccounts {
            account_id: account_id.as_deref(),
            to_account_id: to_account_id.as_deref(),
            funding_account_id: funding_account_id.as_deref(),
            funding_items: &[],
        }),
        None,
    )
}

fn write_cancel_paid(conn: &Connection, loan: &Loan, occurrence: &LoanOccurrence) -> Result<()> {
    if let Some(tx_id) = &occurrence.payment_tx_id {
        soft_delete_leg(conn, tx_id)?;
    }
    if let Some(tx_id) = &occurrence.interest_tx_id {
        soft_delete_leg(conn, tx_id)?;
    }
    conn.execute(
        "UPDATE loan_occurrences SET status='pending', payment_tx_id=NULL, interest_tx_id=NULL, \
         actual_payment_cents=NULL, actual_interest_cents=NULL, \
         updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
        params![occurrence.id, now_iso(), device_id(conn)?],
    )?;
    if loan.status.as_str() == "paid_off" {
        conn.execute(
            "UPDATE loans SET status='active', updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
            params![loan.id, now_iso(), device_id(conn)?],
        )?;
    }
    recalc_pending(conn, loan)?;
    Ok(())
}

pub fn cancel_paid_occurrence(
    conn: &Connection,
    occurrence_id: &str,
    notify: &mut dyn FnMut(),
) -> Result<()> {
    ensure_transaction(conn, || {
        let occurrence = require_occurrence(conn, occurrence_id)?;
        let loan = require_loan_row(conn, &occurrence.loan_id, false)?;
        if occurrence.status.as_str() != "paid" {
            return Err(AppError::codedp(
                "loan.occurrence-not-paid",
                format!("贷款期次不是已还状态: {occurrence_id}"),
                &[occurrence_id],
            ));
        }
        write_cancel_paid(conn, &loan, &occurrence)
    })?;
    notify();
    Ok(())
}

pub fn change_default_payment_account(
    conn: &Connection,
    loan_id: &str,
    new_account_id: &str,
    notify: &mut dyn FnMut(),
) -> Result<()> {
    ensure_transaction(conn, || {
        let loan = require_active_loan(conn, loan_id)?;
        let currency_code = debt_currency(conn, &loan)?;
        validate_payment_account(conn, new_account_id, &loan.debt_account_id, &currency_code)?;
        conn.execute(
            "UPDATE loans SET default_payment_account_id=?2, updated_at=?3, version=version+1, \
             device_id=?4 WHERE id=?1 AND is_deleted=0",
            params![loan_id, new_account_id, now_iso(), device_id(conn)?],
        )?;
        Ok(())
    })?;
    notify();
    Ok(())
}

pub fn delete_loan(conn: &Connection, loan_id: &str, notify: &mut dyn FnMut()) -> Result<()> {
    ensure_transaction(conn, || {
        require_loan_row(conn, loan_id, false)?;
        let now = now_iso();
        let dev = device_id(conn)?;
        conn.execute(
            "UPDATE loans SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
            params![loan_id, now, dev],
        )?;
        conn.execute(
            "UPDATE loan_occurrences SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 \
             WHERE loan_id=?1 AND status='pending' AND is_deleted=0",
            params![loan_id, now, dev],
        )?;
        Ok(())
    })?;
    notify();
    Ok(())
}

pub fn get_loan(conn: &Connection, loan_id: &str) -> Result<Loan> {
    ensure_transaction(conn, || require_loan_row(conn, loan_id, false))
}

pub fn list_occurrences(conn: &Connection, loan_id: &str) -> Result<Vec<LoanOccurrence>> {
    ensure_transaction(conn, || {
        require_loan_row(conn, loan_id, true)?;
        let sql = format!(
            "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
             WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number"
        );
        query_all(conn, &sql, [loan_id])
    })
}

pub fn remaining_principal_cents(conn: &Connection, loan_id: &str) -> Result<i64> {
    ensure_transaction(conn, || {
        let loan = require_loan_row(conn, loan_id, false)?;
        remaining_from_debt_balance(conn, &loan.debt_account_id)
    })
}
