use std::sync::Arc;

use crate::transport::Transport;
use crate::transport::s3::{
    AsyncBridge, S3Config, S3Transport, spawn_bridge_thread, transport_runtime,
};
use aws_smithy_runtime_api::client::dns::{DnsFuture, ResolveDns, ResolveDnsError};
use ledger_infra::error::AppError;
use ledger_integration_test_support::{S3Addressing, S3Deny, S3Stub, S3StubConfig, spawn_s3_stub};
use std::net::IpAddr;

fn transport(stub: &S3Stub, prefix: &str) -> S3Transport {
    S3Transport::new(S3Config {
        endpoint: stub.endpoint.clone(),
        region: stub.region.clone(),
        bucket: stub.bucket.clone(),
        access_key: stub.access_key.clone(),
        secret_key: "test-secret".to_string(),
        prefix: prefix.to_string(),
        path_style: stub.addressing == S3Addressing::PathStyle,
    })
    .unwrap()
}

fn path_style_stub() -> S3Stub {
    spawn_s3_stub(S3StubConfig::new(S3Addressing::PathStyle))
}

#[derive(Clone, Debug)]
struct LoopbackResolver;

impl ResolveDns for LoopbackResolver {
    fn resolve_dns<'a>(&'a self, name: &'a str) -> DnsFuture<'a> {
        let name = name.to_string();
        DnsFuture::new(async move {
            if let Ok(ip) = name.parse::<IpAddr>() {
                return Ok(vec![ip]);
            }
            if name == "localhost" || name.ends_with(".localhost") {
                return Ok(vec![IpAddr::from([127, 0, 0, 1])]);
            }
            Err(ResolveDnsError::new(format!(
                "非回环测试名不经系统解析器: {name}"
            )))
        })
    }
}

fn loopback_transport(stub: &S3Stub, prefix: &str) -> S3Transport {
    let http_client = aws_smithy_http_client::Builder::new()
        .tls_provider(aws_smithy_http_client::tls::Provider::Rustls(
            aws_smithy_http_client::tls::rustls_provider::CryptoMode::AwsLc,
        ))
        .build_with_resolver(LoopbackResolver);
    S3Transport::with_http_client(
        S3Config {
            endpoint: stub.endpoint.clone(),
            region: stub.region.clone(),
            bucket: stub.bucket.clone(),
            access_key: stub.access_key.clone(),
            secret_key: "test-secret".to_string(),
            prefix: prefix.to_string(),
            path_style: stub.addressing == S3Addressing::PathStyle,
        },
        Some(http_client),
    )
    .unwrap()
}

#[test]
fn s3_put_get_roundtrip_missing_none_and_prefix_mapping() {
    let stub = path_style_stub();
    let s3 = transport(&stub, "team/ledger");

    let payload: Vec<u8> = (0u8..=255).cycle().take(4096).collect();
    s3.write_file(
        "book-x/streams/d1/seg-0000000001-0000000002.enc",
        payload.clone(),
    )
    .unwrap();
    assert_eq!(
        s3.read_file("book-x/streams/d1/seg-0000000001-0000000002.enc")
            .unwrap(),
        Some(payload.clone())
    );
    assert!(
        s3.read_file("book-x/streams/d1/absent.enc")
            .unwrap()
            .is_none(),
        "缺对象必须是 None 语义而非错误"
    );

    let put = stub
        .requests()
        .into_iter()
        .find(|request| request.method == "PUT")
        .expect("应观测到 PUT");
    assert_eq!(
        put.path,
        "/ledger-test/team/ledger/book-x/streams/d1/seg-0000000001-0000000002.enc"
    );
    assert!(
        put.header("authorization")
            .is_some_and(|value| value.starts_with("AWS4-HMAC-SHA256 ")),
        "每个请求都必须带 SigV4 Authorization"
    );
}

#[test]
fn s3_config_whitespace_is_normalized_before_signing() {
    let stub = path_style_stub();
    let s3 = S3Transport::new(S3Config {
        endpoint: format!("  {}  ", stub.endpoint),
        region: format!("  {}  ", stub.region),
        bucket: format!("  {}  ", stub.bucket),
        access_key: stub.access_key.clone(),
        secret_key: "test-secret".to_string(),
        prefix: "  team/ledger  ".to_string(),
        path_style: true,
    })
    .unwrap();

    let payload = b"payload".to_vec();
    s3.write_file("book-x/objects/meta.json", payload.clone())
        .unwrap();
    assert_eq!(
        s3.read_file("book-x/objects/meta.json").unwrap(),
        Some(payload)
    );
}

