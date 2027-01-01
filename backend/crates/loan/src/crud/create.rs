use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension, params};

use ledger_accounts::{AccountCommandRow, AccountInput, AccountType};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::db::{new_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::write::writer;

use crate::command::{
    DebtAccountCommandRow, LoanCommand, LoanCommandRow, disbursement_leg_id,
    occurrence_idempotency_key, occurrence_row_id, record_local, snapshot_occurrences,
};
use crate::engine::{EngineError, PlannedOccurrence, RateSegment, ScheduleInput, ScheduleTerm};
use crate::legs::{LegSpec, insert_leg, leg_command_row};
use crate::model::{
    BalanceDiscrepancy, CreateLoanInput, CreateLoanMode, CreateLoanPreview, CreateLoanResult,
    DisbursementTarget, Loan,
};

use super::common::{
    AccountRole, parse_date, read_account_row, require_loan_row, validate_account,
    validate_interest_category,
};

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
        let norm = insert_leg(
            conn,
            &LegSpec {
                tx_id: &disbursement.tx_id,
                kind: TransactionKind::Transfer,
                amount_cents: disbursement.amount_cents,
                currency_code: &prepared.currency_code,
                account_id: &prepared.debt_account_id,
                to_account_id: Some(&disbursement.to_account_id),
                category_id: None,
                loan_id: &prepared.loan_id,
                date: &disbursement.date,
            },
        )?;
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
                validate_account(
                    conn,
                    &input.default_payment_account_id,
                    debt_account_id,
                    &row.currency_code,
                    AccountRole::Payment,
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
                validate_account(
                    conn,
                    &input.default_payment_account_id,
                    &pending_id,
                    currency_code,
                    AccountRole::Payment,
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
                validate_account(
                    conn,
                    &input.default_payment_account_id,
                    &pending_id,
                    currency_code,
                    AccountRole::Payment,
                )?;
                let (target_account_id, disburse_date) = match disbursement {
                    DisbursementTarget::FundingAccount { account_id, date } => {
                        parse_date(date)?;
                        validate_account(
                            conn,
                            account_id,
                            &pending_id,
                            currency_code,
                            AccountRole::Disbursement,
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
