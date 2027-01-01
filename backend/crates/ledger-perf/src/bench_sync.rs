use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Instant;

use ledger_infra::db::deterministic_uuid;
use ledger_sync_engine::envelope::EnvelopeParams;
use ledger_sync_engine::row_sync::{
    ChangeBatch, ChangeRecord, ROW_SYNC_BATCH_VERSION, RowApplyReport, RowOp, apply_batch,
    decode_batch, encode_batch,
};
use ledger_transaction::amount::default_currency_code;
use serde_json::json;

use super::bench_common::{
    FlagSpec, MetricTableRow, Parsed, parse_flags, parse_nonneg_int, parse_tier_csv,
    print_metric_table, summarize,
};
use super::bench_import::{Distribution, assert_cache_matches_realtime, probe_dataset};
use super::snapshot::{SnapshotPaths, restore_from_snapshot};

pub(crate) const SOURCE_DEVICE_ID: &str = "ledger-perf-bench-sync-device-a";
pub(crate) const BENCH_SYNC_PASSPHRASE: &str = "bench-sync-passphrase";
const BENCH_ENVELOPE_PARAMS: EnvelopeParams = EnvelopeParams {
    kdf_iterations: 1_000,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EntryForm {
    Ingest,
    Apply,
}

impl EntryForm {
    pub(crate) const ALL: [EntryForm; 2] = [EntryForm::Ingest, EntryForm::Apply];

    pub(crate) fn label(self) -> &'static str {
        match self {
            EntryForm::Ingest => "wire 接入",
            EntryForm::Apply => "进程内重放",
        }
    }

    pub(crate) fn entry_fn(self) -> &'static str {
        match self {
            EntryForm::Ingest => "decode_batch+apply_batch",
            EntryForm::Apply => "apply_batch",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct BenchSyncCli {
    pub db: PathBuf,
    pub ops: Vec<usize>,
    pub warmup: usize,
    pub iterations: usize,
}

impl Default for BenchSyncCli {
    fn default() -> Self {
        BenchSyncCli {
            db: super::default_out(),
            ops: vec![100, 500, 2000],
            warmup: 1,
            iterations: 5,
        }
    }
}

pub(crate) const FLAGS: &[FlagSpec<BenchSyncCli>] = &[
    FlagSpec {
        flag: "--db <PATH>",
        help: "源库文件（默认同 generate 输出路径，须已生成；本命令不修改源库——内部建 pristine 快照，每次迭代从快照恢复）",
        apply: |cli, _flag, v| {
            cli.db = PathBuf::from(v);
            Ok(())
        },
    },
    FlagSpec {
        flag: "--ops <CSV>",
        help: "每档重放 op 条数（默认 100,500,2000；逗号分隔、保持次序；单档上限 1000000，issue #1650）",
        apply: |cli, flag, v| {
            cli.ops = parse_tier_csv(v, flag)?;
            Ok(())
        },
    },
    FlagSpec {
        flag: "--warmup <N>",
        help: "每档预热次数（默认 1，不计入统计）",
        apply: |cli, flag, v| {
            cli.warmup = parse_nonneg_int(flag, v)?;
            Ok(())
        },
    },
    FlagSpec {
        flag: "--iterations <N>",
        help: "每档计时迭代次数（默认 5；每次迭代从快照恢复，数据集规模固定）",
        apply: |cli, flag, v| {
            cli.iterations = parse_nonneg_int(flag, v)?;
            Ok(())
        },
    },
];

pub(crate) fn parse_bench_sync_args(args: &[String]) -> Result<Parsed<BenchSyncCli>, String> {
    match parse_flags(args, FLAGS)? {
        Parsed::Run(cli) if cli.iterations == 0 => Err("--iterations 至少为 1".to_string()),
        parsed => Ok(parsed),
    }
}

pub(crate) fn execute(args: &[String]) -> super::bench_common::Outcome {
    super::bench_common::execute_cli(args, parse_bench_sync_args, run)
}

#[derive(Debug, Clone)]
pub(crate) struct SyncBenchConfig {
    pub ops: Vec<usize>,
    pub warmup: usize,
    pub iterations: usize,
}

impl From<BenchSyncCli> for SyncBenchConfig {
    fn from(cli: BenchSyncCli) -> Self {
        SyncBenchConfig {
            ops: cli.ops,
            warmup: cli.warmup,
            iterations: cli.iterations,
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct SyncBenchMetrics {
    pub name: String,
    #[cfg_attr(not(test), allow(dead_code))]
    pub ops: usize,
    #[cfg_attr(not(test), allow(dead_code))]
    pub distribution: Distribution,
    #[cfg_attr(not(test), allow(dead_code))]
    pub entry: EntryForm,
    pub min_ms: f64,
    pub avg_ms: f64,
    pub p95_ms: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub per_op_p95_ms: f64,
    pub context: String,
}

pub(crate) fn generate_batch(
    ops: usize,
    account_pool: &[String],
    distribution: Distribution,
    currency: &str,
    date: &str,
) -> ChangeBatch {
    let ts = format!("{date}T00:00:00Z");
    let records = (0..ops)
        .map(|i| {
            let amount_cents = super::bench_import::BASE_AMOUNT_CENTS + i as i64;
            let txn_id = deterministic_uuid(&format!("bench-sync-txn-{i}"));
            let account_id = match distribution {
                Distribution::Concentrated => account_pool[0].clone(),
                Distribution::Uniform => account_pool[i % account_pool.len()].clone(),
            };
            let mut row = BTreeMap::new();
            row.insert("id".to_string(), json!(txn_id));
            row.insert("kind".to_string(), json!("expense"));
            row.insert("amount_cents".to_string(), json!(amount_cents));
            row.insert("currency_code".to_string(), json!(currency));
            row.insert("amount_native_cents".to_string(), json!(amount_cents));
            row.insert("account_id".to_string(), json!(account_id));
            row.insert("date".to_string(), json!(date));
            row.insert("created_at".to_string(), json!(ts));
            row.insert("updated_at".to_string(), json!(ts));
            row.insert("version".to_string(), json!(1));
            row.insert("device_id".to_string(), json!(SOURCE_DEVICE_ID));
            row.insert("is_deleted".to_string(), json!(0));
            ChangeRecord {
                entity_type: "transactions".to_string(),
                entity_id: txn_id,
                op: RowOp::Upsert,
                lww_clock: i as i64 + 1,
                device_id: SOURCE_DEVICE_ID.to_string(),
                row: Some(row),
                children: BTreeMap::new(),
            }
        })
        .collect();
    ChangeBatch {
        version: ROW_SYNC_BATCH_VERSION,
        device_id: SOURCE_DEVICE_ID.to_string(),
        seq: 1,
        created_at: ts,
        records,
    }
}

pub(crate) fn generate_wire(batch: &ChangeBatch) -> Result<Vec<u8>, String> {
    encode_batch(batch, BENCH_SYNC_PASSPHRASE, &BENCH_ENVELOPE_PARAMS)
        .map_err(|e| format!("批次封包失败：{e}"))
}

pub(crate) fn run(cli: BenchSyncCli) -> Result<(), String> {
    super::bench::init_tracing();
    if !cli.db.exists() {
        return Err(format!(
            "库文件不存在：{}（先运行 ledger-perf generate 生成）",
            cli.db.display()
        ));
    }
    let db = cli.db.clone();
    let cfg = SyncBenchConfig::from(cli);
    let results = run_benchmark(&db, &cfg)?;
    print_report(&db, &cfg, &results);
    Ok(())
}

pub(crate) fn run_benchmark(
    source_db: &Path,
    cfg: &SyncBenchConfig,
) -> Result<Vec<SyncBenchMetrics>, String> {
    if cfg.iterations == 0 {
        return Err("--iterations 至少为 1".to_string());
    }
    if cfg.ops.is_empty() {
        return Err("--ops 至少需要一个档位".to_string());
    }
    let guard = SnapshotPaths::create(source_db, "bench-sync")?;
    let probe = {
        let conn = super::snapshot::open_paired(&guard.work).map_err(|e| e.to_string())?;
        probe_dataset(&conn)?
    };
    let mut results = Vec::new();
    for ops in &cfg.ops {
        for distribution in Distribution::ALL {
            for entry in EntryForm::ALL {
                results.push(run_cell(&guard, *ops, distribution, entry, &probe, cfg)?);
            }
        }
    }
    Ok(results)
}

fn run_cell(
    guard: &SnapshotPaths,
    ops: usize,
    distribution: Distribution,
    entry: EntryForm,
    probe: &super::bench_import::DatasetProbe,
    cfg: &SyncBenchConfig,
) -> Result<SyncBenchMetrics, String> {
    let label = format!("同步 {ops} op·{}·{}", distribution.label(), entry.label());
    let mut durations = Vec::with_capacity(cfg.iterations);
    for iteration in 0..(cfg.warmup + cfg.iterations) {
        restore_from_snapshot(&guard.snapshot, &guard.work)?;
        let conn = super::snapshot::open_paired(&guard.work).map_err(|e| e.to_string())?;
        let batch = generate_batch(
            ops,
            &probe.account_pool,
            distribution,
            &default_currency_code(&conn).map_err(|e| e.to_string())?,
            &probe.bench_date,
        );
        let wire = generate_wire(&batch)?;
        let start = Instant::now();
        let report = match entry {
            EntryForm::Ingest => {
                let decoded = decode_batch(&wire, Some(BENCH_SYNC_PASSPHRASE))
                    .map_err(|e| format!("同步解包失败[{label}]：{e}"))?;
                apply_batch(&conn, &decoded)
            }
            EntryForm::Apply => apply_batch(&conn, &batch),
        }
        .map_err(|e| format!("同步重放失败[{label}]：{e}"))?;
        let elapsed = start.elapsed();
        verify_report(&report, ops, &label)?;
        assert_cache_matches_realtime(&conn)?;
        drop(conn);
        if iteration >= cfg.warmup {
            durations.push(elapsed);
        }
    }
    let stats = summarize(durations);
    let per_op_p95_ms = stats.p95_ms / ops as f64;
    Ok(SyncBenchMetrics {
        name: label.clone(),
        ops,
        distribution,
        entry,
        min_ms: stats.min_ms,
        avg_ms: stats.avg_ms,
        p95_ms: stats.p95_ms,
        per_op_p95_ms,
        context: format!(
            "expense create ×{ops} op，入口 {}，基准日期 {}；单 op 均摊 p95 {per_op_p95_ms:.3} ms/op",
            entry.entry_fn(),
            probe.bench_date
        ),
    })
}

fn verify_report(report: &RowApplyReport, ops: usize, label: &str) -> Result<(), String> {
    if report.applied != ops || report.deleted != 0 || report.skipped != 0 {
        return Err(format!(
            "[{label}] 量测有效性前置失败：applied={} deleted={} skipped={}（期望 applied={ops}, deleted=0, skipped=0）——批次身份全新且前置，重放应逐条 applied",
            report.applied, report.deleted, report.skipped
        ));
    }
    Ok(())
}

impl MetricTableRow for SyncBenchMetrics {
    fn name(&self) -> &str {
        &self.name
    }
    fn min_ms(&self) -> f64 {
        self.min_ms
    }
    fn avg_ms(&self) -> f64 {
        self.avg_ms
    }
    fn p95_ms(&self) -> f64 {
        self.p95_ms
    }
    fn context(&self) -> &str {
        &self.context
    }
}

fn print_report(db: &Path, cfg: &SyncBenchConfig, results: &[SyncBenchMetrics]) {
    println!("ledger-perf bench-sync —— 同步重放写基准报告（纯观测，无门禁，人工判读）");
    println!(
        "源库：{}（本命令不修改源库；每次迭代从 pristine 快照恢复，数据集规模固定）",
        db.display()
    );
    println!(
        "矩阵：op 档 {:?} × 分布 [同账户集中, 多账户均匀] × 入口 [wire 接入, 进程内重放]；预热 {} 次 × 迭代 {} 次",
        cfg.ops, cfg.warmup, cfg.iterations
    );
    println!(
        "统计口径：最近秩 p95，n<20 时 p95=max 无分位数分辨力（同 ADR-0068 口径），要真分位数请提高 --iterations"
    );
    println!();
    print_metric_table(results);
    println!();
    println!("刷新段归因：每批行变更提交后触发一次余额缓存整体重算；");
    println!(
        "该段耗时经既有耗时日志按语句归因：RUST_LOG=debug 重跑后按「INSERT INTO account_balance_cache」检索全量明细（DEBUG 级），慢查询（≥100ms）以 warn「慢查询」直接可见。"
    );
}
