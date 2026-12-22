use serde::{Deserialize, Serialize};
use utoipa::openapi::{ObjectBuilder, RefOr, Schema, Type};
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
