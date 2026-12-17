use crate::signals::{WriteEvidence as E, WriteOp as Op, emit_for};
use crate::test_utils::GatedEmitter;

#[test]
fn zero_signal_write_leaves_blocked_emitter_untouched() {
    let emitter = GatedEmitter::gated();

    emit_for(&emitter, Op::CreateBudget, E::None);

    assert!(
        emitter.posted().is_empty(),
        "零信号写操作不得触碰发射器，实际交接了 {:?}",
        emitter.posted()
    );

    emitter.open_gate();
}
