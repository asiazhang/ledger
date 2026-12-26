use std::sync::Once;

static HOOKS_INSTALLED: Once = Once::new();

pub fn install_transaction_wiring() {
    ledger_investment::install_transaction_hooks();
    ledger_merchants::install_merchant_hooks();
    ledger_currencies::install_base_currency_hook();
    ledger_item::install_source_hook();
    ledger_policy::install_source_hook();
    ledger_accounts::install_funding_account_hook();
    ledger_loan::install_source_hook();
}

pub fn bootstrap_runtime_hooks() {
    HOOKS_INSTALLED.call_once(|| {
        ledger_backup::install_after_commit_hook();
        let backup_lock_budget = ledger_backup::LOCK_HOLD_BUDGET;
        ledger_infra::db::register_lock_hold_budget("backup.", backup_lock_budget);
        ledger_infra::db::register_lock_hold_budget("create_backup", backup_lock_budget);
        ledger_infra::db::register_lock_hold_budget("restore_backup", backup_lock_budget);
        ledger_infra::db::register_lock_hold_budget("get_backup_meta", backup_lock_budget);
        ledger_infra::db::register_lock_hold_budget("list_backups", backup_lock_budget);
        ledger_infra::db::register_lock_hold_budget("update.pre-update-backup", backup_lock_budget);
        ledger_sync_engine::trigger::install_after_write_hook();
        ledger_accounts::balance::install_balance_refresh_hook();
        ledger_scheduled::install_plan_source_hook();
        ledger_scheduled::auto_run::register_after_occurrence_hook(
            ledger_backup::occurrence_dirty_hook,
        );
        ledger_loan::auto_run::register_after_occurrence_hook(ledger_backup::occurrence_dirty_hook);
        install_transaction_wiring();
        ledger_backup::register_catch_up_hook(ledger_scheduled::auto_run::catch_up_hook);
        ledger_backup::register_catch_up_hook(ledger_loan::auto_run::catch_up_hook);
    });
}
