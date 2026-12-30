use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppBuildInfo {
    pub version: String,
    pub platform: String,
    pub arch: String,
    pub commit: Option<String>,
}

fn resolve_commit(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

pub fn app_build_info() -> AppBuildInfo {
    AppBuildInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        commit: resolve_commit(option_env!("LEDGER_GIT_SHA")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_build_info_reports_version_platform_arch_and_commit() {
        let info = app_build_info();
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert!(!info.version.is_empty());
        assert_eq!(info.platform, std::env::consts::OS);
        assert_eq!(info.arch, std::env::consts::ARCH);
        let commit = info.commit.expect("git build should include commit sha");
        assert!(commit.len() >= 7);
        assert!(
            commit
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
    }

    #[test]
    fn resolve_commit_filters_empty_and_whitespace() {
        assert_eq!(resolve_commit(None), None);
        assert_eq!(resolve_commit(Some("")), None);
        assert_eq!(resolve_commit(Some("   \n")), None);
        assert_eq!(resolve_commit(Some("abc1234")), Some("abc1234".to_string()));
        assert_eq!(
            resolve_commit(Some(" abc1234 ")),
            Some("abc1234".to_string())
        );
    }
}
