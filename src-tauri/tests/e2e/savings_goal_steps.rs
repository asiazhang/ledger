use cucumber::{given, then, when};

use ledger_savings_goal::{
    SavingsGoalStatus, archive_savings_goal, create_savings_goal, delete_savings_goal,
    list_savings_goal_progress, unarchive_savings_goal, update_savings_goal,
};

use crate::step_verbs;
use crate::world::LedgerWorld;

fn refresh_progress(world: &mut LedgerWorld) {
    let today = *world
        .frozen_today
        .get_or_insert_with(|| chrono::Local::now().date_naive());
    world.report.last_savings_goal_progress =
        Some(list_savings_goal_progress(&world_conn!(world), today).expect("蓄水进度读取失败"));
}

fn progress_row(world: &LedgerWorld, name: &str) -> ledger_savings_goal::SavingsGoalProgress {
    world
        .report
        .last_savings_goal_progress
        .as_ref()
        .expect("场景应先查询目标进度")
        .iter()
        .find(|p| p.goal.name == name)
        .cloned()
        .unwrap_or_else(|| panic!("目标进度读数中不存在目标 '{name}'"))
}

#[when(expr = "创建储蓄目标 {string} 目标额 {int} 截止日 {string}")]
fn create_goal(world: &mut LedgerWorld, name: String, target: i64, deadline: String) {
    let result = world_write!(world, |conn| {
        let account_id = ledger_accounts::create_account(
            conn,
            ledger_accounts::AccountInput {
                name: name.clone(),
                kind: ledger_accounts::AccountType::Other,
                currency_code: ledger_transaction::amount::default_currency_code(conn)?,
                initial_balance_cents: None,
                credit_limit_cents: None,
                statement_day: None,
                due_day: None,
            },
        )?;
        let id = create_savings_goal(
            conn,
            &ledger_savings_goal::SavingsGoalInput {
                name: name.clone(),
                target_amount_cents: target,
                deadline: Some(deadline),
                planned_monthly_cents: None,
                account_ids: vec![account_id.clone()],
            },
        )?;
        Ok((id, account_id))
    });
    match result {
        Ok((id, account_id)) => {
            world.last_error = None;
            world.account_name_to_id.insert(name.clone(), account_id);
            world.goal_name_to_id.insert(name.clone(), id);
        }
        Err(e) => world.last_error = Some(e.to_string()),
    }
}

#[when(expr = "创建储蓄目标 {string} 目标额 {int} 截止日 {string} 关联账户 {string}")]
fn create_goal_with_accounts(
    world: &mut LedgerWorld,
    name: String,
    target: i64,
    deadline: String,
    account_names: String,
) {
    let account_ids: Vec<String> = account_names
        .split(',')
        .map(|n| world.account_id(n.trim()))
        .collect();
    let result = world_write!(world, |conn| {
        create_savings_goal(
            conn,
            &ledger_savings_goal::SavingsGoalInput {
                name: name.clone(),
                target_amount_cents: target,
                deadline: Some(deadline),
                planned_monthly_cents: None,
                account_ids,
            },
        )
    });
    match result {
        Ok(id) => {
            world.last_error = None;
            world.goal_name_to_id.insert(name, id);
        }
        Err(e) => {
            world.last_error = Some(match e.code() {
                Some(code) => format!("{code}: {e}"),
                None => e.to_string(),
            });
        }
    }
}

#[when(expr = "取消归档目标 {string}")]
fn unarchive_goal(world: &mut LedgerWorld, name: String) {
    let id = goal_id_by_name(world, &name);
    match unarchive_savings_goal(&world_conn!(world), &id) {
        Ok(()) => world.last_error = None,
        Err(e) => {
            world.last_error = Some(match e.code() {
                Some(code) => format!("{code}: {e}"),
                None => e.to_string(),
            });
        }
    }
}

