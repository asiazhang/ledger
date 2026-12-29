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

mod account_update;
mod auth_gate;
mod balance;
mod batch_import;
mod boot_gate;
mod budget;
mod common;
mod contract;
mod core_gaps;
mod documentation;
mod encryption_gate;
mod error_codes;
mod fund_lookup;
mod instrument_create;
mod instrument_create_fund;
mod instrument_create_stock;
mod instrument_search;
mod insurance;
mod investment_crud;
mod investment_migration;
mod investment_split_acceptance;
mod item;
mod jit_errors;
mod knowledge;
mod merchant_import;
mod pension;
mod physical_asset;
mod reference_data;
mod savings_goal;
mod signal_delivery;
mod stock_lookup;
mod transaction_crud;
mod transaction_list;
mod write_gate;
