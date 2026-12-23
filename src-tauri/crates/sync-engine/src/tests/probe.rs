use tauri_app_lib::ledger_sync_engine::probe_channel;
use tauri_app_lib::ledger_sync_engine::transport::Transport;
use tauri_app_lib::ledger_sync_engine::transport::s3::{S3Config, S3Transport};
use tauri_app_lib::test_support::{S3Addressing, S3StubConfig, spawn_s3_stub};

fn probe_object_path(space: &str) -> String {
    format!("/ledger-test/book-{space}/probe/connectivity")
}

#[test]
fn probe_treats_missing_object_as_connected_and_checks_read_and_list_v1() {
    let stub = spawn_s3_stub(S3StubConfig::new(S3Addressing::PathStyle));
    let config = stub.channel_config("family");

    probe_channel(&config).expect("缺对象必须是「连通」而不是失败");

    let requests = stub.requests();
    assert_eq!(
        requests.len(),
        2,
        "探针应发对象读 + ListObjects V1 两次只读请求：{requests:?}"
    );
    assert_eq!(requests[0].method, "GET", "首个探针必须是对象读取");
    assert_eq!(
        requests[0].path,
        probe_object_path("family"),
        "探针对象应落在同步空间目录下（权限范围与真实轮次一致）"
    );
    assert_eq!(requests[1].method, "GET", "第二个探针必须是 ListObjects V1");
    assert_eq!(requests[1].path, "/ledger-test/");
    let list_query = requests[1].query.as_deref().unwrap_or("");
    assert!(
        list_query.contains("prefix=book-family") && !list_query.contains("list-type"),
        "探针必须使用 ListObjects V1 列举 manifests/ 前缀，禁用 V2：{list_query}"
    );
    assert!(
        !requests.iter().any(|r| r.method != "GET"),
        "探针只应有只读 GET，不得有写请求"
    );

    let transport = S3Transport::new(S3Config {
        endpoint: config.endpoint.clone(),
        region: config.region.clone(),
        bucket: config.bucket.clone(),
        access_key: config.access_key.clone(),
        secret_key: config.secret_key.clone(),
        prefix: config.prefix.clone(),
        path_style: config.path_style,
    })
    .expect("构库应成功");
    transport
        .write_file("book-family/probe/connectivity", b"probe")
        .expect("写入探针对象应成功");
    probe_channel(&config).expect("探针对象存在时同样连通");
}

#[test]
fn probe_fails_loud_when_list_bucket_permission_is_denied() {
    let stub = spawn_s3_stub(S3StubConfig::new(S3Addressing::PathStyle).deny_list());
    let config = stub.channel_config("family");

    let err = probe_channel(&config).expect_err("缺 ListBucket 权限必须 fail-loud");
    assert!(
        err.is_code("sync-channel.permission-denied"),
        "实际: {err:?}"
    );
    assert!(
        err.to_string().contains("列举"),
        "错误文案须提示检查读取、写入与列举权限，实际: {err}"
    );
}
