#[cfg(target_os = "android")]
mod android_keystore;
pub mod book_registry;
pub mod data_location;
pub mod disposition;
pub mod encryption;
pub mod passphrase_cache;
pub mod sync_secret_store;

#[cfg(test)]
mod tests;
