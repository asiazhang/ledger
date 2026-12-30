use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use ledger_infra::error::{AppError, Result};

use crate::agent::env::ENV_LEDGER_API_TOKEN;
use crate::agent::types::{AgentEvent, AgentEventSink, LaunchSessionRequest, SendTurnRequest};

pub(crate) const MAX_STDERR_BYTES: usize = 4096;

pub(crate) struct RedactingSink {
    inner: Arc<dyn AgentEventSink>,
    secrets: Vec<String>,
}

impl RedactingSink {
    pub(crate) fn new(inner: Arc<dyn AgentEventSink>, secrets: Vec<String>) -> Arc<Self> {
        Arc::new(Self { inner, secrets })
    }

    pub(crate) fn emit(&self, event: AgentEvent) {
        let refs: Vec<&str> = self.secrets.iter().map(String::as_str).collect();
        self.inner.emit(event.redacted(&refs));
    }

    pub(crate) fn redact_str(&self, text: &str) -> String {
        let refs: Vec<&str> = self.secrets.iter().map(String::as_str).collect();
        crate::redact::redact_text(text, &refs)
    }
}

pub(crate) fn extract_session_secrets(env: &[(String, String)]) -> Vec<String> {
    env.iter()
        .filter(|(k, v)| k == ENV_LEDGER_API_TOKEN && !v.is_empty())
        .map(|(_, v)| v.clone())
        .collect()
}

pub(crate) fn ensure_no_secret_in_text(
    text: &str,
    secrets: &[String],
    context: &str,
) -> Result<()> {
    for secret in secrets {
        if !secret.is_empty() && text.contains(secret) {
            return Err(AppError::codedp(
                "agent.secret-in-args",
                format!("检测到敏感令牌明文出现在{context}中，已拒绝启动"),
                &[context],
            ));
        }
    }
    Ok(())
}

pub(crate) fn build_turn_prompt(req: &SendTurnRequest) -> String {
    if req.attachments.is_empty() {
        return req.message.clone();
    }
    let mut out = req.message.clone();
    out.push_str("\n\n可用只读附件：\n");
    for att in &req.attachments {
        out.push_str(&format!(
            "- {} ({:?}, {} bytes): {}\n",
            att.file_name,
            att.kind,
            att.byte_len,
            att.path.display()
        ));
    }
    out
}

pub(crate) enum WriterCmd {
    Line(String),
    Close,
}

pub(crate) struct StdioProcess {
    child: Mutex<Option<Child>>,
    pid: u32,
    writer_tx: mpsc::Sender<WriterCmd>,
    alive: Arc<AtomicBool>,
    shutting_down: Arc<AtomicBool>,
    stderr_tail: Arc<Mutex<VecDeque<u8>>>,
    reader_done: Arc<(Mutex<bool>, Condvar)>,
    writer_handle: Mutex<Option<JoinHandle<()>>>,
}

impl StdioProcess {
    pub(crate) fn spawn<F>(
        req: &LaunchSessionRequest,
        args: &[String],
        on_line: F,
        on_eof: impl FnOnce(Option<std::process::ExitStatus>, bool, String) + Send + 'static,
    ) -> Result<Arc<Self>>
    where
        F: FnMut(&str) + Send + 'static,
    {
        let mut cmd = Command::new(&req.executable_path);
        cmd.args(args)
            .current_dir(&req.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (key, value) in &req.env {
            cmd.env(key, value);
        }
        crate::agent::process_group::configure_process_group(&mut cmd);

        let mut child = cmd.spawn().map_err(|err| {
            let binary = req.executable_path.display().to_string();
            if err.kind() == std::io::ErrorKind::NotFound {
                AppError::codedp(
                    "agent.binary-missing",
                    format!("未找到 Agent 可执行文件: {binary}"),
                    &[binary.as_str()],
                )
            } else {
                AppError::codedp(
                    "agent.spawn-failed",
                    format!("启动 Agent 进程失败 ({binary}): {err}"),
                    &[binary.as_str()],
                )
            }
        })?;

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::coded("agent.spawn-failed", "无法获取子进程 stdin 管道"))?;
        let pid = child.id();
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::coded("agent.spawn-failed", "无法获取子进程 stdout 管道"))?;
        let stderr = child.stderr.take();

