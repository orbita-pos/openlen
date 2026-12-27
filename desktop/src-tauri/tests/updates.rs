use len_desktop::updates::{published, Ask, Next, Shown, Standing, Updates};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("len-updates-{}-{n}", std::process::id());
        Place(std::env::temp_dir().join(name))
    }
    fn off(&self) -> PathBuf {
        self.0.join("updates-off")
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

type Says = Result<Option<(&'static str, Result<(), &'static str>)>, &'static str>;
/// What is published, how many times it was brought, and what was put.
#[derive(Clone)]
struct Fake {
    says: Arc<Mutex<Says>>,
    brought: Arc<AtomicUsize>,
    put: Arc<Mutex<Vec<String>>>,
}
struct One(Fake, &'static str, Result<(), &'static str>);
impl Next for One {
    fn version(&self) -> String {
        self.1.into()
    }
    fn bring(&self) -> Result<Vec<u8>, &'static str> {
        self.0.brought.fetch_add(1, Ordering::SeqCst);
        self.2.map(|()| self.1.into())
    }
    fn put(&self, bytes: &[u8]) -> Result<(), &'static str> {
        let what = String::from_utf8(bytes.to_vec()).unwrap();
        self.0.put.lock().unwrap().push(what);
        Err("notPut")
    }
}
impl Fake {
    fn new(says: Says) -> Fake {
        Fake {
            says: Arc::new(Mutex::new(says)),
            brought: Arc::default(),
            put: Arc::default(),
        }
    }
    fn ask(&self) -> Option<Ask> {
        let own = self.clone();
        Some(Box::new(move || {
            let says = *own.says.lock().unwrap();
            Ok(says?.map(|(v, how)| Box::new(One(own.clone(), v, how)) as Box<dyn Next>))
        }))
    }
    fn now(&self, says: Says) {
        *self.says.lock().unwrap() = says;
    }
}
fn updates(place: &Place, fake: &Fake) -> Updates {
    Updates::new("0.2.0".into(), place.off(), fake.ask())
}

#[test]
fn it_is_brought_once_and_put_only_when_the_person_says() {
    let (place, fake) = (Place::new(), Fake::new(Ok(Some(("0.3.0", Ok(()))))));
    let updates = updates(&place, &fake);
    let seen: Arc<Mutex<Vec<Shown>>> = Arc::default();
    let hears = seen.clone();
    updates.watch(move |s| hears.lock().unwrap().push(s));
    assert_eq!(updates.put(), Err("stale"));
    updates.look(false);
    updates.look(false);
    let now = updates.shown();
    assert_eq!(
        (now.state, now.next.as_deref()),
        (Standing::Ready, Some("0.3.0"))
    );
    assert_eq!(fake.brought.load(Ordering::SeqCst), 1);
    assert!(fake.put.lock().unwrap().is_empty());
    let states: Vec<_> = seen.lock().unwrap().iter().map(|s| s.state).collect();
    assert_eq!(states[0], Standing::Still);
    assert!(states.contains(&Standing::Looking) && states.contains(&Standing::Bringing));

    // It couldn't: it is still here, to try again.
    assert_eq!(updates.put(), Err("notPut"));
    assert_eq!(*fake.put.lock().unwrap(), ["0.3.0"]);
    assert_eq!(updates.shown().state, Standing::Ready);
}

#[test]
fn a_newer_one_takes_its_place_and_nothing_else_does() {
    let (place, fake) = (Place::new(), Fake::new(Ok(Some(("0.3.0", Ok(()))))));
    let updates = updates(&place, &fake);
    updates.look(false);
    for says in [
        Err("offline"),
        Ok(None),
        Ok(Some(("0.4.0", Err("badUpdate")))),
    ] {
        fake.now(says);
        updates.look(true);
        let now = updates.shown();
        assert_eq!(
            (now.state, now.next.as_deref()),
            (Standing::Ready, Some("0.3.0"))
        );
    }
    fake.now(Ok(Some(("0.4.0", Ok(())))));
    updates.look(false);
    assert_eq!(updates.shown().next.as_deref(), Some("0.4.0"));
    let _ = updates.put();
    assert_eq!(*fake.put.lock().unwrap(), ["0.4.0"]);
}

#[test]
fn why_it_could_not_is_only_told_to_who_asked() {
    let (place, fake) = (Place::new(), Fake::new(Err("offline")));
    let updates = updates(&place, &fake);
    updates.look(false);
    let now = updates.shown();
    assert_eq!(
        (now.state, now.trouble, now.looked),
        (Standing::Still, None, false)
    );
    updates.look(true);
    assert_eq!(updates.shown().trouble, Some("offline"));
    fake.now(Ok(None));
    updates.look(true);
    let now = updates.shown();
    assert_eq!((now.trouble, now.looked, now.next), (None, true, None));
    // What came was no good: nothing is left of it.
    fake.now(Ok(Some(("0.3.0", Err("badUpdate")))));
    updates.look(true);
    let now = updates.shown();
    assert_eq!(
        (now.state, now.next, now.trouble),
        (Standing::Still, None, Some("badUpdate"))
    );
}

