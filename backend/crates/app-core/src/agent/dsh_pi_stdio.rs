use std::collections::HashMap;
use std::io::{BufRead, Read};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use ledger_infra::error::{AppError, Result};
use serde_json::Value;
use tokio::sync::{mpsc, oneshot};

use crate::agent::env::ENV_LEDGER_API_TOKEN;
use crate::agent::types::{AgentAttachment, AgentEvent, AgentEventSink};

const STDERR_TAIL_LIMIT: usize = 4096;

pub(crate) fn extract_secrets(env: &[(String, String)]) -> Vec<String> {
    env.iter()
        .filter(|(k, v)| k == ENV_LEDGER_API_TOKEN && !v.is_empty())
        .map(|(_, v)| v.clone())
        .collect()
}

pub(crate) fn ensure_no_secret_in_prompt(prompt: &str, secrets: &[String]) -> Result<()> {
    if secrets
        .iter()
        .any(|secret| !secret.is_empty() && prompt.contains(secret))
    {
        return Err(AppError::coded(
            "agent.secret-in-prompt",
            "系统提示词或命令行参数禁止包含令牌明文",
        ));
    }
    Ok(())
}

pub(crate) fn format_message_with_attachments(
    message: &str,
    attachments: &[AgentAttachment],
) -> String {
    if attachments.is_empty() {
        return message.to_string();
    }
    let mut out = String::from(message);
    if !out.is_empty() && !out.ends_with('\n') {
        out.push('\n');
    }
    out.push_str("\n只读附件（请勿修改原文件）：");
    for att in attachments {
        out.push_str(&format!(
            "\n- {} ({:?}, {} bytes): {}",
            att.file_name,
            att.kind,
            att.byte_len,
            att.path.display()
        ));
    }
    out
}

pub(crate) fn emit_redacted(sink: &Arc<dyn AgentEventSink>, event: AgentEvent, secrets: &[String]) {
    let refs: Vec<&str> = secrets.iter().map(String::as_str).collect();
    sink.emit(event.redacted(&refs));
}

pub(crate) fn read_lf_line<R: BufRead>(
    reader: &mut R,
    buf: &mut Vec<u8>,
) -> std::io::Result<usize> {
    buf.clear();
    let read = reader.read_until(b'\n', buf)?;
    if read == 0 {
        return Ok(0);
    }
    if buf.last() == Some(&b'\n') {
        buf.pop();
    }
    if buf.last() == Some(&b'\r') {
        buf.pop();
    }
    Ok(read)
}

pub(crate) struct PendingResponses {
    map: Mutex<HashMap<String, oneshot::Sender<Result<Value>>>>,
}

impl PendingResponses {
    pub(crate) fn new() -> Self {
        Self {
            map: Mutex::new(HashMap::new()),
        }
    }

    pub(crate) fn register(&self, id: String) -> oneshot::Receiver<Result<Value>> {
        let (tx, rx) = oneshot::channel();
        let mut guard = self.map.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(id, tx);
        rx
    }

    pub(crate) fn resolve(&self, id: &str, value: Value) -> bool {
        let tx = {
            let mut guard = self.map.lock().unwrap_or_else(|e| e.into_inner());
            guard.remove(id)
        };
        if let Some(sender) = tx {
            let _ = sender.send(Ok(value));
            true
        } else {
            false
        }
    }

    pub(crate) fn remove(&self, id: &str) {
        let mut guard = self.map.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(id);
    }

    pub(crate) fn fail_all(&self, message: &str) {
        let drained: Vec<oneshot::Sender<Result<Value>>> = {
            let mut guard = self.map.lock().unwrap_or_else(|e| e.into_inner());
            guard.drain().map(|(_, tx)| tx).collect()
        };
        for tx in drained {
            let _ = tx.send(Err(AppError::coded("agent.process-exited", message)));
        }
    }
}

pub(crate) struct ExitInfo {
    pub(crate) code: Option<i32>,
    pub(crate) stderr_tail: String,
    pub(crate) shutdown_requested: bool,
}

