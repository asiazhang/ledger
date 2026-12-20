use std::collections::HashSet;

use ledger_accounts::AccountType;
use ledger_accounts::balance::cached_balance;
use ledger_infra::error::{AppError, Result};
use ledger_investment::{
    count_visible_unpriced_holdings, query_account_holdings_market_value,
    query_investable_assets_cents,
};
use ledger_savings_goal::{ensure_account_not_goal_bound, linked_plan_pace_monthly};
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
    pub bound_account_statuses: Vec<BoundEntityStatus>,
    pub bound_goal_statuses: Vec<BoundEntityStatus>,
}

impl ResolvedPersonalSavingsSource {
    fn disabled() -> Self {
        Self {
            current_balance_cny_cents: 0,
            derived_bound_monthly_cny_cents: 0,
            effective_monthly_cny_cents: 0,
            unpriced_holdings_count: 0,
            bound_account_statuses: Vec::new(),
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

pub(crate) fn validate_bound_accounts(conn: &Connection, account_ids: &[String]) -> Result<()> {
    for id in dedup_ids(account_ids) {
        if ensure_account_not_goal_bound(conn, &id).is_err() {
            return Err(AppError::coded(
                "pension.goal-bound-account-excluded",
                "组合绑定不可选择攒钱目标专属账户，请改选普通账户或直接绑定对应攒钱目标",
            ));
        }
    }
    Ok(())
}

struct AccountRow {
    name: String,
    kind: AccountType,
    currency_code: String,
    is_deleted: bool,
    is_archived: bool,
}

fn fetch_account_row(conn: &Connection, id: &str) -> Result<Option<AccountRow>> {
    let raw: Option<(String, String, String, i64, i64)> = conn
        .query_row(
            "SELECT name, type, currency_code, is_deleted, is_archived FROM accounts WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    match raw {
        None => Ok(None),
        Some((name, raw_type, currency_code, is_deleted, is_archived)) => {
            let kind: AccountType = raw_type.parse()?;
            Ok(Some(AccountRow {
                name,
                kind,
                currency_code,
                is_deleted: is_deleted != 0,
                is_archived: is_archived != 0,
            }))
        }
    }
}

struct GoalRow {
    name: String,
    status: String,
    planned_monthly_cents: Option<i64>,
    account_id: Option<String>,
    is_deleted: bool,
    currency_code: String,
}

fn fetch_goal_row(conn: &Connection, id: &str) -> Result<Option<GoalRow>> {
    let row = conn
        .query_row(
            "SELECT g.name, g.status, g.planned_monthly_cents, ga.account_id, g.is_deleted, a.currency_code \
             FROM goals g \
             LEFT JOIN goal_accounts ga ON ga.goal_id = g.id AND ga.rowid = (SELECT MIN(rowid) FROM goal_accounts WHERE goal_id = g.id) \
             LEFT JOIN accounts a ON a.id = ga.account_id WHERE g.id = ?1",
            [id],
            |r| {
                Ok(GoalRow {
                    name: r.get(0)?,
                    status: r.get(1)?,
                    planned_monthly_cents: r.get(2)?,
                    account_id: r.get(3)?,
                    is_deleted: r.get::<_, i64>(4)? != 0,
                    currency_code: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                })
            },
        )
        .optional()?;
    match row {
        Some(mut row) => {
            if row.currency_code.is_empty() {
                row.currency_code = default_currency_code(conn)?;
            }
            Ok(Some(row))
        }
        None => Ok(None),
    }
}

fn resolve_bound_source(
    conn: &Connection,
    input: &PensionProfileInput,
) -> Result<ResolvedPersonalSavingsSource> {
    let account_ids = dedup_ids(&input.bound_account_ids);
    let goal_ids = dedup_ids(&input.bound_goal_ids);
    validate_bound_accounts(conn, &account_ids)?;

    let mut total_balance_cny_cents = 0i64;
    let mut unpriced_holdings_count = 0i64;
    let mut bound_account_statuses = Vec::with_capacity(account_ids.len());

    for id in account_ids {
        let Some(row) = fetch_account_row(conn, &id)? else {
            bound_account_statuses.push(BoundEntityStatus {
                id: id.clone(),
                name: id,
                state: BoundEntityState::Deleted,
                contribution_cny_cents: 0,
            });
            continue;
        };
        if row.is_deleted {
            bound_account_statuses.push(BoundEntityStatus {
                id,
                name: row.name,
                state: BoundEntityState::Deleted,
                contribution_cny_cents: 0,
            });
            continue;
        }
        let cash_native = cached_balance(conn, &id)?;
        let total_native = if row.kind == AccountType::Investment {
            let holdings = query_account_holdings_market_value(conn, &id)?;
            unpriced_holdings_count += holdings.unpriced_count;
            cash_native + holdings.market_value_cents
        } else {
            cash_native
        };
        let contribution_cny_cents =
            convert_to_currency_current(conn, total_native, &row.currency_code, TARGET_CURRENCY)?;
        total_balance_cny_cents += contribution_cny_cents;
        bound_account_statuses.push(BoundEntityStatus {
            id,
            name: row.name,
            state: if row.is_archived {
                BoundEntityState::Archived
            } else {
                BoundEntityState::Active
            },
            contribution_cny_cents,
        });
    }

    let mut derived_bound_monthly_cny_cents = 0i64;
    let mut bound_goal_statuses = Vec::with_capacity(goal_ids.len());
    let native_currency = if goal_ids.is_empty() {
        None
    } else {
        Some(default_currency_code(conn)?)
    };

    for id in goal_ids {
        let Some(row) = fetch_goal_row(conn, &id)? else {
            bound_goal_statuses.push(BoundEntityStatus {
                id: id.clone(),
                name: id,
                state: BoundEntityState::Deleted,
                contribution_cny_cents: 0,
            });
            continue;
        };
        if row.is_deleted {
            bound_goal_statuses.push(BoundEntityStatus {
                id,
                name: row.name,
                state: BoundEntityState::Deleted,
                contribution_cny_cents: 0,
            });
            continue;
        }
        let saved_native = match &row.account_id {
            Some(account_id) => cached_balance(conn, account_id)?,
            None => 0,
        };
        let contribution_cny_cents =
            convert_to_currency_current(conn, saved_native, &row.currency_code, TARGET_CURRENCY)?;
        total_balance_cny_cents += contribution_cny_cents;

        let linked_pace = match &row.account_id {
            Some(account_id) => linked_plan_pace_monthly(conn, account_id)?,
            None => None,
        };
        let monthly_cny = match linked_pace {
            Some(native_monthly) => {
                let native_cur = native_currency.as_deref().unwrap_or(TARGET_CURRENCY);
                convert_to_currency_current(conn, native_monthly, native_cur, TARGET_CURRENCY)?
            }
            None => match row.planned_monthly_cents {
                Some(planned) => {
                    convert_to_currency_current(conn, planned, &row.currency_code, TARGET_CURRENCY)?
                }
                None => 0,
            },
        };
        derived_bound_monthly_cny_cents += monthly_cny;

        bound_goal_statuses.push(BoundEntityStatus {
            id,
            name: row.name,
            state: if row.status == "archived" {
                BoundEntityState::Archived
            } else {
                BoundEntityState::Active
            },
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
        bound_account_statuses,
        bound_goal_statuses,
    })
}

pub(crate) fn resolve_personal_savings_source(
    conn: &Connection,
    input: &PensionProfileInput,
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
            bound_account_statuses: Vec::new(),
            bound_goal_statuses: Vec::new(),
        }),
        PersonalSavingsSource::Bound => resolve_bound_source(conn, input),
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
                bound_account_statuses: Vec::new(),
                bound_goal_statuses: Vec::new(),
            })
        }
    }
}
