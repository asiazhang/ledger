use serde::{Deserialize, Serialize};
#[cfg(feature = "openapi")]
use utoipa::openapi::RefOr;
#[cfg(feature = "openapi")]
use utoipa::openapi::schema::{ObjectBuilder, Schema, Type};
#[cfg(feature = "openapi")]
use utoipa::{PartialSchema, ToSchema};

use ledger_infra::db::query::FromRow;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ItemStatus {
    InUse,
    Disposed,
}

impl ItemStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            ItemStatus::InUse => "in_use",
            ItemStatus::Disposed => "disposed",
        }
    }

    pub fn parse(s: &str) -> Result<ItemStatus, String> {
        match s {
            "in_use" => Ok(ItemStatus::InUse),
            "disposed" => Ok(ItemStatus::Disposed),
            other => Err(format!("未知物品状态: {other}（合法值: in_use/disposed）")),
        }
    }
}

impl Serialize for ItemStatus {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for ItemStatus {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let s = String::deserialize(deserializer)?;
        ItemStatus::parse(&s).map_err(serde::de::Error::custom)
    }
}

#[cfg(feature = "openapi")]
impl PartialSchema for ItemStatus {
    fn schema() -> RefOr<Schema> {
        RefOr::T(Schema::Object(
            ObjectBuilder::new()
                .schema_type(Type::String)
                .enum_values(Some(["in_use", "disposed"].map(str::to_string)))
                .description(Some("物品状态（闭集：in_use 在用 / disposed 已处置）"))
                .build(),
        ))
    }
}

#[cfg(feature = "openapi")]
impl ToSchema for ItemStatus {}

impl rusqlite::types::FromSql for ItemStatus {
    fn column_result(value: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        ItemStatus::parse(value.as_str()?)
            .map_err(|e| rusqlite::types::FromSqlError::Other(e.into()))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ItemDisposalMethod {
    Sold,
    TradeIn,
    Scrapped,
    Gifted,
    Lost,
}

impl ItemDisposalMethod {
    pub const fn as_str(self) -> &'static str {
        match self {
            ItemDisposalMethod::Sold => "sold",
            ItemDisposalMethod::TradeIn => "trade_in",
            ItemDisposalMethod::Scrapped => "scrapped",
            ItemDisposalMethod::Gifted => "gifted",
            ItemDisposalMethod::Lost => "lost",
        }
    }

    pub const fn forces_zero_residual(self) -> bool {
        matches!(
            self,
            ItemDisposalMethod::Scrapped | ItemDisposalMethod::Gifted | ItemDisposalMethod::Lost
        )
    }

    pub fn parse(s: &str) -> Result<ItemDisposalMethod, String> {
        match s {
            "sold" => Ok(ItemDisposalMethod::Sold),
            "trade_in" => Ok(ItemDisposalMethod::TradeIn),
            "scrapped" => Ok(ItemDisposalMethod::Scrapped),
            "gifted" => Ok(ItemDisposalMethod::Gifted),
            "lost" => Ok(ItemDisposalMethod::Lost),
            other => Err(format!(
                "未知处置方式: {other}（合法值: sold/trade_in/scrapped/gifted/lost）"
            )),
        }
    }
}

impl Serialize for ItemDisposalMethod {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for ItemDisposalMethod {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let s = String::deserialize(deserializer)?;
        ItemDisposalMethod::parse(&s).map_err(serde::de::Error::custom)
    }
}

#[cfg(feature = "openapi")]
impl PartialSchema for ItemDisposalMethod {
    fn schema() -> RefOr<Schema> {
        RefOr::T(Schema::Object(
            ObjectBuilder::new()
                .schema_type(Type::String)
                .enum_values(Some(
                    ["sold", "trade_in", "scrapped", "gifted", "lost"].map(str::to_string),
                ))
                .description(Some(
                    "物品处置方式（闭集：sold 出售 / trade_in 以旧换新 / scrapped 报废 / gifted 赠送 / lost 遗失）",
                ))
                .build(),
        ))
    }
}

#[cfg(feature = "openapi")]
impl ToSchema for ItemDisposalMethod {}

impl rusqlite::types::FromSql for ItemDisposalMethod {
    fn column_result(value: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        ItemDisposalMethod::parse(value.as_str()?)
            .map_err(|e| rusqlite::types::FromSqlError::Other(e.into()))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct Item {
    pub id: String,
    pub name: String,
    pub purchase_date: String,
    pub total_cost_cents: i64,
    pub currency_code: String,
    pub cost_native_cents: i64,
    pub status: ItemStatus,
    pub disposal_date: Option<String>,
    pub residual_value_cents: Option<i64>,
    pub disposal_method: Option<ItemDisposalMethod>,
    pub disposal_note: Option<String>,
    pub purchase_transaction_id: Option<String>,
    pub note: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub version: i64,
    pub device_id: String,
    pub is_deleted: bool,
}

impl FromRow for Item {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(Item {
            id: row.get("id")?,
            name: row.get("name")?,
            purchase_date: row.get("purchase_date")?,
            total_cost_cents: row.get("total_cost_cents")?,
            currency_code: row.get("currency_code")?,
            cost_native_cents: row.get("cost_native_cents")?,
            status: row.get("status")?,
            disposal_date: row.get("disposal_date")?,
            residual_value_cents: row.get("residual_value_cents")?,
            disposal_method: row.get("disposal_method")?,
            disposal_note: row.get("disposal_note")?,
            purchase_transaction_id: row.get("purchase_transaction_id")?,
            note: row.get("note")?,
            created_at: row.get("created_at")?,
            updated_at: row.get("updated_at")?,
            version: row.get("version")?,
            device_id: row.get("device_id")?,
            is_deleted: row.get::<_, i64>("is_deleted")? != 0,
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct ItemInput {
    pub name: String,
    pub purchase_date: String,
    pub total_cost_cents: i64,
    pub currency_code: String,
    pub note: Option<String>,
    pub purchase_transaction_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct ItemDisposeInput {
    pub disposal_date: String,
    pub residual_value_cents: Option<i64>,
    #[serde(default)]
    pub disposal_method: Option<ItemDisposalMethod>,
    #[serde(default)]
    pub disposal_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct ItemWithDailyCost {
    #[serde(flatten)]
    pub item: Item,
    #[serde(default)]
    pub category_id: Option<String>,
    pub used_days: i64,
    pub numerator_cents: i64,
    pub per_day_cents: f64,
}

#[derive(Debug, Clone)]
pub struct ItemSourceDisplay {
    pub id: String,
    pub purchase_transaction_id: Option<String>,
    pub name: String,
    pub is_disposed: bool,
}

impl FromRow for ItemSourceDisplay {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(ItemSourceDisplay {
            id: row.get(0)?,
            purchase_transaction_id: row.get(1)?,
            name: row.get(2)?,
            is_disposed: row.get::<_, String>(3)? == ItemStatus::Disposed.as_str(),
        })
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct ItemDailyCost {
    pub used_days: i64,
    pub numerator_cents: i64,
    pub per_day_cents: f64,
}