#[when(expr = "删除目标 {string}")]
fn delete_goal(world: &mut LedgerWorld, name: String) {
    let id = goal_id_by_name(world, &name);
    delete_savings_goal(&world_conn!(world), &id).expect("删除目标失败");
}

#[when(expr = "设置目标 {string} 手填月存 {int}")]
fn set_goal_planned_monthly(world: &mut LedgerWorld, name: String, monthly: i64) {
    let id = world.goal_id(&name);
    let conn = world_conn!(world);
    let today = chrono::Local::now().date_naive();
    let progress = list_savings_goal_progress(&conn, today)
        .expect("读取目标进度失败")
        .into_iter()
        .find(|p| p.goal.id == id)
        .expect("目标应存在于进度读数");
    update_savings_goal(
        &conn,
        &id,
        &ledger_savings_goal::SavingsGoalUpdateInput {
            name: progress.goal.name.clone(),
            target_amount_cents: progress.goal.target_amount_cents,
            deadline: progress.goal.deadline.clone(),
            planned_monthly_cents: Some(monthly),
            account_ids: progress.goal.account_ids.clone(),
        },
    )
    .expect("设置手填月存失败");
}

#[given(expr = "标记账户 {string} 为黑洞账户")]
fn mark_account_hidden(world: &mut LedgerWorld, name: String) {
    let id = world.account_id(&name);
    world_conn!(world)
        .execute(
            "UPDATE accounts SET is_hidden=1 WHERE id=?1",
            rusqlite::params![id],
        )
        .expect("标记黑洞账户失败");
}

#[when(expr = "归档目标 {string}")]
fn archive_goal(world: &mut LedgerWorld, name: String) {
    let id = goal_id_by_name(world, &name);
    archive_savings_goal(&world_conn!(world), &id).expect("归档目标失败");
}

#[when(expr = "查询目标进度")]
fn query_progress(world: &mut LedgerWorld) {
    refresh_progress(world);
}

#[when(expr = "挂定时转账计划 每月 {int} 从 {string} 到 {string} 起始日期 {string}")]
fn add_plan(world: &mut LedgerWorld, amount: i64, from: String, to: String, start: String) {
    step_verbs::create_scheduled_transfer_plan(world, amount, &from, &to, None, &start);
}

fn goal_id_by_name(world: &LedgerWorld, name: &str) -> String {
    let conn = world_conn!(world);
    conn.query_row(
        "SELECT id FROM goals WHERE name=?1 AND is_deleted=0",
        [name],
        |r| r.get(0),
    )
    .expect("目标不存在，先铺垫创建步骤")
}

#[then(expr = "目标进度读数 {string} 已存 {int} 还差 {int} {word}")]
fn assert_progress(
    world: &mut LedgerWorld,
    name: String,
    saved: i64,
    remaining: i64,
    achieved_word: String,
) {
    let achieved = match achieved_word.as_str() {
        "已达成" => true,
        "未达成" => false,
        other => panic!("达成语仅支持 已达成/未达成，实际 '{other}'"),
    };
    let row = progress_row(world, &name);
    assert_eq!(
        row.saved_cents, saved,
        "目标 '{}' 已存不符（余额缓存口径）",
        name
    );
    assert_eq!(row.remaining_cents, remaining, "目标 '{}' 还差不符", name);
    assert_eq!(
        row.achieved, achieved,
        "目标 '{}' 达成态不符（余额 ≥ 目标额的读时派生）",
        name
    );
}

#[then(expr = "目标 {string} 进度币种应为本位币")]
fn assert_native_currency(world: &mut LedgerWorld, name: String) {
    let row = progress_row(world, &name);
    let native = ledger_transaction::amount::default_currency_code(&world_conn!(world))
        .expect("读取本位币失败");
    assert_eq!(
        row.currency_code, native,
        "目标 '{name}' 进度应按本位币计价"
    );
}

