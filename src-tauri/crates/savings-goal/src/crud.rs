use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::db::{new_uuid, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device::device_id;
use rusqlite::Connection;

use rusqlite::OptionalExtension;

use super::command::{SavingsGoalCommand, record_local};
use super::model::{SavingsGoalInput, SavingsGoalStatus, SavingsGoalUpdateInput};
use super::progress::aggregate_goal_accounts;

const ALLOWED_ACCOUNT_TYPES: [&str; 5] = ["cash", "bank", "ewallet", "investment", "other"];

fn validate_name(name: &str) -> Result<()> {
    if name.trim().is_empty() {
        return Err(AppError::coded(
            "savings-goal.name-required",
            "目标名称不能为空",
        ));
    }
    Ok(())
}

fn validate_amount(amount_cents: i64) -> Result<()> {
    if amount_cents <= 0 {
        return Err(AppError::coded(
            "savings-goal.target-amount-positive",
            "目标金额必须为正数",
        ));
    }
    Ok(())
}

fn validate_planned_monthly(planned_monthly_cents: Option<i64>) -> Result<()> {
    if let Some(monthly) = planned_monthly_cents
        && monthly <= 0
    {
        return Err(AppError::coded(
            "savings-goal.planned-monthly-positive",
            "计划月存必须为正数",
        ));
    }
    Ok(())
}

fn dedup_ids(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids {
        let trimmed = id.trim().to_string();
        if !trimmed.is_empty() && !out.contains(&trimmed) {
            out.push(trimmed);
        }
    }
    out
}

fn conflicting_account_ids(
    conn: &Connection,
    account_ids: &[String],
    exclude_goal_id: Option<&str>,
) -> Result<Vec<String>> {
    let mut conflicts = Vec::new();
    for account_id in account_ids {
        let bound: Option<String> = conn
            .query_row(
                "SELECT g.id FROM goal_accounts ga JOIN goals g ON g.id = ga.goal_id \
                 WHERE ga.account_id=?1 AND g.status='active' AND g.is_deleted=0 \
                   AND (?2 IS NULL OR g.id <> ?2) LIMIT 1",
                rusqlite::params![account_id, exclude_goal_id],
                |row| row.get(0),
            )
            .optional()?;
        if bound.is_some() {
            conflicts.push(account_id.clone());
        }
    }
    Ok(conflicts)
}

fn validate_goal_accounts(
    conn: &Connection,
    account_ids: &[String],
    exclude_goal_id: Option<&str>,
) -> Result<()> {
    for account_id in account_ids {
        let row: Option<(String, i64, i64, i64)> = conn
            .query_row(
                "SELECT type, is_deleted, is_archived, is_hidden FROM accounts WHERE id=?1",
                rusqlite::params![account_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;
        let Some((kind, is_deleted, is_archived, is_hidden)) = row else {
            return Err(AppError::codedp(
                "savings-goal.account-not-found",
                format!("关联账户不存在: {account_id}"),
                &[account_id.as_str()],
            ));
        };
        if !ALLOWED_ACCOUNT_TYPES.contains(&kind.as_str())
            || is_deleted != 0
            || is_archived != 0
            || is_hidden != 0
        {
            return Err(AppError::codedp(
                "savings-goal.account-type-not-allowed",
                format!("账户不可关联储蓄目标（类型或状态不允许）: {account_id}"),
                &[account_id.as_str()],
            ));
        }
    }
    let conflicts = conflicting_account_ids(conn, account_ids, exclude_goal_id)?;
    if !conflicts.is_empty() {
        let params: Vec<&str> = conflicts.iter().map(String::as_str).collect();
        return Err(AppError::codedp(
            "savings-goal.account-already-bound",
            format!("账户已被其他进行中目标关联: {}", conflicts.join("、")),
            &params,
        ));
    }
    Ok(())
}

fn insert_goal_accounts(conn: &Connection, goal_id: &str, account_ids: &[String]) -> Result<()> {
    let now = now_iso();
    for account_id in account_ids {
        conn.execute(
            "INSERT INTO goal_accounts (goal_id,account_id,created_at) VALUES (?1,?2,?3)",
            rusqlite::params![goal_id, account_id, now],
        )?;
    }
    Ok(())
}

pub(crate) fn goal_account_ids(conn: &Connection, goal_id: &str) -> Result<Vec<String>> {
    let mut stmt =
        conn.prepare("SELECT account_id FROM goal_accounts WHERE goal_id=?1 ORDER BY rowid")?;
    let rows = stmt.query_map(rusqlite::params![goal_id], |row| row.get::<_, String>(0))?;
    let mut ids = Vec::new();
    for row in rows {
        ids.push(row?);
    }
    Ok(ids)
}

fn goal_exists(conn: &Connection, id: &str) -> Result<bool> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM goals WHERE id=?1 AND is_deleted=0",
            rusqlite::params![id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(exists.is_some())
}

fn goal_not_found(id: &str) -> AppError {
    AppError::codedp_not_found(
        "savings-goal.not-found",
        format!("攒钱目标不存在: {id}"),
        &[id],
    )
}

pub fn create_savings_goal(conn: &Connection, input: &SavingsGoalInput) -> Result<String> {
    let name = input.name.trim().to_string();
    let account_ids = dedup_ids(&input.account_ids);
    ensure_transaction(conn, || {
        let id = new_uuid();
        write_create(
            conn,
            &id,
            &name,
            input.target_amount_cents,
            input.deadline.as_deref(),
            input.planned_monthly_cents,
            &account_ids,
        )?;
        record_local(
            conn,
            SavingsGoalCommand::Create {
                id: id.clone(),
                account_id: None,
                account_ids,
                planned_monthly_cents: input.planned_monthly_cents,
                name,
                target_amount_cents: input.target_amount_cents,
                deadline: input.deadline.clone(),
            },
        )?;
        Ok(id)
    })
}

fn write_create(
    conn: &Connection,
    id: &str,
    name: &str,
    target_amount_cents: i64,
    deadline: Option<&str>,
    planned_monthly_cents: Option<i64>,
    account_ids: &[String],
) -> Result<()> {
    validate_name(name)?;
    validate_amount(target_amount_cents)?;
    validate_planned_monthly(planned_monthly_cents)?;
    validate_goal_accounts(conn, account_ids, None)?;
    let now = now_iso();
    conn.execute(
        "INSERT INTO goals \
         (id,name,target_amount_cents,deadline,status,planned_monthly_cents,archived_saved_cents,is_deleted,version,device_id,created_at,updated_at) \
         VALUES (?1,?2,?3,?4,'active',?5,NULL,0,1,?6,?7,?7)",
        rusqlite::params![
            id,
            name,
            target_amount_cents,
            deadline,
            planned_monthly_cents,
            device_id(conn)?,
            now
        ],
    )?;
    insert_goal_accounts(conn, id, account_ids)?;
    Ok(())
}

pub(crate) fn replay_create(
    conn: &Connection,
    id: &str,
    name: &str,
    target_amount_cents: i64,
    deadline: Option<&str>,
    planned_monthly_cents: Option<i64>,
    account_ids: &[String],
) -> Result<()> {
    write_create(
        conn,
        id,
        name,
        target_amount_cents,
        deadline,
        planned_monthly_cents,
        account_ids,
    )
}

pub fn update_savings_goal(
    conn: &Connection,
    id: &str,
    input: &SavingsGoalUpdateInput,
) -> Result<()> {
    ensure_transaction(conn, || {
        if !goal_exists(conn, id)? {
            return Err(goal_not_found(id));
        }
        let name = input.name.trim().to_string();
        let account_ids = dedup_ids(&input.account_ids);
        write_update(
            conn,
            id,
            &name,
            input.target_amount_cents,
            input.deadline.as_deref(),
            input.planned_monthly_cents,
            Some(&account_ids),
        )?;
        record_local(
            conn,
            SavingsGoalCommand::Update {
                id: id.to_string(),
                name,
                target_amount_cents: input.target_amount_cents,
                deadline: input.deadline.clone(),
                planned_monthly_cents: input.planned_monthly_cents,
                account_ids: Some(account_ids),
            },
        )?;
        Ok(())
    })
}

fn write_update(
    conn: &Connection,
    id: &str,
    name: &str,
    target_amount_cents: i64,
    deadline: Option<&str>,
    planned_monthly_cents: Option<i64>,
    account_ids: Option<&[String]>,
) -> Result<()> {
    if !goal_exists(conn, id)? {
        return Err(goal_not_found(id));
    }
    validate_name(name)?;
    validate_amount(target_amount_cents)?;
    validate_planned_monthly(planned_monthly_cents)?;
    if let Some(ids) = account_ids {
        validate_goal_accounts(conn, ids, Some(id))?;
    }
    conn.execute(
        "UPDATE goals SET name=?2,target_amount_cents=?3,deadline=?4,planned_monthly_cents=?5, \
         updated_at=?6,version=version+1,device_id=?7 WHERE id=?1 AND is_deleted=0",
        rusqlite::params![
            id,
            name,
            target_amount_cents,
            deadline,
            planned_monthly_cents,
            now_iso(),
            device_id(conn)?,
        ],
    )?;
    if let Some(ids) = account_ids {
        conn.execute(
            "DELETE FROM goal_accounts WHERE goal_id=?1",
            rusqlite::params![id],
        )?;
        insert_goal_accounts(conn, id, ids)?;
    }
    Ok(())
}

pub(crate) fn replay_update(
    conn: &Connection,
    id: &str,
    name: &str,
    target_amount_cents: i64,
    deadline: Option<&str>,
    planned_monthly_cents: Option<i64>,
    account_ids: Option<&[String]>,
) -> Result<()> {
    write_update(
        conn,
        id,
        name,
        target_amount_cents,
        deadline,
        planned_monthly_cents,
        account_ids,
    )
}

fn goal_status(conn: &Connection, id: &str) -> Result<Option<(SavingsGoalStatus, Option<i64>)>> {
    Ok(conn
        .query_row(
            "SELECT status, archived_saved_cents FROM goals WHERE id=?1 AND is_deleted=0",
            rusqlite::params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?)
}

fn write_archive(conn: &Connection, id: &str, archived_saved_cents: Option<i64>) -> Result<i64> {
    let Some((status, existing_snapshot)) = goal_status(conn, id)? else {
        return Err(goal_not_found(id));
    };
    if status == SavingsGoalStatus::Archived {
        return Ok(existing_snapshot.unwrap_or_else(|| archived_saved_cents.unwrap_or(0)));
    }
    let snapshot = match archived_saved_cents {
        Some(value) => value,
        None => aggregate_goal_accounts(conn, &goal_account_ids(conn, id)?)?.saved_cents,
    };
    conn.execute(
        "UPDATE goals SET status='archived',archived_saved_cents=?2,updated_at=?3,version=version+1,device_id=?4 \
         WHERE id=?1 AND is_deleted=0",
        rusqlite::params![id, snapshot, now_iso(), device_id(conn)?],
    )?;
    Ok(snapshot)
}

fn write_unarchive(conn: &Connection, id: &str) -> Result<()> {
    let Some((status, _)) = goal_status(conn, id)? else {
        return Err(goal_not_found(id));
    };
    if status == SavingsGoalStatus::Active {
        return Ok(());
    }
    let ids = goal_account_ids(conn, id)?;
    let conflicts = conflicting_account_ids(conn, &ids, Some(id))?;
    if !conflicts.is_empty() {
        let params: Vec<&str> = conflicts.iter().map(String::as_str).collect();
        return Err(AppError::codedp(
            "savings-goal.unarchive-account-conflict",
            format!("原关联账户已被其他进行中目标占用: {}", conflicts.join("、")),
            &params,
        ));
    }
    conn.execute(
        "UPDATE goals SET status='active',archived_saved_cents=NULL,updated_at=?2,version=version+1,device_id=?3 \
         WHERE id=?1 AND is_deleted=0",
        rusqlite::params![id, now_iso(), device_id(conn)?],
    )?;
    Ok(())
}

pub(crate) fn replay_status(
    conn: &Connection,
    id: &str,
    status: SavingsGoalStatus,
    archived_saved_cents: Option<i64>,
) -> Result<()> {
    match status {
        SavingsGoalStatus::Archived => {
            write_archive(conn, id, archived_saved_cents)?;
            Ok(())
        }
        SavingsGoalStatus::Active => write_unarchive(conn, id),
    }
}

fn set_savings_goal_status(conn: &Connection, id: &str, status: SavingsGoalStatus) -> Result<()> {
    ensure_transaction(conn, || {
        let Some((current, _)) = goal_status(conn, id)? else {
            return Err(goal_not_found(id));
        };
        if current == status {
            let (code, message) = if status == SavingsGoalStatus::Archived {
                ("savings-goal.already-archived", "目标已归档")
            } else {
                ("savings-goal.already-active", "目标已是进行中状态")
            };
            return Err(AppError::codedp(code, format!("{message}: {id}"), &[id]));
        }
        if status == SavingsGoalStatus::Archived {
            let snapshot = write_archive(conn, id, None)?;
            record_local(
                conn,
                SavingsGoalCommand::Archive {
                    id: id.to_string(),
                    archived_saved_cents: Some(snapshot),
                },
            )?;
        } else {
            write_unarchive(conn, id)?;
            record_local(conn, SavingsGoalCommand::Unarchive { id: id.to_string() })?;
        }
        Ok(())
    })
}

pub fn archive_savings_goal(conn: &Connection, id: &str) -> Result<()> {
    set_savings_goal_status(conn, id, SavingsGoalStatus::Archived)
}

pub fn unarchive_savings_goal(conn: &Connection, id: &str) -> Result<()> {
    set_savings_goal_status(conn, id, SavingsGoalStatus::Active)
}

pub fn delete_savings_goal(conn: &Connection, id: &str) -> Result<()> {
    ensure_transaction(conn, || {
        write_delete(conn, id)?;
        record_local(conn, SavingsGoalCommand::Delete { id: id.to_string() })?;
        Ok(())
    })
}

pub(crate) fn replay_delete(conn: &Connection, id: &str) -> Result<()> {
    write_delete(conn, id)
}

fn write_delete(conn: &Connection, id: &str) -> Result<()> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM goals WHERE id=?1 AND is_deleted=0",
            rusqlite::params![id],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(goal_not_found(id));
    }
    conn.execute(
        "DELETE FROM goal_accounts WHERE goal_id=?1",
        rusqlite::params![id],
    )?;
    conn.execute(
        "UPDATE goals SET is_deleted=1,updated_at=?2,version=version+1,device_id=?3 \
         WHERE id=?1 AND is_deleted=0",
        rusqlite::params![id, now_iso(), device_id(conn)?],
    )?;
    Ok(())
}