#[test]
fn not_looking_by_itself_is_kept() {
    let (place, fake) = (Place::new(), Fake::new(Ok(None)));
    let first = updates(&place, &fake);
    assert!(first.shown().on);
    first.turn(false).unwrap();
    first.turn(false).unwrap();
    assert!(!updates(&place, &fake).shown().on);
    first.turn(true).unwrap();
    assert!(updates(&place, &fake).shown().on);
    let none = Updates::new("0.2.0".into(), place.off(), None);
    none.look(true);
    assert!(!none.shown().able);
    assert_eq!(none.shown().state, Standing::Still);
}

const KEY: &str = include_str!("updates/key.pub");
const SIGNED: &str = include_str!("updates/new.bin.sig");
const NEW: &[u8] = include_bytes!("updates/new.bin");

/// Where they are published: `latest.json`, and the file.
fn house(version: &'static str, signature: &'static str, file: Vec<u8>, cut: usize) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let own = url.clone();
    std::thread::spawn(move || {
        for to in listener.incoming() {
            let mut to = to.unwrap();
            let mut asks = [0; 4096];
            let n = to.read(&mut asks).unwrap_or(0);
            let list = String::from_utf8_lossy(&asks[..n]).starts_with("GET /latest.json");
            let bytes = if list {
                let its = json!({"url": format!("{own}/new.exe"), "signature": signature});
                let all = json!({"version": version, "platforms": {"windows-x86_64": its}});
                all.to_string().into_bytes()
            } else {
                file.clone()
            };
            let much = if list { bytes.len() } else { bytes.len() - cut };
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                bytes.len()
            );
            let _ = to.write_all(head.as_bytes());
            let _ = to.write_all(&bytes[..much]);
        }
    });
    url
}

fn app(house: &str, key: &str) -> tauri::App<MockRuntime> {
    let mut context = mock_context(noop_assets());
    context.package_info_mut().version = "0.2.0".parse().unwrap();
    let own: Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("the app's own settings");
    let mut updater = own["plugins"]["updater"].clone();
    updater["pubkey"] = key.into();
    updater["endpoints"] = json!([format!("{house}/latest.json")]);
    updater["dangerousInsecureTransportProtocol"] = true.into();
    let plugins = &mut context.config_mut().plugins.0;
    plugins.insert("updater".into(), updater);
    mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap()
}

/// What comes of looking there.
fn from(house: &str) -> Shown {
    let place = Place::new();
    let app = app(house, KEY);
    let ask = published(app.handle().clone(), || panic!("nothing was put"));
    let updates = Updates::new("0.2.0".into(), place.off(), ask);
    updates.look(true);
    updates.shown()
}

#[test]
fn one_signed_with_the_key_for_that_version_is_good() {
    let now = from(&house("9.0.0", SIGNED, NEW.into(), 0));
    assert_eq!((now.state, now.trouble), (Standing::Ready, None));
    assert_eq!(now.next.as_deref(), Some("9.0.0"));
}

#[test]
fn the_same_one_or_an_older_one_is_not_brought() {
    for version in ["0.2.0", "0.1.0"] {
        let now = from(&house(version, SIGNED, NEW.into(), 0));
        assert_eq!(
            (now.state, now.trouble),
            (Standing::Still, None),
            "{version}"
        );
        assert!(now.looked);
    }
}

#[test]
fn what_is_not_as_it_was_signed_is_thrown_away() {
    let changed = b"another thing".to_vec();
    // An older one, good in its day, that says it is new.
    let other = house("9.9.9", SIGNED, NEW.into(), 0);
    for house in [house("9.0.0", SIGNED, changed, 0), other] {
        let now = from(&house);
        assert_eq!(
            (now.state, now.trouble),
            (Standing::Still, Some("badUpdate"))
        );
    }
}

#[test]
fn a_line_that_is_cut_or_nobody_there() {
    let cut = house("9.0.0", SIGNED, NEW.into(), 5);
    for house in [cut, "http://127.0.0.1:9".into()] {
        let now = from(&house);
        assert_eq!((now.state, now.trouble), (Standing::Still, Some("offline")));
    }
}

#[test]
fn without_a_key_nobody_is_asked() {
    let (asked, was) = mpsc::channel();
    let app = app("http://127.0.0.1:9", "");
    let ask = published(app.handle().clone(), move || asked.send(()).unwrap());
    assert!(ask.is_none());
    assert!(was.try_recv().is_err());
}
