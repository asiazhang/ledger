use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension};

use ledger_infra::db::query::{FromRow, query_all};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;

use super::crud::goal_account_ids;
use super::model::{SavingsGoal, SavingsGoalPaceSource, SavingsGoalProgress, goal_from_row};
use super::pace::{load_linked_plans, pace_from_plans, project};
use std::collections::HashSet;

pub(crate) struct SavedAggregation {
    pub saved_cents: i64,
    pub unpriced_holdings_count: i64,
    pub excluded_account_ids: Vec<String>,
}

pub(crate) fn aggregate_goal_accounts(
    conn: &Connection,
    account_ids: &[String],
) -> Result<SavedAggregation> {
    let mut saved_cents = 0i64;
    let mut unpriced_holdings_count = 0i64;
    let mut excluded_account_ids = Vec::new();
    for account_id in account_ids {
        let row: Option<(String, String, i64, i64)> = conn
            .query_row(
                "SELECT type,currency_code,is_deleted,is_archived FROM accounts WHERE id=?1",
                rusqlite::params![account_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;
        let Some((kind, currency_code, is_deleted, is_archived)) = row else {
            excluded_account_ids.push(account_id.clone());
            continue;
        };
        if is_deleted != 0 || is_archived != 0 {
            excluded_account_ids.push(account_id.clone());
            continue;
        }
        let mut total_native = ledger_accounts::balance::cached_balance(conn, account_id)?;
        if kind == "investment" {
            let holdings =
                ledger_investment::query_account_holdings_market_value(conn, account_id)?;
            total_native += holdings.market_value_cents;
            unpriced_holdings_count += holdings.unpriced_count;
        }
        saved_cents += ledger_transaction::amount::convert_to_native_current(
            conn,
            total_native,
            &currency_code,
        )?;
    }
    Ok(SavedAggregation {
        saved_cents,
        unpriced_holdings_count,
        excluded_account_ids,
    })
}

struct GoalRow {
    goal: SavingsGoal,
}

impl FromRow for GoalRow {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(Self {
            goal: goal_from_row(row)?,
        })
    }
}

pub fn list_savings_goal_progress(
    conn: &Connection,
    today: NaiveDate,
) -> Result<Vec<SavingsGoalProgress>> {
    ensure_transaction(conn, || {
        list_savings_goal_progress_within_tx(conn, today, None)
    })
}

pub fn list_savings_goal_progress_for_ids(
    conn: &Connection,
    today: NaiveDate,
    goal_ids: &[String],
) -> Result<Vec<SavingsGoalProgress>> {
    let filter: HashSet<String> = goal_ids.iter().cloned().collect();
    ensure_transaction(conn, || {
        list_savings_goal_progress_within_tx(conn, today, Some(&filter))
    })
}

fn list_savings_goal_progress_within_tx(
    conn: &Connection,
    today: NaiveDate,
    filter: Option<&HashSet<String>>,
) -> Result<Vec<SavingsGoalProgress>> {
    let goals: Vec<GoalRow> = query_all(
        conn,
        "SELECT g.id,g.name,g.target_amount_cents,g.deadline,g.status,g.planned_monthly_cents, \
         g.archived_saved_cents,g.created_at,g.updated_at,g.version,g.device_id,g.is_deleted \
         FROM goals g WHERE g.is_deleted=0 ORDER BY g.created_at",
        [],
    )?;
    let mut goals = goals;
    if let Some(filter) = filter {
        goals.retain(|g| filter.contains(&g.goal.id));
    }
    let needs_plans = goals.iter().any(|g| g.goal.planned_monthly_cents.is_none());
    let plans = if needs_plans {
        load_linked_plans(conn)?
    } else {
        Vec::new()
    };
    let native_currency = ledger_transaction::amount::default_currency_code(conn)?;
    let mut progress = Vec::new();
    for GoalRow { mut goal } in goals {
        goal.account_ids = goal_account_ids(conn, &goal.id)?;
        let aggregation = if goal.status == super::model::SavingsGoalStatus::Archived {
            let mut excluded_account_ids = Vec::new();
            for account_id in &goal.account_ids {
                let flags: Option<(i64, i64)> = conn
                    .query_row(
                        "SELECT is_deleted,is_archived FROM accounts WHERE id=?1",
                        rusqlite::params![account_id],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .optional()?;
                match flags {
                    Some((d, a)) if d != 0 || a != 0 => {
                        excluded_account_ids.push(account_id.clone())
                    }
                    Some(_) => {}
                    None => excluded_account_ids.push(account_id.clone()),
                }
            }
            SavedAggregation {
                saved_cents: 0,
                unpriced_holdings_count: 0,
                excluded_account_ids,
            }
        } else {
            aggregate_goal_accounts(conn, &goal.account_ids)?
        };
        let saved_cents = if goal.status == super::model::SavingsGoalStatus::Archived {
            goal.archived_saved_cents.unwrap_or(0)
        } else {
            aggregation.saved_cents
        };
        let remaining_cents = goal.target_amount_cents - saved_cents;
        let (pace_monthly_cents, pace_source) = match goal.planned_monthly_cents {
            Some(monthly) => (Some(monthly), Some(SavingsGoalPaceSource::Manual)),
            None => match pace_from_plans(conn, &plans, &goal.account_ids)? {
                Some(monthly) => (Some(monthly), Some(SavingsGoalPaceSource::Plan)),
                None => (None, None),
            },
        };
        let projection = project(
            goal.deadline.as_deref(),
            remaining_cents,
            pace_monthly_cents,
            pace_source,
            today,
        );
        progress.push(SavingsGoalProgress {
            achieved: saved_cents >= goal.target_amount_cents,
            goal,
            saved_cents,
            remaining_cents,
            currency_code: native_currency.clone(),
            pace_monthly_cents: projection.pace_monthly_cents,
            pace_source: projection.pace_source,
            eta_months: projection.eta_months,
            eta_month: projection.eta_month,
            required_monthly_cents: projection.required_monthly_cents,
            pace_delta_cents: projection.pace_delta_cents,
            unpriced_holdings_count: aggregation.unpriced_holdings_count,
            excluded_account_ids: aggregation.excluded_account_ids,
        });
    }
    Ok(progress)
}
