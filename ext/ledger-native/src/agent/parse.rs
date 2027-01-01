use std::str::FromStr;

use ledger_app_core::agent::{AgentProvider, ApprovalMode, PermissionDecision};
use ledger_app_core::api_server::{SessionWriteMode, WriteApprovalDecision};
use ledger_app_core::ledger_infra::error::{AppError, Result as AppResult};

pub(super) fn approval_mode_to_write_mode(mode: ApprovalMode) -> SessionWriteMode {
    match mode {
        ApprovalMode::Ask => SessionWriteMode::Confirm,
        ApprovalMode::AutoAllowSession => SessionWriteMode::AllowAll,
    }
}

pub(super) fn parse_provider(raw: &str) -> AppResult<AgentProvider> {
    AgentProvider::from_str(raw.trim())
}

pub(super) fn parse_approval_mode(raw: &str) -> AppResult<ApprovalMode> {
    match raw.trim() {
        "ask" => Ok(ApprovalMode::Ask),
        "auto_allow_session" => Ok(ApprovalMode::AutoAllowSession),
        other => Err(AppError::codedp(
            "agent.approval-mode-invalid",
            format!("未知的审批模式: {other}"),
            &[other],
        )),
    }
}

pub(super) fn parse_write_approval_decision(raw: &str) -> AppResult<WriteApprovalDecision> {
    match raw.trim() {
        "allow" => Ok(WriteApprovalDecision::Allow),
        "deny" => Ok(WriteApprovalDecision::Deny),
        "allow_all_for_session" => Ok(WriteApprovalDecision::AllowAllForSession),
        other => Err(AppError::codedp(
            "agent.approval-decision-invalid",
            format!("未知的写入审批决定: {other}"),
            &[other],
        )),
    }
}

pub(super) fn parse_permission_decision(raw: &str) -> AppResult<PermissionDecision> {
    match raw.trim() {
        "allow_once" => Ok(PermissionDecision::AllowOnce),
        "allow_session" => Ok(PermissionDecision::AllowSession),
        "deny" => Ok(PermissionDecision::Deny),
        other => Err(AppError::codedp(
            "agent.permission-decision-invalid",
            format!("未知的权限决定: {other}"),
            &[other],
        )),
    }
}
