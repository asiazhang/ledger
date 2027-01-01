use std::sync::mpsc;
use std::thread;

use aws_sdk_s3::Client;
use aws_sdk_s3::config::{
    BehaviorVersion, Credentials, Region, RequestChecksumCalculation, ResponseChecksumValidation,
    SharedHttpClient,
};
use aws_sdk_s3::error::ProvideErrorMetadata;
use aws_sdk_s3::error::SdkError;
use aws_sdk_s3::operation::get_object::GetObjectError;
use aws_sdk_s3::primitives::ByteStream;
use aws_sdk_s3::types::{CompletedMultipartUpload, CompletedPart};

use ledger_infra::error::{AppError, Result};

use super::{
    Transport, auth_failed_error, http_failed_error, network_failed_error, permission_denied_error,
    target_missing_error, validate_logical_path, validate_logical_prefix,
};

const MULTIPART_THRESHOLD_BYTES: usize = 8 * 1024 * 1024;

const MULTIPART_PART_BYTES: usize = 8 * 1024 * 1024;
const PEM_CERT_BEGIN: &[u8] = b"-----BEGIN CERTIFICATE-----";
const PEM_CERT_END: &[u8] = b"-----END CERTIFICATE-----";

#[cfg(target_os = "android")]
const ANDROID_SYSTEM_CA_DIRS: &[&str] = &[
    "/apex/com.android.conscrypt/cacerts",
    "/system/etc/security/cacerts",
];

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
pub(crate) fn extract_pem_certificate_blocks(content: &[u8]) -> Vec<Vec<u8>> {
    let mut blocks = Vec::new();
    let mut offset = 0usize;
    while let Some(rel_start) = content[offset..]
        .windows(PEM_CERT_BEGIN.len())
        .position(|w| w == PEM_CERT_BEGIN)
    {
        let start = offset + rel_start;
        let Some(rel_end) = content[start..]
            .windows(PEM_CERT_END.len())
            .position(|w| w == PEM_CERT_END)
        else {
            break;
        };
        let end = start + rel_end + PEM_CERT_END.len();
        blocks.push(content[start..end].to_vec());
        offset = end;
    }
    blocks
}

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
pub(crate) fn load_pem_cert_blocks_from_dirs(dirs: &[&std::path::Path]) -> Vec<Vec<u8>> {
    let mut seen = std::collections::HashSet::new();
    let mut certs = Vec::new();
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        let mut paths: Vec<std::path::PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_file())
            .collect();
        paths.sort();
        for path in paths {
            let Ok(bytes) = std::fs::read(&path) else {
                continue;
            };
            for block in extract_pem_certificate_blocks(&bytes) {
                if seen.insert(block.clone()) {
                    certs.push(block);
                }
            }
        }
    }
    certs
}

#[cfg(target_os = "android")]
fn build_android_http_client() -> Result<SharedHttpClient> {
    use std::path::Path;

    use aws_smithy_http_client::tls::{
        Provider, TlsContext, TrustStore, rustls_provider::CryptoMode,
    };
    use rustls_pki_types::{CertificateDer, pem::PemObject};

    let dirs: Vec<&Path> = ANDROID_SYSTEM_CA_DIRS.iter().map(Path::new).collect();
    let raw_blocks = load_pem_cert_blocks_from_dirs(&dirs);
    let mut store = TrustStore::empty().with_native_roots(false);
    let mut probe_roots = rustls::RootCertStore::empty();
    let mut loaded = 0usize;
    for block in raw_blocks {
        let Ok(ders) =
            CertificateDer::pem_slice_iter(&block).collect::<std::result::Result<Vec<_>, _>>()
        else {
            continue;
        };
        if ders.is_empty() {
            continue;
        }
        let mut all_valid = true;
        for der in ders {
            if probe_roots.add(der).is_err() {
                all_valid = false;
                break;
            }
        }
        if all_valid {
            store.add_pem_certificate(block);
            loaded += 1;
        }
    }
    if loaded == 0 {
        let detail = "未在 Android 系统证书目录找到可用的 CA 根证书";
        return Err(AppError::codedp(
            "sync-channel.tls-init-failed",
            format!("同步通道 TLS 根证书初始化失败：{detail}"),
            &[detail],
        ));
    }
    let tls_context = TlsContext::builder()
        .with_trust_store(store)
        .build()
        .map_err(|e| {
            let detail = e.to_string();
            AppError::codedp(
                "sync-channel.tls-init-failed",
                format!("同步通道 TLS 根证书初始化失败：{detail}"),
                &[detail.as_str()],
            )
        })?;
    Ok(aws_smithy_http_client::Builder::new()
        .tls_provider(Provider::Rustls(CryptoMode::AwsLc))
        .tls_context(tls_context)
        .build_https())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3Config {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    pub prefix: String,
    pub path_style: bool,
}

pub struct S3Transport {
    client: Client,
    bucket: String,
    prefix: String,
    bridge: AsyncBridge,
}

impl std::fmt::Debug for S3Transport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3Transport")
            .field("bucket", &self.bucket)
            .field("prefix", &self.prefix)
            .finish_non_exhaustive()
    }
}

