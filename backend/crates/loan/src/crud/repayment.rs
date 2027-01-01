use rusqlite::{Connection, OptionalExtension, params};

use ledger_infra::db::now_iso;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::amount::TransactionKind;

use crate::command::{LegCommandRow, LoanCommand, record_local, record_with_snapshot};
use crate::legs::{
    LegSpec, fresh_leg_id, insert_leg, leg_command_row, leg_delete_rows, soft_delete_leg,
};
use crate::model::{Loan, LoanOccurrence, PayOccurrenceInput, PayOccurrenceResult};

use super::common::{
    AccountRole, all_occurrences, debt_currency, parse_date, remaining_from_debt_balance,
    require_active_loan, require_loan_row, require_occurrence, validate_account,
    validate_interest_category,
};
use super::recalc::{maybe_mark_paid_off, recalc_to_last_pending};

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
) -> Result<(PayOccurrenceResult, Vec<LegCommandRow>)> {
    let payment_cents = amounts.payment_cents;
    let interest_cents = amounts.interest_cents;
    let principal_cents = amounts.principal_cents;
    let payment_tx_id = fresh_leg_id(
        conn,
        &format!(
            "loan-occurrence|{}|{}|payment",
            loan.id, occurrence.period_number
        ),
        "loan.schedule-invalid",
        "还款流水编号搜索耗尽",
    )?;
    let interest_tx_id = if interest_cents > 0 {
        Some(fresh_leg_id(
            conn,
            &format!(
                "loan-occurrence|{}|{}|interest",
                loan.id, occurrence.period_number
            ),
            "loan.schedule-invalid",
            "还款流水编号搜索耗尽",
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
        validate_account(
            conn,
            &loan.default_payment_account_id,
            &loan.debt_account_id,
            &currency_code,
            AccountRole::Payment,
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
        record_with_snapshot(conn, &loan.id, |occurrences, loan_status| {
            LoanCommand::PayOccurrence {
                loan_id: loan.id.clone(),
                occurrence_id: occurrence.id.clone(),
                legs,
                payment_cents: result.payment_cents,
                interest_cents: result.interest_cents,
                principal_cents: result.principal_cents,
                date,
                occurrences,
                loan_status,
            }
        })?;
        Ok(result)
    })?;
    notify();
    Ok(result)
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
        record_with_snapshot(conn, &loan.id, |occurrences, loan_status| {
            LoanCommand::CancelPaidOccurrence {
                loan_id: loan.id.clone(),
                occurrence_id: occurrence.id.clone(),
                legs,
                occurrences,
                loan_status,
            }
        })?;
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
        validate_account(
            conn,
            new_account_id,
            &loan.debt_account_id,
            &currency_code,
            AccountRole::Payment,
        )?;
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
