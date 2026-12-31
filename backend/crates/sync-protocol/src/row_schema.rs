#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChildTableSpec {
    pub table: &'static str,
    pub fk_column: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EntityTableSpec {
    pub table: &'static str,
    pub pk_column: &'static str,
    pub children: &'static [ChildTableSpec],
}

pub const SYNC_SETTINGS_ALLOWLIST: &[&str] = &["ledger.base_currency"];

pub const ENTITY_TABLES: &[EntityTableSpec] = &[
    EntityTableSpec {
        table: "transactions",
        pk_column: "id",
        children: &[
            ChildTableSpec {
                table: "transaction_fundings",
                fk_column: "transaction_id",
            },
            ChildTableSpec {
                table: "transaction_purchases",
                fk_column: "transaction_id",
            },
            ChildTableSpec {
                table: "security_transactions",
                fk_column: "transaction_id",
            },
        ],
    },
    EntityTableSpec {
        table: "accounts",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "categories",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "merchants",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "budgets",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "goals",
        pk_column: "id",
        children: &[ChildTableSpec {
            table: "goal_accounts",
            fk_column: "goal_id",
        }],
    },
    EntityTableSpec {
        table: "insurers",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "policies",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "items",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "loans",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "loan_occurrences",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "loan_prepayments",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "loan_rate_changes",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "physical_assets",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "scheduled_transactions",
        pk_column: "id",
        children: &[
            ChildTableSpec {
                table: "installment_plans",
                fk_column: "scheduled_transaction_id",
            },
            ChildTableSpec {
                table: "scheduled_transfer_plans",
                fk_column: "scheduled_transaction_id",
            },
            ChildTableSpec {
                table: "subscription_plans",
                fk_column: "scheduled_transaction_id",
            },
        ],
    },
    EntityTableSpec {
        table: "scheduled_transaction_occurrences",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "currencies",
        pk_column: "code",
        children: &[],
    },
    EntityTableSpec {
        table: "exchange_rates",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "fx_rate_history",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "instruments",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "market_prices",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "price_history",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "security_lots",
        pk_column: "id",
        children: &[
            ChildTableSpec {
                table: "security_lot_adjustments",
                fk_column: "lot_id",
            },
            ChildTableSpec {
                table: "security_lot_conversions",
                fk_column: "lot_id",
            },
            ChildTableSpec {
                table: "security_lot_sales",
                fk_column: "lot_id",
            },
        ],
    },
    EntityTableSpec {
        table: "pension_profile",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "physical_asset_valuations",
        pk_column: "id",
        children: &[],
    },
    EntityTableSpec {
        table: "app_settings",
        pk_column: "key",
        children: &[],
    },
];

pub fn find_entity_spec(entity_type: &str) -> Option<&'static EntityTableSpec> {
    ENTITY_TABLES.iter().find(|spec| spec.table == entity_type)
}

pub fn is_allowed_setting_key(key: &str) -> bool {
    SYNC_SETTINGS_ALLOWLIST.contains(&key)
}
