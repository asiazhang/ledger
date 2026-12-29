pub const REDACTED: &str = "••••••";

pub fn redact_sensitive_text(text: &str, secrets: &[&str]) -> String {
    redact_text(text, secrets)
}

pub fn redact_passphrase_payload(payload: &serde_json::Value) -> serde_json::Value {
    const SENSITIVE_KEYS: &[&str] = &[
        "passphrase",
        "new_passphrase",
        "newPassphrase",
        "password",
        "secret_key",
        "secretKey",
    ];
    fn mask(value: &serde_json::Value) -> serde_json::Value {
        match value {
            serde_json::Value::Object(map) => serde_json::Value::Object(
                map.iter()
                    .map(|(key, val)| {
                        let masked = if SENSITIVE_KEYS.contains(&key.as_str()) && !val.is_null() {
                            serde_json::Value::String(REDACTED.into())
                        } else {
                            mask(val)
                        };
                        (key.clone(), masked)
                    })
                    .collect(),
            ),
            serde_json::Value::Array(items) => {
                serde_json::Value::Array(items.iter().map(mask).collect())
            }
            other => other.clone(),
        }
    }
    mask(payload)
}

pub fn redact_text(text: &str, secrets: &[&str]) -> String {
    let mut output = text.to_string();
    let mut sorted_secrets: Vec<&str> = secrets.iter().copied().filter(|s| !s.is_empty()).collect();
    sorted_secrets.sort_by_key(|s| std::cmp::Reverse(s.len()));
    for secret in sorted_secrets {
        if output.contains(secret) {
            output = output.replace(secret, REDACTED);
        }
    }
    let output = mask_bearer_tokens(&output);
    mask_env_token_assignments(&output, "LEDGER_API_TOKEN")
}

pub fn redact_json_value(value: &serde_json::Value, secrets: &[&str]) -> serde_json::Value {
    const SENSITIVE_KEYS: &[&str] = &[
        "passphrase",
        "new_passphrase",
        "newpassphrase",
        "password",
        "secret_key",
        "secretkey",
        "token",
        "api_token",
        "apitoken",
        "access_token",
        "accesstoken",
        "authorization",
        "ledger_api_token",
        "ledger-api-token",
        "api_key",
        "apikey",
        "x-api-key",
    ];
    fn mask(value: &serde_json::Value, secrets: &[&str]) -> serde_json::Value {
        match value {
            serde_json::Value::Object(map) => serde_json::Value::Object(
                map.iter()
                    .map(|(key, val)| {
                        let lower = key.to_ascii_lowercase();
                        let masked = if SENSITIVE_KEYS.contains(&lower.as_str()) && !val.is_null() {
                            serde_json::Value::String(REDACTED.into())
                        } else {
                            mask(val, secrets)
                        };
                        (key.clone(), masked)
                    })
                    .collect(),
            ),
            serde_json::Value::Array(items) => {
                serde_json::Value::Array(items.iter().map(|item| mask(item, secrets)).collect())
            }
            serde_json::Value::String(text) => {
                serde_json::Value::String(redact_text(text, secrets))
            }
            other => other.clone(),
        }
    }
    mask(value, secrets)
}