#[test]
fn s3_ensure_dir_is_side_effect_free_noop() {
    let unreachable = S3Transport::new(S3Config {
        endpoint: "http://127.0.0.1:9".to_string(),
        region: "us-east-1".to_string(),
        bucket: "ledger-test".to_string(),
        access_key: "test-access-key".to_string(),
        secret_key: "test-secret".to_string(),
        prefix: String::new(),
        path_style: true,
    })
    .unwrap();
    unreachable.ensure_dir("book-x/streams/d1").unwrap();

    let stub = path_style_stub();
    let s3 = transport(&stub, "");
    s3.ensure_dir("book-x/streams/d1").unwrap();
    assert!(
        stub.requests().is_empty(),
        "对象存储无目录语义，ensure_dir 不得发请求"
    );
}

#[test]
fn s3_credential_rejection_is_coded_auth_error() {
    let stub = path_style_stub();
    let wrong = S3Transport::new(S3Config {
        endpoint: stub.endpoint.clone(),
        region: stub.region.clone(),
        bucket: stub.bucket.clone(),
        access_key: "wrong-access-key".to_string(),
        secret_key: "test-secret".to_string(),
        prefix: String::new(),
        path_style: true,
    })
    .unwrap();

    let err = wrong
        .write_file("book-x/manifest.json", b"{}".to_vec())
        .unwrap_err();
    assert!(err.is_code("sync-channel.auth-failed"), "实际: {err:?}");
    let err = wrong.read_file("book-x/manifest.json").unwrap_err();
    assert!(err.is_code("sync-channel.auth-failed"), "实际: {err:?}");
    assert!(
        !stub.violations().is_empty(),
        "桩应记录凭据范围不一致的结构性违规"
    );
}

#[test]
fn s3_access_denied_is_permission_error_and_missing_bucket_is_target_error() {
    let denied =
        spawn_s3_stub(S3StubConfig::new(S3Addressing::PathStyle).deny(S3Deny::AccessDenied));
    let s3 = transport(&denied, "");
    let err = s3.read_file("book-x/manifest.json").unwrap_err();
    assert!(
        err.is_code("sync-channel.permission-denied"),
        "AccessDenied 应归「权限不足」而不是「凭据被拒」，实际: {err:?}"
    );

    let missing_bucket =
        spawn_s3_stub(S3StubConfig::new(S3Addressing::PathStyle).deny(S3Deny::NoSuchBucket));
    let s3 = transport(&missing_bucket, "");
    let err = s3.read_file("book-x/manifest.json").unwrap_err();
    assert!(
        err.is_code("sync-channel.target-missing"),
        "桶不存在的 404 不得被读路径归成「对象不存在」，实际: {err:?}"
    );
    let err = s3
        .write_file("book-x/manifest.json", b"{}".to_vec())
        .unwrap_err();
    assert!(err.is_code("sync-channel.target-missing"), "实际: {err:?}");
}

#[test]
fn s3_path_style_and_virtual_host_addressing_are_honored() {
    let path_stub = path_style_stub();
    let path_style = transport(&path_stub, "");
    path_style
        .write_file("book-x/manifest.json", b"{}".to_vec())
        .unwrap();
    let request = path_stub
        .requests()
        .into_iter()
        .find(|request| request.method == "PUT")
        .expect("path-style 应观测到 PUT");
    assert_eq!(request.path, "/ledger-test/book-x/manifest.json");
    assert!(
        request
            .host
            .as_deref()
            .is_some_and(|host| host.starts_with("127.0.0.1")),
        "path-style 不得把桶放进 Host：{:?}",
        request.host
    );

    let virtual_stub = spawn_s3_stub(S3StubConfig::new(S3Addressing::VirtualHost));
    let virtual_host = loopback_transport(&virtual_stub, "");
    virtual_host
        .write_file("book-x/manifest.json", b"{}".to_vec())
        .unwrap();
    let request = virtual_stub
        .requests()
        .into_iter()
        .find(|request| request.method == "PUT")
        .expect("virtual-host 应观测到 PUT");
    assert_eq!(request.path, "/book-x/manifest.json");
    assert!(
        request
            .host
            .as_deref()
            .is_some_and(|host| host.starts_with("ledger-test.localhost")),
        "virtual-host 形态应把桶放进 Host：{:?}",
        request.host
    );
}

