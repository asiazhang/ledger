use chrono::Local;
use ledger_app_core::ledger_infra::signals::WriteOp;
use ledger_app_core::ledger_loan as loan_domain;
use ledger_app_core::ledger_scheduled as scheduled_domain;
use ledger_app_core::write_entry::Outcome;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    check_gate, from_json, gated_read, gated_write, gated_write_string, gated_write_unit,
    to_js_error,
};

#[module]
#[doc = "定时交易与订阅计划管理模块。"]
pub struct LedgerScheduled;

#[module]
impl LedgerScheduled {
    #[doc = "创建定时交易计划并返回计划 ID。"]
    pub async fn create_scheduled_transaction(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "create_scheduled_transaction",
            WriteOp::CreateScheduledTransaction,
            move |conn| scheduled_domain::create_plan(conn, input).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "查询全部定时交易计划列表。"]
    pub async fn list_scheduled_transactions() -> Result<JsonValue, JsError> {
        gated_read("list_scheduled_transactions", scheduled_domain::list_plans).await
    }

    #[doc = "查询指定定时交易计划详情。"]
    pub async fn get_scheduled_transaction_detail(id: String) -> Result<JsonValue, JsError> {
        gated_read("get_scheduled_transaction_detail", move |conn| {
            scheduled_domain::get_plan_detail(conn, &id)
        })
        .await
    }

