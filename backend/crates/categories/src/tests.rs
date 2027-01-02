use ledger_infra::db::{new_uuid, now_iso};
use ledger_infra::error::{AppError, ErrClass};
use ledger_sync_protocol::device::device_id;

use super::model::{Category, CategoryInput, ReorderItem};

fn setup() -> rusqlite::Connection {
    ledger_test_support::open_bare()
}

fn list_categories(conn: &rusqlite::Connection) -> Vec<Category> {
    super::list_categories(conn, false).unwrap()
}

#[test]
fn create_category_inserts_and_returns_id() {
    let conn = setup();
    let id = super::create_category(
        &conn,
        CategoryInput {
            name: "交通".into(),
            kind: "expense".into(),
            parent_id: None,
            icon: None,
        },
    )
    .unwrap();
    let cats = list_categories(&conn);
    let created = cats
        .iter()
        .find(|c| c.id == id)
        .expect("公开读回必须含新建行");
    assert_eq!(created.name, "交通");
    assert!(!created.is_deleted);
}

#[test]
fn create_subcategory_with_parent() {
    let conn = setup();
    let parent_id = super::create_category(
        &conn,
        CategoryInput {
            name: "出行".into(),
            kind: "expense".into(),
            parent_id: None,
            icon: None,
        },
    )
    .unwrap();
    let child_id = super::create_category(
        &conn,
        CategoryInput {
            name: "打车".into(),
            kind: "expense".into(),
            parent_id: Some(parent_id.clone()),
            icon: None,
        },
    )
    .unwrap();
    let cats = list_categories(&conn);
    let child = cats.iter().find(|c| c.id == child_id).unwrap();
    assert_eq!(child.parent_id.as_deref(), Some(&*parent_id));
}

#[test]
fn delete_category_returns_not_found_for_already_deleted() {
    let conn = setup();
    let id = new_uuid();
    let now = now_iso();
    conn.execute(
        "INSERT INTO categories (id,name,kind,parent_id,icon,sort_order,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,'expense',NULL,NULL,0,?3,?4,?5,?6,0)",
        rusqlite::params![id, "临时分类", now, now, 1, device_id(&conn).unwrap()],
    )
    .unwrap();
    super::delete_category(&conn, &id).unwrap();
    let err = super::delete_category(&conn, &id).unwrap_err();
    assert!(
        matches!(
            err,
            AppError::Coded {
                class: ErrClass::NotFound,
                ..
            }
        ),
        "已删除分类应再次返回 404"
    );
}

fn insert_expense_category_row(
    conn: &rusqlite::Connection,
    name: &str,
    parent_id: Option<&str>,
) -> String {
    let id = new_uuid();
    let now = now_iso();
    conn.execute(
        "INSERT INTO categories (id,name,kind,parent_id,icon,sort_order,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,'expense',?3,NULL,0,?4,?5,?6,?7,0)",
        rusqlite::params![id, name, parent_id, now, now, 1, device_id(conn).unwrap()],
    )
    .unwrap();
    id
}

fn insert_budget_row(conn: &rusqlite::Connection, category_id: &str, is_deleted: i64) {
    insert_budget_row_with_period(conn, category_id, "monthly", is_deleted);
}

fn insert_budget_row_with_period(
    conn: &rusqlite::Connection,
    category_id: &str,
    period: &str,
    is_deleted: i64,
) {
    conn.execute(
        "INSERT INTO budgets (id,category_id,period,amount_cents,start_date,created_at,updated_at,version,device_id,is_deleted) \
         VALUES (?1,?2,?3,50000,'2026-01-01',?4,?4,1,?5,?6)",
        rusqlite::params![new_uuid(), category_id, period, now_iso(), device_id(conn).unwrap(), is_deleted],
    )
    .unwrap();
}

