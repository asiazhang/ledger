use ledger_infra::db::query::FromRow;
use serde::{Deserialize, Serialize};
#[cfg(feature = "openapi")]
use utoipa::openapi::{ObjectBuilder, RefOr, Schema, Type};
#[cfg(feature = "openapi")]
use utoipa::{PartialSchema, ToSchema};

macro_rules! domain_enum {
    ($name:ident, $label:expr, $desc:expr, $(($variant:ident, $wire:literal)),+ $(,)?) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum $name {
            $($variant),+
        }

        impl $name {
            pub const fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $wire),+
                }
            }

            pub fn parse(s: &str) -> Result<Self, String> {
                match s {
                    $($wire => Ok(Self::$variant),)+
                    other => Err(format!("未知{}: {other}", $label)),
                }
            }
        }

        impl Serialize for $name {
            fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
            where
                S: serde::Serializer,
            {
                serializer.serialize_str(self.as_str())
            }
        }

        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
            where
                D: serde::Deserializer<'de>,
            {
                let s = String::deserialize(deserializer)?;
                $name::parse(&s).map_err(serde::de::Error::custom)
            }
        }

        #[cfg(feature = "openapi")]
        impl PartialSchema for $name {
            fn schema() -> RefOr<Schema> {
                RefOr::T(Schema::Object(
                    ObjectBuilder::new()
                        .schema_type(Type::String)
                        .enum_values(Some([$($wire),+]))
                        .description(Some($desc))
                        .build(),
                ))
            }
        }

        #[cfg(feature = "openapi")]
        impl ToSchema for $name {}

        impl rusqlite::types::FromSql for $name {
            fn column_result(value: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
                $name::parse(value.as_str()?)
                    .map_err(|e| rusqlite::types::FromSqlError::Other(e.into()))
            }
        }
    };
}

domain_enum!(
    RepaymentMethod,
    "还款方式",
    "还款方式（equal_payment 等额本息 / equal_principal 等额本金 / interest_only 先息后本）",
    (EqualPayment, "equal_payment"),
    (EqualPrincipal, "equal_principal"),
    (InterestOnly, "interest_only")
);

domain_enum!(
    LoanStatus,
    "贷款状态",
    "贷款状态（active 进行中 / paid_off 已结清）",
    (Active, "active"),
    (PaidOff, "paid_off")
);

domain_enum!(
    OccurrenceStatus,
    "贷款期次状态",
    "贷款期次状态（pending 待还 / paid 已还 / cancelled 已取消）",
    (Pending, "pending"),
    (Paid, "paid"),
    (Cancelled, "cancelled")
);

domain_enum!(
    PrepaymentKind,
    "提前还款类型",
    "提前还款类型（partial 部分提前还款 / full_settlement 全部提前结清）",
    (Partial, "partial"),
    (FullSettlement, "full_settlement")
);

domain_enum!(
    PrepaymentStrategy,
    "提前还款策略",
    "提前还款策略（shorten_term 缩短期限 / reduce_payment 减少月供）",
    (ShortenTerm, "shorten_term"),
    (ReducePayment, "reduce_payment")
);

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct Loan {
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
    pub status: LoanStatus,
    pub created_at: String,
    pub updated_at: String,
    pub version: i64,
    pub device_id: String,
    pub is_deleted: bool,
}

impl FromRow for Loan {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(Loan {
            id: row.get("id")?,
            name: row.get("name")?,
            debt_account_id: row.get("debt_account_id")?,
            default_payment_account_id: row.get("default_payment_account_id")?,
            interest_category_id: row.get("interest_category_id")?,
            repayment_method: row.get("repayment_method")?,
            initial_principal_cents: row.get("initial_principal_cents")?,
            annual_rate_bps: row.get("annual_rate_bps")?,
            total_periods: row.get("total_periods")?,
            repayment_day: row.get("repayment_day")?,
            first_repayment_date: row.get("first_repayment_date")?,
            status: row.get("status")?,
            created_at: row.get("created_at")?,
            updated_at: row.get("updated_at")?,
            version: row.get("version")?,
            device_id: row.get("device_id")?,
            is_deleted: row.get::<_, i64>("is_deleted")? != 0,
        })
    }
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct LoanOccurrence {
    pub id: String,
    pub loan_id: String,
    pub period_number: i64,
    pub due_date: String,
    pub planned_payment_cents: i64,
    pub planned_principal_cents: i64,
    pub planned_interest_cents: i64,
    pub actual_payment_cents: Option<i64>,
    pub actual_interest_cents: Option<i64>,
    pub status: OccurrenceStatus,
    pub payment_tx_id: Option<String>,
    pub interest_tx_id: Option<String>,
    pub idempotency_key: String,
    pub created_at: String,
    pub updated_at: String,
    pub version: i64,
    pub device_id: String,
    pub is_deleted: bool,
}

