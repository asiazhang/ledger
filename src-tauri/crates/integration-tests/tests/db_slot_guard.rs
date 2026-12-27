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

use ledger_integration_test_support::scan::{mask_non_code, matching_brace_end};
use std::path::{Path, PathBuf};

const STANDARD_LOCK_LINE: &str = ".lock().map_err(|e| AppError::Db(e.to_string()))";
const FACADE_SOURCE: &str = "crates/infra/src/db/facade.rs";
const FACADE_SLOT_LOCK_TOKEN: &str = "watch.slot().lock()";

const SLOT_LOCK_EXEMPTIONS: &[(&str, &str)] = &[(
    "crates/app-core/src/write_entry.rs",
    "壳层统一写入口 · 分段形态（同步轮次半边）：每一段取连接仍是直锁（ADR-0125 决策 8）",
)];

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .expect("workspace root 应存在")
}

fn walk_rust_sources(root: &Path, dir: &Path, out: &mut Vec<(String, String)>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("扫描目录不可读 {dir:?}: {e}"))
        .flatten()
        .collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            walk_rust_sources(root, &path, out);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            let rel = path
                .strip_prefix(root)
                .expect("源码在 workspace root 内")
                .to_string_lossy()
                .replace('\\', "/");
            out.push((rel, std::fs::read_to_string(&path).expect("源码应可读")));
        }
    }
}

fn production_text(src: &str) -> String {
    let mut masked = mask_non_code(src);
    while let Some(anchor) = masked.find("#[cfg(test)]") {
        let rest = &masked[anchor..];
        let declaration_end = rest.find(';').map(|p| anchor + p);
        let brace = rest.find('{').map(|p| anchor + p);
        let end = match (declaration_end, brace) {
            (Some(semi), None) => semi + 1,
            (_, Some(brace)) => matching_brace_end(&masked, brace).unwrap_or(masked.len()),
            (None, None) => rest.find('\n').map_or(masked.len(), |p| anchor + p),
        };
        let blank = " ".repeat(end - anchor);
        masked.replace_range(anchor..end, &blank);
    }
    masked
}

fn production_sources() -> Vec<(String, String)> {
    let root = workspace_root();
    let mut raw = Vec::new();
    walk_rust_sources(&root, &root.join("crates/app-core/src"), &mut raw);
    let mut infra = Vec::new();
    walk_rust_sources(&root, &root.join("crates/infra/src"), &mut infra);
    for (rel, text) in infra {
        if rel.starts_with("crates/infra/src/db/") {
            continue;
        }
        raw.push((rel, text));
    }
    raw.into_iter()
        .map(|(rel, text)| (rel, production_text(&text)))
        .collect()
}

#[test]
fn slot_lock_stays_in_facade_and_entries() {
    let sources = production_sources();
    let mut hits: Vec<(String, usize)> = Vec::new();
    for (rel, masked) in &sources {
        let count = masked.matches(STANDARD_LOCK_LINE).count();
        if count > 0 {
            hits.push((rel.clone(), count));
        }
    }
    for (rel, count) in &hits {
        assert!(
            SLOT_LOCK_EXEMPTIONS.iter().any(|(path, _)| path == rel),
            "生产面出现连接槽直锁（{rel}，{count} 处）——ADR-0125 决策 1/8"
        );
    }
    for (path, note) in SLOT_LOCK_EXEMPTIONS {
        assert!(
            hits.iter().any(|(rel, _)| rel == path),
            "豁免台账条目 {path} 在扫描面上零命中（死条目）：{note}"
        );
    }
}

#[test]
fn facade_holds_the_only_slot_lock() {
    let facade = std::fs::read_to_string(workspace_root().join(FACADE_SOURCE))
        .unwrap_or_else(|e| panic!("门面本体不可达 {FACADE_SOURCE}: {e}"));
    assert!(
        mask_non_code(&facade).contains(FACADE_SLOT_LOCK_TOKEN),
        "门面本体不再持有连接槽锁（{FACADE_SOURCE} 内搜不到 {FACADE_SLOT_LOCK_TOKEN}）"
    );
}

#[test]
fn backup_acquisition_points_go_through_facade_timed_job() {
    let scheduler = std::fs::read_to_string(workspace_root().join("crates/backup/src/auto.rs"))
        .expect("备份调度源码应可读");
    for point in ["backup.scheduler-round", "backup.exit-fallback"] {
        assert!(
            scheduler.contains(&format!("run_raw_blocking_within(\"{point}\"")),
            "备份调度 / 退出兜底的连接取用必须经门面限时等待写槽裸作业（{point}）"
        );
    }
    let masked = production_text(&scheduler);
    let without_definition = masked.replacen("pub fn lock_conn_with_timeout(", "", 1);
    assert!(!without_definition.contains("lock_conn_with_timeout"));
}

#[test]
fn sync_desktop_gate_is_a_single_point_in_start_triggers_body() {
    let src = std::fs::read_to_string(
        workspace_root().join("crates/sync-engine/src/trigger/scheduler.rs"),
    )
    .expect("scheduler.rs 应可读");
    let text = production_text(&src);
    assert_eq!(text.matches("#[cfg(desktop)]").count(), 1);
    assert_eq!(text.matches("#[cfg(mobile)]").count(), 1);
    let pos = |needle: &str| {
        text.find(needle)
            .unwrap_or_else(|| panic!("触发编排源码缺 `{needle}`"))
    };
    let (fn_pos, cfg_pos, sched_pos, start_pos) = (
        pos("fn start_triggers"),
        pos("#[cfg(desktop)]"),
        pos("start_sync_scheduler_with(ctx.clone(),"),
        pos("sync_on_start_with(ctx);"),
    );
    let mobile_pos = pos("#[cfg(mobile)]");
    let mobile_sched_pos = text[mobile_pos..]
        .find("start_sync_scheduler_with(ctx.clone(),")
        .map(|rel| mobile_pos + rel)
        .expect("mobile 门后应有 start_sync_scheduler_with 调用");
    assert!(
        fn_pos < cfg_pos
            && cfg_pos < sched_pos
            && sched_pos < start_pos
            && mobile_sched_pos < start_pos
    );
}
