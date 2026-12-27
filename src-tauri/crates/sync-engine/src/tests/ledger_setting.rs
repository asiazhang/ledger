use super::super::{DomainCommand, OpOutcome, read_ops};
use super::common::{seed_device, wire_in, wire_out};
use ledger_currencies::{current_base_currency, set_base_currency};
use ledger_integration_test_support as test_support;

#[test]
fn concurrent_base_currency_edits_converge_to_order_last() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");

    set_base_currency(&conn_a, "USD").unwrap();
    set_base_currency(&conn_b, "EUR").unwrap();

    wire_in(&conn_b, &wire_out(&conn_a));
    wire_in(&conn_a, &wire_out(&conn_b));

    assert_eq!(current_base_currency(&conn_a).unwrap(), "EUR");
    assert_eq!(current_base_currency(&conn_b).unwrap(), "EUR");

    assert_eq!(read_ops(&conn_a).unwrap(), read_ops(&conn_b).unwrap());
    assert!(
        read_ops(&conn_a).unwrap().iter().any(|op| matches!(
            &op.command,
            DomainCommand::LedgerSetting(
                ledger_currencies::LedgerSettingCommand::SetBaseCurrency { code }
            ) if code == "USD"
        )),
        "输者的设置 op 仍可审计"
    );
}

#[test]
fn concurrent_base_currency_reports_lww_outcomes() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_a, "dev-a");
    seed_device(&conn_b, "dev-b");

    set_base_currency(&conn_a, "USD").unwrap();
    set_base_currency(&conn_b, "EUR").unwrap();

    let reports_on_b = wire_in(&conn_b, &wire_out(&conn_a));
    let reports_on_a = wire_in(&conn_a, &wire_out(&conn_b));

    assert!(
        reports_on_b
            .iter()
            .any(|r| r.outcome == OpOutcome::Superseded),
        "A 的设置在 B 端应为 LWW 输者：{reports_on_b:?}"
    );
    assert!(
        reports_on_a.iter().any(|r| r.outcome == OpOutcome::Applied),
        "B 的设置在 A 端应为序末者执行：{reports_on_a:?}"
    );
}

#[test]
fn base_currency_op_replay_is_idempotent() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_device(&conn_b, "dev-b");

    set_base_currency(&conn_a, "USD").unwrap();
    let wire = wire_out(&conn_a);
    wire_in(&conn_b, &wire);
    assert_eq!(current_base_currency(&conn_b).unwrap(), "USD");

    let reports = wire_in(&conn_b, &wire);
    assert!(
        reports.iter().all(|r| r.outcome == OpOutcome::Skipped),
        "重复投递应全部跳过：{reports:?}"
    );
    assert_eq!(current_base_currency(&conn_b).unwrap(), "USD");
}
