use std::fs;
use std::path::{Component, Path, PathBuf};

use ledger_infra::error::{AppError, Result};
use uuid::Uuid;

use crate::agent::types::{AgentAttachment, AttachmentKind};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedSandbox {
    pub cwd: PathBuf,
    pub attachments_dir: PathBuf,
}

pub struct SessionSandbox {
    app_data_dir: PathBuf,
}

impl SessionSandbox {
    pub fn new(app_data_dir: &Path) -> Self {
        Self {
            app_data_dir: app_data_dir.to_path_buf(),
        }
    }

    pub fn app_data_dir(&self) -> &Path {
        &self.app_data_dir
    }

    pub fn resolve_isolated_base_dir(app_data_dir: &Path, db_dir: &Path) -> PathBuf {
        let candidate = app_data_dir.join("agent").join("sessions");
        if validate_cwd_isolated(&candidate, &[db_dir]).is_ok() {
            return app_data_dir.to_path_buf();
        }
        if let Ok(norm_db) = normalize_for_overlap(db_dir)
            && let (Some(parent), Some(name)) = (norm_db.parent(), norm_db.file_name())
        {
            let sibling = parent.join(format!("{}-agent-sandbox", name.to_string_lossy()));
            let sibling_sessions = sibling.join("agent").join("sessions");
            if validate_cwd_isolated(&sibling_sessions, &[db_dir]).is_ok() {
                return sibling;
            }
        }
        std::env::temp_dir().join("openledger-agent-sandbox")
    }

    pub fn session_root(&self, session_id: &str) -> Result<PathBuf> {
        validate_session_id(session_id)?;
        Ok(self
            .app_data_dir
            .join("agent")
            .join("sessions")
            .join(session_id))
    }

    pub fn cwd_path(&self, session_id: &str) -> Result<PathBuf> {
        Ok(self.session_root(session_id)?.join("cwd"))
    }

    pub fn attachments_dir(&self, session_id: &str) -> Result<PathBuf> {
        Ok(self.session_root(session_id)?.join("attachments"))
    }

    pub fn prepare_session_dirs(&self, session_id: &str, db_dir: &Path) -> Result<PreparedSandbox> {
        let cwd = self.cwd_path(session_id)?;
        let attachments_dir = self.attachments_dir(session_id)?;
        validate_cwd_isolated(&cwd, &[db_dir])?;
        validate_cwd_isolated(&attachments_dir, &[db_dir])?;
        fs::create_dir_all(&cwd)?;
        fs::create_dir_all(&attachments_dir)?;
        Ok(PreparedSandbox {
            cwd,
            attachments_dir,
        })
    }

    pub fn cleanup_session_dirs(&self, session_id: &str) -> Result<()> {
        let root = self.session_root(session_id)?;
        if !root.exists() {
            return Ok(());
        }
        clear_readonly_recursive(&root)?;
        fs::remove_dir_all(&root)?;
        Ok(())
    }

    pub fn stage_attachment_copy(
        &self,
        session_id: &str,
        db_dir: &Path,
        source_path: &Path,
    ) -> Result<AgentAttachment> {
        let canonical_source = validate_attachment_source(db_dir, source_path)?;
        let prepared = self.prepare_session_dirs(session_id, db_dir)?;
        let file_name = canonical_source
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|n| !n.is_empty())
            .ok_or_else(|| AppError::coded("agent.attachment-invalid", "附件文件名无效"))?
            .to_string();
        let safe_name = sanitize_file_name(&file_name);
        let id = Uuid::now_v7().to_string();
        let dest_path = prepared.attachments_dir.join(format!("{id}-{safe_name}"));
        let byte_len = fs::copy(&canonical_source, &dest_path)?;
        let mut perms = fs::metadata(&dest_path)?.permissions();
        perms.set_readonly(true);
        fs::set_permissions(&dest_path, perms)?;
        Ok(AgentAttachment {
            id,
            file_name,
            kind: classify_attachment(&canonical_source),
            path: dest_path,
            byte_len,
            read_only_copy: true,
        })
    }

    pub fn reference_attachment(
        &self,
        db_dir: &Path,
        source_path: &Path,
    ) -> Result<AgentAttachment> {
        let canonical_source = validate_attachment_source(db_dir, source_path)?;
        let meta = fs::metadata(&canonical_source)?;
        let file_name = canonical_source
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|n| !n.is_empty())
            .ok_or_else(|| AppError::coded("agent.attachment-invalid", "附件文件名无效"))?
            .to_string();
        Ok(AgentAttachment {
            id: Uuid::now_v7().to_string(),
            file_name,
            kind: classify_attachment(&canonical_source),
            path: canonical_source,
            byte_len: meta.len(),
            read_only_copy: false,
        })
    }
}

pub fn validate_session_id(session_id: &str) -> Result<()> {
    if session_id.is_empty()
        || !session_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(AppError::coded(
            "agent.session-id-invalid",
            "会话 ID 包含非法字符",
        ));
    }
    Ok(())
}

