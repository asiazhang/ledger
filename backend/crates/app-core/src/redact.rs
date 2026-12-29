const MASK: &str = "••••••";

pub fn redact_sensitive_text(text: &str, secrets: &[&str]) -> String {
    let mut out = text.to_owned();
    for secret in secrets {
        if !secret.is_empty() {
            out = out.replace(secret, MASK);
        }
    }
    mask_bearer_tokens(&out)
}

fn mask_bearer_tokens(text: &str) -> String {
    const PREFIX: &[u8] = b"bearer ";
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        let boundary = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if boundary
            && i + PREFIX.len() <= bytes.len()
            && bytes[i..i + PREFIX.len()].eq_ignore_ascii_case(PREFIX)
        {
            out.push_str(&text[i..i + PREFIX.len()]);
            i += PREFIX.len();
            while i < bytes.len() && bytes[i] == b' ' {
                out.push(' ');
                i += 1;
            }
            let start = i;
            while i < bytes.len() {
                let b = bytes[i];
                if b.is_ascii_whitespace()
                    || matches!(b, b'"' | b'\'' | b',' | b')' | b']' | b'}' | b';')
                {
                    break;
                }
                i += 1;
            }
            if i > start {
                out.push_str(MASK);
            }
            continue;
        }
        let Some(ch) = text[i..].chars().next() else {
            break;
        };
        out.push(ch);
        i += ch.len_utf8();
    }
    out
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
                            serde_json::Value::String("••••••".into())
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
