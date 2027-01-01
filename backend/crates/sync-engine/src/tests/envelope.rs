use crate::envelope::{
    DEFAULT_KDF_ITERATIONS, EnvelopeKeyCache, EnvelopeMode, EnvelopeParams, SALT_LEN,
    generate_device_salt, is_legacy_sealed, is_sealed, open, open_owned, open_owned_with_cache,
    open_sealed_only, open_sealed_only_owned, open_sealed_only_owned_with_cache, seal,
    seal_encrypted, seal_encrypted_owned, seal_encrypted_owned_with_cache,
};

fn fast_params() -> EnvelopeParams {
    EnvelopeParams {
        kdf_iterations: 2_000,
    }
}

#[test]
fn plaintext_mode_passes_bytes_through() {
    let payload = b"[{\"op_id\":\"op-1\"}]".to_vec();
    let sealed = seal(&payload, &EnvelopeMode::Plaintext, &fast_params()).unwrap();
    assert_eq!(sealed, payload, "明文模式逐字节直通");
    assert!(!is_sealed(&sealed));
    let opened = open(&sealed, None).unwrap();
    assert_eq!(opened, payload);
}

#[test]
fn encrypted_roundtrip_recovers_payload_with_passphrase() {
    let payload = b"ledger-sync-payload-\xFF\xFE-binary".to_vec();
    let sealed = seal(
        &payload,
        &EnvelopeMode::Encrypted {
            passphrase: "主口令-正确",
        },
        &fast_params(),
    )
    .unwrap();
    assert_ne!(sealed, payload, "通道上只有密文");
    assert!(is_sealed(&sealed));
    let opened = open(&sealed, Some("主口令-正确")).unwrap();
    assert_eq!(opened, payload);
}

#[test]
fn sealing_is_randomized_per_envelope() {
    let payload = b"same-payload".to_vec();
    let mode = EnvelopeMode::Encrypted {
        passphrase: "口令"
    };
    let a = seal(&payload, &mode, &fast_params()).unwrap();
    let b = seal(&payload, &mode, &fast_params()).unwrap();
    assert_ne!(a, b);
    assert_eq!(open(&a, Some("口令")).unwrap(), payload);
    assert_eq!(open(&b, Some("口令")).unwrap(), payload);
}

#[test]
fn sealed_envelope_without_passphrase_is_rejected() {
    let sealed = seal(
        b"payload",
        &EnvelopeMode::Encrypted {
            passphrase: "口令"
        },
        &fast_params(),
    )
    .unwrap();
    let err = open(&sealed, None).unwrap_err();
    assert!(
        err.is_code("sync-channel.passphrase-required"),
        "实际: {err:?}"
    );
}

#[test]
fn wrong_passphrase_reports_merged_incorrect_passphrase_code() {
    let sealed = seal(
        b"payload",
        &EnvelopeMode::Encrypted {
            passphrase: "正确口令",
        },
        &fast_params(),
    )
    .unwrap();
    let err = open(&sealed, Some("错误口令")).unwrap_err();
    assert!(
        err.is_code("encryption.passphrase-incorrect"),
        "实际: {err:?}"
    );
}

#[test]
fn tampered_ciphertext_is_rejected() {
    let mut sealed = seal(
        b"payload-that-is-long-enough-to-tamper",
        &EnvelopeMode::Encrypted {
            passphrase: "口令"
        },
        &fast_params(),
    )
    .unwrap();
    let last = sealed.len() - 1;
    sealed[last] ^= 0x01;
    let err = open(&sealed, Some("口令")).unwrap_err();
    assert!(
        err.is_code("encryption.passphrase-incorrect"),
        "实际: {err:?}"
    );
}

#[test]
fn structurally_broken_envelopes_report_corrupt_code() {
    let sealed = seal(
        b"payload",
        &EnvelopeMode::Encrypted {
            passphrase: "口令"
        },
        &fast_params(),
    )
    .unwrap();

    let truncated = sealed[..10].to_vec();
    let err = open(&truncated, Some("口令")).unwrap_err();
    assert!(
        err.is_code("sync-channel.envelope-corrupt"),
        "实际: {err:?}"
    );

    let mut foreign = sealed.clone();
    foreign[4] = 99;
    let err = open(&foreign, Some("口令")).unwrap_err();
    assert!(
        err.is_code("sync-channel.envelope-corrupt"),
        "实际: {err:?}"
    );
}

#[test]
fn empty_passphrase_is_rejected_at_seal() {
    let err = seal(
        b"payload",
        &EnvelopeMode::Encrypted { passphrase: "" },
        &fast_params(),
    )
    .unwrap_err();
    assert!(err.is_code("encryption.passphrase-empty"), "实际: {err:?}");
}

#[test]
fn default_kdf_iterations_stay_at_sqlcipher_scale() {
    assert_eq!(DEFAULT_KDF_ITERATIONS, 256_000);
    let sealed = seal(
        b"payload",
        &EnvelopeMode::Encrypted {
            passphrase: "口令"
        },
        &EnvelopeParams::default(),
    )
    .unwrap();
    assert_eq!(open(&sealed, Some("口令")).unwrap(), b"payload");
}

#[test]
fn owned_seal_and_open_are_wire_compatible_with_slice_variants() {
    let payload = vec![42u8; 4096];
    let sealed_owned = seal_encrypted_owned(payload.clone(), "口令", &fast_params()).unwrap();
    assert!(is_sealed(&sealed_owned));
    assert_eq!(open(&sealed_owned, Some("口令")).unwrap(), payload);
    let sealed_slice = seal_encrypted(&payload, "口令", &fast_params()).unwrap();
    assert_eq!(open_owned(sealed_slice, Some("口令")).unwrap(), payload);
    assert_eq!(
        open_sealed_only_owned(
            seal_encrypted_owned(payload.clone(), "口令", &fast_params()).unwrap(),
            Some("口令")
        )
        .unwrap(),
        payload
    );
}