impl FromRow for LoanOccurrence {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(LoanOccurrence {
            id: row.get("id")?,
            loan_id: row.get("loan_id")?,
            period_number: row.get("period_number")?,
            due_date: row.get("due_date")?,
            planned_payment_cents: row.get("planned_payment_cents")?,
            planned_principal_cents: row.get("planned_principal_cents")?,
            planned_interest_cents: row.get("planned_interest_cents")?,
            actual_payment_cents: row.get("actual_payment_cents")?,
            actual_interest_cents: row.get("actual_interest_cents")?,
            status: row.get("status")?,
            payment_tx_id: row.get("payment_tx_id")?,
            interest_tx_id: row.get("interest_tx_id")?,
            idempotency_key: row.get("idempotency_key")?,
            created_at: row.get("created_at")?,
            updated_at: row.get("updated_at")?,
            version: row.get("version")?,
            device_id: row.get("device_id")?,
            is_deleted: row.get::<_, i64>("is_deleted")? != 0,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DisbursementTarget {
    FundingAccount { account_id: String, date: String },
    BlackHole { date: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CreateLoanMode {
    BindExisting {
        debt_account_id: String,
        remaining_principal_cents: i64,
    },
    NewDebtMidStream {
        debt_account_name: String,
        currency_code: String,
        remaining_principal_cents: i64,
    },
    NewDebtNewLoan {
        debt_account_name: String,
        currency_code: String,
        principal_cents: i64,
        disbursement: DisbursementTarget,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateLoanInput {
    pub name: String,
    pub repayment_method: RepaymentMethod,
    pub annual_rate_bps: i64,
    pub total_periods: i64,
    pub repayment_day: i64,
    pub first_repayment_date: String,
    pub interest_category_id: String,
    pub default_payment_account_id: String,
    pub mode: CreateLoanMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreateLoanPreview {
    pub first_payment_cents: i64,
    pub first_principal_cents: i64,
    pub first_interest_cents: i64,
    pub first_due_date: String,
    pub total_interest_cents: i64,
    pub total_payment_cents: i64,
    pub periods: i64,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct LoanRateChange {
    pub id: String,
    pub loan_id: String,
    pub effective_date: String,
    pub annual_rate_bps: i64,
    pub note: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub version: i64,
    pub device_id: String,
    pub is_deleted: bool,
}

impl FromRow for LoanRateChange {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(LoanRateChange {
            id: row.get("id")?,
            loan_id: row.get("loan_id")?,
            effective_date: row.get("effective_date")?,
            annual_rate_bps: row.get("annual_rate_bps")?,
            note: row.get("note")?,
            created_at: row.get("created_at")?,
            updated_at: row.get("updated_at")?,
            version: row.get("version")?,
            device_id: row.get("device_id")?,
            is_deleted: row.get::<_, i64>("is_deleted")? != 0,
        })
    }
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct LoanPrepayment {
    pub id: String,
    pub loan_id: String,
    pub prepayment_date: String,
    pub kind: PrepaymentKind,
    pub principal_cents: i64,
    pub accrued_interest_cents: i64,
    pub fee_cents: i64,
    pub strategy: Option<PrepaymentStrategy>,
    pub payment_tx_id: Option<String>,
    pub interest_tx_id: Option<String>,
    pub fee_tx_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub version: i64,
    pub device_id: String,
    pub is_deleted: bool,
}

impl FromRow for LoanPrepayment {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(LoanPrepayment {
            id: row.get("id")?,
            loan_id: row.get("loan_id")?,
            prepayment_date: row.get("prepayment_date")?,
            kind: row.get("kind")?,
            principal_cents: row.get("principal_cents")?,
            accrued_interest_cents: row.get("accrued_interest_cents")?,
            fee_cents: row.get("fee_cents")?,
            strategy: row.get("strategy")?,
            payment_tx_id: row.get("payment_tx_id")?,
            interest_tx_id: row.get("interest_tx_id")?,
            fee_tx_id: row.get("fee_tx_id")?,
            created_at: row.get("created_at")?,
            updated_at: row.get("updated_at")?,
            version: row.get("version")?,
            device_id: row.get("device_id")?,
            is_deleted: row.get::<_, i64>("is_deleted")? != 0,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BalanceDiscrepancy {
    pub debt_balance_cents: i64,
    pub entered_remaining_principal_cents: i64,
    pub difference_cents: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreateLoanResult {
    pub loan_id: String,
    pub debt_account_id: String,
    pub discrepancy: Option<BalanceDiscrepancy>,
    pub disbursement_tx_id: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PayOccurrenceInput {
    pub actual_payment_cents: Option<i64>,
    pub actual_interest_cents: Option<i64>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PrepayInput {
    pub prepayment_date: String,
    pub principal_cents: i64,
    pub strategy: PrepaymentStrategy,
    pub accrued_interest_cents: i64,
    pub fee_cents: i64,
    pub fee_category_id: Option<String>,
    pub payment_account_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PrepaymentPreview {
    pub new_payment_cents: Option<i64>,
    pub new_end_date: Option<String>,
    pub remaining_periods: i64,
    pub required_periods: Option<i64>,
    pub shorten_term_valid: bool,
    pub total_interest_after_cents: i64,
    pub interest_saved_vs_now_cents: i64,
    pub new_balance_cents: i64,
    pub current_total_interest_cents: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PrepayResult {
    pub prepayment_id: String,
    pub payment_tx_id: String,
    pub interest_tx_id: Option<String>,
    pub fee_tx_id: Option<String>,
    pub principal_cents: i64,
    pub accrued_interest_cents: i64,
    pub fee_cents: i64,
    pub new_balance_cents: i64,
    pub new_end_date: Option<String>,
    pub remaining_periods: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PayOccurrenceResult {
    pub occurrence_id: String,
    pub payment_tx_id: String,
    pub interest_tx_id: Option<String>,
    pub payment_cents: i64,
    pub interest_cents: i64,
    pub principal_cents: i64,
}
