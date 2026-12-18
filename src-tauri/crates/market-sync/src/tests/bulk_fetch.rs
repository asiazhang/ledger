use std::time::Instant;

use crate::bulk::{BULK_DISABLE_PERIOD, BULK_FAILURE_THRESHOLD, BulkFetchCircuit};

#[test]
fn circuit_success_resets_the_consecutive_failure_count() {
    let mut circuit = BulkFetchCircuit::new();
    let now = Instant::now();

    for _ in 1..BULK_FAILURE_THRESHOLD {
        circuit.record_failure(now);
    }
    circuit.record_success();
    assert_eq!(circuit.consecutive_failures(), 0);
    circuit.record_failure(now);
    assert!(
        circuit.should_attempt(now),
        "成功清零后重新计数，未达阈值不停用"
    );
}

#[test]
fn circuit_half_opens_once_after_the_disable_period_then_recovers_on_success() {
    let mut circuit = BulkFetchCircuit::new();
    let now = Instant::now();
    for _ in 0..BULK_FAILURE_THRESHOLD {
        circuit.record_failure(now);
    }

    let after_period = now + BULK_DISABLE_PERIOD;
    assert!(circuit.should_attempt(after_period), "停用到期先半开试一次");
    assert!(
        !circuit.should_attempt(after_period),
        "半开试探只放行一次，结果未回来之前不再放行"
    );
    assert!(
        !circuit.should_attempt(after_period + BULK_DISABLE_PERIOD / 2),
        "试探窗口同样是整个停用期限"
    );

    circuit.record_success();
    assert!(
        circuit.should_attempt(after_period),
        "试探成功即解除停用、恢复常态"
    );
}

#[test]
fn circuit_failed_half_open_trial_restarts_the_disable_period() {
    let mut circuit = BulkFetchCircuit::new();
    let now = Instant::now();
    for _ in 0..BULK_FAILURE_THRESHOLD {
        circuit.record_failure(now);
    }

    let after_period = now + BULK_DISABLE_PERIOD;
    assert!(circuit.should_attempt(after_period));
    circuit.record_failure(after_period);
    assert!(
        !circuit.should_attempt(after_period),
        "半开试探失败即重新停用一个期限"
    );
    assert!(circuit.should_attempt(after_period + BULK_DISABLE_PERIOD));
}
