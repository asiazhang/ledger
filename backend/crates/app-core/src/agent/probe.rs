use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use crate::agent::types::{AgentAvailability, AgentProvider, ExecutableSource, ProviderStatus};

pub fn probe_provider(provider: AgentProvider, custom_path: Option<&Path>) -> ProviderStatus {
    let path_var = std::env::var_os("PATH");
    let home_dir = detect_home_dir();
    probe_provider_with_env(
        provider,
        custom_path,
        path_var.as_deref(),
        home_dir.as_deref(),
    )
}

pub fn probe_all_providers(overrides: &BTreeMap<AgentProvider, PathBuf>) -> Vec<ProviderStatus> {
    AgentProvider::ALL
        .iter()
        .map(|provider| {
            let custom = overrides.get(provider).map(PathBuf::as_path);
            probe_provider(*provider, custom)
        })
        .collect()
}

pub fn probe_provider_with_env(
    provider: AgentProvider,
    custom_path: Option<&Path>,
    path_var: Option<&OsStr>,
    home_dir: Option<&Path>,
) -> ProviderStatus {
    probe_provider_with_common_dirs(
        provider,
        custom_path,
        path_var,
        &common_install_dirs(home_dir),
    )
}

fn probe_provider_with_common_dirs(
    provider: AgentProvider,
    custom_path: Option<&Path>,
    path_var: Option<&OsStr>,
    common_dirs: &[PathBuf],
) -> ProviderStatus {
    if let Some(custom) = custom_path {
        if custom.as_os_str().is_empty() {
            return missing_status(
                provider,
                None,
                Some(ExecutableSource::Custom),
                Some("自定义可执行文件路径为空".to_string()),
            );
        }
        if is_executable_file(custom) {
            return ProviderStatus {
                provider,
                availability: AgentAvailability::Available,
                executable_path: Some(custom.to_path_buf()),
                source: Some(ExecutableSource::Custom),
                auth_hint: None,
                version: None,
                detail: None,
            };
        }
        return missing_status(
            provider,
            Some(custom.to_path_buf()),
            Some(ExecutableSource::Custom),
            Some(format!("自定义路径不可执行或不存在: {}", custom.display())),
        );
    }

    let binary = provider.binary_name();
    if let Some(path_value) = path_var {
        for dir in std::env::split_paths(path_value) {
            if let Some(found) = find_executable_in_dir(&dir, binary) {
                return ProviderStatus {
                    provider,
                    availability: AgentAvailability::Available,
                    executable_path: Some(found),
                    source: Some(ExecutableSource::Path),
                    auth_hint: None,
                    version: None,
                    detail: None,
                };
            }
        }
    }

    for dir in common_dirs {
        if let Some(found) = find_executable_in_dir(dir, binary) {
            return ProviderStatus {
                provider,
                availability: AgentAvailability::Available,
                executable_path: Some(found),
                source: Some(ExecutableSource::CommonDir),
                auth_hint: None,
                version: None,
                detail: None,
            };
        }
    }

    missing_status(
        provider,
        None,
        None,
        Some(format!("未在 PATH 或常见安装目录中找到 {binary}")),
    )
}

fn missing_status(
    provider: AgentProvider,
    executable_path: Option<PathBuf>,
    source: Option<ExecutableSource>,
    detail: Option<String>,
) -> ProviderStatus {
    ProviderStatus {
        provider,
        availability: AgentAvailability::Missing,
        executable_path,
        source,
        auth_hint: None,
        version: None,
        detail,
    }
}

fn common_install_dirs(home_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = home_dir {
        for rel in [
            ".pi/agent/bin",
            ".local/bin",
            ".npm-global/bin",
            ".cargo/bin",
            ".bun/bin",
            ".volta/bin",
            ".asdf/shims",
            ".nvm/current/bin",
            ".local/share/mise/shims",
        ] {
            dirs.push(home.join(rel));
        }
        #[cfg(windows)]
        {
            if let Some(appdata) = std::env::var_os("APPDATA") {
                dirs.push(PathBuf::from(appdata).join("npm"));
            }
            if let Some(local_appdata) = std::env::var_os("LOCALAPPDATA") {
                dirs.push(PathBuf::from(local_appdata).join("Programs"));
            }
        }
    }
    #[cfg(not(windows))]
    {
        for abs in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
            dirs.push(PathBuf::from(abs));
        }
    }
    dirs
}

