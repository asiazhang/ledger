use super::*;

#[test]
fn 钩子未注册即码化错误_错误码可判读() {
    let err = investment_hook_missing_error("prepare");
    assert_eq!(err.code(), Some("transaction.investment-hook-unregistered"));
}