#[test]
fn delete_category_rejects_when_undeleted_budget_exists() {
    let conn = setup();
    let id = insert_expense_category_row(&conn, "带预算分类", None);
    insert_budget_row(&conn, &id, 0);
    let err = super::delete_category(&conn, &id).unwrap_err();
    match err {
        AppError::Coded { code, message, .. } => {
            assert_eq!(code, "category.has-budget");
            assert!(
                message.contains("请先删除对应预算"),
                "应引导先删预算: {message}"
            );
        }
        other => panic!("应为码化错误，实际 {other:?}"),
    }
    assert!(
        list_categories(&conn).iter().any(|c| c.id == id),
        "被拒后分类不应被删除"
    );
}

#[test]
fn update_category_updates_fields() {
    use super::model::CategoryUpdateInput;

    let conn = setup();
    let id = super::create_category(
        &conn,
        CategoryInput {
            name: "原始分类".into(),
            kind: "expense".into(),
            parent_id: None,
            icon: None,
        },
    )
    .unwrap();

    super::update_category(
        &conn,
        &id,
        CategoryUpdateInput {
            name: Some("更新后".into()),
            icon: Some(Some("🍕".into())),
            parent_id: None,
        },
    )
    .unwrap();
    let cats = list_categories(&conn);
    let updated = cats.iter().find(|c| c.id == id).unwrap();
    assert_eq!(updated.name, "更新后");
    assert_eq!(updated.icon.as_deref(), Some("🍕"));
}