fn find_executable_in_dir(dir: &Path, binary: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        for suffix in ["", ".exe", ".cmd", ".bat"] {
            let candidate = dir.join(format!("{binary}{suffix}"));
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
        None
    }
    #[cfg(not(windows))]
    {
        let candidate = dir.join(binary);
        if is_executable_file(&candidate) {
            Some(candidate)
        } else {
            None
        }
    }
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn detect_home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::types::ExecutableSource;
    use std::fs;
    use uuid::Uuid;

    fn temp_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("ledger-agent-probe-{label}-{}", Uuid::now_v7()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_executable(dir: &Path, name: &str) -> PathBuf {
        fs::create_dir_all(dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, "#!/bin/sh\nexit 0\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(&path).unwrap().permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&path, perms).unwrap();
        }
        path
    }

    #[test]
    fn probes_all_five_providers_from_path_and_pi_managed_dir() {
        let root = temp_dir("all");
        let path_dir = root.join("bin");
        let home_dir = root.join("home");
        let codex = write_executable(&path_dir, "codex");
        let claude = write_executable(&path_dir, "claude");
        let agy = write_executable(&path_dir, "agy");
        let dsh = write_executable(&home_dir.join(".local/bin"), "dsh");
        let pi = write_executable(&home_dir.join(".pi/agent/bin"), "pi");

        let codex_status = probe_provider_with_env(
            AgentProvider::Codex,
            None,
            Some(path_dir.as_os_str()),
            Some(&home_dir),
        );
        assert_eq!(codex_status.availability, AgentAvailability::Available);
        assert_eq!(codex_status.executable_path, Some(codex));
        assert_eq!(codex_status.source, Some(ExecutableSource::Path));

        let claude_status = probe_provider_with_env(
            AgentProvider::Claude,
            None,
            Some(path_dir.as_os_str()),
            Some(&home_dir),
        );
        assert_eq!(claude_status.availability, AgentAvailability::Available);
        assert_eq!(claude_status.executable_path, Some(claude));
        assert_eq!(claude_status.source, Some(ExecutableSource::Path));

        let dsh_status = probe_provider_with_env(
            AgentProvider::Dsh,
            None,
            Some(path_dir.as_os_str()),
            Some(&home_dir),
        );
        assert_eq!(dsh_status.availability, AgentAvailability::Available);
        assert_eq!(dsh_status.executable_path, Some(dsh));
        assert_eq!(dsh_status.source, Some(ExecutableSource::CommonDir));

        let agy_status = probe_provider_with_env(
            AgentProvider::Agy,
            None,
            Some(path_dir.as_os_str()),
            Some(&home_dir),
        );
        assert_eq!(agy_status.availability, AgentAvailability::Available);
        assert_eq!(agy_status.executable_path, Some(agy));
        assert_eq!(agy_status.source, Some(ExecutableSource::Path));

        let pi_status = probe_provider_with_env(
            AgentProvider::Pi,
            None,
            Some(path_dir.as_os_str()),
            Some(&home_dir),
        );
        assert_eq!(pi_status.availability, AgentAvailability::Available);
        assert_eq!(pi_status.executable_path, Some(pi));
        assert_eq!(pi_status.source, Some(ExecutableSource::CommonDir));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn custom_path_overrides_path_and_never_silently_falls_back() {
        let root = temp_dir("custom");
        let path_dir = root.join("bin");
        let custom_dir = root.join("custom");
        let _path_codex = write_executable(&path_dir, "codex");
        let custom_codex = write_executable(&custom_dir, "my-codex");

        let found = probe_provider_with_env(
            AgentProvider::Codex,
            Some(&custom_codex),
            Some(path_dir.as_os_str()),
            None,
        );
        assert_eq!(found.availability, AgentAvailability::Available);
        assert_eq!(found.executable_path, Some(custom_codex));
        assert_eq!(found.source, Some(ExecutableSource::Custom));

        let missing_custom = custom_dir.join("does-not-exist");
        let missing = probe_provider_with_env(
            AgentProvider::Codex,
            Some(&missing_custom),
            Some(path_dir.as_os_str()),
            None,
        );
        assert_eq!(missing.availability, AgentAvailability::Missing);
        assert_eq!(missing.executable_path, Some(missing_custom));
        assert_eq!(missing.source, Some(ExecutableSource::Custom));
        assert!(missing.detail.is_some());

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn skips_non_executable_files_on_path() {
        let root = temp_dir("nonexec");
        let path_dir = root.join("bin");
        fs::create_dir_all(&path_dir).unwrap();
        let non_exec = path_dir.join("claude");
        fs::write(&non_exec, "not executable").unwrap();
        let status = probe_provider_with_common_dirs(
            AgentProvider::Claude,
            None,
            Some(path_dir.as_os_str()),
            &[],
        );
        assert_eq!(status.availability, AgentAvailability::Missing);
        let _ = fs::remove_dir_all(&root);
    }
}
