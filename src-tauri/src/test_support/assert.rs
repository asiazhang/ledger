use rusqlite::{Connection, params};

use ledger_accounts::balance::{compute_balance, list_accounts_with_visibility};

pub fn assert_balance_cache_matches_realtime(conn: &Connection) {
    for account in list_accounts_with_visibility(conn, true).unwrap() {
        let cached = ledger_test_support::read_scalar_i64(
            conn,
            "SELECT balance_cents FROM account_balance_cache WHERE account_id=?1",
            params![account.id],
        );
        assert_eq!(
            cached,
            Some(compute_balance(conn, &account.id).unwrap()),
            "账户 {}({}) 缓存应等于实时计算",
            account.id,
            account.name
        );
    }
}