fn is_word_char(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

fn is_token_delimiter(byte: u8) -> bool {
    matches!(
        byte,
        b' ' | b'\t' | b'\r' | b'\n' | b'\'' | b'"' | b',' | b';' | b')' | b']' | b'}' | b'\\'
    )
}

fn is_env_var_reference(slice: &str) -> bool {
    slice.starts_with('$') || slice.starts_with('%') || slice.starts_with(REDACTED)
}

fn mask_bearer_tokens(input: &str) -> String {
    const KEYWORD: &[u8] = b"bearer";
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut last = 0;
    while i + KEYWORD.len() < bytes.len() {
        let starts_at_boundary = i == 0 || !is_word_char(bytes[i - 1]);
        if starts_at_boundary && bytes[i..i + KEYWORD.len()].eq_ignore_ascii_case(KEYWORD) {
            let mut j = i + KEYWORD.len();
            let ws_start = j;
            while j < bytes.len() && (bytes[j] == b' ' || bytes[j] == b'\t') {
                j += 1;
            }
            if j > ws_start && j < bytes.len() && !is_token_delimiter(bytes[j]) {
                let tok_start = j;
                while j < bytes.len() && !is_token_delimiter(bytes[j]) {
                    j += 1;
                }
                let token_slice = &input[tok_start..j];
                if !token_slice.is_empty() && !is_env_var_reference(token_slice) {
                    out.push_str(&input[last..tok_start]);
                    out.push_str(REDACTED);
                    last = j;
                    i = j;
                    continue;
                }
            }
        }
        i += 1;
    }
    out.push_str(&input[last..]);
    out
}

fn mask_env_token_assignments(input: &str, env_name: &str) -> String {
    let key = env_name.as_bytes();
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut last = 0;
    while i + key.len() < bytes.len() {
        let starts_at_boundary = i == 0 || !is_word_char(bytes[i - 1]);
        if starts_at_boundary && &bytes[i..i + key.len()] == key {
            let mut j = i + key.len();
            while j < bytes.len() && matches!(bytes[j], b'"' | b'\'' | b' ' | b'\t') {
                j += 1;
            }
            if j < bytes.len() && matches!(bytes[j], b'=' | b':') {
                j += 1;
                while j < bytes.len() && matches!(bytes[j], b' ' | b'\t' | b'"' | b'\'') {
                    j += 1;
                }
                let val_start = j;
                while j < bytes.len() && !is_token_delimiter(bytes[j]) {
                    j += 1;
                }
                let val_slice = &input[val_start..j];
                if !val_slice.is_empty() && !is_env_var_reference(val_slice) {
                    out.push_str(&input[last..val_start]);
                    out.push_str(REDACTED);
                    last = j;
                    i = j;
                    continue;
                }
            }
        }
        i += 1;
    }
    out.push_str(&input[last..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sensitive_keys_masked_recursively() {
        let payload: serde_json::Value = serde_json::json!({
            "passphrase": "top-secret",
            "optional": null,
            "config": {
                "endpoint": "https://s3.example.com",
                "password": "app-pass",
                "access_key": "AKIAEXAMPLE",
                "secret_key": "s3-secret",
                "note": null,
                "deep": [{ "newPassphrase": "inner" }, { "secretKey": "inner-camel" }],
            },
        });
        let masked = redact_passphrase_payload(&payload);
        let obj = masked.as_object().unwrap();
        assert_eq!(obj["passphrase"], "••••••");
        assert_eq!(obj["optional"], serde_json::Value::Null);
        let config = obj["config"].as_object().unwrap();
        assert_eq!(config["password"], "••••••");
        assert_eq!(config["endpoint"], "https://s3.example.com");
        assert_eq!(config["secret_key"], "••••••");
        assert_eq!(config["access_key"], "AKIAEXAMPLE");
        assert_eq!(config["note"], serde_json::Value::Null);
        assert_eq!(config["deep"][0]["newPassphrase"], "••••••");
        assert_eq!(config["deep"][1]["secretKey"], "••••••");
        assert_eq!(payload["passphrase"], "top-secret");
    }

    #[test]
    fn redact_text_masks_literal_secrets_bearer_tokens_and_env_assignments() {
        let secret = "tok_9f8e7d6c5b4a";
        let input = format!(
            "curl -H \"Authorization: Bearer {secret}\" http://127.0.0.1:9527\n\
             Authorization: bearer other_secret_value_123\n\
             LEDGER_API_TOKEN=inline_tok_456\n\
             \"LEDGER_API_TOKEN\": \"json_tok_789\"\n\
             echo $LEDGER_API_TOKEN ${{LEDGER_API_TOKEN}}\n\
             subbearer untouched_word\n\
             plain echo {secret}"
        );
        let out = redact_text(&input, &[secret]);
        assert!(!out.contains(secret));
        assert!(!out.contains("other_secret_value_123"));
        assert!(!out.contains("inline_tok_456"));
        assert!(!out.contains("json_tok_789"));
        assert!(out.contains("Authorization: bearer ••••••"));
        assert!(out.contains("LEDGER_API_TOKEN=••••••"));
        assert!(out.contains("\"LEDGER_API_TOKEN\": \"••••••\""));
        assert!(out.contains("$LEDGER_API_TOKEN"));
        assert!(out.contains("${LEDGER_API_TOKEN}"));
        assert!(out.contains("subbearer untouched_word"));
    }

    #[test]
    fn redact_json_value_masks_sensitive_keys_and_embedded_bearer() {
        let secret = "sess_tok_abc123";
        let payload = serde_json::json!({
            "command": format!("curl -H 'Authorization: Bearer {secret}' http://127.0.0.1:9527"),
            "headers": {
                "authorization": "Bearer nested_tok_999",
                "x-other": "ok",
            },
            "token": "direct_tok",
            "apiToken": "camel_tok",
            "items": ["Bearer arr_tok_1", "safe value"],
            "passphrase": "pw",
        });
        let masked = redact_json_value(&payload, &[secret]);
        let serialized = masked.to_string();
        assert!(!serialized.contains(secret));
        assert!(!serialized.contains("nested_tok_999"));
        assert!(!serialized.contains("direct_tok"));
        assert!(!serialized.contains("camel_tok"));
        assert!(!serialized.contains("arr_tok_1"));
        assert!(!serialized.contains("\"pw\""));
        assert_eq!(masked["headers"]["x-other"], "ok");
        assert_eq!(masked["items"][1], "safe value");
        assert_eq!(masked["passphrase"], REDACTED);
    }

    #[test]
    fn redact_json_value_matches_sensitive_keys_case_insensitively() {
        let payload = serde_json::json!({
            "headers": {
                "Authorization": "Bearer secret-mixed",
                "AUTHORIZATION": "Bearer secret-upper",
                "Ledger-Api-Token": "lat-secret",
                "X-Api-Key": "xak-secret",
                "x-safe": "visible",
            }
        });
        let masked = redact_json_value(&payload, &[]);
        assert_eq!(masked["headers"]["Authorization"], REDACTED);
        assert_eq!(masked["headers"]["AUTHORIZATION"], REDACTED);
        assert_eq!(masked["headers"]["Ledger-Api-Token"], REDACTED);
        assert_eq!(masked["headers"]["X-Api-Key"], REDACTED);
        assert_eq!(masked["headers"]["x-safe"], "visible");
    }

    #[test]
    fn sensitive_text_masks_exact_secrets_and_bearer_values() {
        let secret = "deadbeef0123456789abcdef";
        let input = format!(
            "token={secret} header=\"Authorization: Bearer other-secret-token\" bearer lowercase-tok, ok"
        );
        let masked = redact_sensitive_text(&input, &[secret]);
        assert!(!masked.contains(secret));
        assert!(!masked.contains("other-secret-token"));
        assert!(!masked.contains("lowercase-tok"));
        assert!(masked.contains("token=••••••"));
        assert!(masked.contains("Bearer ••••••"));
        assert!(masked.contains("bearer ••••••, ok"));
        assert_eq!(
            redact_sensitive_text("normal summary", &[""]),
            "normal summary"
        );
    }
}