        let (writer_tx, writer_rx) = mpsc::channel::<WriterCmd>();
        let writer_handle = std::thread::Builder::new()
            .name(format!("agent-{}-writer", req.provider.as_str()))
            .spawn(move || {
                while let Ok(cmd) = writer_rx.recv() {
                    match cmd {
                        WriterCmd::Line(line) => {
                            if stdin.write_all(line.as_bytes()).is_err() {
                                break;
                            }
                            if stdin.write_all(b"\n").is_err() {
                                break;
                            }
                            if stdin.flush().is_err() {
                                break;
                            }
                        }
                        WriterCmd::Close => {
                            let _ = stdin.flush();
                            break;
                        }
                    }
                }
                drop(stdin);
            })
            .map_err(|err| {
                let _ = child.kill();
                let _ = child.wait();
                AppError::coded("agent.spawn-failed", format!("创建写入线程失败: {err}"))
            })?;

        let stderr_tail = Arc::new(Mutex::new(VecDeque::new()));
        let _stderr_handle = stderr.and_then(|err_pipe| {
            let tail = Arc::clone(&stderr_tail);
            std::thread::Builder::new()
                .name(format!("agent-{}-stderr", req.provider.as_str()))
                .spawn(move || {
                    let mut reader = BufReader::new(err_pipe);
                    let mut line = Vec::new();
                    loop {
                        line.clear();
                        match reader.read_until(b'\n', &mut line) {
                            Ok(0) | Err(_) => break,
                            Ok(_) => {
                                let mut guard = tail.lock().unwrap_or_else(|e| e.into_inner());
                                for b in &line {
                                    if guard.len() >= MAX_STDERR_BYTES {
                                        guard.pop_front();
                                    }
                                    guard.push_back(*b);
                                }
                            }
                        }
                    }
                })
                .ok()
        });

        let alive = Arc::new(AtomicBool::new(true));
        let shutting_down = Arc::new(AtomicBool::new(false));
        let reader_done = Arc::new((Mutex::new(false), Condvar::new()));
        let process = Arc::new(Self {
            child: Mutex::new(Some(child)),
            pid,
            writer_tx,
            alive: Arc::clone(&alive),
            shutting_down: Arc::clone(&shutting_down),
            stderr_tail: Arc::clone(&stderr_tail),
            reader_done: Arc::clone(&reader_done),
            writer_handle: Mutex::new(Some(writer_handle)),
        });

        let proc_weak = Arc::downgrade(&process);
        let done_signal = Arc::clone(&reader_done);
        std::thread::Builder::new()
            .name(format!("agent-{}-reader", req.provider.as_str()))
            .spawn(move || {
                let mut on_line = on_line;
                let mut reader = BufReader::new(stdout);
                let mut buf = String::new();
                loop {
                    buf.clear();
                    match reader.read_line(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {
                            let trimmed = buf.trim_end_matches(&['\r', '\n'][..]);
                            if !trimmed.is_empty() {
                                on_line(trimmed);
                            }
                        }
                    }
                }
                let (status, was_shutting_down, stderr_text) = match proc_weak.upgrade() {
                    Some(proc_ref) => {
                        let was_sd = proc_ref.shutting_down.load(Ordering::SeqCst);
                        let status = proc_ref.wait_brief_after_eof(Duration::from_millis(500));
                        proc_ref.alive.store(false, Ordering::SeqCst);
                        let err_text = proc_ref.read_stderr_tail();
                        (status, was_sd, err_text)
                    }
                    None => (None, true, String::new()),
                };
                on_eof(status, was_shutting_down, stderr_text);
                let (lock, cvar) = &*done_signal;
                let mut done = lock.lock().unwrap_or_else(|e| e.into_inner());
                *done = true;
                cvar.notify_all();
            })
            .map_err(|err| {
                process.force_kill_sync();
                AppError::coded("agent.spawn-failed", format!("创建读取线程失败: {err}"))
            })?;

