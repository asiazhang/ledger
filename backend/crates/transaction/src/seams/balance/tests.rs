use super::*;

#[test]
fn 未注册即码化错误_错误码可判读() {
    let conn = crate::tests::common::open_wired();
    let err = dispatch_balance_refresh(None, &conn, None, None).expect_err("未注册应报错");
    assert_eq!(
        err.code(),
        Some("transaction.balance-refresh-hook-unregistered")
    );
}

#[test]
fn 钩子在场即委派_新旧引用集去重后透传() {
    fn stub(_conn: &Connection, account_ids: &[&str]) -> Result<()> {
        assert_eq!(account_ids, &["acc", "f1", "to", "f2"]);
        Ok(())
    }
    let conn = crate::tests::common::open_wired();
    dispatch_balance_refresh(
        Some(stub),
        &conn,
        Some(RowAccounts {
            account_id: Some("acc"),
            to_account_id: None,
            funding_account_id: None,
            funding_items: &["f1"],
        }),
        Some(RowAccounts {
            account_id: Some("acc"),
            to_account_id: Some("to"),
            funding_account_id: None,
            funding_items: &["f1", "f2"],
        }),
    )
    .expect("钩子在场应成功");
}