#[test]
fn category_update_input_distinguishes_null_from_missing_fields() {
    use super::model::CategoryUpdateInput;

    let cleared: CategoryUpdateInput = serde_json::from_str(r#"{"parent_id":null}"#).unwrap();
    assert_eq!(
        cleared.parent_id,
        Some(None),
        "显式 null = 清空（提升为顶级分类）"
    );
    let untouched: CategoryUpdateInput = serde_json::from_str("{}").unwrap();
    assert_eq!(untouched.parent_id, None, "键缺席 = 不改");
    let set: CategoryUpdateInput = serde_json::from_str(r#"{"parent_id":"cat-1"}"#).unwrap();
    assert_eq!(set.parent_id, Some(Some("cat-1".to_string())));

    let icon_cleared: CategoryUpdateInput = serde_json::from_str(r#"{"icon":null}"#).unwrap();
    assert_eq!(icon_cleared.icon, Some(None), "显式 null = 清空图标");
    let icon_untouched: CategoryUpdateInput = serde_json::from_str("{}").unwrap();
    assert_eq!(icon_untouched.icon, None, "键缺席 = 不改");
    let icon_set: CategoryUpdateInput = serde_json::from_str(r#"{"icon":"🍕"}"#).unwrap();
    assert_eq!(icon_set.icon, Some(Some("🍕".to_string())));
}

#[test]
fn update_category_clears_icon_with_explicit_none() {
    use super::model::{CategoryInput, CategoryUpdateInput};

    let conn = setup();
    let id = super::create_category(
        &conn,
        CategoryInput {
            name: "带图标".into(),
            kind: "expense".into(),
            parent_id: None,
            icon: Some("🍕".into()),
        },
    )
    .unwrap();
    assert_eq!(icon_of(&conn, &id).as_deref(), Some("🍕"));

    super::update_category(
        &conn,
        &id,
        CategoryUpdateInput {
            name: None,
            icon: Some(None),
            parent_id: None,
        },
    )
    .unwrap();
    assert_eq!(icon_of(&conn, &id), None, "显式清空即无图标");

    super::update_category(
        &conn,
        &id,
        CategoryUpdateInput {
            name: None,
            icon: Some(Some("🍜".into())),
            parent_id: None,
        },
    )
    .unwrap();
    super::update_category(
        &conn,
        &id,
        CategoryUpdateInput {
            name: Some("带图标Ⅱ".into()),
            icon: None,
            parent_id: None,
        },
    )
    .unwrap();
    assert_eq!(icon_of(&conn, &id).as_deref(), Some("🍜"));
}

fn icon_of(conn: &rusqlite::Connection, id: &str) -> Option<String> {
    conn.query_row(
        "SELECT icon FROM categories WHERE id=?1",
        rusqlite::params![id],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn update_category_promotes_child_to_top_level_with_explicit_none() {
    use super::model::{CategoryInput, CategoryUpdateInput};

    let conn = setup();
    let parent = super::create_category(
        &conn,
        CategoryInput {
            name: "父分类".into(),
            kind: "expense".into(),
            parent_id: None,
            icon: None,
        },
    )
    .unwrap();
    let child = super::create_category(
        &conn,
        CategoryInput {
            name: "子分类".into(),
            kind: "expense".into(),
            parent_id: Some(parent.clone()),
            icon: None,
        },
    )
    .unwrap();
    assert_eq!(
        parent_id_of(&conn, &child).as_deref(),
        Some(parent.as_str())
    );

    super::update_category(
        &conn,
        &child,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(None),
        },
    )
    .unwrap();
    assert_eq!(parent_id_of(&conn, &child), None, "显式清空即顶级分类");

    super::update_category(
        &conn,
        &child,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(Some(parent.clone())),
        },
    )
    .unwrap();
    super::update_category(
        &conn,
        &child,
        CategoryUpdateInput {
            name: Some("子分类Ⅱ".into()),
            icon: None,
            parent_id: None,
        },
    )
    .unwrap();
    assert_eq!(
        parent_id_of(&conn, &child).as_deref(),
        Some(parent.as_str())
    );
}

fn parent_id_of(conn: &rusqlite::Connection, id: &str) -> Option<String> {
    conn.query_row(
        "SELECT parent_id FROM categories WHERE id=?1",
        rusqlite::params![id],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn update_category_rejects_move_causing_parent_or_sibling_budget_period_mismatch() {
    use super::model::CategoryUpdateInput;

    let conn = setup();
    let target_parent = insert_expense_category_row(&conn, "目标父", None);
    let moved_self = insert_expense_category_row(&conn, "待移分类", None);
    insert_budget_row_with_period(&conn, &target_parent, "monthly", 0);
    insert_budget_row_with_period(&conn, &moved_self, "yearly", 0);

    let err = super::update_category(
        &conn,
        &moved_self,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(Some(target_parent.clone())),
        },
    )
    .unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "category.budget-period-mismatch"),
        "{err:?}"
    );
    assert_eq!(parent_id_of(&conn, &moved_self), None);

    let sib_parent = insert_expense_category_row(&conn, "无预算目标父", None);
    let existing_sib = insert_expense_category_row(&conn, "现有子", Some(&sib_parent));
    insert_budget_row_with_period(&conn, &existing_sib, "monthly", 0);

    let err = super::update_category(
        &conn,
        &moved_self,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(Some(sib_parent.clone())),
        },
    )
    .unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "category.budget-period-mismatch"),
        "{err:?}"
    );
    assert_eq!(parent_id_of(&conn, &moved_self), None);
}

#[test]
fn update_category_rejects_move_when_moving_categories_child_conflicts() {
    use super::model::CategoryUpdateInput;

    let conn = setup();
    let target_parent = insert_expense_category_row(&conn, "目标父2", None);
    insert_budget_row_with_period(&conn, &target_parent, "monthly", 0);

    let moved_parent = insert_expense_category_row(&conn, "待移父", None);
    let moved_child = insert_expense_category_row(&conn, "待移子", Some(&moved_parent));
    insert_budget_row_with_period(&conn, &moved_child, "yearly", 0);

    let err = super::update_category(
        &conn,
        &moved_parent,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(Some(target_parent.clone())),
        },
    )
    .unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "category.budget-period-mismatch"),
        "{err:?}"
    );
    assert_eq!(parent_id_of(&conn, &moved_parent), None);

    let sib_parent = insert_expense_category_row(&conn, "兄弟目标父", None);
    let sib = insert_expense_category_row(&conn, "目标子", Some(&sib_parent));
    insert_budget_row_with_period(&conn, &sib, "monthly", 0);

    let err = super::update_category(
        &conn,
        &moved_parent,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(Some(sib_parent.clone())),
        },
    )
    .unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "category.budget-period-mismatch"),
        "{err:?}"
    );
    assert_eq!(parent_id_of(&conn, &moved_parent), None);
}

