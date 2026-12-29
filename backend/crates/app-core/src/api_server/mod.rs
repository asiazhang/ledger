mod auth;
mod contract;
mod error;
mod handlers;
pub mod modules;
mod openapi;
mod router;
mod session;
mod state;
mod write_gate;

pub use auth::generate_api_token;
#[cfg(feature = "test-utils")]
pub use handlers::knowledge::{SUBMODULE_EXCLUSIVE_WORDING, SUBMODULE_HEADERS};
#[allow(unused_imports)]
pub use openapi::ApiDoc;
pub use router::{build_router, is_bootstrap_path, serve_on_addr, start_http_server_with};
pub use session::{
    ExternalAccessSwitch, SessionTokenContext, SessionTokenRegistry, SessionWriteMode,
};
pub use state::{
    API_SERVER_BIND_ADDR, API_SERVER_STATUS_EVENT, ApiServerRunState, ApiServerState,
    ApiServerStatus, ApiState, ApiToken, EmitterSlot, FundQuoteFetcher, QuoteFuture, ReadConn,
    StockQuoteFetcher,
};
pub use write_gate::{
    DEFAULT_WRITE_APPROVAL_TIMEOUT, WRITE_APPROVAL_CANCELLED_CODE, WRITE_APPROVAL_TIMEOUT_CODE,
    WRITE_DENIED_CODE, WriteApprovalCallback, WriteApprovalDecision, WriteApprovalRequest,
    WriteGate,
};
