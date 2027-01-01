use rusqlite::{Connection, OptionalExtension, params};

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::db::{new_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::write::writer;

use crate::command::{
    LegCommandRow, LoanCommand, PrepaymentCommandRow, prepay_leg_id, record_with_snapshot,
};
use crate::engine::{
    EngineError, PlannedOccurrence, ScheduleInput, ScheduleTerm, ShortenTermOutcome,
};
use crate::legs::{LegSpec, insert_leg, leg_command_row, leg_delete_rows, soft_delete_leg};
use crate::model::{
    Loan, LoanOccurrence, PrepayInput, PrepayResult, PrepaymentKind, PrepaymentPreview,
    PrepaymentStrategy, RepaymentMethod,
};

use super::common::{
    AccountRole, debt_currency, parse_date, remaining_from_debt_balance, require_active_loan,
    require_loan_row, validate_account, validate_expense_category, validate_interest_category,
};
use super::recalc::{
    all_occurrences, build_rate_segments, last_paid_period, recalc_pending, recalc_pending_inner,
};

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
        validate_account(
            conn,
            &payment_account_id,
            &loan.debt_account_id,
            &currency_code,
            AccountRole::Payment,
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
        record_with_snapshot(conn, &loan.id, |occurrences, loan_status| {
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
                occurrences,
                loan_status,
            }
        })?;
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
        validate_account(
            conn,
            &payment_account_id,
            &loan.debt_account_id,
            &currency_code,
            AccountRole::Payment,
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
        record_with_snapshot(conn, loan_id, |occurrences, loan_status| {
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
                occurrences,
                loan_status,
            }
        })?;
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
        record_with_snapshot(conn, &loan.id, |occurrences, loan_status| {
            LoanCommand::RevokePrepay {
                prepayment_id: prepayment_id.to_string(),
                loan_id: loan.id.clone(),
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
