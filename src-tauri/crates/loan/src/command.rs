use std::borrow::Cow;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use ledger_accounts::AccountCommandRow;
use ledger_infra::db::{deterministic_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::command::{ReplayEffect, SyncCommand};
use ledger_sync_protocol::device::device_id;
use ledger_sync_protocol::op::record_local as record_op;
use ledger_transaction::NormalizedTransaction;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::seams::balance::{RowAccounts, refresh_affected_balances};
use ledger_transaction::write::writer;

use crate::model::RepaymentMethod;

pub fn occurrence_row_id(loan_id: &str, period_number: i64) -> String {
    deterministic_uuid(&format!("loan-occurrence-row|{loan_id}|{period_number}"))
}

pub fn occurrence_idempotency_key(loan_id: &str, period_number: i64) -> String {
    format!("loan-occurrence|{loan_id}|{period_number}")
}

pub fn payment_leg_id(loan_id: &str, period_number: i64) -> String {
    deterministic_uuid(&format!(
        "loan-occurrence|{loan_id}|{period_number}|payment"
    ))
}

pub fn interest_leg_id(loan_id: &str, period_number: i64) -> String {
    deterministic_uuid(&format!(
        "loan-occurrence|{loan_id}|{period_number}|interest"
    ))
}

pub fn disbursement_leg_id(loan_id: &str) -> String {
    deterministic_uuid(&format!("loan-disburse|{loan_id}"))
}

pub fn prepay_leg_id(event_id: &str, leg: &str) -> String {
    deterministic_uuid(&format!("loan-prepay|{event_id}|{leg}"))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LoanCommandRow {
    pub id: String,
    pub name: String,
    pub debt_account_id: String,
    pub default_payment_account_id: String,
    pub interest_category_id: String,
    pub repayment_method: RepaymentMethod,
    pub initial_principal_cents: i64,
    pub annual_rate_bps: i64,
    pub total_periods: i64,
    pub repayment_day: i64,
    pub first_repayment_date: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OccurrenceCommandRow {
    pub id: String,
    pub loan_id: String,
    pub period_number: i64,
    pub due_date: String,
    pub planned_payment_cents: i64,
    pub planned_principal_cents: i64,
    pub planned_interest_cents: i64,
    pub actual_payment_cents: Option<i64>,
    pub actual_interest_cents: Option<i64>,
    pub status: String,
    pub payment_tx_id: Option<String>,
    pub interest_tx_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LegCommandRow {
    pub id: String,
    pub row: NormalizedTransaction,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LegDeleteRow {
    pub tx_id: String,
    pub account_id: Option<String>,
    pub to_account_id: Option<String>,
    pub funding_account_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DebtAccountCommandRow {
    pub id: String,
    pub row: AccountCommandRow,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RateChangeCommandRow {
    pub id: String,
    pub loan_id: String,
    pub effective_date: String,
    pub annual_rate_bps: i64,
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PrepaymentCommandRow {
    pub id: String,
    pub loan_id: String,
    pub prepayment_date: String,
    pub kind: String,
    pub principal_cents: i64,
    pub accrued_interest_cents: i64,
    pub fee_cents: i64,
    pub strategy: Option<String>,
    pub payment_tx_id: String,
    pub interest_tx_id: Option<String>,
    pub fee_tx_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
#[allow(clippy::large_enum_variant)]
pub enum LoanCommand {
    Create {
        loan: LoanCommandRow,
        debt_account: Option<DebtAccountCommandRow>,
        disbursement_leg: Option<LegCommandRow>,
        occurrences: Vec<OccurrenceCommandRow>,
    },
    ChangeDefaultPaymentAccount {
        loan_id: String,
        account_id: String,
    },
    Delete {
        loan_id: String,
    },
    PayOccurrence {
        loan_id: String,
        occurrence_id: String,
        legs: Vec<LegCommandRow>,
        payment_cents: i64,
        interest_cents: i64,
        principal_cents: i64,
        date: String,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    CancelPaidOccurrence {
        loan_id: String,
        occurrence_id: String,
        legs: Vec<LegDeleteRow>,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    AddRateChange {
        event: RateChangeCommandRow,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    RevokeRateChange {
        event_id: String,
        loan_id: String,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    Prepay {
        event: PrepaymentCommandRow,
        legs: Vec<LegCommandRow>,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    RevokePrepay {
        prepayment_id: String,
        loan_id: String,
        legs: Vec<LegDeleteRow>,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    RepairMissingLeg {
        loan_id: String,
        occurrence_id: String,
        leg: String,
        leg_tx_id: String,
        resurrected: bool,
        leg_row: LegCommandRow,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    RevokeResidualLeg {
        loan_id: String,
        occurrence_id: String,
        legs: Vec<LegDeleteRow>,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    RepairPrepaymentMissingLeg {
        loan_id: String,
        prepayment_id: String,
        leg: String,
        leg_tx_id: String,
        resurrected: bool,
        leg_row: LegCommandRow,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
    RepairAmountDrift {
        loan_id: String,
        occurrence_id: String,
        mode: crate::RepairDriftMode,
        legs_to_delete: Vec<LegDeleteRow>,
        new_legs: Vec<LegCommandRow>,
        occurrences: Vec<OccurrenceCommandRow>,
        loan_status: String,
    },
}

impl LoanCommand {
    pub fn subject_id(&self) -> &str {
        match self {
            LoanCommand::Create { loan, .. } => &loan.id,
            LoanCommand::ChangeDefaultPaymentAccount { loan_id, .. }
            | LoanCommand::Delete { loan_id }
            | LoanCommand::PayOccurrence { loan_id, .. }
            | LoanCommand::CancelPaidOccurrence { loan_id, .. }
            | LoanCommand::RevokeRateChange { loan_id, .. }
            | LoanCommand::RevokePrepay { loan_id, .. }
            | LoanCommand::RepairMissingLeg { loan_id, .. }
            | LoanCommand::RevokeResidualLeg { loan_id, .. }
            | LoanCommand::RepairPrepaymentMissingLeg { loan_id, .. }
            | LoanCommand::RepairAmountDrift { loan_id, .. } => loan_id,
            LoanCommand::AddRateChange { event, .. } => &event.loan_id,
            LoanCommand::Prepay { event, .. } => &event.loan_id,
        }
    }
}

impl SyncCommand for LoanCommand {
    const ENTITY: &'static str = "loan";

    fn subject(&self) -> Option<Cow<'_, str>> {
        Some(Cow::Borrowed(self.subject_id()))
    }
}

pub(crate) fn record_local(conn: &Connection, command: LoanCommand) -> Result<()> {
    record_op(conn, &command)?;
    Ok(())
}

fn transaction_exists(conn: &Connection, tx_id: &str) -> Result<bool> {
    let hit: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM transactions WHERE id=?1",
            params![tx_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(hit.is_some())
}

fn replay_insert_leg(conn: &Connection, leg: &LegCommandRow) -> Result<bool> {
    if transaction_exists(conn, &leg.id)? {
        return Ok(false);
    }
    writer::validate_accounts_alive(
        conn,
        leg.row.account_id.as_deref(),
        leg.row.to_account_id.as_deref(),
        leg.row.funding_account_id.as_deref(),
        &[],
    )?;
    writer::validate_currency_consistency(
        conn,
        leg.row.account_id.as_deref(),
        leg.row.to_account_id.as_deref(),
        &leg.row.currency_code,
    )?;
    if leg.row.kind == TransactionKind::Expense
        && let Some(category_id) = &leg.row.category_id
    {
        let alive: bool = conn
            .query_row(
                "SELECT 1 FROM categories WHERE id=?1 AND is_deleted=0",
                params![category_id],
                |_| Ok(true),
            )
            .optional()?
            .is_some();
        if !alive {
            return Err(AppError::codedp_not_found(
                "category.not-found",
                format!("分类不存在或已删除: {category_id}"),
                &[category_id.as_str()],
            ));
        }
    }
    let norm = writer::NormalizedRow::try_from(&leg.row)?;
    writer::insert_row_with_id(conn, &leg.id, &norm)?;
    Ok(true)
}

fn leg_is_alive(conn: &Connection, tx_id: &str) -> Result<bool> {
    let deleted: Option<i64> = conn
        .query_row(
            "SELECT is_deleted FROM transactions WHERE id=?1",
            params![tx_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(deleted == Some(0))
}

fn require_account_alive(conn: &Connection, account_id: &str) -> Result<()> {
    let alive: bool = conn
        .query_row(
            "SELECT 1 FROM accounts WHERE id=?1 AND is_deleted=0",
            params![account_id],
            |_| Ok(true),
        )
        .optional()?
        .is_some();
    if !alive {
        return Err(AppError::codedp_not_found(
            "account.not-found",
            format!("账户不存在或已删除: {account_id}"),
            &[account_id],
        ));
    }
    Ok(())
}

fn apply_occurrence_rows(conn: &Connection, rows: &[OccurrenceCommandRow]) -> Result<()> {
    let now = now_iso();
    let dev = device_id(conn)?;
    for row in rows {
        let existing: Option<i64> = conn
            .query_row(
                "SELECT is_deleted FROM loan_occurrences WHERE id=?1",
                params![row.id],
                |r| r.get(0),
            )
            .optional()?;
        match existing {
            None => {
                conn.execute(
                    "INSERT INTO loan_occurrences \
                     (id,loan_id,period_number,due_date,planned_payment_cents,planned_principal_cents,\
                     planned_interest_cents,actual_payment_cents,actual_interest_cents,status,payment_tx_id,interest_tx_id,idempotency_key,\
                     is_deleted,version,device_id,created_at,updated_at) \
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,0,1,?14,?15,?15)",
                    params![
                        row.id,
                        row.loan_id,
                        row.period_number,
                        row.due_date,
                        row.planned_payment_cents,
                        row.planned_principal_cents,
                        row.planned_interest_cents,
                        row.actual_payment_cents,
                        row.actual_interest_cents,
                        row.status,
                        row.payment_tx_id,
                        row.interest_tx_id,
                        occurrence_idempotency_key(&row.loan_id, row.period_number),
                        dev,
                        now,
                    ],
                )?;
            }
            Some(0) => {
                conn.execute(
                    "UPDATE loan_occurrences SET due_date=?2, planned_payment_cents=?3, \
                     planned_principal_cents=?4, planned_interest_cents=?5, \
                     actual_payment_cents=?6, actual_interest_cents=?7, status=?8, \
                     payment_tx_id=?9, interest_tx_id=?10, updated_at=?11, version=version+1, \
                     device_id=?12 WHERE id=?1",
                    params![
                        row.id,
                        row.due_date,
                        row.planned_payment_cents,
                        row.planned_principal_cents,
                        row.planned_interest_cents,
                        row.actual_payment_cents,
                        row.actual_interest_cents,
                        row.status,
                        row.payment_tx_id,
                        row.interest_tx_id,
                        now,
                        dev,
                    ],
                )?;
            }
            Some(_) => {}
        }
    }
    Ok(())
}

fn set_loan_status(conn: &Connection, loan_id: &str, status: &str) -> Result<()> {
    conn.execute(
        "UPDATE loans SET status=?2, updated_at=?3, version=version+1, device_id=?4 \
         WHERE id=?1 AND is_deleted=0",
        params![loan_id, status, now_iso(), device_id(conn)?],
    )?;
    Ok(())
}

fn replay_soft_delete_legs(conn: &Connection, legs: &[LegDeleteRow]) -> Result<()> {
    for leg in legs {
        let deleted: Option<i64> = conn
            .query_row(
                "SELECT is_deleted FROM transactions WHERE id=?1",
                params![leg.tx_id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(deleted) = deleted else {
            continue;
        };
        if deleted != 0 {
            continue;
        }
        conn.execute(
            "UPDATE transactions SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
            params![leg.tx_id, now_iso(), device_id(conn)?],
        )?;
        refresh_affected_balances(
            conn,
            Some(RowAccounts {
                account_id: leg.account_id.as_deref(),
                to_account_id: leg.to_account_id.as_deref(),
                funding_account_id: leg.funding_account_id.as_deref(),
                funding_items: &[],
            }),
            None,
        )?;
    }
    Ok(())
}

fn replay_create(
    conn: &Connection,
    loan: &LoanCommandRow,
    debt_account: &Option<DebtAccountCommandRow>,
    disbursement_leg: &Option<LegCommandRow>,
    occurrences: &[OccurrenceCommandRow],
) -> Result<ReplayEffect> {
    let loan_exists: bool = conn
        .query_row("SELECT 1 FROM loans WHERE id=?1", params![loan.id], |_| {
            Ok(true)
        })
        .optional()?
        .is_some();
    if loan_exists {
        return Ok(ReplayEffect::IdempotentHit);
    }
    if let Some(debt) = debt_account {
        let account_exists: bool = conn
            .query_row(
                "SELECT 1 FROM accounts WHERE id=?1",
                params![debt.id],
                |_| Ok(true),
            )
            .optional()?
            .is_some();
        if !account_exists {
            ledger_accounts::replay_command(
                conn,
                &ledger_accounts::AccountCommand::Create {
                    id: debt.id.clone(),
                    row: debt.row.clone(),
                },
            )?;
        }
    }
    require_account_alive(conn, &loan.debt_account_id)?;
    require_account_alive(conn, &loan.default_payment_account_id)?;
    let now = now_iso();
    conn.execute(
        "INSERT INTO loans \
         (id,name,debt_account_id,default_payment_account_id,interest_category_id,\
         repayment_method,initial_principal_cents,annual_rate_bps,total_periods,\
         repayment_day,first_repayment_date,status,is_deleted,version,device_id,\
         created_at,updated_at) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,0,1,?13,?14,?14)",
        params![
            loan.id,
            loan.name,
            loan.debt_account_id,
            loan.default_payment_account_id,
            loan.interest_category_id,
            loan.repayment_method.as_str(),
            loan.initial_principal_cents,
            loan.annual_rate_bps,
            loan.total_periods,
            loan.repayment_day,
            loan.first_repayment_date,
            loan.status,
            device_id(conn)?,
            now,
        ],
    )?;
    apply_occurrence_rows(conn, occurrences)?;
    if let Some(leg) = disbursement_leg {
        replay_insert_leg(conn, leg)?;
    }
    Ok(ReplayEffect::Applied)
}

fn replay_change_default_payment_account(
    conn: &Connection,
    loan_id: &str,
    account_id: &str,
) -> Result<ReplayEffect> {
    let debt_account_id: Option<String> = conn
        .query_row(
            "SELECT debt_account_id FROM loans WHERE id=?1 AND is_deleted=0",
            params![loan_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(debt_account_id) = debt_account_id else {
        return Err(AppError::codedp_not_found(
            "loan.not-found",
            format!("贷款不存在: {loan_id}"),
            &[loan_id],
        ));
    };
    let account_currency: Option<(String, i64)> = conn
        .query_row(
            "SELECT currency_code,is_hidden FROM accounts WHERE id=?1 AND is_deleted=0",
            params![account_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((account_currency, is_hidden)) = account_currency else {
        return Err(AppError::codedp_not_found(
            "account.not-found",
            format!("账户不存在或已删除: {account_id}"),
            &[account_id],
        ));
    };
    if is_hidden != 0 {
        return Err(AppError::codedp(
            "loan.payment-account-black-hole",
            format!("黑洞账户不能作为默认扣款账户: {account_id}"),
            &[account_id],
        ));
    }
    let debt_currency: Option<String> = conn
        .query_row(
            "SELECT currency_code FROM accounts WHERE id=?1",
            params![debt_account_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(debt_currency) = debt_currency
        && account_currency != debt_currency
    {
        return Err(AppError::codedp(
            "loan.payment-account-currency-mismatch",
            format!(
                "默认扣款账户币种（{account_currency}）与贷款币种（{debt_currency}）不一致: {account_id}"
            ),
            &[
                account_currency.as_str(),
                debt_currency.as_str(),
                account_id,
            ],
        ));
    }
    conn.execute(
        "UPDATE loans SET default_payment_account_id=?2, updated_at=?3, version=version+1, \
         device_id=?4 WHERE id=?1 AND is_deleted=0",
        params![loan_id, account_id, now_iso(), device_id(conn)?],
    )?;
    Ok(ReplayEffect::Applied)
}

fn replay_delete(conn: &Connection, loan_id: &str) -> Result<ReplayEffect> {
    let deleted: Option<i64> = conn
        .query_row(
            "SELECT is_deleted FROM loans WHERE id=?1",
            params![loan_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(deleted) = deleted else {
        return Err(AppError::codedp_not_found(
            "loan.not-found",
            format!("贷款不存在: {loan_id}"),
            &[loan_id],
        ));
    };
    if deleted != 0 {
        return Ok(ReplayEffect::IdempotentHit);
    }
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
    Ok(ReplayEffect::Applied)
}

fn replay_pay(
    conn: &Connection,
    loan_id: &str,
    legs: &[LegCommandRow],
    occurrences: &[OccurrenceCommandRow],
    loan_status: &str,
) -> Result<ReplayEffect> {
    if let Some(first) = legs.first()
        && transaction_exists(conn, &first.id)?
    {
        if leg_is_alive(conn, &first.id)? {
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, loan_id, loan_status)?;
        }
        return Ok(ReplayEffect::IdempotentHit);
    }
    for leg in legs {
        replay_insert_leg(conn, leg)?;
    }
    apply_occurrence_rows(conn, occurrences)?;
    set_loan_status(conn, loan_id, loan_status)?;
    Ok(ReplayEffect::Applied)
}

fn apply_prepayment_event_row(conn: &Connection, event: &PrepaymentCommandRow) -> Result<()> {
    let event_exists: bool = conn
        .query_row(
            "SELECT 1 FROM loan_prepayments WHERE id=?1",
            params![event.id],
            |_| Ok(true),
        )
        .optional()?
        .is_some();
    if !event_exists {
        conn.execute(
            "INSERT INTO loan_prepayments \
             (id,loan_id,prepayment_date,kind,principal_cents,accrued_interest_cents,fee_cents,strategy,payment_tx_id,interest_tx_id,fee_tx_id,is_deleted,version,device_id,created_at,updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,0,1,?12,?13,?13)",
            params![
                event.id,
                event.loan_id,
                event.prepayment_date,
                event.kind,
                event.principal_cents,
                event.accrued_interest_cents,
                event.fee_cents,
                event.strategy,
                event.payment_tx_id,
                event.interest_tx_id,
                event.fee_tx_id,
                device_id(conn)?,
                now_iso(),
            ],
        )?;
    }
    Ok(())
}

fn replay_prepay(
    conn: &Connection,
    event: &PrepaymentCommandRow,
    legs: &[LegCommandRow],
    occurrences: &[OccurrenceCommandRow],
    loan_status: &str,
) -> Result<ReplayEffect> {
    if transaction_exists(conn, &event.payment_tx_id)? {
        if leg_is_alive(conn, &event.payment_tx_id)? {
            apply_prepayment_event_row(conn, event)?;
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, &event.loan_id, loan_status)?;
        }
        return Ok(ReplayEffect::IdempotentHit);
    }
    for leg in legs {
        replay_insert_leg(conn, leg)?;
    }
    apply_prepayment_event_row(conn, event)?;
    apply_occurrence_rows(conn, occurrences)?;
    set_loan_status(conn, &event.loan_id, loan_status)?;
    Ok(ReplayEffect::Applied)
}

fn replay_repair_leg(
    conn: &Connection,
    leg_tx_id: &str,
    resurrected: bool,
    leg_row: &LegCommandRow,
) -> Result<()> {
    struct LegStateRow {
        deleted: i64,
        account_id: Option<String>,
        to_account_id: Option<String>,
        funding_account_id: Option<String>,
    }
    let state: Option<LegStateRow> = conn
        .query_row(
            "SELECT is_deleted,account_id,to_account_id,funding_account_id FROM transactions WHERE id=?1",
            params![leg_tx_id],
            |r| {
                Ok(LegStateRow {
                    deleted: r.get(0)?,
                    account_id: r.get(1)?,
                    to_account_id: r.get(2)?,
                    funding_account_id: r.get(3)?,
                })
            },
        )
        .optional()?;
    match state {
        Some(LegStateRow {
            deleted: 1,
            account_id,
            to_account_id,
            funding_account_id,
        }) if resurrected => {
            conn.execute(
                "UPDATE transactions SET is_deleted=0, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1",
                params![leg_tx_id, now_iso(), device_id(conn)?],
            )?;
            refresh_affected_balances(
                conn,
                None,
                Some(RowAccounts {
                    account_id: account_id.as_deref(),
                    to_account_id: to_account_id.as_deref(),
                    funding_account_id: funding_account_id.as_deref(),
                    funding_items: &[],
                }),
            )?;
        }
        Some(_) => {}
        None => {
            replay_insert_leg(conn, leg_row)?;
        }
    }
    Ok(())
}

pub fn replay_command(conn: &Connection, command: &LoanCommand) -> Result<ReplayEffect> {
    match command {
        LoanCommand::Create {
            loan,
            debt_account,
            disbursement_leg,
            occurrences,
        } => replay_create(conn, loan, debt_account, disbursement_leg, occurrences),
        LoanCommand::ChangeDefaultPaymentAccount {
            loan_id,
            account_id,
        } => replay_change_default_payment_account(conn, loan_id, account_id),
        LoanCommand::Delete { loan_id } => replay_delete(conn, loan_id),
        LoanCommand::PayOccurrence {
            loan_id,
            legs,
            occurrences,
            loan_status,
            ..
        } => replay_pay(conn, loan_id, legs, occurrences, loan_status),
        LoanCommand::CancelPaidOccurrence {
            loan_id,
            legs,
            occurrences,
            loan_status,
            ..
        } => {
            replay_soft_delete_legs(conn, legs)?;
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, loan_id, loan_status)?;
            Ok(ReplayEffect::Applied)
        }
        LoanCommand::AddRateChange {
            event,
            occurrences,
            loan_status,
        } => {
            let event_exists: bool = conn
                .query_row(
                    "SELECT 1 FROM loan_rate_changes WHERE id=?1",
                    params![event.id],
                    |_| Ok(true),
                )
                .optional()?
                .is_some();
            if !event_exists {
                conn.execute(
                    "INSERT INTO loan_rate_changes \
                     (id,loan_id,effective_date,annual_rate_bps,note,is_deleted,version,device_id,created_at,updated_at) \
                     VALUES (?1,?2,?3,?4,?5,0,1,?6,?7,?7)",
                    params![
                        event.id,
                        event.loan_id,
                        event.effective_date,
                        event.annual_rate_bps,
                        event.note,
                        device_id(conn)?,
                        now_iso(),
                    ],
                )?;
            }
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, &event.loan_id, loan_status)?;
            Ok(ReplayEffect::Applied)
        }
        LoanCommand::RevokeRateChange {
            event_id,
            loan_id,
            occurrences,
            loan_status,
        } => {
            conn.execute(
                "UPDATE loan_rate_changes SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1 AND is_deleted=0",
                params![event_id, now_iso(), device_id(conn)?],
            )?;
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, loan_id, loan_status)?;
            Ok(ReplayEffect::Applied)
        }
        LoanCommand::Prepay {
            event,
            legs,
            occurrences,
            loan_status,
        } => replay_prepay(conn, event, legs, occurrences, loan_status),
        LoanCommand::RevokePrepay {
            prepayment_id,
            loan_id,
            legs,
            occurrences,
            loan_status,
        } => {
            replay_soft_delete_legs(conn, legs)?;
            conn.execute(
                "UPDATE loan_prepayments SET is_deleted=1, updated_at=?2, version=version+1, device_id=?3 WHERE id=?1 AND is_deleted=0",
                params![prepayment_id, now_iso(), device_id(conn)?],
            )?;
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, loan_id, loan_status)?;
            Ok(ReplayEffect::Applied)
        }
        LoanCommand::RepairMissingLeg {
            loan_id,
            leg_tx_id,
            resurrected,
            leg_row,
            occurrences,
            loan_status,
            ..
        } => {
            replay_repair_leg(conn, leg_tx_id, *resurrected, leg_row)?;
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, loan_id, loan_status)?;
            Ok(ReplayEffect::Applied)
        }
        LoanCommand::RevokeResidualLeg {
            loan_id,
            legs,
            occurrences,
            loan_status,
            ..
        } => {
            replay_soft_delete_legs(conn, legs)?;
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, loan_id, loan_status)?;
            Ok(ReplayEffect::Applied)
        }
        LoanCommand::RepairPrepaymentMissingLeg {
            loan_id,
            prepayment_id,
            leg,
            leg_tx_id,
            resurrected,
            leg_row,
            occurrences,
            loan_status,
        } => {
            replay_repair_leg(conn, leg_tx_id, *resurrected, leg_row)?;
            let column = match leg.as_str() {
                "interest" => "interest_tx_id",
                "fee" => "fee_tx_id",
                _ => "payment_tx_id",
            };
            conn.execute(
                &format!(
                    "UPDATE loan_prepayments SET {column}=?2, updated_at=?3, \
                     version=version+1, device_id=?4 WHERE id=?1"
                ),
                params![prepayment_id, leg_tx_id, now_iso(), device_id(conn)?],
            )?;
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, loan_id, loan_status)?;
            Ok(ReplayEffect::Applied)
        }
        LoanCommand::RepairAmountDrift {
            loan_id,
            legs_to_delete,
            new_legs,
            occurrences,
            loan_status,
            ..
        } => {
            replay_soft_delete_legs(conn, legs_to_delete)?;
            for leg in new_legs {
                replay_insert_leg(conn, leg)?;
            }
            apply_occurrence_rows(conn, occurrences)?;
            set_loan_status(conn, loan_id, loan_status)?;
            Ok(ReplayEffect::Applied)
        }
    }
}
