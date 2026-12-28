use std::borrow::Cow;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use ledger_infra::error::Result;
use ledger_sync_protocol::command::SyncCommand;
use ledger_sync_protocol::op::record_local as record_op;

use super::model::SavingsGoalStatus;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum SavingsGoalCommand {
    Create {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account_id: Option<String>,
        #[serde(default)]
        account_ids: Vec<String>,
        #[serde(default)]
        planned_monthly_cents: Option<i64>,
        name: String,
        target_amount_cents: i64,
        deadline: Option<String>,
    },
    Update {
        id: String,
        name: String,
        target_amount_cents: i64,
        deadline: Option<String>,
        planned_monthly_cents: Option<i64>,
        #[serde(default)]
        account_ids: Option<Vec<String>>,
    },
    Archive {
        id: String,
        #[serde(default)]
        archived_saved_cents: Option<i64>,
    },
    Unarchive {
        id: String,
    },
    Delete {
        id: String,
    },
}

impl SavingsGoalCommand {
    pub(crate) fn subject_id(&self) -> &str {
        match self {
            SavingsGoalCommand::Create { id, .. }
            | SavingsGoalCommand::Update { id, .. }
            | SavingsGoalCommand::Archive { id, .. }
            | SavingsGoalCommand::Unarchive { id }
            | SavingsGoalCommand::Delete { id } => id,
        }
    }

    fn create_account_ids(&self) -> Vec<String> {
        match self {
            SavingsGoalCommand::Create {
                account_id,
                account_ids,
                ..
            } => {
                let mut ids = account_ids.clone();
                if let Some(legacy) = account_id
                    && !ids.contains(legacy)
                {
                    ids.push(legacy.clone());
                }
                ids
            }
            _ => Vec::new(),
        }
    }
}

impl SyncCommand for SavingsGoalCommand {
    const ENTITY: &'static str = "goal";

    fn subject(&self) -> Option<Cow<'_, str>> {
        Some(Cow::Borrowed(self.subject_id()))
    }
}

pub(crate) fn record_local(conn: &Connection, command: SavingsGoalCommand) -> Result<()> {
    record_op(conn, &command)?;
    Ok(())
}

pub fn replay_command(conn: &Connection, command: &SavingsGoalCommand) -> Result<()> {
    match command {
        SavingsGoalCommand::Create {
            id,
            planned_monthly_cents,
            name,
            target_amount_cents,
            deadline,
            ..
        } => super::crud::replay_create(
            conn,
            id,
            name,
            *target_amount_cents,
            deadline.as_deref(),
            *planned_monthly_cents,
            &command.create_account_ids(),
        ),
        SavingsGoalCommand::Update {
            id,
            name,
            target_amount_cents,
            deadline,
            planned_monthly_cents,
            account_ids,
        } => super::crud::replay_update(
            conn,
            id,
            name,
            *target_amount_cents,
            deadline.as_deref(),
            *planned_monthly_cents,
            account_ids.as_deref(),
        ),
        SavingsGoalCommand::Archive {
            id,
            archived_saved_cents,
        } => {
            super::crud::replay_status(conn, id, SavingsGoalStatus::Archived, *archived_saved_cents)
        }
        SavingsGoalCommand::Unarchive { id } => {
            super::crud::replay_status(conn, id, SavingsGoalStatus::Active, None)
        }
        SavingsGoalCommand::Delete { id } => super::crud::replay_delete(conn, id),
    }
}
