use nsh_core::prelude::*;

#[native_module("ledger-native")]
fn native(registry: &mut Registry) {
    registry.module::<NativeBridge>();
}

#[module]
pub struct NativeBridge;

#[module]
impl NativeBridge {
    pub fn crate_name() -> String {
        env!("CARGO_PKG_NAME").to_owned()
    }

    pub fn version() -> String {
        env!("CARGO_PKG_VERSION").to_owned()
    }

    pub async fn ping(echo: String) -> String {
        format!("pong:{echo}")
    }
}

#[cfg(test)]
mod tests {
    use super::NativeBridge;

    #[test]
    fn exposes_crate_metadata() {
        assert_eq!(NativeBridge::crate_name(), "ledger-native");
        assert_eq!(NativeBridge::version(), "0.1.0");
    }
}
