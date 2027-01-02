use std::fmt;
use std::str::FromStr;

use chrono::{Datelike, NaiveDate};
use rusqlite::types::{FromSql, FromSqlError, ToSql, ToSqlOutput, ValueRef};
use serde::{Deserialize, Serialize};
#[cfg(feature = "openapi")]
use utoipa::ToSchema;

use ledger_infra::db::query::FromRow;
use ledger_infra::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum BudgetPeriod {
    Monthly,
    Yearly,
}

impl fmt::Display for BudgetPeriod {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BudgetPeriod::Monthly => write!(f, "monthly"),
            BudgetPeriod::Yearly => write!(f, "yearly"),
        }
    }
}

impl FromStr for BudgetPeriod {
    type Err = AppError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "monthly" => Ok(BudgetPeriod::Monthly),
            "yearly" => Ok(BudgetPeriod::Yearly),
            _ => Err(AppError::codedp(
                "budget.period-unknown",
                format!("未知预算周期: {s}"),
                &[s],
            )),
        }
    }
}

impl ToSql for BudgetPeriod {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(ToSqlOutput::from(self.to_string()))
    }
}

impl FromSql for BudgetPeriod {
    fn column_result(value: ValueRef<'_>) -> std::result::Result<Self, FromSqlError> {
        value
            .as_str()?
            .parse()
            .map_err(|e: AppError| FromSqlError::Other(Box::new(e)))
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct Budget {
    pub id: String,
    pub category_id: String,
    pub period: BudgetPeriod,
    pub amount_cents: i64,
    pub start_date: String,
    pub created_at: String,
    pub updated_at: String,
    pub version: i64,
    pub device_id: String,
    pub is_deleted: bool,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct BudgetInput {
    pub category_id: String,
    pub period: Option<BudgetPeriod>,
    pub amount_cents: i64,
    pub start_date: String,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct BudgetUpdateInput {
    pub amount_cents: i64,
    #[serde(default)]
    pub period: Option<BudgetPeriod>,
}

pub(crate) fn resolve_review_year(today: NaiveDate, year: Option<i32>) -> Result<i32, AppError> {
    let Some(y) = year else {
        return Ok(today.year());
    };
    if !(1..=9999).contains(&y) {
        let raw = y.to_string();
        return Err(AppError::codedp(
            "budget.year-invalid",
            format!("年份无效: {raw}"),
            &[&raw],
        ));
    }
    if y > today.year() {
        let raw = y.to_string();
        return Err(AppError::codedp(
            "budget.year-in-future",
            format!("不支持查看未来年份的预算: {raw}"),
            &[&raw],
        ));
    }
    Ok(y)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct BudgetUnallocatedPool {
    pub target_cents: i64,
    pub spent_cents: i64,
    pub over_budget: bool,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct BudgetProgress {
    pub budget: Budget,
    pub category_name: String,
    pub target_cents: i64,
    pub spent_cents: i64,
    pub over_budget: bool,
    pub parent_id: Option<String>,
    pub parent_name: Option<String>,
    pub over_allocated_cents: i64,
    pub unallocated_pool: Option<BudgetUnallocatedPool>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct BudgetAnnualSummary {
    pub annual_budget_total_cents: i64,
    pub spent_cents: i64,
    pub over_budget: bool,
}

impl FromRow for Budget {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(Budget {
            id: row.get(0)?,
            category_id: row.get(1)?,
            period: row.get(2)?,
            amount_cents: row.get(3)?,
            start_date: row.get(4)?,
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
            version: row.get(7)?,
            device_id: row.get(8)?,
            is_deleted: row.get::<_, i64>(9)? != 0,
        })
    }
}

impl FromRow for BudgetProgress {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        let amount_cents: i64 = row.get(3)?;
        let spent_cents: i64 = row.get(11)?;
        let target_cents: i64 = row.get(12)?;
        let parent_id: Option<String> = row.get(13)?;
        let parent_name: Option<String> = row.get(14)?;
        let child_count: i64 = row.get(15)?;
        let child_target_cents: i64 = row.get(16)?;
        let child_spent_cents: i64 = row.get(17)?;
        let (over_allocated_cents, unallocated_pool) = if child_count > 0 {
            if child_target_cents > target_cents {
                (child_target_cents - target_cents, None)
            } else if target_cents > child_target_cents {
                let pool_target = target_cents - child_target_cents;
                let pool_spent = spent_cents - child_spent_cents;
                (
                    0,
                    Some(BudgetUnallocatedPool {
                        target_cents: pool_target,
                        spent_cents: pool_spent,
                        over_budget: pool_spent > pool_target,
                    }),
                )
            } else {
                (0, None)
            }
        } else {
            (0, None)
        };
        Ok(BudgetProgress {
            budget: Budget {
                id: row.get(0)?,
                category_id: row.get(1)?,
                period: row.get(2)?,
                amount_cents,
                start_date: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
                version: row.get(7)?,
                device_id: row.get(8)?,
                is_deleted: row.get::<_, i64>(9)? != 0,
            },
            category_name: row
                .get::<_, Option<String>>(10)?
                .unwrap_or_else(|| "未分类".into()),
            target_cents,
            spent_cents,
            over_budget: spent_cents > target_cents,
            parent_id,
            parent_name,
            over_allocated_cents,
            unallocated_pool,
        })
    }
}