#[test]
fn s3_uploads_omit_aws_checksum_extensions() {
    let stub = path_style_stub();
    let s3 = transport(&stub, "");
    s3.write_file("book-x/manifest.json", b"{}".to_vec())
        .unwrap();
    let payload = vec![0x5a; 9 * 1024 * 1024];
    s3.write_file("book-x/checkpoint.bin", payload.clone())
        .unwrap();

    for request in stub.requests() {
        for (name, _) in request.headers {
            assert!(
                !name.starts_with("x-amz-checksum-")
                    && name != "x-amz-sdk-checksum-algorithm"
                    && name != "x-amz-trailer",
                "请求不得携带 AWS 专有校验和扩展: {name}"
            );
        }
    }
}

#[test]
fn s3_large_write_uses_multipart_and_reads_back() {
    let stub = path_style_stub();
    let s3 = transport(&stub, "");
    let payload: Vec<u8> = (0..9 * 1024 * 1024u32)
        .map(|i| i.wrapping_mul(31) as u8)
        .collect();
    s3.write_file("book-x/checkpoint.bin", payload.clone())
        .unwrap();
    assert_eq!(
        s3.read_file("book-x/checkpoint.bin").unwrap(),
        Some(payload)
    );

    let requests = stub.requests();
    let creates = requests
        .iter()
        .filter(|request| request.method == "POST" && request.query.as_deref() == Some("uploads"))
        .count();
    let parts = requests
        .iter()
        .filter(|request| {
            request.method == "PUT"
                && request
                    .query
                    .as_deref()
                    .is_some_and(|query| query.contains("partNumber="))
        })
        .count();
    let completes = requests
        .iter()
        .filter(|request| {
            request.method == "POST"
                && request
                    .query
                    .as_deref()
                    .is_some_and(|query| query.contains("uploadId="))
        })
        .count();
    assert_eq!(creates, 1, "应观测到 CreateMultipartUpload");
    assert_eq!(parts, 2, "9 MiB 按 8 MiB 分片应观测到 2 个 UploadPart");
    assert_eq!(completes, 1, "应观测到 CompleteMultipartUpload");
}

#[test]
fn s3_rejects_invalid_paths() {
    let stub = path_style_stub();
    let s3 = transport(&stub, "");
    for bad in ["", "a/../b", "./x", "a//b"] {
        let err = s3.write_file(bad, b"x".to_vec()).unwrap_err();
        assert!(
            err.is_code("sync-channel.path-invalid"),
            "路径 {bad:?} 应拒绝，实际: {err:?}"
        );
    }
    assert!(stub.requests().is_empty(), "非法路径不得触网");
}

#[test]
fn s3_stub_structurally_validates_authorization_scope() {
    let stub = path_style_stub();
    let client = reqwest::blocking::Client::new();
    let url = format!("{}/{}/probe", stub.endpoint, stub.bucket);

    let missing = client.get(&url).send().unwrap();
    assert_eq!(missing.status(), reqwest::StatusCode::UNAUTHORIZED);
    assert!(
        stub.violations()
            .iter()
            .any(|violation| violation.contains("缺少 Authorization")),
        "实际违规: {:?}",
        stub.violations()
    );

    let wrong_region = client
        .get(&url)
        .header(
            reqwest::header::AUTHORIZATION,
            "AWS4-HMAC-SHA256 Credential=test-access-key/20260913/eu-west-1/s3/aws4_request, \
             SignedHeaders=host, Signature=deadbeef",
        )
        .send()
        .unwrap();
    assert_eq!(wrong_region.status(), reqwest::StatusCode::FORBIDDEN);
    let wrong_service = client
        .get(&url)
        .header(
            reqwest::header::AUTHORIZATION,
            "AWS4-HMAC-SHA256 Credential=test-access-key/20260913/us-east-1/ec2/aws4_request, \
             SignedHeaders=host, Signature=deadbeef",
        )
        .send()
        .unwrap();
    assert_eq!(wrong_service.status(), reqwest::StatusCode::FORBIDDEN);
    let violations = stub.violations();
    assert!(
        violations
            .iter()
            .any(|violation| violation.contains("region/service")),
        "实际违规: {violations:?}"
    );
}

#[tokio::test]
async fn s3_calls_from_tokio_contexts_do_not_panic() {
    let stub = path_style_stub();
    let s3 = Arc::new(transport(&stub, ""));
    s3.write_file("book-x/manifest.json", b"{}".to_vec())
        .unwrap();

    let in_blocking = Arc::clone(&s3);
    let read = tokio::task::spawn_blocking(move || {
        in_blocking
            .read_file("book-x/manifest.json")
            .expect("spawn_blocking 内调用不应 panic")
    })
    .await
    .unwrap();
    assert_eq!(read.as_deref(), Some(b"{}".as_slice()));
}