pub(crate) struct StdioProcess {
    child: Arc<Mutex<Child>>,
    stdin_tx: Mutex<Option<mpsc::UnboundedSender<Vec<u8>>>>,
    alive: Arc<AtomicBool>,
    shutdown_requested: Arc<AtomicBool>,
    pid: u32,
}

impl StdioProcess {
    pub(crate) fn spawn<FLine, FEof>(
        mut command: Command,
        on_line: FLine,
        on_eof: FEof,
    ) -> Result<Self>
    where
        FLine: FnMut(&[u8]) + Send + 'static,
        FEof: FnOnce(ExitInfo) + Send + 'static,
    {
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        crate::agent::process_group::configure_process_group(&mut command);

        let mut child = command.spawn().map_err(|err| {
            if err.kind() == std::io::ErrorKind::NotFound {
                let msg = err.to_string();
                AppError::codedp(
                    "agent.binary-missing",
                    format!("找不到可执行文件: {msg}"),
                    &[msg.as_str()],
                )
            } else {
                let msg = err.to_string();
                AppError::codedp(
                    "agent.spawn-failed",
                    format!("启动 Agent 子进程失败: {msg}"),
                    &[msg.as_str()],
                )
            }
        })?;

        let pid = child.id();
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::coded("agent.spawn-failed", "无法获取子进程 stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::coded("agent.spawn-failed", "无法获取子进程 stdout"))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| AppError::coded("agent.spawn-failed", "无法获取子进程 stderr"))?;

        let child = Arc::new(Mutex::new(child));
        let alive = Arc::new(AtomicBool::new(true));
        let shutdown_requested = Arc::new(AtomicBool::new(false));
        let stderr_tail = Arc::new(Mutex::new(String::new()));

        let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<Vec<u8>>();
        thread::spawn(move || {
            use std::io::Write;
            let mut stdin = stdin;
            while let Some(mut line) = stdin_rx.blocking_recv() {
                line.push(b'\n');
                if stdin.write_all(&line).is_err() || stdin.flush().is_err() {
                    break;
                }
            }
        });

        let stderr_tail_reader = Arc::clone(&stderr_tail);
        let stderr_thread = thread::spawn(move || {
            let mut reader = stderr;
            let mut chunk = [0u8; 1024];
            loop {
                match reader.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&chunk[..n]);
                        let mut guard =
                            stderr_tail_reader.lock().unwrap_or_else(|e| e.into_inner());
                        guard.push_str(&text);
                        if guard.len() > STDERR_TAIL_LIMIT {
                            let mut cut = guard.len() - STDERR_TAIL_LIMIT;
                            while cut < guard.len() && !guard.is_char_boundary(cut) {
                                cut += 1;
                            }
                            guard.drain(..cut);
                        }
                    }
                }
            }
        });

        let child_for_stdout = Arc::clone(&child);
        let alive_for_stdout = Arc::clone(&alive);
        let shutdown_for_stdout = Arc::clone(&shutdown_requested);
        let stderr_tail_eof = Arc::clone(&stderr_tail);
        thread::spawn(move || {
            let mut reader = std::io::BufReader::new(stdout);
            let mut buf = Vec::with_capacity(1024);
            let mut on_line = on_line;
            while let Ok(read) = read_lf_line(&mut reader, &mut buf) {
                if read == 0 {
                    break;
                }
                if !buf.is_empty() {
                    on_line(&buf);
                }
            }
            let shutdown_flag = shutdown_for_stdout.load(Ordering::SeqCst);
            let mut code = None;
            if !shutdown_flag {
                for _ in 0..20 {
                    let exited = {
                        let mut guard = child_for_stdout.lock().unwrap_or_else(|e| e.into_inner());
                        guard.try_wait().ok().flatten()
                    };
                    if let Some(status) = exited {
                        code = status.code();
                        alive_for_stdout.store(false, Ordering::SeqCst);
                        break;
                    }
                    thread::sleep(Duration::from_millis(10));
                }
            }
            let _ = stderr_thread.join();
            let tail = stderr_tail_eof
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone();
            on_eof(ExitInfo {
                code,
                stderr_tail: tail,
                shutdown_requested: shutdown_for_stdout.load(Ordering::SeqCst),
            });
        });

        Ok(Self {
            child,
            stdin_tx: Mutex::new(Some(stdin_tx)),
            alive,
            shutdown_requested,
            pid,
        })
    }

    pub(crate) fn send_json(&self, value: &Value) -> Result<()> {
        let bytes = serde_json::to_vec(value).map_err(|err| {
            let msg = err.to_string();
            AppError::codedp(
                "agent.serialize-failed",
                format!("序列化 Agent 消息失败: {msg}"),
                &[msg.as_str()],
            )
        })?;
        let guard = self.stdin_tx.lock().unwrap_or_else(|e| e.into_inner());
        let Some(tx) = guard.as_ref() else {
            return Err(AppError::coded(
                "agent.process-closed",
                "Agent 进程 stdin 已关闭",
            ));
        };
        tx.send(bytes)
            .map_err(|_| AppError::coded("agent.process-closed", "Agent 进程已断开"))
    }

    pub(crate) fn close_stdin(&self) {
        let mut guard = self.stdin_tx.lock().unwrap_or_else(|e| e.into_inner());
        guard.take();
    }

    pub(crate) fn is_alive(&self) -> bool {
        if !self.alive.load(Ordering::SeqCst) {
            return false;
        }
        let exited = {
            let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
            guard.try_wait().ok().flatten()
        };
        if exited.is_some() {
            self.alive.store(false, Ordering::SeqCst);
            return false;
        }
        true
    }

    pub(crate) async fn shutdown(&self, grace_timeout: Duration) -> Result<()> {
        self.shutdown_requested.store(true, Ordering::SeqCst);
        self.close_stdin();

        {
            let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
            if guard.try_wait().ok().flatten().is_none() {
                crate::agent::process_group::send_sigterm_group_if_unix(self.pid);
            } else {
                self.alive.store(false, Ordering::SeqCst);
            }
        }

        let deadline = tokio::time::Instant::now() + grace_timeout;
        while tokio::time::Instant::now() < deadline {
            if !self.is_alive() {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }

        let child = Arc::clone(&self.child);
        let alive = Arc::clone(&self.alive);
        let pid = self.pid;
        tokio::task::spawn_blocking(move || {
            let mut guard = child.lock().unwrap_or_else(|e| e.into_inner());
            if guard.try_wait().ok().flatten().is_none() {
                crate::agent::process_group::send_sigkill_group_if_unix(pid);
                let _ = guard.kill();
                let _ = guard.wait();
            }
            alive.store(false, Ordering::SeqCst);
        })
        .await
        .map_err(|err| {
            let msg = err.to_string();
            AppError::codedp(
                "agent.shutdown-failed",
                format!("等待 Agent 进程退出失败: {msg}"),
                &[msg.as_str()],
            )
        })?;
        Ok(())
    }
}

impl Drop for StdioProcess {
    fn drop(&mut self) {
        self.shutdown_requested.store(true, Ordering::SeqCst);
        self.close_stdin();
        let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
        if guard.try_wait().ok().flatten().is_none() {
            crate::agent::process_group::send_sigkill_group_if_unix(self.pid);
            let _ = guard.kill();
            let _ = guard.wait();
        }
        self.alive.store(false, Ordering::SeqCst);
    }
}

#[cfg(test)]
pub(crate) fn write_fake_script(
    dir: &std::path::Path,
    name: &str,
    body: &str,
) -> std::path::PathBuf {
    use std::io::Write;
    let path = dir.join(name);
    let content = format!("#!/usr/bin/env python3\n{body}");
    let mut file = std::fs::File::create(&path).unwrap();
    file.write_all(content.as_bytes()).unwrap();
    file.sync_all().unwrap();
    drop(file);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(&path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&path, perms).unwrap();
    }
    path
}
