use std::process::Command;

pub(crate) fn configure_process_group(cmd: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(not(unix))]
    {
        let _ = cmd;
    }
}

pub(crate) fn send_sigterm_group_if_unix(pid: u32) {
    send_group_signal_if_unix("-TERM", pid);
}

pub(crate) fn send_sigkill_group_if_unix(pid: u32) {
    send_group_signal_if_unix("-KILL", pid);
}

fn send_group_signal_if_unix(signal: &str, pid: u32) {
    #[cfg(unix)]
    {
        use std::process::Stdio;
        let pgid = format!("-{pid}");
        let _ = Command::new("kill")
            .args([signal, "--", &pgid])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(unix))]
    {
        let _ = (signal, pid);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn signals_entire_process_group_on_unix() {
        use std::io::{BufRead, BufReader};
        use std::process::Stdio;

        let mut cmd = Command::new("sh");
        cmd.args([
            "-c",
            "sleep 60 & echo $!; trap 'exit 0' TERM; while true; do sleep 1; done",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
        configure_process_group(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let leader_pid = child.id();
        let stdout = child.stdout.take().unwrap();
        let mut line = String::new();
        BufReader::new(stdout).read_line(&mut line).unwrap();
        let grandchild_pid: u32 = line.trim().parse().unwrap();

        send_sigkill_group_if_unix(leader_pid);
        let _ = child.wait();

        let mut dead = false;
        for _ in 0..50 {
            let status = Command::new("kill")
                .args(["-0", &grandchild_pid.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .unwrap();
            if !status.success() {
                dead = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if !dead {
            let _ = Command::new("kill")
                .args(["-KILL", &grandchild_pid.to_string()])
                .status();
        }
        assert!(
            dead,
            "grandchild process {grandchild_pid} should be killed with process group"
        );
    }
}
