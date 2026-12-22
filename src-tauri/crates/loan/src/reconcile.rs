use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use ledger_infra::db::query::query_all;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::db::{deterministic_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::seams::balance::{RowAccounts, refresh_affected_balances};
use ledger_transaction::{
    NormalizedTransaction, TransactionSource, TransactionSourceKind, TransactionSourceStatus,
};

use crate::command::{LegCommandRow, LoanCommand, record_local};
use crate::crud::{
    LegSpec, OCCURRENCE_COLUMNS, debt_currency, ensure_no_later_paid, insert_leg, leg_delete_rows,
    maybe_mark_paid_off, recalc_to_last_pending, remaining_from_debt_balance, require_loan_row,
    require_occurrence, snapshot_loan_status, snapshot_occurrences, soft_delete_leg,
    write_cancel_paid,
};
use crate::model::{Loan, LoanOccurrence};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReconcileLeg {
    Payment,
    Interest,
    Fee,
}

impl ReconcileLeg {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Payment => "payment",
            Self::Interest => "interest",
            Self::Fee => "fee",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReconcileAnomalyCode {
    MissingTransfer,
    MissingInterest,
    MissingFee,
    AmountDrift,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EntityReconciliation {
    pub entity_id: String,
    pub period_number: Option<i64>,
    pub anomalies: Vec<ReconcileAnomalyCode>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LoanReconciliation {
    pub loan_id: String,
    pub anomalous_occurrences: Vec<EntityReconciliation>,
    pub anomalous_prepayments: Vec<EntityReconciliation>,
    pub debt_balance_cents: i64,
    pub pending_principal_cents: i64,
    pub balance_deviation_cents: i64,
    pub balance_deviates: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RepairDriftMode {
    RecalcFromActuals,
    RestorePlanned,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RepairMissingLegResult {
    pub occurrence_id: String,
    pub leg: ReconcileLeg,
    pub leg_tx_id: String,
    pub resurrected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RepairPrepaymentMissingLegResult {
    pub prepayment_id: String,
    pub leg: ReconcileLeg,
    pub leg_tx_id: String,
    pub resurrected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RepairDriftResult {
    pub occurrence_id: String,
    pub mode: RepairDriftMode,
    pub payment_tx_id: Option<String>,
    pub interest_tx_id: Option<String>,
}

struct LegRow {
    amount_cents: i64,
    account_id: Option<String>,
    to_account_id: Option<String>,
    funding_account_id: Option<String>,
    is_deleted: bool,
}

fn read_leg(conn: &Connection, tx_id: &str) -> Result<Option<LegRow>> {
    conn.query_row(
        "SELECT amount_cents,account_id,to_account_id,funding_account_id,is_deleted \
         FROM transactions WHERE id=?1",
        params![tx_id],
        |r| {
            Ok(LegRow {
                amount_cents: r.get(0)?,
                account_id: r.get(1)?,
                to_account_id: r.get(2)?,
                funding_account_id: r.get(3)?,
                is_deleted: r.get::<_, i64>(4)? != 0,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}

fn leg_alive(row: &Option<LegRow>) -> bool {
    matches!(row, Some(r) if !r.is_deleted)
}

fn alive_leg_amount(row: &Option<LegRow>) -> Option<i64> {
    match row {
        Some(r) if !r.is_deleted => Some(r.amount_cents),
        _ => None,
    }
}

fn expected_payment(occ: &LoanOccurrence) -> i64 {
    occ.actual_payment_cents
        .unwrap_or(occ.planned_payment_cents)
}

fn expected_interest(occ: &LoanOccurrence) -> i64 {
    occ.actual_interest_cents
        .unwrap_or(occ.planned_interest_cents)
}

struct PrepaymentRow {
    id: String,
    principal_cents: i64,
    accrued_interest_cents: i64,
    fee_cents: i64,
    payment_tx_id: Option<String>,
    interest_tx_id: Option<String>,
    fee_tx_id: Option<String>,
}

fn read_prepayments(conn: &Connection, loan_id: &str) -> Result<Vec<PrepaymentRow>> {
    let mut stmt = conn.prepare(
        "SELECT id,principal_cents,accrued_interest_cents,fee_cents,payment_tx_id,interest_tx_id,fee_tx_id \
         FROM loan_prepayments WHERE loan_id=?1 AND is_deleted=0 ORDER BY prepayment_date,id",
    )?;
    let rows = stmt.query_map(params![loan_id], |r| {
        Ok(PrepaymentRow {
            id: r.get(0)?,
            principal_cents: r.get(1)?,
            accrued_interest_cents: r.get(2)?,
            fee_cents: r.get(3)?,
            payment_tx_id: r.get(4)?,
            interest_tx_id: r.get(5)?,
            fee_tx_id: r.get(6)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

fn detect_occurrence_anomalies(
    conn: &Connection,
    occ: &LoanOccurrence,
) -> Result<Vec<ReconcileAnomalyCode>> {
    let mut anomalies = Vec::new();
    let payment_row = match &occ.payment_tx_id {
        Some(tx_id) => read_leg(conn, tx_id)?,
        None => None,
    };
    if !leg_alive(&payment_row) {
        anomalies.push(ReconcileAnomalyCode::MissingTransfer);
    } else if alive_leg_amount(&payment_row) != Some(expected_payment(occ)) {
        anomalies.push(ReconcileAnomalyCode::AmountDrift);
    }
    let interest_row = match &occ.interest_tx_id {
        Some(tx_id) => read_leg(conn, tx_id)?,
        None => None,
    };
    if !leg_alive(&interest_row) {
        if expected_interest(occ) > 0 {
            anomalies.push(ReconcileAnomalyCode::MissingInterest);
        }
    } else if alive_leg_amount(&interest_row) != Some(expected_interest(occ)) {
        anomalies.push(ReconcileAnomalyCode::AmountDrift);
    }
    Ok(anomalies)
}

fn detect_prepayment_anomalies(
    conn: &Connection,
    prepay: &PrepaymentRow,
) -> Result<Vec<ReconcileAnomalyCode>> {
    let mut anomalies = Vec::new();
    let payment_row = match &prepay.payment_tx_id {
        Some(tx_id) => read_leg(conn, tx_id)?,
        None => None,
    };
    if !leg_alive(&payment_row) {
        anomalies.push(ReconcileAnomalyCode::MissingTransfer);
    } else if alive_leg_amount(&payment_row)
        != Some(prepay.principal_cents + prepay.accrued_interest_cents)
    {
        anomalies.push(ReconcileAnomalyCode::AmountDrift);
    }
    if prepay.accrued_interest_cents > 0 {
        let interest_row = match &prepay.interest_tx_id {
            Some(tx_id) => read_leg(conn, tx_id)?,
            None => None,
        };
        if !leg_alive(&interest_row) {
            anomalies.push(ReconcileAnomalyCode::MissingInterest);
        } else if alive_leg_amount(&interest_row) != Some(prepay.accrued_interest_cents) {
            anomalies.push(ReconcileAnomalyCode::AmountDrift);
        }
    }
    if prepay.fee_cents > 0 {
        let fee_row = match &prepay.fee_tx_id {
            Some(tx_id) => read_leg(conn, tx_id)?,
            None => None,
        };
        if !leg_alive(&fee_row) {
            anomalies.push(ReconcileAnomalyCode::MissingFee);
        } else if alive_leg_amount(&fee_row) != Some(prepay.fee_cents) {
            anomalies.push(ReconcileAnomalyCode::AmountDrift);
        }
    }
    Ok(anomalies)
}

pub fn detect_reconciliation(conn: &Connection, loan_id: &str) -> Result<LoanReconciliation> {
    ensure_transaction(conn, || {
        let loan = require_loan_row(conn, loan_id, true)?;
        let occ_sql = format!(
            "SELECT {OCCURRENCE_COLUMNS} FROM loan_occurrences \
             WHERE loan_id=?1 AND is_deleted=0 ORDER BY period_number"
        );
        let occurrences: Vec<LoanOccurrence> = query_all(conn, &occ_sql, [loan_id])?;
        let mut anomalous_occurrences = Vec::new();
        let mut pending_principal_cents: i64 = 0;
        for occ in &occurrences {
            if occ.status.as_str() == "pending" {
                pending_principal_cents += occ.planned_principal_cents;
            }
            if occ.status.as_str() != "paid" {
                continue;
            }
            let anomalies = detect_occurrence_anomalies(conn, occ)?;
            if !anomalies.is_empty() {
                anomalous_occurrences.push(EntityReconciliation {
                    entity_id: occ.id.clone(),
                    period_number: Some(occ.period_number),
                    anomalies,
                });
            }
        }
        let mut anomalous_prepayments = Vec::new();
        for prepay in read_prepayments(conn, loan_id)? {
            let anomalies = detect_prepayment_anomalies(conn, &prepay)?;
            if !anomalies.is_empty() {
                anomalous_prepayments.push(EntityReconciliation {
                    entity_id: prepay.id.clone(),
                    period_number: None,
                    anomalies,
                });
            }
        }
        let remaining = remaining_from_debt_balance(conn, &loan.debt_account_id)?;
        let deviation = remaining - pending_principal_cents;
        Ok(LoanReconciliation {
            loan_id: loan.id.clone(),
            anomalous_occurrences,
            anomalous_prepayments,
            debt_balance_cents: -remaining,
            pending_principal_cents,
            balance_deviation_cents: deviation,
            balance_deviates: deviation != 0,
        })
    })
}

fn require_paid_occurrence(conn: &Connection, occurrence_id: &str) -> Result<LoanOccurrence> {
    let occ = require_occurrence(conn, occurrence_id)?;
    if occ.status.as_str() != "paid" {
        return Err(AppError::codedp(
            "loan.occurrence-not-paid",
            format!("贷款期次不是已还状态: {occurrence_id}"),
            &[occurrence_id],
        ));
    }
    Ok(occ)
}

fn fresh_repair_tx_id(
    conn: &Connection,
    loan_id: &str,
    period_number: i64,
    leg: ReconcileLeg,
) -> Result<String> {
    for n in 0..1024 {
        let id = deterministic_uuid(&format!(
            "loan-repair-leg|{loan_id}|{period_number}|{}|{n}",
            leg.as_str()
        ));
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM transactions WHERE id=?1",
                params![id],
                |_| Ok(true),
            )
            .optional()?
            .is_some();
        if !exists {
            return Ok(id);
        }
    }
    Err(AppError::coded(
        "loan.reconcile-leg-invalid",
        "修复流水编号搜索耗尽",
    ))
}

fn resurrect_leg(conn: &Connection, tx_id: &str, row: &LegRow) -> Result<()> {
    conn.execute(
        "UPDATE transactions SET is_deleted=0, updated_at=?2, version=version+1, device_id=?3 \
         WHERE id=?1",
        params![tx_id, now_iso(), device_id(conn)?],
    )?;
    refresh_affected_balances(
        conn,
        None,
        Some(RowAccounts {
            account_id: row.account_id.as_deref(),
            to_account_id: row.to_account_id.as_deref(),
            funding_account_id: row.funding_account_id.as_deref(),
            funding_items: &[],
        }),
    )
}

fn insert_leg_from_loan(
    conn: &Connection,
    loan: &Loan,
    occ: &LoanOccurrence,
    leg: ReconcileLeg,
    amount_cents: i64,
    tx_id: &str,
) -> Result<()> {
    let currency_code = debt_currency(conn, loan)?;
    match leg {
        ReconcileLeg::Payment => {
            insert_leg(
                conn,
                &LegSpec {
                    tx_id,
                    kind: TransactionKind::Transfer,
                    amount_cents,
                    currency_code: &currency_code,
                    account_id: &loan.default_payment_account_id,
                    to_account_id: Some(&loan.debt_account_id),
                    category_id: None,
                    loan_id: &loan.id,
                    date: &occ.due_date,
                },
            )?;
            Ok(())
        }
        ReconcileLeg::Interest => {
            insert_leg(
                conn,
                &LegSpec {
                    tx_id,
                    kind: TransactionKind::Expense,
                    amount_cents,
                    currency_code: &currency_code,
                    account_id: &loan.debt_account_id,
                    to_account_id: None,
                    category_id: Some(&loan.interest_category_id),
                    loan_id: &loan.id,
                    date: &occ.due_date,
                },
            )?;
            Ok(())
        }
        ReconcileLeg::Fee => Err(AppError::coded(
            "loan.reconcile-leg-invalid",
            "期次不存在违约金腿",
        )),
    }
}

fn read_leg_command_row(conn: &Connection, tx_id: &str) -> Result<LegCommandRow> {
    let row: NormalizedTransaction = conn.query_row(
        "SELECT kind,amount_cents,currency_code,amount_native_cents,fx_rate_used,account_id,to_account_id,funding_account_id,category_id,merchant_id,policy_id,loan_id,refund_of_transaction_id,note,source_order_no,date,fx_rate_source FROM transactions WHERE id=?1",
        params![tx_id],
        |r| {
            Ok(NormalizedTransaction {
                kind: r.get(0)?,
                amount_cents: r.get(1)?,
                currency_code: r.get(2)?,
                amount_native_cents: r.get(3)?,
                fx_rate_used: r.get(4)?,
                fx_rate_source: r.get(16)?,
                account_id: r.get(5)?,
                to_account_id: r.get(6)?,
                funding_account_id: r.get(7)?,
                funding: Vec::new(),
                purchases: Vec::new(),
                category_id: r.get(8)?,
                merchant_id: r.get(9)?,
                policy_id: r.get(10)?,
                loan_id: r.get(11)?,
                refund_of_transaction_id: r.get(12)?,
                note: r.get(13)?,
                source_order_no: r.get(14)?,
                date: r.get(15)?,
            })
        },
    )?;
    Ok(LegCommandRow {
        id: tx_id.to_string(),
        row,
    })
}

pub fn repair_missing_leg(
    conn: &Connection,
    occurrence_id: &str,
    leg: ReconcileLeg,
    notify: &mut dyn FnMut(),
) -> Result<RepairMissingLegResult> {
    let result = ensure_transaction(conn, || {
        let occ = require_paid_occurrence(conn, occurrence_id)?;
        let loan = require_loan_row(conn, &occ.loan_id, false)?;
        if matches!(leg, ReconcileLeg::Fee) {
            return Err(AppError::codedp(
                "loan.reconcile-leg-invalid",
                format!("期次不存在违约金腿，期次: {occurrence_id}"),
                &[occurrence_id],
            ));
        }
        let expected = match leg {
            ReconcileLeg::Payment => expected_payment(&occ),
            ReconcileLeg::Interest => expected_interest(&occ),
            ReconcileLeg::Fee => 0,
        };
        if expected <= 0 {
            return Err(AppError::codedp(
                "loan.reconcile-leg-invalid",
                format!("该腿无应补金额，期次: {occurrence_id}"),
                &[occurrence_id],
            ));
        }
        let existing_tx_id = match leg {
            ReconcileLeg::Payment => occ.payment_tx_id.clone(),
            ReconcileLeg::Interest => occ.interest_tx_id.clone(),
            ReconcileLeg::Fee => None,
        };
        let existing_row = match &existing_tx_id {
            Some(tx_id) => read_leg(conn, tx_id)?,
            None => None,
        };
        if leg_alive(&existing_row) {
            return Err(AppError::codedp(
                "loan.reconcile-leg-not-missing",
                format!("该腿并未缺失，无需补齐: {occurrence_id}"),
                &[occurrence_id],
            ));
        }
        let (leg_tx_id, resurrected) =
            if let (Some(tx_id), Some(row)) = (&existing_tx_id, &existing_row) {
                resurrect_leg(conn, tx_id, row)?;
                (tx_id.clone(), true)
            } else {
                let tx_id = fresh_repair_tx_id(conn, &loan.id, occ.period_number, leg)?;
                insert_leg_from_loan(conn, &loan, &occ, leg, expected, &tx_id)?;
                (tx_id, false)
            };
        match leg {
            ReconcileLeg::Fee => {}
            ReconcileLeg::Payment => {
                conn.execute(
                    "UPDATE loan_occurrences SET payment_tx_id=?2, updated_at=?3, \
                     version=version+1, device_id=?4 WHERE id=?1",
                    params![occ.id, leg_tx_id, now_iso(), device_id(conn)?],
                )?;
            }
            ReconcileLeg::Interest => {
                conn.execute(
                    "UPDATE loan_occurrences SET interest_tx_id=?2, updated_at=?3, \
                     version=version+1, device_id=?4 WHERE id=?1",
                    params![occ.id, leg_tx_id, now_iso(), device_id(conn)?],
                )?;
            }
        }
        record_local(
            conn,
            LoanCommand::RepairMissingLeg {
                loan_id: loan.id.clone(),
                occurrence_id: occ.id.clone(),
                leg: leg.as_str().to_string(),
                leg_tx_id: leg_tx_id.clone(),
                resurrected,
                leg_row: read_leg_command_row(conn, &leg_tx_id)?,
                occurrences: snapshot_occurrences(conn, &loan.id)?,
                loan_status: snapshot_loan_status(conn, &loan.id)?,
            },
        )?;
        Ok(RepairMissingLegResult {
            occurrence_id: occ.id.clone(),
            leg,
            leg_tx_id,
            resurrected,
        })
    })?;
    notify();
    Ok(result)
}

fn replace_leg_at_amount(
    conn: &Connection,
    loan: &Loan,
    occ: &LoanOccurrence,
    leg: ReconcileLeg,
    amount_cents: i64,
) -> Result<String> {
    let tx_id = fresh_repair_tx_id(conn, &loan.id, occ.period_number, leg)?;
    insert_leg_from_loan(conn, loan, occ, leg, amount_cents, &tx_id)?;
    Ok(tx_id)
}

pub fn repair_amount_drift(
    conn: &Connection,
    occurrence_id: &str,
    mode: RepairDriftMode,
    notify: &mut dyn FnMut(),
) -> Result<RepairDriftResult> {
    let result = ensure_transaction(conn, || {
        let occ = require_paid_occurrence(conn, occurrence_id)?;
        let loan = require_loan_row(conn, &occ.loan_id, false)?;
        let captured_deletes = leg_delete_rows(
            conn,
            &[occ.payment_tx_id.clone(), occ.interest_tx_id.clone()],
        )?;
        let payment_row = match &occ.payment_tx_id {
            Some(tx_id) => read_leg(conn, tx_id)?,
            None => None,
        };
        let interest_row = match &occ.interest_tx_id {
            Some(tx_id) => read_leg(conn, tx_id)?,
            None => None,
        };
        if !leg_alive(&payment_row) {
            return Err(AppError::codedp(
                "loan.reconcile-leg-invalid",
                format!("月供腿缺失，先补齐缺腿再处理金额偏离: {occurrence_id}"),
                &[occurrence_id],
            ));
        }
        if expected_interest(&occ) > 0 && !leg_alive(&interest_row) {
            return Err(AppError::codedp(
                "loan.reconcile-leg-invalid",
                format!("利息腿缺失，先补齐缺腿再处理金额偏离: {occurrence_id}"),
                &[occurrence_id],
            ));
        }
        let payment_leg_amount = alive_leg_amount(&payment_row).unwrap_or(0);
        let interest_leg_amount = alive_leg_amount(&interest_row).unwrap_or(0);
        let (new_payment_tx_id, new_interest_tx_id) = match mode {
            RepairDriftMode::RecalcFromActuals => {
                let payment_cents = payment_leg_amount;
                let interest_cents = interest_leg_amount;
                if payment_cents <= 0 {
                    return Err(AppError::coded(
                        "loan.payment-invalid",
                        "月供金额必须大于 0",
                    ));
                }
                if interest_cents > payment_cents {
                    return Err(AppError::coded(
                        "loan.interest-exceeds-payment",
                        "实扣利息不能大于实扣月供",
                    ));
                }
                conn.execute(
                    "UPDATE loan_occurrences SET actual_payment_cents=?2, \
                     actual_interest_cents=?3, updated_at=?4, version=version+1, \
                     device_id=?5 WHERE id=?1",
                    params![
                        occ.id,
                        payment_cents,
                        interest_cents,
                        now_iso(),
                        device_id(conn)?
                    ],
                )?;
                (occ.payment_tx_id.clone(), occ.interest_tx_id.clone())
            }
            RepairDriftMode::RestorePlanned => {
                let mut payment_tx_id = occ.payment_tx_id.clone();
                if payment_leg_amount != occ.planned_payment_cents
                    && let Some(old_id) = &occ.payment_tx_id
                {
                    soft_delete_leg(conn, old_id)?;
                    let new_id = replace_leg_at_amount(
                        conn,
                        &loan,
                        &occ,
                        ReconcileLeg::Payment,
                        occ.planned_payment_cents,
                    )?;
                    payment_tx_id = Some(new_id);
                }
                let mut interest_tx_id = occ.interest_tx_id.clone();
                if occ.planned_interest_cents > 0 {
                    let drifted =
                        alive_leg_amount(&interest_row) != Some(occ.planned_interest_cents);
                    if drifted {
                        if let Some(old_id) = &occ.interest_tx_id {
                            soft_delete_leg(conn, old_id)?;
                        }
                        let new_id = replace_leg_at_amount(
                            conn,
                            &loan,
                            &occ,
                            ReconcileLeg::Interest,
                            occ.planned_interest_cents,
                        )?;
                        interest_tx_id = Some(new_id);
                    }
                }
                conn.execute(
                    "UPDATE loan_occurrences SET payment_tx_id=?2, interest_tx_id=?3, \
                     actual_payment_cents=?4, actual_interest_cents=?5, updated_at=?6, \
                     version=version+1, device_id=?7 WHERE id=?1",
                    params![
                        occ.id,
                        payment_tx_id,
                        interest_tx_id,
                        occ.planned_payment_cents,
                        occ.planned_interest_cents,
                        now_iso(),
                        device_id(conn)?
                    ],
                )?;
                (payment_tx_id, interest_tx_id)
            }
        };
        recalc_to_last_pending(conn, &loan)?;
        maybe_mark_paid_off(conn, &loan)?;
        let mut legs_to_delete = Vec::new();
        let mut new_legs = Vec::new();
        for (old_id, new_id) in [
            (&occ.payment_tx_id, &new_payment_tx_id),
            (&occ.interest_tx_id, &new_interest_tx_id),
        ] {
            if old_id != new_id {
                if let Some(old) = old_id
                    && let Some(row) = captured_deletes.iter().find(|r| &r.tx_id == old)
                {
                    legs_to_delete.push(row.clone());
                }
                if let Some(new) = new_id {
                    new_legs.push(read_leg_command_row(conn, new)?);
                }
            }
        }
        record_local(
            conn,
            LoanCommand::RepairAmountDrift {
                loan_id: loan.id.clone(),
                occurrence_id: occ.id.clone(),
                mode,
                legs_to_delete,
                new_legs,
                occurrences: snapshot_occurrences(conn, &loan.id)?,
                loan_status: snapshot_loan_status(conn, &loan.id)?,
            },
        )?;
        Ok(RepairDriftResult {
            occurrence_id: occ.id.clone(),
            mode,
            payment_tx_id: new_payment_tx_id,
            interest_tx_id: new_interest_tx_id,
        })
    })?;
    notify();
    Ok(result)
}

const PURPOSE_PAYMENT: &str = "月供";
const PURPOSE_INTEREST: &str = "利息";
const PURPOSE_DISBURSEMENT: &str = "放款";
const PURPOSE_PREPAYMENT: &str = "提前还款";
const PURPOSE_FEE: &str = "违约金";

fn placeholders(count: usize) -> String {
    vec!["?"; count].join(",")
}

pub fn source_display_by_transaction_ids(
    conn: &Connection,
    transaction_ids: &[String],
) -> Result<HashMap<String, TransactionSource>> {
    let mut out: HashMap<String, TransactionSource> = HashMap::new();
    if transaction_ids.is_empty() {
        return Ok(out);
    }
    struct TxnLoan {
        id: String,
        loan_id: Option<String>,
        kind: TransactionKind,
    }
    let sql = format!(
        "SELECT id,loan_id,kind FROM transactions WHERE id IN ({})",
        placeholders(transaction_ids.len())
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(transaction_ids.iter()), |r| {
        Ok(TxnLoan {
            id: r.get(0)?,
            loan_id: r.get(1)?,
            kind: r.get(2)?,
        })
    })?;
    let mut txns: Vec<TxnLoan> = Vec::new();
    for row in rows {
        txns.push(row?);
    }
    drop(stmt);
    let mut loan_ids: Vec<String> = Vec::new();
    for txn in &txns {
        if let Some(loan_id) = &txn.loan_id
            && !loan_ids.contains(loan_id)
        {
            loan_ids.push(loan_id.clone());
        }
    }
    if loan_ids.is_empty() {
        return Ok(out);
    }
    let mut loan_names: HashMap<String, (String, bool)> = HashMap::new();
    let sql = format!(
        "SELECT id,name,is_deleted FROM loans WHERE id IN ({})",
        placeholders(loan_ids.len())
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(loan_ids.iter()), |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)? != 0,
        ))
    })?;
    for row in rows {
        let (id, name, deleted) = row?;
        loan_names.insert(id, (name, deleted));
    }
    drop(stmt);
    let mut purposes: HashMap<String, &'static str> = HashMap::new();
    let txn_ph = placeholders(transaction_ids.len());
    let mut stmt = conn.prepare(&format!(
        "SELECT payment_tx_id,interest_tx_id FROM loan_occurrences \
         WHERE payment_tx_id IN ({txn_ph}) OR interest_tx_id IN ({txn_ph})"
    ))?;
    let mut params: Vec<&dyn rusqlite::ToSql> = Vec::new();
    for id in transaction_ids {
        params.push(id);
    }
    for id in transaction_ids {
        params.push(id);
    }
    let rows = stmt.query_map(params.as_slice(), |r| {
        Ok((
            r.get::<_, Option<String>>(0)?,
            r.get::<_, Option<String>>(1)?,
        ))
    })?;
    for row in rows {
        let (payment_tx_id, interest_tx_id) = row?;
        if let Some(tx_id) = payment_tx_id {
            purposes.entry(tx_id).or_insert(PURPOSE_PAYMENT);
        }
        if let Some(tx_id) = interest_tx_id {
            purposes.entry(tx_id).or_insert(PURPOSE_INTEREST);
        }
    }
    drop(stmt);
    let mut stmt = conn.prepare(&format!(
        "SELECT payment_tx_id,interest_tx_id,fee_tx_id FROM loan_prepayments \
         WHERE payment_tx_id IN ({txn_ph}) OR interest_tx_id IN ({txn_ph}) \
         OR fee_tx_id IN ({txn_ph})"
    ))?;
    let mut params: Vec<&dyn rusqlite::ToSql> = Vec::new();
    for _ in 0..3 {
        for id in transaction_ids {
            params.push(id);
        }
    }
    let rows = stmt.query_map(params.as_slice(), |r| {
        Ok((
            r.get::<_, Option<String>>(0)?,
            r.get::<_, Option<String>>(1)?,
            r.get::<_, Option<String>>(2)?,
        ))
    })?;
    for row in rows {
        let (payment_tx_id, interest_tx_id, fee_tx_id) = row?;
        if let Some(tx_id) = payment_tx_id {
            purposes.entry(tx_id).or_insert(PURPOSE_PREPAYMENT);
        }
        if let Some(tx_id) = interest_tx_id {
            purposes.entry(tx_id).or_insert(PURPOSE_INTEREST);
        }
        if let Some(tx_id) = fee_tx_id {
            purposes.entry(tx_id).or_insert(PURPOSE_FEE);
        }
    }
    drop(stmt);
    for txn in &txns {
        let Some(loan_id) = &txn.loan_id else {
            continue;
        };
        let Some((name, deleted)) = loan_names.get(loan_id) else {
            continue;
        };
        let purpose = purposes
            .get(txn.id.as_str())
            .copied()
            .unwrap_or(match txn.kind {
                TransactionKind::Transfer => PURPOSE_DISBURSEMENT,
                _ => PURPOSE_INTEREST,
            });
        out.insert(
            txn.id.clone(),
            TransactionSource {
                kind: TransactionSourceKind::Loan,
                entity_id: loan_id.clone(),
                display_name: format!("{name} · {purpose}"),
                status: deleted.then_some(TransactionSourceStatus::Deleted),
            },
        );
    }
    Ok(out)
}

fn loan_source_resolver(
    conn: &Connection,
    transaction_ids: &[String],
) -> Result<HashMap<String, TransactionSource>> {
    source_display_by_transaction_ids(conn, transaction_ids)
}

pub fn revoke_residual_leg(
    conn: &Connection,
    occurrence_id: &str,
    notify: &mut dyn FnMut(),
) -> Result<()> {
    ensure_transaction(conn, || {
        let occ = require_paid_occurrence(conn, occurrence_id)?;
        let loan = require_loan_row(conn, &occ.loan_id, false)?;
        ensure_no_later_paid(conn, &loan.id, occ.period_number, &occ.id)?;
        let legs = leg_delete_rows(
            conn,
            &[occ.payment_tx_id.clone(), occ.interest_tx_id.clone()],
        )?;
        write_cancel_paid(conn, &loan, &occ)?;
        record_local(
            conn,
            LoanCommand::RevokeResidualLeg {
                loan_id: loan.id.clone(),
                occurrence_id: occ.id.clone(),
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

struct PrepaymentEventRow {
    loan_id: String,
    prepayment_date: String,
    principal_cents: i64,
    accrued_interest_cents: i64,
    fee_cents: i64,
    payment_tx_id: Option<String>,
    interest_tx_id: Option<String>,
    fee_tx_id: Option<String>,
}

fn fresh_prepay_repair_tx_id(
    conn: &Connection,
    event_id: &str,
    leg: ReconcileLeg,
) -> Result<String> {
    for n in 0..1024 {
        let id = deterministic_uuid(&format!(
            "loan-repair-prepay-leg|{event_id}|{}|{n}",
            leg.as_str()
        ));
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM transactions WHERE id=?1",
                params![id],
                |_| Ok(true),
            )
            .optional()?
            .is_some();
        if !exists {
            return Ok(id);
        }
    }
    Err(AppError::coded(
        "loan.reconcile-leg-invalid",
        "修复流水编号搜索耗尽",
    ))
}

pub fn repair_prepayment_missing_leg(
    conn: &Connection,
    prepayment_id: &str,
    leg: ReconcileLeg,
    notify: &mut dyn FnMut(),
) -> Result<RepairPrepaymentMissingLegResult> {
    let result = ensure_transaction(conn, || {
        let event: Option<PrepaymentEventRow> = conn
            .query_row(
                "SELECT loan_id,prepayment_date,principal_cents,accrued_interest_cents,fee_cents,payment_tx_id,interest_tx_id,fee_tx_id \
                 FROM loan_prepayments WHERE id=?1 AND is_deleted=0",
                params![prepayment_id],
                |r| {
                    Ok(PrepaymentEventRow {
                        loan_id: r.get(0)?,
                        prepayment_date: r.get(1)?,
                        principal_cents: r.get(2)?,
                        accrued_interest_cents: r.get(3)?,
                        fee_cents: r.get(4)?,
                        payment_tx_id: r.get(5)?,
                        interest_tx_id: r.get(6)?,
                        fee_tx_id: r.get(7)?,
                    })
                },
            )
            .optional()?;
        let event = event.ok_or_else(|| {
            AppError::codedp_not_found(
                "loan.prepayment-not-found",
                format!("提前还款事件不存在: {prepayment_id}"),
                &[prepayment_id],
            )
        })?;
        let loan = require_loan_row(conn, &event.loan_id, false)?;
        let expected = match leg {
            ReconcileLeg::Payment => event.principal_cents + event.accrued_interest_cents,
            ReconcileLeg::Interest => event.accrued_interest_cents,
            ReconcileLeg::Fee => event.fee_cents,
        };
        if expected <= 0 {
            return Err(AppError::codedp(
                "loan.reconcile-leg-invalid",
                format!("该腿无应补金额，提前还款: {prepayment_id}"),
                &[prepayment_id],
            ));
        }
        let existing_tx_id = match leg {
            ReconcileLeg::Payment => event.payment_tx_id.clone(),
            ReconcileLeg::Interest => event.interest_tx_id.clone(),
            ReconcileLeg::Fee => event.fee_tx_id.clone(),
        };
        let existing_row = match &existing_tx_id {
            Some(tx_id) => read_leg(conn, tx_id)?,
            None => None,
        };
        if leg_alive(&existing_row) {
            return Err(AppError::codedp(
                "loan.reconcile-leg-not-missing",
                format!("该腿并未缺失，无需补齐: {prepayment_id}"),
                &[prepayment_id],
            ));
        }
        let (leg_tx_id, resurrected) =
            if let (Some(tx_id), Some(row)) = (&existing_tx_id, &existing_row) {
                resurrect_leg(conn, tx_id, row)?;
                (tx_id.clone(), true)
            } else {
                let tx_id = fresh_prepay_repair_tx_id(conn, prepayment_id, leg)?;
                let currency_code = debt_currency(conn, &loan)?;
                match leg {
                    ReconcileLeg::Payment => {
                        insert_leg(
                            conn,
                            &LegSpec {
                                tx_id: &tx_id,
                                kind: TransactionKind::Transfer,
                                amount_cents: expected,
                                currency_code: &currency_code,
                                account_id: &loan.default_payment_account_id,
                                to_account_id: Some(&loan.debt_account_id),
                                category_id: None,
                                loan_id: &loan.id,
                                date: &event.prepayment_date,
                            },
                        )?;
                    }
                    ReconcileLeg::Interest => {
                        insert_leg(
                            conn,
                            &LegSpec {
                                tx_id: &tx_id,
                                kind: TransactionKind::Expense,
                                amount_cents: expected,
                                currency_code: &currency_code,
                                account_id: &loan.debt_account_id,
                                to_account_id: None,
                                category_id: Some(&loan.interest_category_id),
                                loan_id: &loan.id,
                                date: &event.prepayment_date,
                            },
                        )?;
                    }
                    ReconcileLeg::Fee => {
                        return Err(AppError::codedp(
                            "loan.fee-category-required",
                            format!("手续费腿缺失且无分类来源: {prepayment_id}"),
                            &[prepayment_id],
                        ));
                    }
                }
                (tx_id, false)
            };
        let column = match leg {
            ReconcileLeg::Payment => "payment_tx_id",
            ReconcileLeg::Interest => "interest_tx_id",
            ReconcileLeg::Fee => "fee_tx_id",
        };
        conn.execute(
            &format!(
                "UPDATE loan_prepayments SET {column}=?2, updated_at=?3, \
                 version=version+1, device_id=?4 WHERE id=?1"
            ),
            params![prepayment_id, leg_tx_id, now_iso(), device_id(conn)?],
        )?;
        record_local(
            conn,
            LoanCommand::RepairPrepaymentMissingLeg {
                loan_id: loan.id.clone(),
                prepayment_id: prepayment_id.to_string(),
                leg: leg.as_str().to_string(),
                leg_tx_id: leg_tx_id.clone(),
                resurrected,
                leg_row: read_leg_command_row(conn, &leg_tx_id)?,
                occurrences: snapshot_occurrences(conn, &loan.id)?,
                loan_status: snapshot_loan_status(conn, &loan.id)?,
            },
        )?;
        Ok(RepairPrepaymentMissingLegResult {
            prepayment_id: prepayment_id.to_string(),
            leg,
            leg_tx_id,
            resurrected,
        })
    })?;
    notify();
    Ok(result)
}

pub fn install_source_hook() {
    ledger_transaction::seams::source::register_loan_source_resolver(loan_source_resolver);
}
