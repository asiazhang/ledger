use std::collections::{HashMap, HashSet};

use chrono::NaiveDate;
use ledger_infra::error::Result;
use ledger_investment::{count_visible_unpriced_holdings, query_investable_assets_cents};
use ledger_savings_goal::{SavingsGoalStatus, list_savings_goal_progress_for_ids};
use ledger_transaction::amount::{convert_to_currency_current, default_currency_code};
use rusqlite::{Connection, OptionalExtension};

use super::model::{
    BoundEntityState, BoundEntityStatus, PensionProfileInput, PersonalSavingsSource,
};

const TARGET_CURRENCY: &str = "CNY";

pub(crate) struct ResolvedPersonalSavingsSource {
    pub current_balance_cny_cents: i64,
    pub derived_bound_monthly_cny_cents: i64,
    pub effective_monthly_cny_cents: i64,
    pub unpriced_holdings_count: i64,
    pub bound_goal_statuses: Vec<BoundEntityStatus>,
}

impl ResolvedPersonalSavingsSource {
    fn disabled() -> Self {
        Self {
            current_balance_cny_cents: 0,
            derived_bound_monthly_cny_cents: 0,
            effective_monthly_cny_cents: 0,
            unpriced_holdings_count: 0,
            bound_goal_statuses: Vec::new(),
        }
    }
}

pub(crate) fn dedup_ids(ids: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        let trimmed = id.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            out.push(trimmed.to_string());
        }
    }
    out
}

fn deleted_goal_name(conn: &Connection, id: &str) -> Result<String> {
    let name: Option<String> = conn
        .query_row("SELECT name FROM goals WHERE id = ?1", [id], |r| r.get(0))
        .optional()?;
    Ok(name.unwrap_or_else(|| id.to_string()))
}

fn resolve_bound_source(
    conn: &Connection,
    input: &PensionProfileInput,
    as_of: NaiveDate,
) -> Result<ResolvedPersonalSavingsSource> {
    let goal_ids = dedup_ids(&input.bound_goal_ids);
    let progress_by_id: HashMap<String, ledger_savings_goal::SavingsGoalProgress> =
        list_savings_goal_progress_for_ids(conn, as_of, &goal_ids)?
            .into_iter()
            .map(|p| (p.goal.id.clone(), p))
            .collect();

    let mut total_balance_cny_cents = 0i64;
    let mut derived_bound_monthly_cny_cents = 0i64;
    let mut unpriced_holdings_count = 0i64;
    let mut bound_goal_statuses = Vec::with_capacity(goal_ids.len());

    for id in goal_ids {
        let Some(progress) = progress_by_id.get(&id) else {
            bound_goal_statuses.push(BoundEntityStatus {
                id: id.clone(),
                name: deleted_goal_name(conn, &id)?,
                state: BoundEntityState::Deleted,
                contribution_cny_cents: 0,
            });
            continue;
        };
        if progress.goal.status == SavingsGoalStatus::Archived {
            bound_goal_statuses.push(BoundEntityStatus {
                id: id.clone(),
                name: progress.goal.name.clone(),
                state: BoundEntityState::Archived,
                contribution_cny_cents: 0,
            });
            continue;
        }
        let contribution_cny_cents = convert_to_currency_current(
            conn,
            progress.saved_cents,
            &progress.currency_code,
            TARGET_CURRENCY,
        )?;
        total_balance_cny_cents += contribution_cny_cents;
        unpriced_holdings_count += progress.unpriced_holdings_count;
        if let Some(pace_monthly) = progress.pace_monthly_cents {
            derived_bound_monthly_cny_cents += convert_to_currency_current(
                conn,
                pace_monthly,
                &progress.currency_code,
                TARGET_CURRENCY,
            )?;
        }
        bound_goal_statuses.push(BoundEntityStatus {
            id,
            name: progress.goal.name.clone(),
            state: BoundEntityState::Active,
            contribution_cny_cents,
        });
    }

    let effective_monthly_cny_cents = input
        .monthly_contribution_override_cents
        .unwrap_or(derived_bound_monthly_cny_cents);

    Ok(ResolvedPersonalSavingsSource {
        current_balance_cny_cents: total_balance_cny_cents,
        derived_bound_monthly_cny_cents,
        effective_monthly_cny_cents,
        unpriced_holdings_count,
        bound_goal_statuses,
    })
}

pub(crate) fn resolve_personal_savings_source(
    conn: &Connection,
    input: &PensionProfileInput,
    as_of: NaiveDate,
) -> Result<ResolvedPersonalSavingsSource> {
    if !input.personal_savings_enabled {
        return Ok(ResolvedPersonalSavingsSource::disabled());
    }
    match input.personal_savings_source {
        PersonalSavingsSource::Manual => Ok(ResolvedPersonalSavingsSource {
            current_balance_cny_cents: input.personal_savings_manual_balance_cents,
            derived_bound_monthly_cny_cents: 0,
            effective_monthly_cny_cents: input.personal_savings_monthly_contribution_cents,
            unpriced_holdings_count: 0,
            bound_goal_statuses: Vec::new(),
        }),
        PersonalSavingsSource::Bound => resolve_bound_source(conn, input, as_of),
        PersonalSavingsSource::InvestableAssets => {
            let investable_native = query_investable_assets_cents(conn)?;
            let native_cur = default_currency_code(conn)?;
            let current_balance_cny_cents =
                convert_to_currency_current(conn, investable_native, &native_cur, TARGET_CURRENCY)?;
            let unpriced_holdings_count = count_visible_unpriced_holdings(conn)?;
            Ok(ResolvedPersonalSavingsSource {
                current_balance_cny_cents,
                derived_bound_monthly_cny_cents: 0,
                effective_monthly_cny_cents: input.personal_savings_monthly_contribution_cents,
                unpriced_holdings_count,
                bound_goal_statuses: Vec::new(),
            })
        }
    }
}
