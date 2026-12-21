use super::super::{DomainCommand, SyncOp, total_order};
use ledger_transaction::TransactionCommand;

fn op_with(clock: i64, lww_clock: i64, device_id: &str) -> SyncOp {
    SyncOp {
        op_id: format!("op-{device_id}-{clock}-{lww_clock}"),
        device_id: device_id.to_string(),
        clock,
        lww_clock,
        schema_version: 20,
        command: DomainCommand::Transaction(TransactionCommand::Delete { id: "t-1".into() }),
    }
}

#[test]
fn sorts_by_lww_clock_then_device_id_not_stream_clock() {
    let mut ops = vec![
        op_with(1, 3, "device-b"),
        op_with(9, 1, "device-b"),
        op_with(5, 2, "device-a"),
        op_with(8, 1, "device-a"),
    ];
    total_order(&mut ops);
    let keys: Vec<(i64, &str)> = ops
        .iter()
        .map(|o| (o.lww_clock, o.device_id.as_str()))
        .collect();
    assert_eq!(
        keys,
        vec![
            (1, "device-a"),
            (1, "device-b"),
            (2, "device-a"),
            (3, "device-b")
        ],
        "先按 Lamport lww_clock、同钟按 DeviceId 字典序，与流序号 clock 解耦"
    );
}

#[test]
fn order_is_deterministic_regardless_of_input_order() {
    let devices = ["device-a", "device-b", "device-c"];
    let mut forward: Vec<SyncOp> = devices
        .iter()
        .flat_map(|d| [op_with(1, 1, d), op_with(2, 2, d)])
        .collect();
    let mut reversed = forward.clone();
    reversed.reverse();

    total_order(&mut forward);
    total_order(&mut reversed);
    assert_eq!(
        forward.iter().map(|o| o.op_id.as_str()).collect::<Vec<_>>(),
        reversed
            .iter()
            .map(|o| o.op_id.as_str())
            .collect::<Vec<_>>(),
        "任意输入顺序排出同一全序"
    );
}
