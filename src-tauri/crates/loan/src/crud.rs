use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension, params};

use ledger_accounts::{AccountCommandRow, AccountInput, AccountType};
use ledger_infra::db::query::{query_all, query_one};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::db::{deterministic_uuid, new_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::NormalizedTransaction;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::seams::balance::{RowAccounts, refresh_affected_balances};
use ledger_transaction::write::writer;

use crate::command::{
    DebtAccountCommandRow, LegCommandRow, LegDeleteRow, LoanCommand, LoanCommandRow,
    OccurrenceCommandRow, PrepaymentCommandRow, RateChangeCommandRow, disbursement_leg_id,
    occurrence_idempotency_key, occurrence_row_id, prepay_leg_id, record_local,
};
use crate::engine::{
    EngineError, PlannedOccurrence, RateSegment, ScheduleInput, ScheduleTerm, ShortenTermOutcome,
};
use crate::model::{
    BalanceDiscrepancy, CreateLoanInput, CreateLoanMode, CreateLoanPreview, CreateLoanResult,
    DisbursementTarget, Loan, LoanOccurrence, LoanPrepayment, LoanRateChange, PayOccurrenceInput,
    PayOccurrenceResult, PrepayInput, PrepayResult, PrepaymentKind, PrepaymentPreview,
    PrepaymentStrategy, RepaymentMethod,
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

fn validate_expense_category(
    conn: &Connection,
    category_id: &str,
    code: &'static str,
    label: &str,
) -> Result<()> {
    let kind: Option<String> = conn
        .query_row(
            "SELECT kind FROM categories WHERE id=?1 AND is_deleted=0",
            params![category_id],
            |r| r.get(0),
        )
        .optional()?;
    if kind.as_deref() != Some("expense") {
        return Err(AppError::codedp(
            code,
            format!("{label}分类不存在、已删除或非支出分类: {category_id}"),
            &[category_id],
        ));
    }
    Ok(())
}

fn validate_interest_category(conn: &Connection, category_id: &str) -> Result<()> {
    validate_expense_category(conn, category_id, "loan.interest-category-invalid", "利息")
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
) -> Result<Option<writer::NormalizedRow>> {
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
        let occurrence_id = occurrence_row_id(&prepared.loan_id, planned.period_number);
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
                occurrence_idempotency_key(&prepared.loan_id, planned.period_number),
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
        return Ok(Some(norm));
    }
    Ok(None)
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

pub fn preview_create_loan(input: &CreateLoanInput) -> Result<CreateLoanPreview> {
    let principal_cents = match &input.mode {
        CreateLoanMode::BindExisting {
            remaining_principal_cents,
            ..
        }
        | CreateLoanMode::NewDebtMidStream {
            remaining_principal_cents,
            ..
        } => *remaining_principal_cents,
        CreateLoanMode::NewDebtNewLoan {
            principal_cents, ..
        } => *principal_cents,
    };
    if principal_cents <= 0 {
        return Err(AppError::coded(
            "loan.principal-invalid",
            "剩余本金必须大于 0",
        ));
    }
    let (first, repayment_day) = validate_common(input)?;
    let schedule = build_checked_schedule(input, principal_cents, first, repayment_day)?;
    let first_occurrence = &schedule[0];
    Ok(CreateLoanPreview {
        first_payment_cents: first_occurrence.planned_payment_cents,
        first_principal_cents: first_occurrence.planned_principal_cents,
        first_interest_cents: first_occurrence.planned_interest_cents,
        first_due_date: first_occurrence.due_date.to_string(),
        total_interest_cents: schedule.iter().map(|occ| occ.planned_interest_cents).sum(),
        total_payment_cents: schedule.iter().map(|occ| occ.planned_payment_cents).sum(),
        periods: schedule.len() as i64,
    })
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
                        tx_id: disbursement_leg_id(&loan_id),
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
        let disbursement_norm = write_create_loan(conn, &input, &prepared)?;
        let debt_account = if matches!(input.mode, CreateLoanMode::BindExisting { .. }) {
            None
        } else {
            Some(capture_debt_account(conn, &prepared.debt_account_id)?)
        };
        let disbursement_leg = prepared
            .disbursement
            .as_ref()
            .zip(disbursement_norm.as_ref())
            .map(|(d, norm)| leg_command_row(&d.tx_id, norm));
        record_local(
            conn,
            LoanCommand::Create {
                loan: loan_command_row(&require_loan_row(conn, &prepared.loan_id, true)?),
                debt_account,
                disbursement_leg,
                occurrences: snapshot_occurrences(conn, &prepared.loan_id)?,
            },
        )?;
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

pub(crate) fn insert_leg(conn: &Connection, spec: &LegSpec) -> Result<writer::NormalizedRow> {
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
    writer::insert_row_with_id(conn, spec.tx_id, &norm)?;
    Ok(norm)
}

fn pending_occurrences(conn: &Connection, loan_id: &str) -> Result<Vec<LoanOccurrence>> {
    let sql = format!(
        "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
         WHERE loan_id=?1 AND status='pending' AND is_deleted=0 ORDER BY period_number"
    );
    query_all(conn, &sql, [loan_id])
}

fn all_occurrences(conn: &Connection, loan_id: &str) -> Result<Vec<LoanOccurrence>> {
    let sql = format!(
        "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
         WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number"
    );
    query_all(conn, &sql, [loan_id])
}

pub(crate) fn snapshot_occurrences(
    conn: &Connection,
    loan_id: &str,
) -> Result<Vec<OccurrenceCommandRow>> {
    Ok(all_occurrences(conn, loan_id)?
        .iter()
        .map(|o| OccurrenceCommandRow {
            id: o.id.clone(),
            loan_id: o.loan_id.clone(),
            period_number: o.period_number,
            due_date: o.due_date.clone(),
            planned_payment_cents: o.planned_payment_cents,
            planned_principal_cents: o.planned_principal_cents,
            planned_interest_cents: o.planned_interest_cents,
            actual_payment_cents: o.actual_payment_cents,
            actual_interest_cents: o.actual_interest_cents,
            status: o.status.as_str().to_string(),
            payment_tx_id: o.payment_tx_id.clone(),
            interest_tx_id: o.interest_tx_id.clone(),
        })
        .collect())
}

pub(crate) fn snapshot_loan_status(conn: &Connection, loan_id: &str) -> Result<String> {
    let status: String = conn.query_row(
        "SELECT status FROM loans WHERE id=?1",
        params![loan_id],
        |r| r.get(0),
    )?;
    Ok(status)
}

pub(crate) fn leg_delete_rows(
    conn: &Connection,
    tx_ids: &[Option<String>],
) -> Result<Vec<LegDeleteRow>> {
    let mut rows = Vec::new();
    for tx_id in tx_ids.iter().flatten() {
        let triples: Option<(Option<String>, Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT account_id,to_account_id,funding_account_id FROM transactions WHERE id=?1",
                params![tx_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (account_id, to_account_id, funding_account_id) = triples.unwrap_or((None, None, None));
        rows.push(LegDeleteRow {
            tx_id: tx_id.clone(),
            account_id,
            to_account_id,
            funding_account_id,
        });
    }
    Ok(rows)
}

fn leg_command_row(id: &str, norm: &writer::NormalizedRow) -> LegCommandRow {
    LegCommandRow {
        id: id.to_string(),
        row: NormalizedTransaction::from(norm),
    }
}

fn capture_debt_account(conn: &Connection, account_id: &str) -> Result<DebtAccountCommandRow> {
    let row: AccountCommandRow = conn.query_row(
        "SELECT name,type,currency_code,initial_balance_cents,is_hidden,credit_limit_cents,statement_day,due_day FROM accounts WHERE id=?1",
        params![account_id],
        |r| {
            Ok(AccountCommandRow {
                name: r.get(0)?,
                kind: r.get(1)?,
                currency_code: r.get(2)?,
                initial_balance_cents: r.get(3)?,
                is_hidden: r.get::<_, i64>(4)? != 0,
                credit_limit_cents: r.get(5)?,
                statement_day: r.get(6)?,
                due_day: r.get(7)?,
            })
        },
    )?;
    Ok(DebtAccountCommandRow {
        id: account_id.to_string(),
        row,
    })
}

fn loan_command_row(loan: &Loan) -> LoanCommandRow {
    LoanCommandRow {
        id: loan.id.clone(),
        name: loan.name.clone(),
        debt_account_id: loan.debt_account_id.clone(),
        default_payment_account_id: loan.default_payment_account_id.clone(),
        interest_category_id: loan.interest_category_id.clone(),
        repayment_method: loan.repayment_method,
        initial_principal_cents: loan.initial_principal_cents,
        annual_rate_bps: loan.annual_rate_bps,
        total_periods: loan.total_periods,
        repayment_day: loan.repayment_day,
        first_repayment_date: loan.first_repayment_date.clone(),
        status: loan.status.as_str().to_string(),
    }
}

fn ensure_earliest_pending(rows: &[LoanOccurrence], occurrence: &LoanOccurrence) -> Result<()> {
    let earliest_pending = rows
        .iter()
        .filter(|o| o.status.as_str() == "pending")
        .map(|o| o.period_number)
        .min();
    if let Some(earliest) = earliest_pending
        && occurrence.period_number != earliest
    {
        return Err(AppError::codedp(
            "loan.occurrence-out-of-order",
            format!(
                "必须按期次顺序还款，最早待还期次为 {earliest}: {}",
                occurrence.id
            ),
            &[earliest.to_string().as_str(), occurrence.id.as_str()],
        ));
    }
    Ok(())
}

pub(crate) fn ensure_no_later_paid(
    conn: &Connection,
    loan_id: &str,
    period_number: i64,
    occurrence_id: &str,
) -> Result<()> {
    let later_paid: Option<i64> = conn
        .query_row(
            "SELECT MAX(period_number) FROM loan_occurrences \
             WHERE loan_id=?1 AND status='paid' AND is_deleted=0 AND period_number>?2",
            params![loan_id, period_number],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    if let Some(later) = later_paid {
        return Err(AppError::codedp(
            "loan.occurrence-cancel-out-of-order",
            format!(
                "撤销已还期次必须从最后一期开始，存在更晚的已还期次（{later}）: {occurrence_id}"
            ),
            &[later.to_string().as_str(), occurrence_id],
        ));
    }
    Ok(())
}

fn last_paid_period(rows: &[LoanOccurrence]) -> i64 {
    rows.iter()
        .filter(|o| o.status.as_str() == "paid")
        .map(|o| o.period_number)
        .max()
        .unwrap_or(0)
}

fn build_rate_segments(
    conn: &Connection,
    loan: &Loan,
    candidates: &[LoanOccurrence],
) -> Result<Vec<RateSegment>> {
    let first_period = candidates.first().map(|o| o.period_number).unwrap_or(1);
    let mut segments = vec![RateSegment {
        effective_from_period: first_period,
        annual_rate_bps: loan.annual_rate_bps,
    }];
    let mut stmt = conn.prepare(
        "SELECT effective_date,annual_rate_bps FROM loan_rate_changes \
         WHERE loan_id=?1 AND is_deleted=0 ORDER BY effective_date,created_at,id",
    )?;
    let events = stmt
        .query_map(params![loan.id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    drop(stmt);
    for (effective, bps) in events {
        let effective_date = parse_date(&effective)?;
        let mapped = candidates
            .iter()
            .find(|o| parse_date(&o.due_date).unwrap_or(effective_date) >= effective_date);
        if let Some(candidate) = mapped {
            segments.push(RateSegment {
                effective_from_period: candidate.period_number,
                annual_rate_bps: bps,
            });
        }
    }
    Ok(segments)
}

fn recalc_pending(conn: &Connection, loan: &Loan, target_end_period: i64) -> Result<usize> {
    recalc_pending_inner(conn, loan, target_end_period, None)
}

fn recalc_pending_inner(
    conn: &Connection,
    loan: &Loan,
    target_end_period: i64,
    planned_override: Option<&[PlannedOccurrence]>,
) -> Result<usize> {
    let rows = all_occurrences(conn, &loan.id)?;
    let now = now_iso();
    let dev = device_id(conn)?;
    let last_paid = last_paid_period(&rows);
    for occ in &rows {
        if occ.period_number > target_end_period
            && occ.period_number > last_paid
            && occ.status.as_str() != "cancelled"
        {
            conn.execute(
                "UPDATE loan_occurrences SET status='cancelled', updated_at=?2, \
                 version=version+1, device_id=?3 WHERE id=?1",
                params![occ.id, now, dev],
            )?;
        }
    }
    let candidates: Vec<LoanOccurrence> = rows
        .iter()
        .filter(|o| o.period_number > last_paid && o.period_number <= target_end_period)
        .cloned()
        .collect();
    if candidates.is_empty() {
        return Ok(0);
    }
    let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
    if remaining <= 0 {
        for occ in &candidates {
            if occ.status.as_str() != "cancelled" {
                conn.execute(
                    "UPDATE loan_occurrences SET status='cancelled', updated_at=?2, \
                     version=version+1, device_id=?3 WHERE id=?1",
                    params![occ.id, now, dev],
                )?;
            }
        }
        return Ok(0);
    }
    let first_period = candidates[0].period_number;
    let expected_count = target_end_period - first_period + 1;
    if candidates.len() as i64 != expected_count {
        return Err(AppError::coded(
            "loan.schedule-invalid",
            "待重算期次不连续，无法生成还款计划",
        ));
    }
    for (index, occ) in candidates.iter().enumerate() {
        if occ.period_number != first_period + index as i64 {
            return Err(AppError::coded(
                "loan.schedule-invalid",
                "待重算期次不连续，无法生成还款计划",
            ));
        }
    }
    let schedule: Vec<PlannedOccurrence> = match planned_override {
        Some(planned) => {
            if planned.len() != candidates.len() {
                return Err(AppError::coded(
                    "loan.schedule-invalid",
                    "预生成计划期数与待重算期数不一致",
                ));
            }
            planned.to_vec()
        }
        None => {
            let segments = build_rate_segments(conn, loan, &candidates)?;
            crate::engine::build_schedule(&ScheduleInput {
                method: loan.repayment_method,
                start_principal_cents: remaining,
                start_period_number: first_period,
                term: ScheduleTerm::Periods(candidates.len() as i64),
                rate_segments: segments,
                first_repayment_date: parse_date(&candidates[0].due_date)?,
                repayment_day: loan.repayment_day as u32,
            })
            .map_err(|e: EngineError| AppError::coded("loan.schedule-invalid", e.to_string()))?
        }
    };
    let principal_sum: i64 = schedule.iter().map(|r| r.planned_principal_cents).sum();
    if principal_sum != remaining {
        return Err(AppError::codedp(
            "loan.schedule-invalid",
            format!("计划本金之和（{principal_sum}）与剩余债务（{remaining}）不一致"),
            &[
                principal_sum.to_string().as_str(),
                remaining.to_string().as_str(),
            ],
        ));
    }
    for (occ, planned) in candidates.iter().zip(schedule.iter()) {
        if occ.period_number != planned.period_number {
            return Err(AppError::coded(
                "loan.schedule-invalid",
                "计划期号与既有期次不一致",
            ));
        }
        conn.execute(
            "UPDATE loan_occurrences SET status='pending', planned_payment_cents=?2, \
             planned_principal_cents=?3, planned_interest_cents=?4, updated_at=?5, \
             version=version+1, device_id=?6 WHERE id=?1",
            params![
                occ.id,
                planned.planned_payment_cents,
                planned.planned_principal_cents,
                planned.planned_interest_cents,
                now,
                dev,
            ],
        )?;
    }
    Ok(candidates.len())
}

pub(crate) fn recalc_to_last_pending(conn: &Connection, loan: &Loan) -> Result<usize> {
    let pending = pending_occurrences(conn, &loan.id)?;
    let target = match pending.last() {
        Some(occ) => occ.period_number,
        None => last_paid_period(&all_occurrences(conn, &loan.id)?),
    };
    recalc_pending(conn, loan, target)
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

fn available_leg_id(conn: &Connection, seed: &str) -> Result<String> {
    let base = deterministic_uuid(seed);
    let exists = |conn: &Connection, id: &str| -> Result<bool> {
        Ok(conn
            .query_row(
                "SELECT 1 FROM transactions WHERE id=?1",
                params![id],
                |_| Ok(true),
            )
            .optional()?
            .is_some())
    };
    if !exists(conn, &base)? {
        return Ok(base);
    }
    for n in 0..1024 {
        let candidate = deterministic_uuid(&format!("{seed}|retry|{n}"));
        if !exists(conn, &candidate)? {
            return Ok(candidate);
        }
    }
    Err(AppError::coded(
        "loan.schedule-invalid",
        "还款流水编号搜索耗尽",
    ))
}

fn write_pay(
    conn: &Connection,
    loan: &Loan,
    occurrence: &LoanOccurrence,
    amounts: &PayAmounts,
) -> Result<(PayOccurrenceResult, Vec<LegCommandRow>)> {
    let payment_cents = amounts.payment_cents;
    let interest_cents = amounts.interest_cents;
    let principal_cents = amounts.principal_cents;
    let payment_tx_id = available_leg_id(
        conn,
        &format!(
            "loan-occurrence|{}|{}|payment",
            loan.id, occurrence.period_number
        ),
    )?;
    let interest_tx_id = if interest_cents > 0 {
        Some(available_leg_id(
            conn,
            &format!(
                "loan-occurrence|{}|{}|interest",
                loan.id, occurrence.period_number
            ),
        )?)
    } else {
        None
    };
    let payment_norm = insert_leg(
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
    let mut leg_rows = vec![leg_command_row(&payment_tx_id, &payment_norm)];
    if let Some(interest_id) = &interest_tx_id {
        let interest_norm = insert_leg(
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
        leg_rows.push(leg_command_row(interest_id, &interest_norm));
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
    recalc_to_last_pending(conn, loan)?;
    maybe_mark_paid_off(conn, loan)?;
    Ok((
        PayOccurrenceResult {
            occurrence_id: occurrence.id.clone(),
            payment_tx_id,
            interest_tx_id,
            payment_cents,
            interest_cents,
            principal_cents,
        },
        leg_rows,
    ))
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
        let rows = all_occurrences(conn, &loan.id)?;
        ensure_earliest_pending(&rows, &occurrence)?;
        let is_final_pending = !rows
            .iter()
            .any(|o| o.status.as_str() == "pending" && o.period_number > occurrence.period_number);
        if is_final_pending {
            let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
            if principal_cents != remaining {
                let difference = principal_cents - remaining;
                return Err(AppError::codedp(
                    "loan.occurrence-final-principal-mismatch",
                    format!(
                        "末期还本（{principal_cents}）与剩余债务（{remaining}）不一致，差额 {difference}: {occurrence_id}"
                    ),
                    &[
                        principal_cents.to_string().as_str(),
                        remaining.to_string().as_str(),
                        difference.to_string().as_str(),
                        occurrence_id,
                    ],
                ));
            }
        }
        let (result, legs) = write_pay(
            conn,
            &loan,
            &occurrence,
            &PayAmounts {
                payment_cents,
                interest_cents,
                principal_cents,
                date: date.clone(),
                currency_code: currency_code.clone(),
            },
        )?;
        record_local(
            conn,
            LoanCommand::PayOccurrence {
                loan_id: loan.id.clone(),
                occurrence_id: occurrence.id.clone(),
                legs,
                payment_cents: result.payment_cents,
                interest_cents: result.interest_cents,
                principal_cents: result.principal_cents,
                date,
                occurrences: snapshot_occurrences(conn, &loan.id)?,
                loan_status: snapshot_loan_status(conn, &loan.id)?,
            },
        )?;
        Ok(result)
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

pub(crate) fn write_cancel_paid(
    conn: &Connection,
    loan: &Loan,
    occurrence: &LoanOccurrence,
) -> Result<()> {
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
    recalc_to_last_pending(conn, loan)?;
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
        ensure_no_later_paid(conn, &loan.id, occurrence.period_number, &occurrence.id)?;
        let legs = leg_delete_rows(
            conn,
            &[
                occurrence.payment_tx_id.clone(),
                occurrence.interest_tx_id.clone(),
            ],
        )?;
        write_cancel_paid(conn, &loan, &occurrence)?;
        record_local(
            conn,
            LoanCommand::CancelPaidOccurrence {
                loan_id: loan.id.clone(),
                occurrence_id: occurrence.id.clone(),
                legs,
                occurrences: snapshot_occurrences(conn, &loan.id)?,
                loan_status: snapshot_loan_status(conn, &loan.id)?,
            },
        )?;
        Ok(())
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
        record_local(
            conn,
            LoanCommand::ChangeDefaultPaymentAccount {
                loan_id: loan_id.to_string(),
                account_id: new_account_id.to_string(),
            },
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
        record_local(
            conn,
            LoanCommand::Delete {
                loan_id: loan_id.to_string(),
            },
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

pub fn list_loans(conn: &Connection) -> Result<Vec<Loan>> {
    ensure_transaction(conn, || {
        let sql =
            format!("SELECT {LOAN_COLUMNS} FROM loans WHERE is_deleted=0 ORDER BY created_at, id");
        query_all(conn, &sql, [])
    })
}

pub fn list_rate_changes(conn: &Connection, loan_id: &str) -> Result<Vec<LoanRateChange>> {
    ensure_transaction(conn, || {
        require_loan_row(conn, loan_id, true)?;
        query_all(
            conn,
            "SELECT id,loan_id,effective_date,annual_rate_bps,note,created_at,updated_at,version,device_id,is_deleted \
             FROM loan_rate_changes WHERE loan_id=?1 AND is_deleted=0 ORDER BY effective_date, created_at",
            [loan_id],
        )
    })
}

pub fn list_prepayments(conn: &Connection, loan_id: &str) -> Result<Vec<LoanPrepayment>> {
    ensure_transaction(conn, || {
        require_loan_row(conn, loan_id, true)?;
        query_all(
            conn,
            "SELECT id,loan_id,prepayment_date,kind,principal_cents,accrued_interest_cents,fee_cents,strategy,payment_tx_id,interest_tx_id,fee_tx_id,created_at,updated_at,version,device_id,is_deleted \
             FROM loan_prepayments WHERE loan_id=?1 AND is_deleted=0 ORDER BY prepayment_date, created_at",
            [loan_id],
        )
    })
}

pub fn remaining_principal_cents(conn: &Connection, loan_id: &str) -> Result<i64> {
    ensure_transaction(conn, || {
        let loan = require_loan_row(conn, loan_id, false)?;
        remaining_from_debt_balance(conn, &loan.debt_account_id)
    })
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct LoanSummary {
    pub loan: Loan,
    pub current_annual_rate_bps: i64,
    pub remaining_principal_cents: i64,
    pub next_due_date: Option<String>,
    pub next_planned_payment_cents: Option<i64>,
    pub paid_principal_cents: i64,
    pub paid_interest_cents: i64,
    pub has_anomaly: bool,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct LoanDetail {
    pub loan: Loan,
    pub current_annual_rate_bps: i64,
    pub occurrences: Vec<LoanOccurrence>,
    pub rate_changes: Vec<LoanRateChange>,
    pub prepayments: Vec<LoanPrepayment>,
    pub reconciliation: crate::reconcile::LoanReconciliation,
    pub remaining_principal_cents: i64,
}

fn current_rate_bps(conn: &Connection, loan: &Loan) -> Result<i64> {
    let latest: Option<i64> = conn
        .query_row(
            "SELECT annual_rate_bps FROM loan_rate_changes \
             WHERE loan_id=?1 AND is_deleted=0 \
             ORDER BY effective_date DESC, created_at DESC, id DESC LIMIT 1",
            params![loan.id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(latest.unwrap_or(loan.annual_rate_bps))
}

fn summarize_inner(conn: &Connection, loan: Loan) -> Result<LoanSummary> {
    let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
    let occurrences = all_occurrences(conn, &loan.id)?;
    let next = occurrences
        .iter()
        .find(|occ| occ.status.as_str() == "pending");
    let mut paid_principal_cents = 0i64;
    let mut paid_interest_cents = 0i64;
    for occ in occurrences
        .iter()
        .filter(|occ| occ.status.as_str() == "paid")
    {
        let interest = occ
            .actual_interest_cents
            .unwrap_or(occ.planned_interest_cents);
        let payment = occ
            .actual_payment_cents
            .unwrap_or(occ.planned_payment_cents);
        paid_interest_cents += interest;
        paid_principal_cents += payment - interest;
    }
    for pre in list_prepayments(conn, &loan.id)? {
        paid_principal_cents += pre.principal_cents;
        paid_interest_cents += pre.accrued_interest_cents;
    }
    let reconciliation = crate::reconcile::detect_reconciliation(conn, &loan.id)?;
    let current = current_rate_bps(conn, &loan)?;
    Ok(LoanSummary {
        next_due_date: next.map(|occ| occ.due_date.clone()),
        next_planned_payment_cents: next.map(|occ| occ.planned_payment_cents),
        paid_principal_cents,
        paid_interest_cents,
        has_anomaly: !reconciliation.anomalous_occurrences.is_empty()
            || !reconciliation.anomalous_prepayments.is_empty()
            || reconciliation.balance_deviates,
        current_annual_rate_bps: current,
        loan,
        remaining_principal_cents: remaining,
    })
}

pub fn list_loan_summaries(conn: &Connection) -> Result<Vec<LoanSummary>> {
    ensure_transaction(conn, || {
        let loans = list_loans(conn)?;
        loans
            .into_iter()
            .map(|loan| summarize_inner(conn, loan))
            .collect()
    })
}

pub fn get_loan_detail(conn: &Connection, loan_id: &str) -> Result<LoanDetail> {
    ensure_transaction(conn, || {
        let loan = require_loan_row(conn, loan_id, false)?;
        let current = current_rate_bps(conn, &loan)?;
        let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
        let occ_sql = format!(
            "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
             WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number"
        );
        let occurrences: Vec<LoanOccurrence> = query_all(conn, &occ_sql, [loan_id])?;
        let rate_changes: Vec<LoanRateChange> = query_all(
            conn,
            "SELECT id,loan_id,effective_date,annual_rate_bps,note,created_at,updated_at,version,device_id,is_deleted \
             FROM loan_rate_changes WHERE loan_id=?1 AND is_deleted=0 ORDER BY effective_date, created_at",
            [loan_id],
        )?;
        let prepayments: Vec<LoanPrepayment> = query_all(
            conn,
            "SELECT id,loan_id,prepayment_date,kind,principal_cents,accrued_interest_cents,fee_cents,strategy,payment_tx_id,interest_tx_id,fee_tx_id,created_at,updated_at,version,device_id,is_deleted \
             FROM loan_prepayments WHERE loan_id=?1 AND is_deleted=0 ORDER BY prepayment_date, created_at",
            [loan_id],
        )?;
        let reconciliation = crate::reconcile::detect_reconciliation(conn, loan_id)?;
        Ok(LoanDetail {
            current_annual_rate_bps: current,
            occurrences,
            rate_changes,
            prepayments,
            reconciliation,
            remaining_principal_cents: remaining,
            loan,
        })
    })
}

pub fn apply_rate_change(
    conn: &Connection,
    loan_id: &str,
    effective_date: &str,
    annual_rate_bps: i64,
    note: Option<&str>,
    notify: &mut dyn FnMut(),
) -> Result<String> {
    let event_id = ensure_transaction(conn, || {
        let loan = require_active_loan(conn, loan_id)?;
        parse_date(effective_date)?;
        if annual_rate_bps < 0 {
            return Err(AppError::coded("loan.rate-invalid", "年利率不能为负"));
        }
        let event_id = new_uuid();
        conn.execute(
            "INSERT INTO loan_rate_changes \
             (id,loan_id,effective_date,annual_rate_bps,note,is_deleted,version,device_id,created_at,updated_at) \
             VALUES (?1,?2,?3,?4,?5,0,1,?6,?7,?7)",
            params![
                event_id,
                loan_id,
                effective_date,
                annual_rate_bps,
                note,
                device_id(conn)?,
                now_iso(),
            ],
        )?;
        recalc_to_last_pending(conn, &loan)?;
        record_local(
            conn,
            LoanCommand::AddRateChange {
                event: RateChangeCommandRow {
                    id: event_id.clone(),
                    loan_id: loan_id.to_string(),
                    effective_date: effective_date.to_string(),
                    annual_rate_bps,
                    note: note.map(str::to_string),
                },
                occurrences: snapshot_occurrences(conn, loan_id)?,
                loan_status: snapshot_loan_status(conn, loan_id)?,
            },
        )?;
        Ok(event_id)
    })?;
    notify();
    Ok(event_id)
}

pub fn revoke_rate_change(
    conn: &Connection,
    event_id: &str,
    notify: &mut dyn FnMut(),
) -> Result<()> {
    ensure_transaction(conn, || {
        let loan_id: Option<String> = conn
            .query_row(
                "SELECT loan_id FROM loan_rate_changes WHERE id=?1 AND is_deleted=0",
                params![event_id],
                |r| r.get(0),
            )
            .optional()?;
        let loan_id = loan_id.ok_or_else(|| {
            AppError::codedp_not_found(
                "loan.rate-change-not-found",
                format!("利率变更事件不存在: {event_id}"),
                &[event_id],
            )
        })?;
        let loan = require_loan_row(conn, &loan_id, false)?;
        conn.execute(
            "UPDATE loan_rate_changes SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
            params![event_id, now_iso(), device_id(conn)?],
        )?;
        recalc_to_last_pending(conn, &loan)?;
        record_local(
            conn,
            LoanCommand::RevokeRateChange {
                event_id: event_id.to_string(),
                loan_id: loan.id.clone(),
                occurrences: snapshot_occurrences(conn, &loan.id)?,
                loan_status: snapshot_loan_status(conn, &loan.id)?,
            },
        )?;
        Ok(())
    })?;
    notify();
    Ok(())
}

struct PrepayPlan {
    schedule: Vec<PlannedOccurrence>,
    shorten_term_valid: bool,
    required_periods: Option<i64>,
    new_balance_cents: i64,
    remaining_periods_now: i64,
    current_total_interest_cents: i64,
}

fn compute_prepay_plan(
    conn: &Connection,
    loan: &Loan,
    principal_cents: i64,
    strategy: PrepaymentStrategy,
) -> Result<PrepayPlan> {
    if principal_cents <= 0 {
        return Err(AppError::coded(
            "loan.prepayment-principal-invalid",
            "提前还本金额必须大于 0",
        ));
    }
    let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
    if remaining <= 0 {
        return Err(AppError::coded(
            "loan.prepayment-zero-balance",
            "贷款剩余本金为 0，不可提前还款",
        ));
    }
    if principal_cents == remaining {
        return Err(AppError::codedp(
            "loan.prepayment-full-settlement-required",
            format!(
                "提前还本等于全部剩余债务（{remaining}），请改走全部提前结清: {}",
                loan.id
            ),
            &[remaining.to_string().as_str(), loan.id.as_str()],
        ));
    }
    if principal_cents > remaining {
        return Err(AppError::codedp(
            "loan.prepayment-principal-exceeds-remaining",
            format!("提前还本（{principal_cents}）超过剩余债务（{remaining}）"),
            &[
                principal_cents.to_string().as_str(),
                remaining.to_string().as_str(),
            ],
        ));
    }
    let rows = all_occurrences(conn, &loan.id)?;
    let last_paid = last_paid_period(&rows);
    let pending: Vec<LoanOccurrence> = rows
        .iter()
        .filter(|o| o.period_number > last_paid && o.status.as_str() == "pending")
        .cloned()
        .collect();
    if pending.is_empty() {
        return Err(AppError::codedp(
            "loan.occurrence-not-pending",
            format!("贷款没有待还期次: {}", loan.id),
            &[loan.id.as_str()],
        ));
    }
    let first_pending = pending[0].clone();
    let last_pending_period = pending
        .last()
        .map(|o| o.period_number)
        .unwrap_or(first_pending.period_number);
    let remaining_periods_now = last_pending_period - first_pending.period_number + 1;
    if pending.len() as i64 != remaining_periods_now {
        return Err(AppError::coded(
            "loan.schedule-invalid",
            "待还期次不连续，无法试算提前还款",
        ));
    }
    let current_total_interest_cents: i64 = pending.iter().map(|o| o.planned_interest_cents).sum();
    let new_balance_cents = remaining - principal_cents;
    let segments = build_rate_segments(conn, loan, &pending)?;
    let first_due = parse_date(&first_pending.due_date)?;
    let make_input = |term: ScheduleTerm| ScheduleInput {
        method: loan.repayment_method,
        start_principal_cents: new_balance_cents,
        start_period_number: first_pending.period_number,
        term,
        rate_segments: segments.clone(),
        first_repayment_date: first_due,
        repayment_day: loan.repayment_day as u32,
    };
    let build = |term: ScheduleTerm| {
        crate::engine::build_schedule(&make_input(term))
            .map_err(|e: EngineError| AppError::coded("loan.schedule-invalid", e.to_string()))
    };
    let (schedule, shorten_term_valid, required_periods) = match strategy {
        PrepaymentStrategy::ReducePayment => (
            build(ScheduleTerm::Periods(remaining_periods_now))?,
            true,
            None,
        ),
        PrepaymentStrategy::ShortenTerm => match loan.repayment_method {
            RepaymentMethod::EqualPayment => {
                let fixed = first_pending.planned_payment_cents;
                if fixed <= 0 {
                    (Vec::new(), false, Some(remaining_periods_now))
                } else {
                    match crate::engine::shorten_term(
                        &make_input(ScheduleTerm::FixedPayment(fixed)),
                        remaining_periods_now,
                    )
                    .map_err(|e: EngineError| {
                        AppError::coded("loan.schedule-invalid", e.to_string())
                    })? {
                        ShortenTermOutcome::Shortened(rows) => {
                            let count = rows.len() as i64;
                            (rows, true, Some(count))
                        }
                        ShortenTermOutcome::NotShortened {
                            required_periods, ..
                        } => (Vec::new(), false, Some(required_periods)),
                    }
                }
            }
            RepaymentMethod::EqualPrincipal => {
                let monthly_principal = first_pending.planned_principal_cents;
                if monthly_principal <= 0 {
                    (Vec::new(), false, Some(remaining_periods_now))
                } else {
                    let required = new_balance_cents.div_euclid(monthly_principal)
                        + if new_balance_cents.rem_euclid(monthly_principal) == 0 {
                            0
                        } else {
                            1
                        };
                    if required >= remaining_periods_now {
                        (Vec::new(), false, Some(required))
                    } else {
                        (
                            build(ScheduleTerm::Periods(required))?,
                            true,
                            Some(required),
                        )
                    }
                }
            }
            RepaymentMethod::InterestOnly => (Vec::new(), false, Some(remaining_periods_now)),
        },
    };
    Ok(PrepayPlan {
        schedule,
        shorten_term_valid,
        required_periods,
        new_balance_cents,
        remaining_periods_now,
        current_total_interest_cents,
    })
}

fn plan_preview(plan: &PrepayPlan) -> PrepaymentPreview {
    if plan.shorten_term_valid && !plan.schedule.is_empty() {
        let total_interest_after_cents: i64 =
            plan.schedule.iter().map(|r| r.planned_interest_cents).sum();
        PrepaymentPreview {
            new_payment_cents: plan.schedule.first().map(|r| r.planned_payment_cents),
            new_end_date: plan
                .schedule
                .last()
                .map(|r| r.due_date.format("%Y-%m-%d").to_string()),
            remaining_periods: plan.schedule.len() as i64,
            required_periods: plan.required_periods,
            shorten_term_valid: true,
            total_interest_after_cents,
            interest_saved_vs_now_cents: plan.current_total_interest_cents
                - total_interest_after_cents,
            new_balance_cents: plan.new_balance_cents,
            current_total_interest_cents: plan.current_total_interest_cents,
        }
    } else {
        PrepaymentPreview {
            new_payment_cents: None,
            new_end_date: None,
            remaining_periods: plan.remaining_periods_now,
            required_periods: plan.required_periods,
            shorten_term_valid: false,
            total_interest_after_cents: plan.current_total_interest_cents,
            interest_saved_vs_now_cents: 0,
            new_balance_cents: plan.new_balance_cents,
            current_total_interest_cents: plan.current_total_interest_cents,
        }
    }
}

pub fn preview_prepayment(
    conn: &Connection,
    loan_id: &str,
    principal_cents: i64,
    strategy: PrepaymentStrategy,
    accrued_interest_cents: i64,
    fee_cents: i64,
) -> Result<PrepaymentPreview> {
    ensure_transaction(conn, || {
        if accrued_interest_cents < 0 || fee_cents < 0 {
            return Err(AppError::coded(
                "loan.prepayment-invalid",
                "应计利息与手续费不能为负",
            ));
        }
        let loan = require_active_loan(conn, loan_id)?;
        let plan = compute_prepay_plan(conn, &loan, principal_cents, strategy)?;
        Ok(plan_preview(&plan))
    })
}

fn validate_prepay_amounts(
    conn: &Connection,
    accrued_interest_cents: i64,
    fee_cents: i64,
    fee_category_id: Option<&str>,
) -> Result<Option<String>> {
    if accrued_interest_cents < 0 || fee_cents < 0 {
        return Err(AppError::coded(
            "loan.prepayment-invalid",
            "应计利息与手续费不能为负",
        ));
    }
    if fee_cents == 0 {
        return Ok(None);
    }
    let category_id = fee_category_id.ok_or_else(|| {
        AppError::coded(
            "loan.fee-category-required",
            "手续费大于 0 时必须提供费用分类",
        )
    })?;
    validate_expense_category(conn, category_id, "loan.fee-category-invalid", "费用")?;
    Ok(Some(category_id.to_string()))
}

struct PrepayLegs {
    payment_tx_id: String,
    interest_tx_id: Option<String>,
    fee_tx_id: Option<String>,
    norms: Vec<writer::NormalizedRow>,
}

struct PrepayLegsInput<'a> {
    event_id: &'a str,
    payment_account_id: &'a str,
    currency_code: &'a str,
    date: &'a str,
    principal_cents: i64,
    accrued_interest_cents: i64,
    fee_cents: i64,
    fee_category_id: Option<&'a str>,
}

fn insert_prepay_legs(
    conn: &Connection,
    loan: &Loan,
    input: &PrepayLegsInput,
) -> Result<PrepayLegs> {
    let event_id = input.event_id;
    let payment_account_id = input.payment_account_id;
    let currency_code = input.currency_code;
    let date = input.date;
    let principal_cents = input.principal_cents;
    let accrued_interest_cents = input.accrued_interest_cents;
    let fee_cents = input.fee_cents;
    let fee_category_id = input.fee_category_id;
    let payment_tx_id = prepay_leg_id(event_id, "transfer");
    let mut norms = Vec::new();
    let payment_norm = insert_leg(
        conn,
        &LegSpec {
            tx_id: &payment_tx_id,
            kind: TransactionKind::Transfer,
            amount_cents: principal_cents + accrued_interest_cents,
            currency_code,
            account_id: payment_account_id,
            to_account_id: Some(&loan.debt_account_id),
            category_id: None,
            loan_id: &loan.id,
            date,
        },
    )?;
    norms.push(payment_norm);
    let interest_tx_id = if accrued_interest_cents > 0 {
        let tx_id = prepay_leg_id(event_id, "interest");
        let norm = insert_leg(
            conn,
            &LegSpec {
                tx_id: &tx_id,
                kind: TransactionKind::Expense,
                amount_cents: accrued_interest_cents,
                currency_code,
                account_id: &loan.debt_account_id,
                to_account_id: None,
                category_id: Some(&loan.interest_category_id),
                loan_id: &loan.id,
                date,
            },
        )?;
        norms.push(norm);
        Some(tx_id)
    } else {
        None
    };
    let fee_tx_id = if fee_cents > 0 {
        let tx_id = prepay_leg_id(event_id, "fee");
        let norm = insert_leg(
            conn,
            &LegSpec {
                tx_id: &tx_id,
                kind: TransactionKind::Expense,
                amount_cents: fee_cents,
                currency_code,
                account_id: payment_account_id,
                to_account_id: None,
                category_id: fee_category_id,
                loan_id: &loan.id,
                date,
            },
        )?;
        norms.push(norm);
        Some(tx_id)
    } else {
        None
    };
    Ok(PrepayLegs {
        payment_tx_id,
        interest_tx_id,
        fee_tx_id,
        norms,
    })
}

fn prepay_leg_rows(legs: &PrepayLegs) -> Result<Vec<LegCommandRow>> {
    let first = legs
        .norms
        .first()
        .ok_or_else(|| AppError::coded("loan.schedule-invalid", "提前还款月供腿归一化行缺失"))?;
    let mut rows = vec![leg_command_row(&legs.payment_tx_id, first)];
    let mut norms = legs.norms.iter().skip(1);
    if let Some(id) = &legs.interest_tx_id {
        let norm = norms.next().ok_or_else(|| {
            AppError::coded("loan.schedule-invalid", "提前还款利息腿归一化行缺失")
        })?;
        rows.push(leg_command_row(id, norm));
    }
    if let Some(id) = &legs.fee_tx_id {
        let norm = norms.next().ok_or_else(|| {
            AppError::coded("loan.schedule-invalid", "提前还款违约金腿归一化行缺失")
        })?;
        rows.push(leg_command_row(id, norm));
    }
    Ok(rows)
}

struct PrepaymentEventSpec<'a> {
    event_id: &'a str,
    date: &'a str,
    kind: PrepaymentKind,
    principal_cents: i64,
    accrued_interest_cents: i64,
    fee_cents: i64,
    strategy: Option<PrepaymentStrategy>,
}

fn insert_prepayment_event(
    conn: &Connection,
    loan_id: &str,
    legs: &PrepayLegs,
    spec: &PrepaymentEventSpec,
) -> Result<()> {
    let event_id = spec.event_id;
    let date = spec.date;
    let kind = spec.kind;
    let principal_cents = spec.principal_cents;
    let accrued_interest_cents = spec.accrued_interest_cents;
    let fee_cents = spec.fee_cents;
    let strategy = spec.strategy;
    conn.execute(
        "INSERT INTO loan_prepayments \
         (id,loan_id,prepayment_date,kind,principal_cents,accrued_interest_cents,fee_cents,strategy,payment_tx_id,interest_tx_id,fee_tx_id,is_deleted,version,device_id,created_at,updated_at) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,0,1,?12,?13,?13)",
        params![
            event_id,
            loan_id,
            date,
            kind.as_str(),
            principal_cents,
            accrued_interest_cents,
            fee_cents,
            strategy.map(|s| s.as_str()),
            legs.payment_tx_id,
            legs.interest_tx_id,
            legs.fee_tx_id,
            device_id(conn)?,
            now_iso(),
        ],
    )?;
    Ok(())
}

pub fn execute_prepayment(
    conn: &Connection,
    loan_id: &str,
    input: PrepayInput,
    notify: &mut dyn FnMut(),
) -> Result<PrepayResult> {
    let result = ensure_transaction(conn, || {
        let loan = require_active_loan(conn, loan_id)?;
        parse_date(&input.prepayment_date)?;
        let fee_category_id = validate_prepay_amounts(
            conn,
            input.accrued_interest_cents,
            input.fee_cents,
            input.fee_category_id.as_deref(),
        )?;
        validate_interest_category(conn, &loan.interest_category_id)?;
        let currency_code = debt_currency(conn, &loan)?;
        let payment_account_id = input
            .payment_account_id
            .clone()
            .unwrap_or_else(|| loan.default_payment_account_id.clone());
        validate_payment_account(
            conn,
            &payment_account_id,
            &loan.debt_account_id,
            &currency_code,
        )?;
        let plan = compute_prepay_plan(conn, &loan, input.principal_cents, input.strategy)?;
        if !plan.shorten_term_valid {
            let required = plan.required_periods.unwrap_or(plan.remaining_periods_now);
            return Err(AppError::codedp(
                "loan.prepayment-shorten-term-invalid",
                format!(
                    "按原月供需要 {required} 期，不少于剩余 {} 期，缩短期限无效果，请改选减少月供",
                    plan.remaining_periods_now
                ),
                &[
                    required.to_string().as_str(),
                    plan.remaining_periods_now.to_string().as_str(),
                ],
            ));
        }
        let event_id = new_uuid();
        let legs = insert_prepay_legs(
            conn,
            &loan,
            &PrepayLegsInput {
                event_id: &event_id,
                payment_account_id: &payment_account_id,
                currency_code: &currency_code,
                date: &input.prepayment_date,
                principal_cents: input.principal_cents,
                accrued_interest_cents: input.accrued_interest_cents,
                fee_cents: input.fee_cents,
                fee_category_id: fee_category_id.as_deref(),
            },
        )?;
        let balance_after = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
        if balance_after != plan.new_balance_cents {
            return Err(AppError::codedp(
                "loan.prepayment-balance-mismatch",
                format!(
                    "提前还款后剩余债务（{balance_after}）与预期（{}）不一致",
                    plan.new_balance_cents
                ),
                &[
                    balance_after.to_string().as_str(),
                    plan.new_balance_cents.to_string().as_str(),
                ],
            ));
        }
        insert_prepayment_event(
            conn,
            loan_id,
            &legs,
            &PrepaymentEventSpec {
                event_id: &event_id,
                date: &input.prepayment_date,
                kind: PrepaymentKind::Partial,
                principal_cents: input.principal_cents,
                accrued_interest_cents: input.accrued_interest_cents,
                fee_cents: input.fee_cents,
                strategy: Some(input.strategy),
            },
        )?;
        let Some(last_planned) = plan.schedule.last() else {
            return Err(AppError::coded(
                "loan.schedule-invalid",
                "有效提前还款计划不能为空",
            ));
        };
        let target_end = last_planned.period_number;
        recalc_pending_inner(conn, &loan, target_end, Some(&plan.schedule))?;
        let leg_rows = prepay_leg_rows(&legs)?;
        record_local(
            conn,
            LoanCommand::Prepay {
                event: PrepaymentCommandRow {
                    id: event_id.clone(),
                    loan_id: loan.id.clone(),
                    prepayment_date: input.prepayment_date.clone(),
                    kind: PrepaymentKind::Partial.as_str().to_string(),
                    principal_cents: input.principal_cents,
                    accrued_interest_cents: input.accrued_interest_cents,
                    fee_cents: input.fee_cents,
                    strategy: Some(input.strategy.as_str().to_string()),
                    payment_tx_id: legs.payment_tx_id.clone(),
                    interest_tx_id: legs.interest_tx_id.clone(),
                    fee_tx_id: legs.fee_tx_id.clone(),
                },
                legs: leg_rows,
                occurrences: snapshot_occurrences(conn, &loan.id)?,
                loan_status: snapshot_loan_status(conn, &loan.id)?,
            },
        )?;
        Ok(PrepayResult {
            prepayment_id: event_id,
            payment_tx_id: legs.payment_tx_id,
            interest_tx_id: legs.interest_tx_id,
            fee_tx_id: legs.fee_tx_id,
            principal_cents: input.principal_cents,
            accrued_interest_cents: input.accrued_interest_cents,
            fee_cents: input.fee_cents,
            new_balance_cents: plan.new_balance_cents,
            new_end_date: plan
                .schedule
                .last()
                .map(|r| r.due_date.format("%Y-%m-%d").to_string()),
            remaining_periods: plan.schedule.len() as i64,
        })
    })?;
    notify();
    Ok(result)
}

#[allow(clippy::too_many_arguments)]
pub fn settle_loan(
    conn: &Connection,
    loan_id: &str,
    prepayment_date: &str,
    accrued_interest_cents: i64,
    fee_cents: i64,
    fee_category_id: Option<&str>,
    payment_account_id: Option<&str>,
    notify: &mut dyn FnMut(),
) -> Result<PrepayResult> {
    let result = ensure_transaction(conn, || {
        let loan = require_active_loan(conn, loan_id)?;
        parse_date(prepayment_date)?;
        let fee_category_id =
            validate_prepay_amounts(conn, accrued_interest_cents, fee_cents, fee_category_id)?;
        validate_interest_category(conn, &loan.interest_category_id)?;
        let currency_code = debt_currency(conn, &loan)?;
        let payment_account_id = payment_account_id
            .map(str::to_string)
            .unwrap_or_else(|| loan.default_payment_account_id.clone());
        validate_payment_account(
            conn,
            &payment_account_id,
            &loan.debt_account_id,
            &currency_code,
        )?;
        let principal_cents = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
        if principal_cents <= 0 {
            return Err(AppError::coded(
                "loan.settlement-zero-balance",
                "贷款剩余债务为 0，无需结清",
            ));
        }
        let event_id = new_uuid();
        let legs = insert_prepay_legs(
            conn,
            &loan,
            &PrepayLegsInput {
                event_id: &event_id,
                payment_account_id: &payment_account_id,
                currency_code: &currency_code,
                date: prepayment_date,
                principal_cents,
                accrued_interest_cents,
                fee_cents,
                fee_category_id: fee_category_id.as_deref(),
            },
        )?;
        let balance_after = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
        if balance_after != 0 {
            return Err(AppError::codedp(
                "loan.settlement-balance-not-zero",
                format!("全部结清后债务余额仍为 {balance_after}，未精确归零"),
                &[balance_after.to_string().as_str()],
            ));
        }
        insert_prepayment_event(
            conn,
            loan_id,
            &legs,
            &PrepaymentEventSpec {
                event_id: &event_id,
                date: prepayment_date,
                kind: PrepaymentKind::FullSettlement,
                principal_cents,
                accrued_interest_cents,
                fee_cents,
                strategy: None,
            },
        )?;
        let last_paid = last_paid_period(&all_occurrences(conn, loan_id)?);
        recalc_pending(conn, &loan, last_paid)?;
        conn.execute(
            "UPDATE loans SET status='paid_off', updated_at=?2, version=version+1, device_id=?3 WHERE id=?1 AND is_deleted=0",
            params![loan_id, now_iso(), device_id(conn)?],
        )?;
        let leg_rows = prepay_leg_rows(&legs)?;
        record_local(
            conn,
            LoanCommand::Prepay {
                event: PrepaymentCommandRow {
                    id: event_id.clone(),
                    loan_id: loan.id.clone(),
                    prepayment_date: prepayment_date.to_string(),
                    kind: PrepaymentKind::FullSettlement.as_str().to_string(),
                    principal_cents,
                    accrued_interest_cents,
                    fee_cents,
                    strategy: None,
                    payment_tx_id: legs.payment_tx_id.clone(),
                    interest_tx_id: legs.interest_tx_id.clone(),
                    fee_tx_id: legs.fee_tx_id.clone(),
                },
                legs: leg_rows,
                occurrences: snapshot_occurrences(conn, loan_id)?,
                loan_status: snapshot_loan_status(conn, loan_id)?,
            },
        )?;
        Ok(PrepayResult {
            prepayment_id: event_id,
            payment_tx_id: legs.payment_tx_id,
            interest_tx_id: legs.interest_tx_id,
            fee_tx_id: legs.fee_tx_id,
            principal_cents,
            accrued_interest_cents,
            fee_cents,
            new_balance_cents: 0,
            new_end_date: None,
            remaining_periods: 0,
        })
    })?;
    notify();
    Ok(result)
}

struct PrepaymentRow {
    loan_id: String,
    kind: String,
    payment_tx_id: Option<String>,
    interest_tx_id: Option<String>,
    fee_tx_id: Option<String>,
}

pub fn revoke_prepayment(
    conn: &Connection,
    prepayment_id: &str,
    notify: &mut dyn FnMut(),
) -> Result<()> {
    ensure_transaction(conn, || {
        let row: Option<PrepaymentRow> = conn
            .query_row(
                "SELECT loan_id,kind,payment_tx_id,interest_tx_id,fee_tx_id FROM loan_prepayments WHERE id=?1 AND is_deleted=0",
                params![prepayment_id],
                |r| {
                    Ok(PrepaymentRow {
                        loan_id: r.get(0)?,
                        kind: r.get(1)?,
                        payment_tx_id: r.get(2)?,
                        interest_tx_id: r.get(3)?,
                        fee_tx_id: r.get(4)?,
                    })
                },
            )
            .optional()?;
        let row = row.ok_or_else(|| {
            AppError::codedp_not_found(
                "loan.prepayment-not-found",
                format!("提前还款事件不存在: {prepayment_id}"),
                &[prepayment_id],
            )
        })?;
        let loan = require_loan_row(conn, &row.loan_id, false)?;
        let legs = leg_delete_rows(
            conn,
            &[
                row.payment_tx_id.clone(),
                row.interest_tx_id.clone(),
                row.fee_tx_id.clone(),
            ],
        )?;
        if let Some(tx_id) = &row.payment_tx_id {
            soft_delete_leg(conn, tx_id)?;
        }
        if let Some(tx_id) = &row.interest_tx_id {
            soft_delete_leg(conn, tx_id)?;
        }
        if let Some(tx_id) = &row.fee_tx_id {
            soft_delete_leg(conn, tx_id)?;
        }
        conn.execute(
            "UPDATE loan_prepayments SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
            params![prepayment_id, now_iso(), device_id(conn)?],
        )?;
        if row.kind == PrepaymentKind::FullSettlement.as_str() && loan.status.as_str() == "paid_off"
        {
            conn.execute(
                "UPDATE loans SET status='active', updated_at=?2, version=version+1, device_id=?3 WHERE id=?1 AND is_deleted=0",
                params![loan.id, now_iso(), device_id(conn)?],
            )?;
        }
        recalc_pending(conn, &loan, loan.total_periods)?;
        record_local(
            conn,
            LoanCommand::RevokePrepay {
                prepayment_id: prepayment_id.to_string(),
                loan_id: loan.id.clone(),
                legs,
                occurrences: snapshot_occurrences(conn, &loan.id)?,
                loan_status: snapshot_loan_status(conn, &loan.id)?,
            },
        )?;
        Ok(())
    })?;
    notify();
    Ok(())
}
