use rusqlite::Connection;

use crate::DirectConn;

pub(crate) fn direct<'a>(conn: &'a Connection) -> DirectConn<'a> {
    DirectConn::new(conn)
}
