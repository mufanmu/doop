//! The packaged personal shell owns its local Node runtime for this launch.
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url};

pub struct PersonalService(Mutex<Child>);

impl PersonalService {
    pub fn start(app: &AppHandle, origin: &str) -> Result<Self, Box<dyn std::error::Error>> {
        let url = Url::parse(origin)?;
        let port = url
            .port()
            .ok_or("The local service needs an explicit port.")?;
        if url.scheme() != "http" || url.host_str() != Some("127.0.0.1") {
            return Err("The local service needs a loopback HTTP address.".into());
        }
        // Do not open the library, or give desktop IPC to a different server,
        // if the configured port is already occupied.
        drop(
            TcpListener::bind(("127.0.0.1", port))
                .map_err(|_| format!("本机端口 {port} 已被占用。"))?,
        );

        let resources = app.path().resource_dir()?.join("personal-service");
        let data = app.path().app_data_dir()?.join("workspace");
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&data)?;
        let log_path = data.join("service.log");
        let mut log = OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(&log_path)?;
        writeln!(log, "\n[desktop] starting local service at {origin}")?;
        let mut child = Command::new(resources.join("node"))
            .args(["scripts/start-personal.mjs", "--desktop"])
            .current_dir(&resources)
            .env_clear()
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("HOME", app.path().home_dir()?)
            .env("TMPDIR", std::env::temp_dir())
            .env("DOOP_DATA_DIR", &data)
            .env("DEFAULT_LOCALE", "zh-CN")
            .env("PORT", port.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::from(log.try_clone()?))
            .spawn()?;

        let stdout = child.stdout.take().expect("local service stdout is piped");
        let (ready, status) = mpsc::sync_channel(1);
        thread::spawn(move || {
            let mut input = BufReader::new(stdout);
            let mut line = Vec::new();
            while input
                .read_until(b'\n', &mut line)
                .is_ok_and(|size| size > 0)
            {
                if line == b"DOOP_PERSONAL_READY\n" {
                    let _ = ready.send(());
                }
                let _ = log.write_all(&line);
                line.clear();
            }
        });
        let service = Self(Mutex::new(child));
        if status.recv_timeout(Duration::from_secs(30)).is_err() {
            return Err(format!("本机服务未能就绪。日志：{}", log_path.display()).into());
        }
        Ok(service)
    }

    pub fn stop(&self) {
        let Ok(mut child) = self.0.lock() else { return };
        drop(child.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(17);
        while Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(50)),
                Err(_) => break,
            }
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

impl Drop for PersonalService {
    fn drop(&mut self) {
        self.stop();
    }
}
