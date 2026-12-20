use axum::Json;
use axum::extract::State;

use crate::api_server::error::ErrorResponse;
use crate::api_server::state::{EmitterSlot, ReadConn};
use crate::shell_support::read_entry::read_entry;
use crate::shell_support::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbWriteHandle;
use ledger_infra::error::AppError;
use ledger_infra::signals::WriteOp;
use ledger_pension::{
    PensionEstimate, PensionProfile, PensionProfileInput, PensionProfileSnapshot,
};

#[utoipa::path(
    get,
    path = "/api/v1/pension",
    tag = "pension",
    summary = "读取养老档案快照",
    description = "返回单账本单例养老档案（首次保存前 `profile` 为 `null`）及近 12 个月折算为 `CNY` 的参考月收支（缺汇率静默返 `0`；收入含当月，支出不含当月）。",
    responses(
        (status = 200, description = "养老档案快照", body = PensionProfileSnapshot),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_pension_profile_handler(
    State(read): State<ReadConn>,
) -> Result<Json<PensionProfileSnapshot>, AppError> {
    read_entry("GET /api/v1/pension", read.0, move |conn| {
        Ok(Json(ledger_pension::get_pension_profile_snapshot(conn)?))
    })
    .await
}

#[utoipa::path(
    put,
    path = "/api/v1/pension",
    tag = "pension",
    summary = "保存养老档案（单例覆盖）",
    description = "整条覆盖当前账本单例养老档案并递增 `version`。`bound_account_ids` 与 `bound_goal_ids` 自动裁剪并去重；绑定储蓄目标专属账户必返 `pension.goal-bound-account-excluded`。",
    request_body = PensionProfileInput,
    responses(
        (status = 200, description = "保存后的养老档案", body = PensionProfile),
        (status = 400, description = "参数校验失败或绑定了储蓄目标专属账户", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn save_pension_profile_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Json(input): Json<PensionProfileInput>,
) -> Result<Json<PensionProfile>, AppError> {
    let profile = write_entry(
        "PUT /api/v1/pension",
        conn,
        emitter.as_deref(),
        WriteOp::SavePensionProfile,
        move |conn| ledger_pension::save_pension_profile(conn, &input).map(Outcome::Silent),
    )
    .await?;
    Ok(Json(profile))
}

#[utoipa::path(
    post,
    path = "/api/v1/pension/estimate",
    tag = "pension",
    summary = "只读养老金与缺口测算",
    description = "按请求体与当前日期在同一读事务内推演法定退休时间表、基本养老金、个人养老储蓄与支出覆盖率，不落库。`personal_savings_enabled` 为 `true` 且源为 `bound` 时拒绝储蓄目标专属账户。",
    request_body = PensionProfileInput,
    responses(
        (status = 200, description = "养老测算结果", body = PensionEstimate),
        (status = 400, description = "参数校验失败、绑定了储蓄目标专属账户或缺少汇率", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn estimate_pension_handler(
    State(read): State<ReadConn>,
    Json(input): Json<PensionProfileInput>,
) -> Result<Json<PensionEstimate>, AppError> {
    let today = chrono::Local::now().date_naive();
    read_entry("POST /api/v1/pension/estimate", read.0, move |conn| {
        Ok(Json(ledger_pension::estimate_pension(conn, &input, today)?))
    })
    .await
}