#[tokio::test]
async fn bridge_startup_failure_keeps_caller_thread_free_of_blocking_resource() {
    let failed = AsyncBridge::spawn_with(transport_runtime, |_body| {
        Err(std::io::Error::other("桥接线程不可创建（测试注入）"))
    });
    let Err(err) = failed else {
        panic!("线程创建失败必须在构造点 fail loud 回报调用方");
    };
    assert!(
        err.is_code("sync-channel.network-failed"),
        "线程创建失败沿用既有的网络层可重试错误，实际: {err:?}"
    );
    assert!(
        err.to_string().contains("测试注入"),
        "失败原因应原样回传调用方，实际: {err:?}"
    );
}

#[test]
fn bridge_runtime_build_failure_is_reported_at_construction() {
    let failed = AsyncBridge::spawn_with(
        || {
            Err(AppError::Invalid(
                "运行时初始化失败（测试注入）".to_string(),
            ))
        },
        spawn_bridge_thread,
    );
    let Err(err) = failed else {
        panic!("runtime 构建失败必须在构造点 fail loud 回报调用方");
    };
    assert!(
        err.to_string().contains("测试注入"),
        "构建失败原因应原样回传调用方，实际: {err:?}"
    );
}

#[test]
fn s3_list_prefix_empty_isolated_and_uses_v1_only() {
    let stub = path_style_stub();
    let s3 = transport(&stub, "team/ledger");

    assert_eq!(
        s3.list_prefix("book-x/manifests/").unwrap(),
        Vec::<String>::new()
    );

    s3.write_file("book-x/manifests/stream-a.json", b"{}".to_vec())
        .unwrap();
    s3.write_file("book-x/manifests/checkpoint-b.json", b"{}".to_vec())
        .unwrap();
    s3.write_file("book-x/manifests-other/stream-z.json", b"{}".to_vec())
        .unwrap();
    s3.write_file("book-y/manifests/stream-c.json", b"{}".to_vec())
        .unwrap();

    let listed = s3.list_prefix("book-x/manifests/").unwrap();
    assert_eq!(
        listed,
        vec![
            "book-x/manifests/checkpoint-b.json".to_string(),
            "book-x/manifests/stream-a.json".to_string(),
        ]
    );
    assert!(
        stub.violations().is_empty(),
        "违规: {:?}",
        stub.violations()
    );
    let list_requests: Vec<_> = stub
        .requests()
        .into_iter()
        .filter(|r| r.method == "GET" && r.query.as_deref().is_some_and(|q| q.contains("prefix=")))
        .collect();
    assert_eq!(list_requests.len(), 2);
    for req in list_requests {
        let query = req.query.as_deref().unwrap_or("");
        assert!(
            !query.contains("list-type"),
            "严禁使用 ListObjectsV2: {query}"
        );
        assert_eq!(req.path, "/ledger-test/");
    }
}

#[test]
fn s3_list_prefix_virtual_host_addressing_is_honored() {
    let virtual_stub = spawn_s3_stub(S3StubConfig::new(S3Addressing::VirtualHost));
    let s3 = loopback_transport(&virtual_stub, "");
    s3.write_file("book-x/manifests/stream-a.json", b"{}".to_vec())
        .unwrap();

    let listed = s3.list_prefix("book-x/manifests/").unwrap();
    assert_eq!(listed, vec!["book-x/manifests/stream-a.json".to_string()]);
    assert!(
        virtual_stub.violations().is_empty(),
        "违规: {:?}",
        virtual_stub.violations()
    );
    let list_req = virtual_stub
        .requests()
        .into_iter()
        .find(|r| r.method == "GET" && r.query.as_deref().is_some_and(|q| q.contains("prefix=")))
        .expect("virtual-host 应观测到 ListObjects V1 GET /");
    assert_eq!(list_req.path, "/");
    assert!(
        list_req
            .host
            .as_deref()
            .is_some_and(|host| host.starts_with("ledger-test.localhost"))
    );
    assert!(!list_req.query.unwrap_or_default().contains("list-type"));
}

