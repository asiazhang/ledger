use ledger_integration_test_support::scan::{mask_non_code, matching_brace_end};
use std::path::{Path, PathBuf};

pub fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .expect("workspace root 应存在")
}

pub fn walk_rust_sources(root: &Path, dir: &Path, out: &mut Vec<(String, String)>) {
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

pub fn production_text(src: &str) -> String {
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
