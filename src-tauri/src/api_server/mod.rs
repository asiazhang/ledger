mod auth;
mod contract;
mod error;
mod handlers;
mod openapi;
mod router;
mod state;

pub use auth::generate_api_token;
#[cfg(any(test, feature = "test-utils"))]
#[doc(hidden)]
pub use handlers::import::INVESTMENT_SECTION_HEADERS;
#[allow(unused_imports)]
pub(crate) use openapi::ApiDoc;
pub use router::{build_router, start_http_server};
pub use state::{
    ApiState, ApiToken, EmitterSlot, FundQuoteFetcher, QuoteFuture, ReadConn, StockQuoteFetcher,
};