#[test]
fn owned_open_rejects_plaintext_and_wrong_passphrase() {
    let err = open_sealed_only_owned(b"plain".to_vec(), Some("口令")).unwrap_err();
    assert!(
        err.is_code("sync-channel.envelope-plaintext-rejected"),
        "实际: {err:?}"
    );
    let sealed = seal_encrypted_owned(b"payload".to_vec(), "口令", &fast_params()).unwrap();
    let err = open_owned(sealed, Some("错误口令")).unwrap_err();
    assert!(
        err.is_code("encryption.passphrase-incorrect"),
        "实际: {err:?}"
    );
    assert_eq!(open_owned(b"plain".to_vec(), None).unwrap(), b"plain");
}

#[test]
fn empty_payload_round_trips_and_one_byte_short_is_corrupt() {
    let sealed = seal(
        b"",
        &EnvelopeMode::Encrypted {
            passphrase: "口令"
        },
        &fast_params(),
    )
    .unwrap();
    assert_eq!(open(&sealed, Some("口令")).unwrap(), b"");
    let one_byte_short = &sealed[..sealed.len() - 1];
    let err = open(one_byte_short, Some("口令")).unwrap_err();
    assert!(
        err.is_code("sync-channel.envelope-corrupt"),
        "实际: {err:?}"
    );
}

#[test]
fn legacy_lse1_envelope_is_rejected_with_legacy_version_code() {
    let mut legacy = b"LSE1".to_vec();
    legacy.push(1);
    legacy.extend_from_slice(&256_000u32.to_le_bytes());
    legacy.extend_from_slice(&[0u8; 64]);
    assert!(is_legacy_sealed(&legacy));
    assert!(!is_sealed(&legacy));
    let mut cache = EnvelopeKeyCache::new();
    for err in [
        open(&legacy, Some("口令")).unwrap_err(),
        open_owned(legacy.clone(), Some("口令")).unwrap_err(),
        open_sealed_only(&legacy, Some("口令")).unwrap_err(),
        open_sealed_only_owned(legacy.clone(), Some("口令")).unwrap_err(),
        open_sealed_only_owned_with_cache(legacy, Some("口令"), &mut cache).unwrap_err(),
    ] {
        assert!(
            err.is_code("sync-channel.envelope-version-legacy"),
            "实际: {err:?}"
        );
    }
}

#[test]
fn tampered_lse2_header_fields_are_rejected_by_aad() {
    let device_salt = generate_device_salt().unwrap();
    let mut cache = EnvelopeKeyCache::new();
    let sealed = seal_encrypted_owned_with_cache(
        b"header-aad-payload".to_vec(),
        "口令",
        &device_salt,
        &fast_params(),
        &mut cache,
    )
    .unwrap();
    for offset in [5usize, 9, 25, 41] {
        let mut tampered = sealed.clone();
        tampered[offset] ^= 0x01;
        let err = open(&tampered, Some("口令")).unwrap_err();
        assert!(
            err.is_code("encryption.passphrase-incorrect"),
            "offset={offset}, 实际: {err:?}"
        );
    }
}

#[test]
fn envelope_key_cache_reuses_kek_within_device_salt_and_isolates_keys() {
    let salt_a = [1u8; SALT_LEN];
    let salt_b = [2u8; SALT_LEN];
    let mut seal_cache = EnvelopeKeyCache::new();
    let mut sealed_items = Vec::new();
    for i in 0..5u8 {
        sealed_items.push(
            seal_encrypted_owned_with_cache(
                vec![i; 32],
                "pass-a",
                &salt_a,
                &fast_params(),
                &mut seal_cache,
            )
            .unwrap(),
        );
    }
    assert_eq!(seal_cache.pbkdf2_call_count(), 1);
    assert_ne!(sealed_items[0], sealed_items[1]);

    let mut open_cache = EnvelopeKeyCache::new();
    for (i, item) in sealed_items.iter().enumerate() {
        let opened = open_owned_with_cache(item.clone(), Some("pass-a"), &mut open_cache).unwrap();
        assert_eq!(opened, vec![i as u8; 32]);
    }
    assert_eq!(open_cache.pbkdf2_call_count(), 1);

    let sealed_b = seal_encrypted_owned_with_cache(
        b"other-device".to_vec(),
        "pass-a",
        &salt_b,
        &fast_params(),
        &mut seal_cache,
    )
    .unwrap();
    assert_eq!(seal_cache.pbkdf2_call_count(), 2);
    assert_eq!(
        open_owned_with_cache(sealed_b, Some("pass-a"), &mut open_cache).unwrap(),
        b"other-device"
    );
    assert_eq!(open_cache.pbkdf2_call_count(), 2);

    let sealed_other_pass = seal_encrypted_owned_with_cache(
        b"other-pass".to_vec(),
        "pass-b",
        &salt_a,
        &fast_params(),
        &mut seal_cache,
    )
    .unwrap();
    assert_eq!(seal_cache.pbkdf2_call_count(), 3);
    assert_eq!(
        open_owned_with_cache(sealed_other_pass, Some("pass-b"), &mut open_cache).unwrap(),
        b"other-pass"
    );
    assert_eq!(open_cache.pbkdf2_call_count(), 3);

    open_cache.clear();
    let _ =
        open_owned_with_cache(sealed_items[0].clone(), Some("pass-a"), &mut open_cache).unwrap();
    assert_eq!(open_cache.pbkdf2_call_count(), 4);
}