        Ok(process)
    }

    pub(crate) fn send_json(&self, value: &serde_json::Value) -> Result<()> {
        if !self.is_alive() {
            return Err(AppError::coded(
                "agent.process-exited",
                "Agent 子进程已退出",
            ));
        }
        let line = serde_json::to_string(value).map_err(|err| {
            AppError::coded("agent.encode-failed", format!("序列化消息失败: {err}"))
        })?;
        self.writer_tx
            .send(WriterCmd::Line(line))
            .map_err(|_| AppError::coded("agent.process-exited", "Agent 写入通道已关闭"))
    }

    pub(crate) fn is_alive(&self) -> bool {
        if !self.alive.load(Ordering::SeqCst) {
            return false;
        }
        let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
        match guard.as_mut() {
            Some(child) => match child.try_wait() {
                Ok(Some(_)) => {
                    self.alive.store(false, Ordering::SeqCst);
                    false
                }
                Ok(None) => true,
                Err(_) => false,
            },
            None => false,
        }
    }

    pub(crate) async fn shutdown(&self, grace_timeout: Duration) -> Result<()> {
        self.shutting_down.store(true, Ordering::SeqCst);
        let _ = self.writer_tx.send(WriterCmd::Close);
        {
            let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(child) = guard.as_mut() {
                if child.try_wait().ok().flatten().is_none() {
                    crate::agent::process_group::send_sigterm_group_if_unix(self.pid);
                } else {
                    let _ = guard.take();
                    self.alive.store(false, Ordering::SeqCst);
                }
            }
        }

        let deadline = Instant::now() + grace_timeout;
        let poll = Duration::from_millis(15);
        while self.is_alive() && Instant::now() < deadline {
            tokio::time::sleep(poll).await;
        }

        if self.is_alive() {
            self.force_kill_sync();
        } else {
            self.reap_if_exited();
        }

        self.alive.store(false, Ordering::SeqCst);
        let writer_handle = self
            .writer_handle
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(h) = writer_handle {
            let _ = tokio::task::spawn_blocking(move || {
                let _ = h.join();
            })
            .await;
        }
        let done_signal = Arc::clone(&self.reader_done);
        let _ = tokio::task::spawn_blocking(move || {
            let (lock, cvar) = &*done_signal;
            let guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            if !*guard {
                let _ = cvar.wait_timeout(guard, Duration::from_millis(250));
            }
        })
        .await;
        Ok(())
    }

    pub(crate) fn force_kill_sync(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        let _ = self.writer_tx.send(WriterCmd::Close);
        let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut child) = guard.take()
            && child.try_wait().ok().flatten().is_none()
        {
            crate::agent::process_group::send_sigkill_group_if_unix(self.pid);
            let _ = child.kill();
            let _ = child.wait();
        }
        self.alive.store(false, Ordering::SeqCst);
    }

    fn reap_if_exited(&self) {
        let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(child) = guard.as_mut()
            && let Ok(Some(_)) = child.try_wait()
        {
            let _ = guard.take();
        }
    }

    fn wait_brief_after_eof(&self, timeout: Duration) -> Option<std::process::ExitStatus> {
        let deadline = Instant::now() + timeout;
        loop {
            let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
            let child = guard.as_mut()?;
            match child.try_wait() {
                Ok(Some(status)) => {
                    let _ = guard.take();
                    return Some(status);
                }
                Ok(None) => {
                    if Instant::now() >= deadline {
                        return None;
                    }
                    drop(guard);
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(_) => return None,
            }
        }
    }

    fn read_stderr_tail(&self) -> String {
        let guard = self.stderr_tail.lock().unwrap_or_else(|e| e.into_inner());
        let bytes: Vec<u8> = guard.iter().copied().collect();
        String::from_utf8_lossy(&bytes).trim().to_string()
    }
}

impl Drop for StdioProcess {
    fn drop(&mut self) {
        if self.alive.load(Ordering::SeqCst) {
            self.force_kill_sync();
        }
    }
}
