use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use ledger_infra::error::{AppError, Result};

use crate::agent::probe::probe_provider;
use crate::agent::types::{
    AgentEventSink, AgentProvider, AgentThinkingOption, LaunchSessionRequest, PermissionDecision,
    ProviderStatus, SendTurnRequest,
};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub trait AgentSessionHandle: Send + Sync {
    fn session_id(&self) -> &str;

    fn provider(&self) -> AgentProvider;

    fn native_session_id(&self) -> Option<String>;

    fn send_turn(&self, req: SendTurnRequest) -> BoxFuture<'_, Result<()>>;

    fn set_model(&self, _model: &str) -> BoxFuture<'_, Result<()>> {
        Box::pin(async {
            Err(AppError::coded(
                "agent.model-switch-unsupported",
                "当前 AI 工具不支持切换模型",
            ))
        })
    }

    fn set_thinking_level(&self, _level: Option<&str>) -> BoxFuture<'_, Result<()>> {
        Box::pin(async {
            Err(AppError::coded(
                "agent.thinking-switch-unsupported",
                "当前 AI 工具不支持动态调整思考等级",
            ))
        })
    }

    fn respond_permission(
        &self,
        _request_id: &str,
        _decision: PermissionDecision,
    ) -> BoxFuture<'_, Result<()>> {
        Box::pin(async {
            Err(AppError::coded(
                "agent.permission-unsupported",
                "当前 AI 工具不支持该审批回调",
            ))
        })
    }

    fn cancel_turn(&self) -> BoxFuture<'_, Result<()>>;

    fn shutdown(&self, grace_timeout: Duration) -> BoxFuture<'_, Result<()>>;

    fn is_alive(&self) -> bool;
}

pub trait AgentAdapter: Send + Sync {
    fn provider(&self) -> AgentProvider;

    fn probe(&self, custom_path: Option<&Path>) -> BoxFuture<'_, ProviderStatus> {
        let provider = self.provider();
        let owned = custom_path.map(Path::to_path_buf);
        Box::pin(async move { probe_provider(provider, owned.as_deref()) })
    }

    fn supports_model_switch(&self) -> bool {
        false
    }

    fn default_thinking_options(&self) -> Vec<AgentThinkingOption> {
        Vec::new()
    }

    fn start_session(
        &self,
        req: LaunchSessionRequest,
        sink: Arc<dyn AgentEventSink>,
    ) -> BoxFuture<'_, Result<Arc<dyn AgentSessionHandle>>>;
}