pub fn validate_cwd_isolated(cwd: &Path, forbidden_dirs: &[&Path]) -> Result<()> {
    let norm_cwd = normalize_for_overlap(cwd)?;
    let lexical_cwd = normalize_lexical(cwd)?;
    for forbidden in forbidden_dirs {
        let norm_forbidden = normalize_for_overlap(forbidden)?;
        let lexical_forbidden = normalize_lexical(forbidden)?;
        if paths_overlap(&norm_cwd, &norm_forbidden)
            || paths_overlap(&lexical_cwd, &lexical_forbidden)
        {
            return Err(AppError::coded(
                "agent.sandbox-violation",
                "Agent 工作目录严禁与账本数据库目录重叠",
            ));
        }
    }
    Ok(())
}

pub fn classify_attachment(path: &Path) -> AttachmentKind {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase());
    match ext.as_deref() {
        Some("csv") => AttachmentKind::Csv,
        Some("xls" | "xlsx" | "xlsm" | "ods") => AttachmentKind::Excel,
        Some("pdf") => AttachmentKind::Pdf,
        Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "heic" | "heif") => {
            AttachmentKind::Image
        }
        _ => AttachmentKind::Other,
    }
}

fn validate_attachment_source(db_dir: &Path, source_path: &Path) -> Result<PathBuf> {
    let canonical = fs::canonicalize(source_path).map_err(|_| {
        AppError::coded_not_found("agent.attachment-missing", "附件文件不存在或无法读取")
    })?;
    let meta = fs::metadata(&canonical)?;
    if !meta.is_file() {
        return Err(AppError::coded(
            "agent.attachment-invalid",
            "附件路径必须是普通文件",
        ));
    }
    let norm_db = normalize_for_overlap(db_dir)?;
    if canonical == norm_db || canonical.starts_with(&norm_db) {
        return Err(AppError::coded(
            "agent.sandbox-violation",
            "严禁将账本数据库目录内的文件作为附件",
        ));
    }
    Ok(canonical)
}

fn paths_overlap(a: &Path, b: &Path) -> bool {
    a == b || a.starts_with(b) || b.starts_with(a)
}

fn normalize_lexical(path: &Path) -> Result<PathBuf> {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(prefix) => out.push(prefix.as_os_str()),
            Component::RootDir => out.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    return Err(AppError::coded(
                        "agent.sandbox-violation",
                        "沙箱路径不允许越级父目录跳转",
                    ));
                }
            }
            Component::Normal(part) => out.push(part),
        }
    }
    Ok(out)
}

fn normalize_for_overlap(path: &Path) -> Result<PathBuf> {
    if path.exists() {
        return Ok(fs::canonicalize(path)?);
    }
    let mut remaining = Vec::new();
    let mut current = path.to_path_buf();
    while !current.exists() {
        match current.file_name() {
            Some(name) => {
                remaining.push(name.to_os_string());
                if !current.pop() {
                    break;
                }
            }
            None => break,
        }
    }
    let mut base = if current.as_os_str().is_empty() {
        std::env::current_dir()?
    } else if current.exists() {
        fs::canonicalize(&current)?
    } else {
        normalize_lexical(&current)?
    };
    for part in remaining.into_iter().rev() {
        if part == ".." {
            return Err(AppError::coded(
                "agent.sandbox-violation",
                "沙箱路径不允许越级父目录跳转",
            ));
        }
        if part != "." {
            base.push(part);
        }
    }
    Ok(base)
}

fn sanitize_file_name(name: &str) -> String {
    name.chars()
        .map(|ch| match ch {
            '/' | '\\' | ':' | '\0' => '_',
            other => other,
        })
        .collect()
}

