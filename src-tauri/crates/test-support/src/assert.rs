use rusqlite::{Connection, OptionalExtension};

pub fn extract_check_in_literals(ddl: &str, col: &str) -> Option<Vec<String>> {
    let needle = format!("CHECK({col} IN (");
    let start = ddl.find(&needle)? + needle.len();
    let rest = &ddl[start..];
    let end = rest.find("))")?;
    Some(
        rest[..end]
            .split(',')
            .map(|s| s.trim().trim_matches('\'').to_string())
            .collect(),
    )
}

pub fn read_scalar_i64(conn: &Connection, sql: &str, params: impl rusqlite::Params) -> Option<i64> {
    conn.query_row(sql, params, |r| r.get(0))
        .optional()
        .unwrap()
}
