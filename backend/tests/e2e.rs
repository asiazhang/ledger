#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::todo,
        clippy::unimplemented,
        clippy::unreachable
    )
)]

use cucumber::World;

#[macro_use]
#[path = "e2e/world.rs"]
mod world;

#[path = "e2e/accounts_steps.rs"]
mod accounts_steps;
#[path = "e2e/backup_steps.rs"]
mod backup_steps;
#[path = "e2e/books_steps.rs"]
mod books_steps;
#[path = "e2e/budget_steps.rs"]
mod budget_steps;
#[path = "e2e/categories_steps.rs"]
mod categories_steps;
#[path = "e2e/common.rs"]
mod common;
#[path = "e2e/dashboard_steps.rs"]
mod dashboard_steps;
#[path = "e2e/data_location_steps.rs"]
mod data_location_steps;
#[path = "e2e/encryption_steps.rs"]
mod encryption_steps;
#[path = "e2e/financial_freedom_steps.rs"]
mod financial_freedom_steps;
#[path = "e2e/fund_trade_steps.rs"]
mod fund_trade_steps;
#[path = "e2e/instruments_steps.rs"]
mod instruments_steps;
#[path = "e2e/insurers_steps.rs"]
mod insurers_steps;
#[path = "e2e/investment_ledger_tab_steps.rs"]
mod investment_ledger_tab_steps;
#[path = "e2e/investment_migration_steps.rs"]
mod investment_migration_steps;
#[path = "e2e/investment_trend_steps.rs"]
mod investment_trend_steps;
#[path = "e2e/items_common.rs"]
mod items_common;
#[path = "e2e/items_cost_steps.rs"]
mod items_cost_steps;
#[path = "e2e/items_create_steps.rs"]
mod items_create_steps;
#[path = "e2e/items_dispose_steps.rs"]
mod items_dispose_steps;
#[path = "e2e/items_provenance_steps.rs"]
mod items_provenance_steps;
#[path = "e2e/items_update_steps.rs"]
mod items_update_steps;
#[path = "e2e/loans_steps.rs"]
mod loans_steps;
#[path = "e2e/log_level_steps.rs"]
mod log_level_steps;
#[path = "e2e/manual_quote_steps.rs"]
mod manual_quote_steps;
#[path = "e2e/merchants_steps.rs"]
mod merchants_steps;
#[path = "e2e/migration_steps.rs"]
mod migration_steps;
#[path = "e2e/pension_steps.rs"]
mod pension_steps;
#[path = "e2e/physical_asset_disposal_steps.rs"]
mod physical_asset_disposal_steps;
#[path = "e2e/physical_asset_updates_steps.rs"]
mod physical_asset_updates_steps;
#[path = "e2e/physical_assets_steps.rs"]
mod physical_assets_steps;
#[path = "e2e/policies_steps.rs"]
mod policies_steps;
#[path = "e2e/policy_agreement_steps.rs"]
mod policy_agreement_steps;
#[path = "e2e/policy_stats_steps.rs"]
mod policy_stats_steps;
#[path = "e2e/reports_steps.rs"]
mod reports_steps;
#[path = "e2e/savings_goal_steps.rs"]
mod savings_goal_steps;
#[path = "e2e/scheduled_steps.rs"]
mod scheduled_steps;
#[path = "e2e/search_steps.rs"]
mod search_steps;
#[path = "e2e/startup_failure_steps.rs"]
mod startup_failure_steps;
#[path = "e2e/step_inputs.rs"]
mod step_inputs;
#[path = "e2e/step_verbs.rs"]
mod step_verbs;
#[path = "e2e/sync_steps.rs"]
mod sync_steps;
#[path = "e2e/transactions_convert_steps.rs"]
mod transactions_convert_steps;
#[path = "e2e/transactions_edit_steps.rs"]
mod transactions_edit_steps;
#[path = "e2e/transactions_policy_steps.rs"]
mod transactions_policy_steps;
#[path = "e2e/transactions_query_steps.rs"]
mod transactions_query_steps;
#[path = "e2e/transactions_source_steps.rs"]
mod transactions_source_steps;
#[path = "e2e/transactions_write_steps.rs"]
mod transactions_write_steps;

fn readonly_trigger_available() -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match std::fs::metadata("/proc/self") {
            Ok(meta) => meta.uid() != 0,
            Err(_) => true,
        }
    }
    #[cfg(not(unix))]
    {
        false
    }
}

fn ledger_e2e_feature_filter() -> Option<Vec<String>> {
    let raw = std::env::var("LEDGER_E2E_FEATURES").ok()?;
    let stems: Vec<String> = raw
        .split(',')
        .map(|part| part.trim().to_string())
        .filter(|part| !part.is_empty())
        .collect();
    if stems.is_empty() { None } else { Some(stems) }
}

fn feature_stem_matches(path: Option<&std::path::Path>, filter: &Option<Vec<String>>) -> bool {
    let Some(stems) = filter else {
        return true;
    };
    let Some(path) = path else {
        return false;
    };
    let Some(stem) = path.file_stem() else {
        return false;
    };
    stems.iter().any(|wanted| wanted.as_str() == stem)
}

#[tokio::main]
async fn main() {
    if !readonly_trigger_available() {
        eprintln!(
            "root/非 Unix 环境：跳过 @non-root-only 场景（目录只读触发手段依赖非 root，失败路径由 Linux 非 root CI 覆盖，issue #793）"
        );
    }
    let feature_filter = ledger_e2e_feature_filter();
    world::LedgerWorld::filter_run(
        concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/e2e/features"),
        move |feature, _, scenario| {
            feature_stem_matches(feature.path.as_deref(), &feature_filter)
                && (readonly_trigger_available()
                    || !scenario.tags.iter().any(|tag| tag == "non-root-only"))
        },
    )
    .await;
}