fn clear_readonly_recursive(dir: &Path) -> Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let meta = fs::symlink_metadata(&path)?;
        if meta.is_dir() && !meta.file_type().is_symlink() {
            clear_readonly_recursive(&path)?;
        } else if meta.permissions().readonly() {
            let mut perms = meta.permissions();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                perms.set_mode(perms.mode() | 0o600);
            }
            #[cfg(not(unix))]
            {
                perms.set_readonly(false);
            }
            let _ = fs::set_permissions(&path, perms);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    fn temp_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("ledger-agent-sandbox-{label}-{}", Uuid::now_v7()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_cwd_equal_parent_or_child_of_db_dir() {
        let root = temp_dir("overlap");
        let db_dir = root.join("ledger-data");
        fs::create_dir_all(&db_dir).unwrap();
        let child = db_dir.join("agent/sessions/s1/cwd");
        let unrelated = root.join("safe-app-data/agent/sessions/s1/cwd");

        assert!(validate_cwd_isolated(&db_dir, &[&db_dir]).is_err());
        assert!(validate_cwd_isolated(&root, &[&db_dir]).is_err());
        assert!(validate_cwd_isolated(&child, &[&db_dir]).is_err());
        assert!(validate_cwd_isolated(&unrelated, &[&db_dir]).is_ok());

        let sandbox = SessionSandbox::new(&db_dir);
        let err = sandbox.prepare_session_dirs("s1", &db_dir).unwrap_err();
        assert!(err.is_code("agent.sandbox-violation"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn prepares_isolated_empty_cwd_and_cleans_up() {
        let root = temp_dir("prepare");
        let app_dir = root.join("app-data");
        let db_dir = root.join("book-db");
        fs::create_dir_all(&db_dir).unwrap();

        let sandbox = SessionSandbox::new(&app_dir);
        let prepared = sandbox.prepare_session_dirs("sess_01", &db_dir).unwrap();
        assert!(prepared.cwd.is_dir());
        assert!(prepared.attachments_dir.is_dir());
        assert!(fs::read_dir(&prepared.cwd).unwrap().next().is_none());

        sandbox.cleanup_session_dirs("sess_01").unwrap();
        assert!(!prepared.cwd.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn stages_read_only_attachment_copy_without_modifying_original() {
        let root = temp_dir("attach");
        let app_dir = root.join("app-data");
        let db_dir = root.join("book-db");
        let downloads = root.join("downloads");
        fs::create_dir_all(&db_dir).unwrap();
        fs::create_dir_all(&downloads).unwrap();

        let source_csv = downloads.join("bill-april.csv");
        let original_bytes = b"date,amount\n2026-04-01,12.34\n";
        fs::write(&source_csv, original_bytes).unwrap();
        let db_file = db_dir.join("ledger.db");
        fs::write(&db_file, b"secret-db").unwrap();

        let sandbox = SessionSandbox::new(&app_dir);
        let staged = sandbox
            .stage_attachment_copy("sess_02", &db_dir, &source_csv)
            .unwrap();
        assert_eq!(staged.kind, AttachmentKind::Csv);
        assert!(staged.read_only_copy);
        assert_eq!(fs::read(&staged.path).unwrap(), original_bytes);
        assert_eq!(fs::read(&source_csv).unwrap(), original_bytes);
        assert!(!fs::metadata(&source_csv).unwrap().permissions().readonly());
        assert!(fs::metadata(&staged.path).unwrap().permissions().readonly());

        let db_attach_err = sandbox
            .stage_attachment_copy("sess_02", &db_dir, &db_file)
            .unwrap_err();
        assert!(db_attach_err.is_code("agent.sandbox-violation"));

        let ref_att = sandbox.reference_attachment(&db_dir, &source_csv).unwrap();
        assert!(!ref_att.read_only_copy);
        assert_eq!(ref_att.path, source_csv.canonicalize().unwrap());

        assert_eq!(
            classify_attachment(Path::new("a.XLSX")),
            AttachmentKind::Excel
        );
        assert_eq!(classify_attachment(Path::new("r.pdf")), AttachmentKind::Pdf);
        assert_eq!(
            classify_attachment(Path::new("shot.png")),
            AttachmentKind::Image
        );

        sandbox.cleanup_session_dirs("sess_02").unwrap();
        assert!(!sandbox.session_root("sess_02").unwrap().exists());
        assert!(source_csv.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resolve_isolated_base_dir_keeps_disjoint_and_relocates_overlapping() {
        let root = temp_dir("resolve");
        let app_dir = root.join("app-data");
        let custom_db_dir = root.join("custom-db");
        fs::create_dir_all(&app_dir).unwrap();
        fs::create_dir_all(&custom_db_dir).unwrap();

        assert_eq!(
            SessionSandbox::resolve_isolated_base_dir(&app_dir, &custom_db_dir),
            app_dir
        );

        let book_sub_dir = app_dir.join("books").join("trip");
        fs::create_dir_all(&book_sub_dir).unwrap();
        assert_eq!(
            SessionSandbox::resolve_isolated_base_dir(&app_dir, &book_sub_dir),
            app_dir
        );

        let relocated = SessionSandbox::resolve_isolated_base_dir(&app_dir, &app_dir);
        assert_ne!(relocated, app_dir);
        assert_eq!(
            relocated.file_name().and_then(|n| n.to_str()),
            Some("app-data-agent-sandbox")
        );
        let sandbox = SessionSandbox::new(&relocated);
        let prepared = sandbox.prepare_session_dirs("sess_iso", &app_dir).unwrap();
        assert!(prepared.cwd.is_dir());
        assert!(!prepared.cwd.starts_with(&app_dir));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_path_traversal_session_ids() {
        assert!(validate_session_id("").is_err());
        assert!(validate_session_id("../escape").is_err());
        assert!(validate_session_id("a/b").is_err());
        assert!(validate_session_id("a\\b").is_err());
        assert!(validate_session_id("..").is_err());
        assert!(validate_session_id("valid-session_01").is_ok());
    }
}
