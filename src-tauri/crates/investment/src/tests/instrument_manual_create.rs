use rusqlite::params;

use crate::create_instrument_manual;
use crate::{InstrumentInput, InstrumentType};
use tauri_app_lib::test_support::open;

fn input(kind: InstrumentType, symbol: &str, name: Option<&str>) -> InstrumentInput {
    InstrumentInput {
        symbol: symbol.into(),
        kind,
        name: name.map(Into::into),
        currency_code: "CNY".into(),
        market: None,
    }
}

#[test]
fn manual_create_allows_whitelisted_kinds() {
    let conn = open();
    for (kind, symbol) in [
        (InstrumentType::Bond, "019547"),
        (InstrumentType::Etf, "510300"),
        (InstrumentType::Other, "稳稳地幸福"),
    ] {
        let id = create_instrument_manual(&conn, input(kind, symbol, Some("某标的")))
            .unwrap_or_else(|e| panic!("{symbol} 应在白名单内：{e}"));
        assert!(!id.is_empty());
        let source: String = conn
            .query_row(
                "SELECT source FROM instruments WHERE symbol=?1",
                params![symbol],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(source, "manual");
    }
}