#[test]
fn s3_list_prefix_paginates_with_and_without_next_marker() {
    for omit_next_marker in [false, true] {
        let mut cfg = S3StubConfig::new(S3Addressing::PathStyle).max_keys(2);
        if omit_next_marker {
            cfg = cfg.omit_next_marker();
        }
        let stub = spawn_s3_stub(cfg);
        let s3 = transport(&stub, "ns");
        let expected: Vec<String> = (1..=5)
            .map(|i| format!("book-x/manifests/stream-d{i}.json"))
            .collect();
        for key in &expected {
            s3.write_file(key, b"{}".to_vec()).unwrap();
        }

        let listed = s3.list_prefix("book-x/manifests/").unwrap();
        assert_eq!(listed, expected, "omit_next_marker={omit_next_marker}");

        let pages: Vec<_> = stub
            .requests()
            .into_iter()
            .filter(|r| {
                r.method == "GET" && r.query.as_deref().is_some_and(|q| q.contains("prefix="))
            })
            .collect();
        assert_eq!(pages.len(), 3, "5 个对象按 max_keys=2 应分 3 页");
        assert!(
            pages[1]
                .query
                .as_deref()
                .is_some_and(|q| q.contains("marker="))
        );
        assert!(
            pages
                .iter()
                .all(|r| r.query.as_deref().is_some_and(|q| !q.contains("list-type")))
        );
    }
}

#[test]
fn s3_list_prefix_maps_errors_and_rejects_invalid_prefix() {
    let denied = spawn_s3_stub(S3StubConfig::new(S3Addressing::PathStyle).deny_list());
    let s3 = transport(&denied, "");
    let err = s3.list_prefix("book-x/manifests/").unwrap_err();
    assert!(
        err.is_code("sync-channel.permission-denied"),
        "实际: {err:?}"
    );
    assert!(
        err.to_string().contains("列举"),
        "错误文案应提示列举权限: {err}"
    );

    let missing_bucket =
        spawn_s3_stub(S3StubConfig::new(S3Addressing::PathStyle).deny(S3Deny::NoSuchBucket));
    let s3 = transport(&missing_bucket, "");
    let err = s3.list_prefix("book-x/manifests/").unwrap_err();
    assert!(err.is_code("sync-channel.target-missing"), "实际: {err:?}");

    let stub = path_style_stub();
    let s3 = transport(&stub, "");
    for bad in ["", "a/../b/", "./x/", "a//b/"] {
        let err = s3.list_prefix(bad).unwrap_err();
        assert!(
            err.is_code("sync-channel.path-invalid"),
            "前缀 {bad:?}: {err:?}"
        );
    }
    assert!(stub.requests().is_empty());

    let wrong = S3Transport::new(S3Config {
        endpoint: stub.endpoint.clone(),
        region: stub.region.clone(),
        bucket: stub.bucket.clone(),
        access_key: "wrong-access-key".to_string(),
        secret_key: "test-secret".to_string(),
        prefix: String::new(),
        path_style: true,
    })
    .unwrap();
    let err = wrong.list_prefix("book-x/manifests/").unwrap_err();
    assert!(err.is_code("sync-channel.auth-failed"), "实际: {err:?}");
}

#[test]
fn android_ca_pem_loader_extracts_cert_blocks_and_skips_noise() {
    use crate::transport::s3::{extract_pem_certificate_blocks, load_pem_cert_blocks_from_dirs};
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    let cert_a = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----";
    let cert_b = "-----BEGIN CERTIFICATE-----\nBBBB\n-----END CERTIFICATE-----";
    let mixed = format!(
        "metadata header\n{cert_a}\nCertificate:\n    Data: trailing openssl dump\n{cert_b}\n-----BEGIN CERTIFICATE-----\ntruncated"
    );
    let blocks = extract_pem_certificate_blocks(mixed.as_bytes());
    assert_eq!(
        blocks,
        vec![cert_a.as_bytes().to_vec(), cert_b.as_bytes().to_vec()]
    );

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!(
        "ledger-android-ca-test-{}-{nanos}",
        std::process::id()
    ));
    let apex = root.join("apex");
    let system = root.join("system");
    let missing = root.join("missing");
    fs::create_dir_all(&apex).unwrap();
    fs::create_dir_all(&system).unwrap();
    fs::write(apex.join("01.0"), mixed.as_bytes()).unwrap();
    fs::write(system.join("02.0"), b"not a pem file").unwrap();
    fs::write(system.join("03.0"), cert_b.as_bytes()).unwrap();

    let loaded = load_pem_cert_blocks_from_dirs(&[&missing, &apex, &system]);
    assert_eq!(loaded.len(), 2);
    assert_eq!(loaded[0], cert_a.as_bytes());
    assert_eq!(loaded[1], cert_b.as_bytes());
    assert!(load_pem_cert_blocks_from_dirs(&[&missing]).is_empty());

    let _ = fs::remove_dir_all(&root);
}