impl S3Transport {
    pub fn new(config: S3Config) -> Result<Self> {
        Self::with_http_client(config, None)
    }

    pub(crate) fn with_http_client(
        config: S3Config,
        http_client: Option<SharedHttpClient>,
    ) -> Result<Self> {
        let endpoint = config.endpoint.trim().trim_end_matches('/').to_string();
        if endpoint.is_empty() {
            return Err(AppError::coded(
                "sync-channel.base-url-missing",
                "同步通道地址不能为空",
            ));
        }
        let bucket = config.bucket.trim().to_string();
        if bucket.is_empty() {
            return Err(AppError::Invalid(
                "S3 桶名不能为空（同步通道配置缺陷）".to_string(),
            ));
        }
        let region = config.region.trim().to_string();
        if region.is_empty() {
            return Err(AppError::Invalid(
                "S3 区域不能为空（同步通道配置缺陷）".to_string(),
            ));
        }
        let prefix = config.prefix.trim().trim_matches('/').to_string();
        if !prefix.is_empty() {
            validate_logical_path(&prefix)?;
        }
        let mut config_builder = aws_sdk_s3::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new(region))
            .credentials_provider(Credentials::new(
                config.access_key,
                config.secret_key,
                None,
                None,
                "ledger",
            ))
            .endpoint_url(endpoint)
            .force_path_style(config.path_style)
            .request_checksum_calculation(RequestChecksumCalculation::WhenRequired)
            .response_checksum_validation(ResponseChecksumValidation::WhenRequired);
        if let Some(http_client) = http_client {
            config_builder.set_http_client(Some(http_client));
        } else {
            #[cfg(target_os = "android")]
            config_builder.set_http_client(Some(build_android_http_client()?));
        }
        let client = Client::from_conf(config_builder.build());
        let bridge = AsyncBridge::spawn()?;
        Ok(Self {
            client,
            bucket,
            prefix,
            bridge,
        })
    }

    fn object_key(&self, path: &str) -> Result<String> {
        validate_logical_path(path)?;
        if self.prefix.is_empty() {
            Ok(path.to_string())
        } else {
            Ok(format!("{}/{}", self.prefix, path))
        }
    }

    fn object_prefix(&self, prefix: &str) -> Result<String> {
        validate_logical_prefix(prefix)?;
        if self.prefix.is_empty() {
            Ok(prefix.to_string())
        } else {
            Ok(format!("{}/{}", self.prefix, prefix))
        }
    }
}

impl Transport for S3Transport {
    fn ensure_dir(&self, path: &str) -> Result<()> {
        validate_logical_path(path)
    }

    fn read_file(&self, path: &str) -> Result<Option<Vec<u8>>> {
        let key = self.object_key(path)?;
        let client = self.client.clone();
        let bucket = self.bucket.clone();
        self.bridge.call(move |rt| {
            rt.block_on(async move {
                match client.get_object().bucket(bucket).key(key).send().await {
                    Ok(output) => {
                        let bytes = output
                            .body
                            .collect()
                            .await
                            .map_err(|e| network_failed_error(&e.to_string()))?
                            .into_bytes();
                        let vec = match bytes.try_into_mut() {
                            Ok(mutable) => Vec::from(mutable),
                            Err(shared) => shared.to_vec(),
                        };
                        Ok(Some(vec))
                    }
                    Err(err) if get_object_missing(&err) => Ok(None),
                    Err(err) => Err(sdk_error(&err)),
                }
            })
        })?
    }

    fn write_file(&self, path: &str, bytes: Vec<u8>) -> Result<()> {
        let key = self.object_key(path)?;
        let client = self.client.clone();
        let bucket = self.bucket.clone();
        self.bridge.call(move |rt| {
            rt.block_on(async move {
                if bytes.len() >= MULTIPART_THRESHOLD_BYTES {
                    write_multipart(&client, &bucket, &key, bytes).await
                } else {
                    client
                        .put_object()
                        .bucket(bucket)
                        .key(key)
                        .body(ByteStream::from(bytes))
                        .send()
                        .await
                        .map(|_| ())
                        .map_err(|e| sdk_error(&e))
                }
            })
        })?
    }

