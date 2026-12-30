use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-env-changed=GITHUB_SHA");

    let Some(manifest_dir) = std::env::var_os("CARGO_MANIFEST_DIR").map(PathBuf::from) else {
        println!("cargo:rustc-env=LEDGER_GIT_SHA=");
        return;
    };

    emit_git_rerun_hints(&manifest_dir);

    let sha = git_short_sha(&manifest_dir)
        .or_else(|| {
            std::env::var("GITHUB_SHA")
                .ok()
                .and_then(|raw| normalize_sha(&raw, true))
        })
        .unwrap_or_default();

    println!("cargo:rustc-env=LEDGER_GIT_SHA={sha}");
}

fn emit_git_rerun_hints(manifest_dir: &Path) {
    let mut git_paths = vec![
        "HEAD".to_owned(),
        "packed-refs".to_owned(),
        "logs/HEAD".to_owned(),
    ];
    if let Some(sym_ref) = git_output(manifest_dir, &["symbolic-ref", "-q", "HEAD"]) {
        let trimmed = sym_ref.trim();
        if !trimmed.is_empty() {
            git_paths.push(trimmed.to_owned());
        }
    }

    for git_path in git_paths {
        let Some(resolved) = git_output(manifest_dir, &["rev-parse", "--git-path", &git_path])
        else {
            continue;
        };
        let trimmed = resolved.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = Path::new(trimmed);
        let abs = if path.is_absolute() {
            path.to_path_buf()
        } else {
            manifest_dir.join(path)
        };
        let canonical = std::fs::canonicalize(&abs).unwrap_or(abs);
        if canonical.exists() {
            println!("cargo:rerun-if-changed={}", canonical.display());
        }
    }
}

fn git_short_sha(manifest_dir: &Path) -> Option<String> {
    let raw = git_output(manifest_dir, &["rev-parse", "--short=7", "HEAD"])?;
    normalize_sha(&raw, false)
}

fn git_output(manifest_dir: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(manifest_dir)
        .args(args)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8(output.stdout).ok()
}

fn normalize_sha(raw: &str, truncate: bool) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let slice = if truncate {
        &trimmed[..trimmed.len().min(7)]
    } else {
        trimmed
    };
    Some(slice.to_ascii_lowercase())
}