#[test]
fn update_category_allows_matching_period_and_soft_deleted_and_promote_moves() {
    use super::model::CategoryUpdateInput;

    let conn = setup();
    let target_parent = insert_expense_category_row(&conn, "同周期父", None);
    let moving_same = insert_expense_category_row(&conn, "同周期子", None);
    let moving_deleted = insert_expense_category_row(&conn, "已删冲突子", None);
    insert_budget_row_with_period(&conn, &target_parent, "monthly", 0);
    insert_budget_row_with_period(&conn, &moving_same, "monthly", 0);
    insert_budget_row_with_period(&conn, &moving_deleted, "yearly", 1);

    super::update_category(
        &conn,
        &moving_same,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(Some(target_parent.clone())),
        },
    )
    .unwrap();
    assert_eq!(
        parent_id_of(&conn, &moving_same).as_deref(),
        Some(target_parent.as_str())
    );

    super::update_category(
        &conn,
        &moving_deleted,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(Some(target_parent.clone())),
        },
    )
    .unwrap();
    assert_eq!(
        parent_id_of(&conn, &moving_deleted).as_deref(),
        Some(target_parent.as_str())
    );

    super::update_category(
        &conn,
        &moving_same,
        CategoryUpdateInput {
            name: None,
            icon: None,
            parent_id: Some(None),
        },
    )
    .unwrap();
    assert_eq!(parent_id_of(&conn, &moving_same), None);
}

#[test]
fn replay_update_category_enforces_branch_budget_period_guard() {
    use super::command::CategoryCommand;

    let conn = setup();
    let target_parent = insert_expense_category_row(&conn, "重放父分类", None);
    let moved = insert_expense_category_row(&conn, "重放待移分类", None);
    insert_budget_row_with_period(&conn, &target_parent, "monthly", 0);
    insert_budget_row_with_period(&conn, &moved, "yearly", 0);

    let err = super::replay_command(
        &conn,
        &CategoryCommand::Update {
            id: moved.clone(),
            name: "重放待移分类".into(),
            icon: None,
            parent_id: Some(target_parent),
        },
    )
    .unwrap_err();
    assert!(
        matches!(err, AppError::Coded { ref code, .. } if code == "category.budget-period-mismatch"),
        "{err:?}"
    );
    assert_eq!(parent_id_of(&conn, &moved), None);
}

#[test]
fn reorder_categories_sets_sort_order() {
    let conn = setup();
    let id1 = super::create_category(
        &conn,
        CategoryInput {
            name: "分类A".into(),
            kind: "expense".into(),
            parent_id: None,
            icon: None,
        },
    )
    .unwrap();
    let id2 = super::create_category(
        &conn,
        CategoryInput {
            name: "分类B".into(),
            kind: "expense".into(),
            parent_id: None,
            icon: None,
        },
    )
    .unwrap();

    super::reorder_categories(
        &conn,
        vec![
            ReorderItem {
                id: id2.clone(),
                sort_order: 1,
            },
            ReorderItem {
                id: id1.clone(),
                sort_order: 2,
            },
        ],
    )
    .unwrap();

    let cats = list_categories(&conn);
    let a = cats.iter().find(|c| c.id == id1).unwrap();
    let b = cats.iter().find(|c| c.id == id2).unwrap();
    assert_eq!(b.sort_order, 1);
    assert_eq!(a.sort_order, 2);
    let a_pos = cats.iter().position(|c| c.id == id1).unwrap();
    let b_pos = cats.iter().position(|c| c.id == id2).unwrap();
    assert!(b_pos < a_pos);
}