    fn list_prefix(&self, prefix: &str) -> Result<Vec<String>> {
        let s3_prefix = self.object_prefix(prefix)?;
        let strip_prefix = if self.prefix.is_empty() {
            String::new()
        } else {
            format!("{}/", self.prefix)
        };
        let client = self.client.clone();
        let bucket = self.bucket.clone();
        self.bridge.call(move |rt| {
            rt.block_on(async move {
                let mut marker: Option<String> = None;
                let mut keys = Vec::new();
                loop {
                    let mut req = client.list_objects().bucket(&bucket).prefix(&s3_prefix);
                    if let Some(ref current_marker) = marker {
                        req = req.marker(current_marker);
                    }
                    let output = req.send().await.map_err(|e| sdk_error(&e))?;
                    let contents = output.contents();
                    for obj in contents {
                        let Some(key) = obj.key() else {
                            continue;
                        };
                        if key.ends_with('/') {
                            continue;
                        }
                        if let Some(logical) = key.strip_prefix(&strip_prefix) {
                            keys.push(logical.to_string());
                        }
                    }
                    if output.is_truncated() == Some(true) {
                        let next = output
                            .next_marker()
                            .filter(|m| !m.is_empty())
                            .or_else(|| {
                                contents
                                    .last()
                                    .and_then(|o| o.key())
                                    .filter(|k| !k.is_empty())
                            })
                            .map(str::to_string);
                        match next {
                            Some(next_marker)
                                if marker.as_deref() != Some(next_marker.as_str()) =>
                            {
                                marker = Some(next_marker);
                            }
                            _ => {
                                return Err(AppError::Invalid(
                                    "S3 ListObjects 分页响应缺少有效 marker 或未前进".to_string(),
                                ));
                            }
                        }
                    } else {
                        break;
                    }
                }
                keys.sort();
                keys.dedup();
                Ok(keys)
            })
        })?
    }
}

async fn write_multipart(client: &Client, bucket: &str, key: &str, payload: Vec<u8>) -> Result<()> {
    let created = client
        .create_multipart_upload()
        .bucket(bucket)
        .key(key)
        .send()
        .await
        .map_err(|e| sdk_error(&e))?;
    let upload_id = created
        .upload_id()
        .ok_or_else(|| AppError::Invalid("S3 分片上传响应缺少 UploadId".to_string()))?
        .to_string();

    let result =
        upload_parts_and_complete(client, bucket, key, &upload_id, bytes::Bytes::from(payload))
            .await;
    if result.is_err() {
        let _ = client
            .abort_multipart_upload()
            .bucket(bucket)
            .key(key)
            .upload_id(&upload_id)
            .send()
            .await;
    }
    result
}

async fn upload_parts_and_complete(
    client: &Client,
    bucket: &str,
    key: &str,
    upload_id: &str,
    payload: bytes::Bytes,
) -> Result<()> {
    let mut parts = Vec::new();
    let mut index = 0usize;
    let mut start = 0usize;
    while start < payload.len() {
        let end = (start + MULTIPART_PART_BYTES).min(payload.len());
        let chunk = payload.slice(start..end);
        let part_number = i32::try_from(index + 1)
            .map_err(|_| AppError::Invalid("S3 分片序号超出范围".to_string()))?;
        let output = client
            .upload_part()
            .bucket(bucket)
            .key(key)
            .upload_id(upload_id)
            .part_number(part_number)
            .content_length(chunk.len() as i64)
            .body(ByteStream::from(chunk))
            .send()
            .await
            .map_err(|e| sdk_error(&e))?;
        let e_tag = output
            .e_tag()
            .ok_or_else(|| AppError::Invalid("S3 分片上传响应缺少 ETag".to_string()))?
            .to_string();
        parts.push(
            CompletedPart::builder()
                .part_number(part_number)
                .e_tag(e_tag)
                .build(),
        );
        index += 1;
        start = end;
    }

    client
        .complete_multipart_upload()
        .bucket(bucket)
        .key(key)
        .upload_id(upload_id)
        .multipart_upload(
            CompletedMultipartUpload::builder()
                .set_parts(Some(parts))
                .build(),
        )
        .send()
        .await
        .map(|_| ())
        .map_err(|e| sdk_error(&e))
}

