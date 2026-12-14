use std::io::Read;
use std::process::Command;

// Drain both pipes concurrently so verbose engines cannot deadlock the parent.
pub(crate) trait BoundedCommand {
    fn bounded_output(&mut self) -> std::io::Result<std::process::Output> {
        self.bounded_output_timeout(std::time::Duration::from_secs(180))
    }
    fn bounded_output_timeout(&mut self, timeout: std::time::Duration) -> std::io::Result<std::process::Output>;
}

impl BoundedCommand for Command {
    fn bounded_output_timeout(&mut self, timeout: std::time::Duration) -> std::io::Result<std::process::Output> {
        use std::process::Stdio;
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            self.creation_flags(0x08000000);
        }
        let mut child = self.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        fn drain(mut pipe: impl Read + Send + 'static) -> std::sync::mpsc::Receiver<Vec<u8>> {
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let mut bytes = Vec::new();
                let _ = pipe.read_to_end(&mut bytes);
                let _ = tx.send(bytes);
            });
            rx
        }
        let out = drain(stdout);
        let err = drain(stderr);
        let deadline = std::time::Instant::now() + timeout;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if std::time::Instant::now() < deadline => {
                    std::thread::sleep(std::time::Duration::from_millis(50))
                }
                Ok(None) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "转换引擎超时"));
                }
                Err(error) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(error);
                }
            }
        };
        let receive = |rx: std::sync::mpsc::Receiver<Vec<u8>>| {
            rx.recv_timeout(std::time::Duration::from_secs(2))
                .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "转换进程输出未关闭"))
        };
        Ok(std::process::Output {
            status,
            stdout: receive(out)?,
            stderr: receive(err)?,
        })
    }
}
