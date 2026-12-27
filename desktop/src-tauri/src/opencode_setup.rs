//! Makes OpenCode ready: the one version this app was tried with, from its own house, and only if it is exactly that one.

use crate::acp::{hidden, say, Code};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Mutex,
    },
    time::{Duration, Instant},
};
use ureq::{
    tls::{RootCerts, TlsConfig, TlsProvider},
    Agent,
};

const PROGRAM: &str = "opencode.exe";
/// What is half done begins like this.
const NEW: &str = ".new-";
/// The zip, what is in it, and some air.
const ROOM: u64 = 600_000_000;
/// Without a single byte for this long, it is taken for cut.
const SILENT: Duration = Duration::from_secs(30);
const UNZIP: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Clone)]
pub struct Package {
    pub url: String,
    pub sha256: String,
    pub zip: u64,
    pub exe: u64,
    pub version: String,
}

impl Package {
    pub fn pinned() -> Package {
        Package {
            url: "https://github.com/anomalyco/opencode/releases/download/v2.6.7/opencode-windows-x64.zip".into(),
            sha256: "f0714eb89b2dc8390b75f1a739f7ac6bd1a873b046db6673672dd9d8d939f1c2".into(),
            zip: 131_273_528,
            exe: 273_401_224,
            version: "2.6.7".into(),
        }
    }

    /// Where it is once ready.
    pub fn program(&self, home: &Path) -> Option<PathBuf> {
        let program = home.join(&self.version).join(PROGRAM);
        let whole = program.metadata().is_ok_and(|m| m.len() == self.exe);
        whole.then_some(program)
    }
}

pub struct Setup {
    home: PathBuf,
    package: Package,
    working: Mutex<()>,
    cancelled: AtomicBool,
}

/// What is half done goes with it, however it ends.
struct Half(PathBuf);
impl Drop for Half {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

impl Setup {
    pub fn new(home: PathBuf, package: Package) -> Setup {
        Setup {
            home,
            package,
            working: Mutex::default(),
            cancelled: AtomicBool::new(false),
        }
    }

    pub fn is_working(&self) -> bool {
        self.working.try_lock().is_err()
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }

    fn go_on(&self) -> Result<(), Code> {
        let cancelled = self.cancelled.load(Ordering::SeqCst);
        (!cancelled).then_some(()).ok_or("cancelled")
    }

    /// `tell` hears how many bytes of how many there are.
    pub fn run(&self, tell: impl Fn(u64, u64)) -> Result<(), Code> {
        let _one = self.working.try_lock().map_err(|_| "busy" as Code)?;
        self.cancelled.store(false, Ordering::SeqCst);
        if self.package.program(&self.home).is_some() {
            return Ok(());
        }
        fs::create_dir_all(&self.home).map_err(|_| "noSpace" as Code)?;
        self.sweep(|name| name.starts_with(NEW));
        if free(&self.home).is_some_and(|free| free < ROOM) {
            return Err("noSpace");
        }
        let half = Half(self.home.join(format!("{NEW}{}", std::process::id())));
        fs::create_dir(&half.0).map_err(|_| "noSpace" as Code)?;
        let zip = half.0.join("opencode.zip");
        self.download(&zip, &tell)?;
        let whole = half.0.join("whole");
        self.unzip(&zip, &whole)?;
        self.go_on()?;
        self.settle(&whole)?;
        // Only once the new one is there. One in use stays until another day.
        let digit = |name: &str| name.starts_with(|c: char| c.is_ascii_digit());
        self.sweep(|name| digit(name) && name != self.package.version);
        Ok(())
    }

    fn sweep(&self, goes: impl Fn(&str) -> bool) {
        for old in fs::read_dir(&self.home).into_iter().flatten().flatten() {
            if goes(&old.file_name().to_string_lossy()) {
                let _ = fs::remove_dir_all(old.path());
            }
        }
    }

    fn download(&self, zip: &Path, tell: &impl Fn(u64, u64)) -> Result<(), Code> {
        let all = self.package.zip;
        let mut file = fs::File::create(zip).map_err(|_| "noSpace" as Code)?;
        // Apart: a read that never comes back would hold the cancel.
        let (tx, pieces) = mpsc::sync_channel(4);
        let url = self.package.url.clone();
        std::thread::spawn(move || {
            let _ = fetch(&url, all, &tx);
        });
        let (mut hash, mut done, mut said) = (Sha256::new(), 0, 0);
        let mut heard = Instant::now();
        tell(0, all);
        loop {
            self.go_on()?;
            let piece: Vec<u8> = match pieces.recv_timeout(Duration::from_millis(200)) {
                Ok(piece) => piece,
                Err(mpsc::RecvTimeoutError::Timeout) if heard.elapsed() < SILENT => continue,
                Err(mpsc::RecvTimeoutError::Timeout) => return Err("downloadFailed"),
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            };
            heard = Instant::now();
            done += piece.len() as u64;
            hash.update(&piece);
            file.write_all(&piece).map_err(|_| "noSpace" as Code)?;
            if done * 100 / all != said {
                said = done * 100 / all;
                tell(done, all);
            }
        }
        if done < all {
            return Err("downloadFailed");
        }
        let hash: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        (hash == self.package.sha256)
            .then_some(())
            .ok_or("badDownload")
    }

    /// With Windows' own.
    fn unzip(&self, zip: &Path, to: &Path) -> Result<(), Code> {
        fs::create_dir(to).map_err(|_| "noSpace" as Code)?;
        let system = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        let mut tar = hidden(Path::new(&system).join(r"System32\tar.exe"));
        tar.arg("-xf").arg(zip).arg("-C").arg(to).arg(PROGRAM);
        let done = say(&mut tar, UNZIP).is_ok_and(|said| said.status.success());
        let size = to.join(PROGRAM).metadata().map(|m| m.len());
        let good = done && size.is_ok_and(|size| size == self.package.exe);
        good.then_some(()).ok_or("noSpace")
    }

    fn settle(&self, whole: &Path) -> Result<(), Code> {
        let place = self.home.join(&self.package.version);
        let _ = fs::remove_dir_all(&place);
        // Whoever looks at new programs, as an antivirus, may hold it for a moment.
        for _ in 0..50 {
            if fs::rename(whole, &place).is_ok() {
                return Ok(());
            }
            self.go_on()?;
            std::thread::sleep(Duration::from_millis(200));
        }
        Err("startFailed")
    }
}

fn fetch(url: &str, most: u64, to: &mpsc::SyncSender<Vec<u8>>) -> Option<()> {
    let tls = TlsConfig::builder()
        .provider(TlsProvider::NativeTls)
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    let http = Agent::config_builder()
        .tls_config(tls)
        // The tests' own, on this computer, is the only one without.
        .https_only(!url.starts_with("http://127.0.0.1:"))
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(SILENT))
        .build()
        .new_agent();
    let answer = http.get(url).call().ok()?;
    // One more than there should be: too long is another file.
    let mut body = answer.into_body().into_reader().take(most + 1);
    let mut piece = vec![0; 256 * 1024];
    loop {
        match body.read(&mut piece).ok()? {
            0 => return Some(()),
            n => to.send(piece[..n].to_vec()).ok()?,
        }
    }
}

/// How much fits there.
#[cfg(windows)]
pub(crate) fn free(place: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let name: Vec<u16> = place.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0;
    // SAFETY: the name ends in zero and lives through the call, as does the number it writes; the others may be null.
    let good = unsafe {
        GetDiskFreeSpaceExW(
            name.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (good != 0).then_some(free)
}
#[cfg(not(windows))]
pub(crate) fn free(_place: &Path) -> Option<u64> {
    None
}