fn get_object_missing(err: &SdkError<GetObjectError>) -> bool {
    if service_code(err) == Some("NoSuchBucket") {
        return false;
    }
    err.raw_response()
        .map(|raw| raw.status().as_u16() == 404)
        .unwrap_or(false)
        || matches!(err.as_service_error(), Some(GetObjectError::NoSuchKey(_)))
}

const CREDENTIAL_ERROR_CODES: &[&str] = &[
    "InvalidAccessKeyId",
    "SignatureDoesNotMatch",
    "ExpiredToken",
    "InvalidToken",
    "TokenRefreshRequired",
];

fn service_code<E: ProvideErrorMetadata>(err: &SdkError<E>) -> Option<&str> {
    err.as_service_error().and_then(|error| error.code())
}

fn sdk_error<E: ProvideErrorMetadata>(err: &SdkError<E>) -> AppError {
    if let Some(raw) = err.raw_response() {
        return classify_http_failure(raw.status().as_u16(), service_code(err));
    }
    match err {
        SdkError::ConstructionFailure(_) => AppError::Invalid(format!("S3 请求构造失败: {err}")),
        _ => network_failed_error(&err.to_string()),
    }
}

fn classify_http_failure(status: u16, code: Option<&str>) -> AppError {
    if let Some(code) = code {
        match code {
            "NoSuchBucket" => return target_missing_error(),
            "AccessDenied" => return permission_denied_error(),
            _ if CREDENTIAL_ERROR_CODES.contains(&code) => return auth_failed_error(),
            _ => {}
        }
    }
    match status {
        401 => auth_failed_error(),
        403 => permission_denied_error(),
        _ => http_failed_error(status, "S3 请求失败"),
    }
}

type BridgeJob = Box<dyn FnOnce(&tokio::runtime::Runtime) + Send + 'static>;

type ThreadSpawner = fn(Box<dyn FnOnce() + Send>) -> std::io::Result<thread::JoinHandle<()>>;

type BridgeStartup = std::result::Result<(), AppError>;

pub(crate) fn transport_runtime() -> Result<tokio::runtime::Runtime> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| AppError::Invalid(format!("S3 传输运行时初始化失败: {e}")))
}

pub(crate) fn spawn_bridge_thread(
    body: Box<dyn FnOnce() + Send>,
) -> std::io::Result<thread::JoinHandle<()>> {
    thread::Builder::new()
        .name("ledger-s3-transport".to_string())
        .spawn(body)
}

pub(crate) struct AsyncBridge {
    tx: Option<mpsc::Sender<BridgeJob>>,
    join: Option<thread::JoinHandle<()>>,
}

impl AsyncBridge {
    fn spawn() -> Result<Self> {
        Self::spawn_with(transport_runtime, spawn_bridge_thread)
    }

    pub(crate) fn spawn_with(
        build: impl FnOnce() -> Result<tokio::runtime::Runtime> + Send + 'static,
        spawn: ThreadSpawner,
    ) -> Result<Self> {
        let (tx, rx) = mpsc::channel::<BridgeJob>();
        let (ready_tx, ready_rx) = mpsc::channel::<BridgeStartup>();
        let join = spawn(Box::new(move || {
            let runtime = match build() {
                Ok(runtime) => runtime,
                Err(error) => {
                    let _ = ready_tx.send(Err(error));
                    return;
                }
            };
            if ready_tx.send(Ok(())).is_err() {
                return;
            }
            while let Ok(job) = rx.recv() {
                job(&runtime);
            }
        }))
        .map_err(|e| network_failed_error(&e.to_string()))?;
        match ready_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                tx: Some(tx),
                join: Some(join),
            }),
            Ok(Err(error)) => {
                let _ = join.join();
                Err(error)
            }
            Err(_) => {
                let _ = join.join();
                Err(AppError::Invalid("S3 传输桥接线程启动失败".to_string()))
            }
        }
    }

    fn call<T, F>(&self, task: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&tokio::runtime::Runtime) -> T + Send + 'static,
    {
        let (result_tx, result_rx) = mpsc::channel();
        self.tx
            .as_ref()
            .ok_or_else(|| AppError::Invalid("S3 传输桥接已关闭".to_string()))?
            .send(Box::new(move |runtime| {
                let _ = result_tx.send(task(runtime));
            }))
            .map_err(|_| AppError::Invalid("S3 传输桥接线程不可用".to_string()))?;
        result_rx
            .recv()
            .map_err(|_| AppError::Invalid("S3 传输桥接线程未返回结果".to_string()))
    }
}

impl Drop for AsyncBridge {
    fn drop(&mut self) {
        self.tx.take();
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}
