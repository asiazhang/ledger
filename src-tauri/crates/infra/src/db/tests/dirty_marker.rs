use tauri_app_lib::test_support::FIXED_NOW;

use super::common::{dirty_state, write_test_state};

#[test]
fn write_closure_committing_own_tx_marks_dirty() {
    let state = write_test_state();
    {
        let guard = state.conn.lock().unwrap_or_else(|e| e.into_inner());
        crate::db::write_locked(&guard, |conn| {
            conn.execute("BEGIN", [])?;
            crate::settings::set(
                conn,
                crate::settings::SettingKey::AutoBackupNextDueAt,
                &Some(String::from(FIXED_NOW)),
            )?;
            conn.execute("COMMIT", [])?;
            Ok(())
        })
        .expect("闭包成功");
    }
    assert!(dirty_state(&state).dirty, "提交点应置脏");
}

#[test]
fn write_locked_marks_dirty_only_at_commit_point() {
    let state = write_test_state();
    assert!(!dirty_state(&state).dirty, "初始应为洁");
    {
        let guard = state.conn.lock().unwrap_or_else(|e| e.into_inner());
        crate::db::write_locked(&guard, |_conn| Ok(())).expect("已持锁形态成功");
    }
    assert!(dirty_state(&state).dirty, "已持锁形态的提交点应置脏");

    let state = write_test_state();
    {
        let guard = state.conn.lock().unwrap_or_else(|e| e.into_inner());
        guard.execute("BEGIN", []).expect("开事务");
        crate::db::write_locked(&guard, |_conn| Ok(())).expect("未提交成功");
        guard.execute("ROLLBACK", []).expect("回滚");
    }
    assert!(!dirty_state(&state).dirty, "未提交不置脏（提交点复核）");
}
