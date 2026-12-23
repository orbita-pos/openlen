use len_desktop::opencode_setup::{Package, Setup};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    process::Command,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-setup-{}-{n}", std::process::id()));
        fs::create_dir_all(dir.join("from")).unwrap();
        Place(dir)
    }
    fn home(&self) -> PathBuf {
        self.0.join("home")
    }
    /// A zip with a program in it, and what it should be.
    fn package(&self, url: String) -> (Vec<u8>, Package) {
        let program: Vec<u8> = (0..200_000u32).map(|n| (n * 7 % 251) as u8).collect();
        fs::write(self.0.join("from/opencode.exe"), &program).unwrap();
        let tar = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join(r"System32\tar.exe");
        let args = ["-a", "-cf", "p.zip", "-C", "from", "opencode.exe"];
        let done = Command::new(tar).args(args).current_dir(&self.0).status();
        assert!(done.unwrap().success());
        let zip = fs::read(self.0.join("p.zip")).unwrap();
        let hash = Sha256::digest(&zip);
        let package = Package {
            url,
            sha256: hash.iter().map(|b| format!("{b:02x}")).collect(),
            zip: zip.len() as u64,
            exe: program.len() as u64,
            version: "1.0.0".into(),
        };
        (zip, package)
    }
    fn left(&self) -> Vec<String> {
        let all = fs::read_dir(self.home()).into_iter().flatten().flatten();
        let names = all.map(|f| f.file_name().to_string_lossy().into_owned());
        let mut names: Vec<_> = names.collect();
        names.sort();
        names
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Gives each time as much of `bytes` as the next of `each` says, and then hangs up or, `hold`, says no more.
fn server(each: Vec<usize>, hold: bool) -> (String, Arc<Mutex<Vec<u8>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/p.zip", listener.local_addr().unwrap());
    let bytes: Arc<Mutex<Vec<u8>>> = Arc::default();
    let gives = bytes.clone();
    std::thread::spawn(move || {
        for much in each {
            let (mut to, _) = listener.accept().unwrap();
            let _ = to.read(&mut [0; 4096]);
            let bytes = gives.lock().unwrap().clone();
            let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", bytes.len());
            let _ = to.write_all(head.as_bytes());
            let _ = to.write_all(&bytes[..much.min(bytes.len())]);
            if hold {
                std::thread::sleep(Duration::from_secs(20));
            }
        }
    });
    (url, bytes)
}
const ALL: usize = usize::MAX;

#[test]
fn a_good_one_is_left_in_its_place() {
    let place = Place::new();
    let (url, gives) = server(vec![ALL], false);
    let (zip, package) = place.package(url);
    let all = zip.len() as u64;
    *gives.lock().unwrap() = zip;
    // The version before, and one that was cut short.
    for old in ["0.9.0", ".new-1", "own"] {
        fs::create_dir_all(place.home().join(old)).unwrap();
    }
    let told = Mutex::new(vec![]);
    let setup = Setup::new(place.home(), package.clone());
    setup
        .run(|n, of| told.lock().unwrap().push((n, of)))
        .unwrap();
    let told = told.into_inner().unwrap();
    assert_eq!((told[0], *told.last().unwrap()), ((0, all), (all, all)));
    let program = package.program(&place.home()).unwrap();
    assert_eq!(
        fs::read(program).unwrap(),
        fs::read(place.0.join("from/opencode.exe")).unwrap()
    );
    assert_eq!(place.left(), ["1.0.0", "own"]);
    // There already, it isn't asked for again: nobody would answer.
    setup.run(|_, _| panic!("again")).unwrap();
    // Cut short, it is as if it were not there.
    fs::write(place.home().join("1.0.0/opencode.exe"), "x").unwrap();
    assert_eq!(package.program(&place.home()), None);
}

#[test]
fn another_hash_is_never_kept() {
    let place = Place::new();
    let (url, gives) = server(vec![ALL], false);
    let (mut zip, package) = place.package(url);
    let last = zip.len() / 2;
    zip[last] ^= 1;
    *gives.lock().unwrap() = zip;
    let setup = Setup::new(place.home(), package);
    assert_eq!(setup.run(|_, _| {}), Err("badDownload"));
    assert_eq!(place.left(), Vec::<String>::new());
}

#[test]
fn a_longer_one_is_another() {
    let place = Place::new();
    let (url, gives) = server(vec![ALL], false);
    let (mut zip, package) = place.package(url);
    zip.extend([0; 10_000]);
    *gives.lock().unwrap() = zip;
    let setup = Setup::new(place.home(), package);
    assert_eq!(setup.run(|_, _| {}), Err("badDownload"));
}

#[test]
fn cut_short_it_starts_over() {
    let place = Place::new();
    let (url, gives) = server(vec![1000, ALL], false);
    let (zip, package) = place.package(url);
    *gives.lock().unwrap() = zip;
    let setup = Setup::new(place.home(), package);
    assert_eq!(setup.run(|_, _| {}), Err("downloadFailed"));
    assert_eq!(place.left(), Vec::<String>::new());
    setup.run(|_, _| {}).unwrap();
    assert_eq!(place.left(), ["1.0.0"]);
}

#[test]
fn cancelled_it_leaves_nothing_and_two_are_one() {
    let place = Place::new();
    let (url, gives) = server(vec![1000], true);
    let (zip, package) = place.package(url);
    *gives.lock().unwrap() = zip;
    let setup = Setup::new(place.home(), package);
    std::thread::scope(|s| {
        let first = s.spawn(|| setup.run(|_, _| {}));
        let until = Instant::now() + Duration::from_secs(10);
        while place.left().is_empty() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(setup.run(|_, _| {}), Err("busy"));
        let asked = Instant::now();
        setup.cancel();
        assert_eq!(first.join().unwrap(), Err("cancelled"));
        assert!(asked.elapsed() < Duration::from_secs(3));
    });
    assert_eq!(place.left(), Vec::<String>::new());
}