    #[doc = "更新定时交易计划状态。"]
    pub async fn update_scheduled_transaction_status(input: JsonValue) -> Result<(), JsError> {
        let input: scheduled_domain::UpdateStatusInput = from_json(input).map_err(to_js_error)?;
        gated_write_unit(
            "update_scheduled_transaction_status",
            WriteOp::UpdateScheduledTransactionStatus,
            move |conn| {
                scheduled_domain::update_plan_status(conn, &input.id, input.new_status)
                    .map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "更新订阅类定时计划配置。"]
    pub async fn update_scheduled_subscription(input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit(
            "update_scheduled_subscription",
            WriteOp::UpdateScheduledSubscription,
            move |conn| scheduled_domain::update_subscription(conn, input).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "执行指定待办期次并返回生成的交易 ID。"]
    pub async fn execute_scheduled_occurrence(input: JsonValue) -> Result<String, JsError> {
        let input: scheduled_domain::ExecuteOccurrenceInput =
            from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "execute_scheduled_occurrence",
            WriteOp::ExecuteScheduledOccurrence,
            move |conn| {
                scheduled_domain::execute_occurrence(conn, &input.occurrence_id)
                    .map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "展开定时交易计划的后续期次。"]
    pub async fn expand_scheduled_occurrences(id: String) -> Result<JsonValue, JsError> {
        gated_write(
            "expand_scheduled_occurrences",
            WriteOp::ExpandScheduledOccurrences,
            move |conn| scheduled_domain::expand_occurrences(conn, &id).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "查询订阅支出总览。"]
    pub async fn subscription_spend_overview(year: Option<i32>) -> Result<JsonValue, JsError> {
        gated_read("subscription_spend_overview", move |conn| {
            scheduled_domain::query_subscription_spend_for_year(
                conn,
                Local::now().date_naive(),
                year,
            )
        })
        .await
    }

    #[doc = "开启或关闭定时交易与贷款自动执行。"]
    pub fn set_auto_execution_enabled(enabled: bool) -> Result<(), JsError> {
        let _rt = check_gate("set_auto_execution_enabled").map_err(to_js_error)?;
        scheduled_domain::auto_run::set_enabled(enabled);
        loan_domain::auto_run::set_enabled(enabled);
        Ok(())
    }
}

#[module]
#[doc = "贷款管理、还款、调息、提前还款与修复模块。"]
pub struct LedgerLoan;

#[module]
impl LedgerLoan {
    #[doc = "查询贷款摘要列表。"]
    pub async fn list_loans() -> Result<JsonValue, JsError> {
        gated_read("list_loans", loan_domain::list_loan_summaries).await
    }

    #[doc = "查询指定贷款详情。"]
    pub async fn get_loan(id: String) -> Result<JsonValue, JsError> {
        gated_read("get_loan", move |conn| {
            loan_domain::get_loan_detail(conn, &id)
        })
        .await
    }

    #[doc = "预览提前还款方案测算结果。"]
    pub async fn preview_prepayment(
        id: String,
        principal_cents: i64,
        strategy: JsonValue,
        accrued_interest_cents: i64,
        fee_cents: i64,
    ) -> Result<JsonValue, JsError> {
        let strategy = from_json(strategy).map_err(to_js_error)?;
        gated_read("preview_prepayment", move |conn| {
            loan_domain::preview_prepayment(
                conn,
                &id,
                principal_cents,
                strategy,
                accrued_interest_cents,
                fee_cents,
            )
        })
        .await
    }

    #[doc = "预览新建贷款的还款计划。"]
    pub async fn preview_create_loan(input: JsonValue) -> Result<JsonValue, JsError> {
        let input: loan_domain::CreateLoanInput = from_json(input).map_err(to_js_error)?;
        gated_read("preview_create_loan", move |_conn| {
            loan_domain::preview_create_loan(&input)
        })
        .await
    }

    #[doc = "创建贷款及其初始还款计划。"]
    pub async fn create_loan(input: JsonValue) -> Result<JsonValue, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write("create_loan", WriteOp::CreateLoan, move |conn| {
            loan_domain::create_loan(conn, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "变更贷款默认还款账户。"]
    pub async fn change_default_payment_account(
        id: String,
        account_id: String,
    ) -> Result<(), JsError> {
        gated_write_unit(
            "change_default_payment_account",
            WriteOp::ChangeLoanDefaultPaymentAccount,
            move |conn| {
                loan_domain::change_default_payment_account(conn, &id, &account_id, &mut || {})
                    .map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "删除指定贷款。"]
    pub async fn delete_loan(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_loan", WriteOp::DeleteLoan, move |conn| {
            loan_domain::delete_loan(conn, &id, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "执行指定贷款期次还款。"]
    pub async fn pay_occurrence(id: String, input: JsonValue) -> Result<JsonValue, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write("pay_occurrence", WriteOp::PayLoanOccurrence, move |conn| {
            loan_domain::pay_occurrence(conn, &id, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "撤销已还款贷款期次。"]
    pub async fn cancel_paid_occurrence(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "cancel_paid_occurrence",
            WriteOp::CancelPaidLoanOccurrence,
            move |conn| {
                loan_domain::cancel_paid_occurrence(conn, &id, &mut || {}).map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "新增贷款利率变更并返回变更 ID。"]
    pub async fn add_rate_change(
        id: String,
        effective_date: String,
        annual_rate_bps: i64,
    ) -> Result<String, JsError> {
        gated_write_string("add_rate_change", WriteOp::AddLoanRateChange, move |conn| {
            loan_domain::apply_rate_change(
                conn,
                &id,
                &effective_date,
                annual_rate_bps,
                None,
                &mut || {},
            )
            .map(Outcome::Silent)
        })
        .await
    }

    #[doc = "撤销指定利率变更记录。"]
    pub async fn revoke_rate_change(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "revoke_rate_change",
            WriteOp::RevokeLoanRateChange,
            move |conn| loan_domain::revoke_rate_change(conn, &id, &mut || {}).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "执行贷款提前还款。"]
    pub async fn execute_prepayment(id: String, input: JsonValue) -> Result<JsonValue, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write(
            "execute_prepayment",
            WriteOp::ExecuteLoanPrepayment,
            move |conn| {
                loan_domain::execute_prepayment(conn, &id, input, &mut || {}).map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "撤销指定提前还款记录。"]
    pub async fn revoke_prepayment(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "revoke_prepayment",
            WriteOp::RevokeLoanPrepayment,
            move |conn| loan_domain::revoke_prepayment(conn, &id, &mut || {}).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "一次性结清指定贷款。"]
    pub async fn settle_loan(
        id: String,
        prepayment_date: String,
        accrued_interest_cents: i64,
        fee_cents: i64,
        fee_category_id: Option<String>,
        payment_account_id: Option<String>,
    ) -> Result<JsonValue, JsError> {
        gated_write("settle_loan", WriteOp::SettleLoan, move |conn| {
            loan_domain::settle_loan(
                conn,
                &id,
                &prepayment_date,
                accrued_interest_cents,
                fee_cents,
                fee_category_id.as_deref(),
                payment_account_id.as_deref(),
                &mut || {},
            )
            .map(Outcome::Silent)
        })
        .await
    }

    #[doc = "补齐贷款期次缺失的交易腿。"]
    pub async fn repair_missing_leg(id: String, leg: JsonValue) -> Result<JsonValue, JsError> {
        let leg = from_json(leg).map_err(to_js_error)?;
        gated_write(
            "repair_missing_leg",
            WriteOp::RepairLoanMissingLeg,
            move |conn| {
                loan_domain::repair_missing_leg(conn, &id, leg, &mut || {}).map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "修复贷款期次与关联交易之间的金额漂移。"]
    pub async fn repair_amount_drift(id: String, mode: JsonValue) -> Result<JsonValue, JsError> {
        let mode = from_json(mode).map_err(to_js_error)?;
        gated_write(
            "repair_amount_drift",
            WriteOp::RepairLoanAmountDrift,
            move |conn| {
                loan_domain::repair_amount_drift(conn, &id, mode, &mut || {}).map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "撤销贷款期次残留的交易腿。"]
    pub async fn revoke_residual_leg(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "revoke_residual_leg",
            WriteOp::RevokeLoanResidualLeg,
            move |conn| {
                loan_domain::revoke_residual_leg(conn, &id, &mut || {}).map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "补齐提前还款缺失的交易腿。"]
    pub async fn repair_prepayment_missing_leg(
        id: String,
        leg: JsonValue,
    ) -> Result<JsonValue, JsError> {
        let leg = from_json(leg).map_err(to_js_error)?;
        gated_write(
            "repair_prepayment_missing_leg",
            WriteOp::RepairLoanPrepaymentMissingLeg,
            move |conn| {
                loan_domain::repair_prepayment_missing_leg(conn, &id, leg, &mut || {})
                    .map(Outcome::Silent)
            },
        )
        .await
    }
}