#[then(expr = "目标 {string} 月存节奏应为 {int} 来源 {word}")]
fn assert_pace(world: &mut LedgerWorld, name: String, expected: i64, source_word: String) {
    let expected_source = match source_word.as_str() {
        "计划" => ledger_savings_goal::SavingsGoalPaceSource::Plan,
        "手填" => ledger_savings_goal::SavingsGoalPaceSource::Manual,
        other => panic!("节奏来源仅支持 计划/手填，实际 '{other}'"),
    };
    let row = progress_row(world, &name);
    assert_eq!(
        row.pace_monthly_cents,
        Some(expected),
        "目标 '{name}' 月存节奏不符"
    );
    assert_eq!(
        row.pace_source.as_ref(),
        Some(&expected_source),
        "目标 '{name}' 月存节奏来源不符"
    );
}

#[then(expr = "目标 {string} 汇总已排除账户 {string}")]
fn assert_excluded_account(world: &mut LedgerWorld, goal_name: String, account_name: String) {
    let row = progress_row(world, &goal_name);
    let account_id = world.account_id(&account_name);
    assert!(
        row.excluded_account_ids.contains(&account_id),
        "目标 '{goal_name}' 汇总应已排除账户 '{account_name}'，实际排除 {:?}",
        row.excluded_account_ids
    );
}

#[then(expr = "目标进度读数不应包含 {string}")]
fn assert_progress_absent(world: &mut LedgerWorld, name: String) {
    let names: Vec<String> = world
        .report
        .last_savings_goal_progress
        .as_ref()
        .expect("进度快照应已读出")
        .iter()
        .map(|p| p.goal.name.clone())
        .collect();
    assert!(
        !names.contains(&name),
        "目标进度不应包含已删除目标 '{name}'，实际 {names:?}"
    );
}

#[then(expr = "流水条数应为 {int}")]
fn assert_transaction_count(world: &mut LedgerWorld, expected: i64) {
    let count = crate::common::count_transactions(&world_conn!(world));
    assert_eq!(count, expected, "未删除流水条数不符");
}

#[then(expr = "查询目标进度")]
fn query_progress_then(world: &mut LedgerWorld) {
    refresh_progress(world);
}

#[then(expr = "已达成目标 {string} 的关联计划提示在场（节奏来源为计划）")]
fn assert_achieved_plan_hint(world: &mut LedgerWorld, name: String) {
    let row = progress_row(world, &name);
    assert!(row.achieved, "目标 '{name}' 应为达成态（余额 ≥ 目标额）");
    assert_eq!(
        row.pace_source.as_ref(),
        Some(&ledger_savings_goal::SavingsGoalPaceSource::Plan),
        "目标 '{name}' 的节奏来源应为关联计划（提示在场的前提）"
    );
}

#[then(expr = "默认列表（进行中）{word} {string}")]
fn assert_active_list(world: &mut LedgerWorld, op: String, name: String) {
    let names: Vec<String> = world
        .report
        .last_savings_goal_progress
        .as_ref()
        .expect("进度快照应已读出")
        .iter()
        .filter(|p| p.goal.status == SavingsGoalStatus::Active)
        .map(|p| p.goal.name.clone())
        .collect();
    match op.as_str() {
        "含" => assert!(
            names.contains(&name),
            "进行中列表应包含 '{name}'，实际 {names:?}"
        ),
        "不含" => assert!(
            !names.contains(&name),
            "进行中列表不应包含 '{name}'，实际 {names:?}"
        ),
        other => panic!("列表断言词仅支持 含/不含，实际 '{other}'"),
    }
}

#[then(expr = "归档列表含 {string} 且进度读数原样（已存 {int}）")]
fn assert_archived_list(world: &mut LedgerWorld, name: String, saved: i64) {
    let row = progress_row(world, &name);
    assert_eq!(
        row.goal.status,
        SavingsGoalStatus::Archived,
        "目标 '{name}' 应为归档态"
    );
    assert_eq!(
        row.saved_cents, saved,
        "归档目标 '{name}' 进度读数应原样保留"
    );
}
