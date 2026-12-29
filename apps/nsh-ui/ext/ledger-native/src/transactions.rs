use ledger_app_core::ledger_infra::signals::WriteOp;
use ledger_app_core::ledger_transaction as transaction_domain;
use ledger_app_core::write_entry::Outcome;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    from_json, from_opt_json, gated_read, gated_write, gated_write_string, gated_write_unit,
    to_js_error,
};

#[module]
#[doc = "交易记录查询、搜索与维护模块。"]
pub struct LedgerTransactions;

#[module]
impl LedgerTransactions {
    #[doc = "按可选筛选条件查询交易列表。"]
    pub async fn list_transactions(filter: Option<JsonValue>) -> Result<JsonValue, JsError> {
        let filter: transaction_domain::TransactionListFilter =
            from_opt_json(filter).map_err(to_js_error)?;
        gated_read("list_transactions", move |conn| {
            transaction_domain::list_transactions_internal(conn, &filter)
        })
        .await
    }

    #[doc = "创建单笔交易并返回交易 ID。"]
    pub async fn create_transaction(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "create_transaction",
            WriteOp::CreateTransaction,
            move |conn| {
                transaction_domain::create(conn, input)
                    .map(|write| Outcome::Evidenced(write.id, write.evidence))
            },
        )
        .await
    }

    #[doc = "批量创建交易并返回逐条结果。"]
    pub async fn create_transactions(inputs: JsonValue) -> Result<JsonValue, JsError> {
        let inputs = from_json(inputs).map_err(to_js_error)?;
        gated_write(
            "create_transactions",
            WriteOp::BatchCreateTransactions,
            move |conn| {
                transaction_domain::TransactionBatch::run(conn, inputs, false)
                    .map(|outcome| Outcome::Evidenced(outcome.results, outcome.evidence))
            },
        )
        .await
    }

    #[doc = "更新指定交易记录。"]
    pub async fn update_transaction(id: String, input: JsonValue) -> Result<(), JsError> {
        let input: transaction_domain::UpdateTransactionInput =
            from_json(input).map_err(to_js_error)?;
        gated_write_unit(
            "update_transaction",
            WriteOp::UpdateTransaction,
            move |conn| {
                transaction_domain::update(conn, &id, input.into())
                    .map(|evidence| Outcome::Evidenced((), evidence))
            },
        )
        .await
    }

    #[doc = "删除单笔交易记录。"]
    pub async fn delete_transaction(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "delete_transaction",
            WriteOp::DeleteTransaction,
            move |conn| transaction_domain::delete(conn, &id).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "批量删除指定交易记录。"]
    pub async fn delete_transactions(ids: Vec<String>) -> Result<(), JsError> {
        gated_write_unit(
            "delete_transactions",
            WriteOp::BatchDeleteTransactions,
            move |conn| {
                transaction_domain::delete_transactions(conn, &ids).map(|_| Outcome::Silent(()))
            },
        )
        .await
    }

    #[doc = "按交易 ID 查询单笔交易详情。"]
    pub async fn get_transaction(id: String) -> Result<JsonValue, JsError> {
        gated_read("get_transaction", move |conn| {
            transaction_domain::get_transaction_internal(conn, &id)
        })
        .await
    }

    #[doc = "按来源订单号查询关联交易汇总。"]
    pub async fn get_transaction_order_summary(
        source_order_no: String,
    ) -> Result<JsonValue, JsError> {
        gated_read("get_transaction_order_summary", move |conn| {
            transaction_domain::get_transaction_order_summary(conn, &source_order_no)
        })
        .await
    }

    #[doc = "按关键字、金额和日期范围分页搜索交易。"]
    pub async fn search_transactions(
        query: String,
        page: Option<f64>,
        page_size: Option<f64>,
        amount_min_cents: Option<i64>,
        amount_max_cents: Option<i64>,
        date_from: Option<String>,
        date_to: Option<String>,
    ) -> Result<JsonValue, JsError> {
        let page = page.map(|v| v.max(1.0) as usize).unwrap_or(1);
        let page_size = page_size.map(|v| v.max(1.0) as usize).unwrap_or(20);
        gated_read("search_transactions", move |conn| {
            transaction_domain::search_transactions_internal(
                conn,
                &query,
                page,
                page_size,
                amount_min_cents,
                amount_max_cents,
                date_from.as_deref(),
                date_to.as_deref(),
            )
        })
        .await
    }
}
