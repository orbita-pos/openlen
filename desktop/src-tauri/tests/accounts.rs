//! The person's accounts, on disk.

use len_desktop::accounts::Accounts;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU32, Ordering},
};

/// A folder of its own for each test, gone with it.
struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-accounts-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("all")).unwrap();
        Place(dir)
    }
    fn file(&self) -> PathBuf {
        self.0.join("accounts.json")
    }
    fn of(&self, id: &str) -> PathBuf {
        self.0.join("all").join(id)
    }
    fn open(&self) -> Accounts {
        Accounts::new(self.file(), self.0.join("all"))
    }
    /// With one called «Work» already added.
    fn with_one() -> Place {
        let place = Place::new();
        fs::create_dir(place.of("a")).unwrap();
        let kept = r#"{"version":1,"chosen":null,"usual":{"name":null,"who":null},"more":[{"id":"a","name":"Work","who":"w"}]}"#;
        fs::write(place.file(), kept).unwrap();
        place
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn a() -> Option<String> {
    Some("a".into())
}

#[test]
fn what_is_kept_is_there_the_next_time() {
    let place = Place::with_one();
    let accounts = place.open();
    assert_eq!(accounts.chosen(), None);
    accounts.choose(a()).unwrap();
    accounts.rename(a(), "  My \n work ").unwrap();
    accounts.rename(None, "Home").unwrap();
    assert_eq!(accounts.rename(None, " "), Err("badName"));
    assert_eq!(accounts.rename(None, &"x".repeat(41)), Err("badName"));
    assert_eq!(accounts.choose(Some("b".into())), Err("stale"));

    let again = place.open();
    assert_eq!(again.chosen(), a());
    let all = again.list();
    let seen: Vec<_> = all.iter().map(|a| (a.name.as_deref(), a.chosen)).collect();
    assert_eq!(seen, [(Some("Home"), false), (Some("My work"), true)]);
    assert_eq!(again.who(&a()).as_deref(), Some("w"));
}

#[test]
fn an_unreadable_list_loses_nothing() {
    let place = Place::with_one();
    fs::write(place.file(), "{{{").unwrap();
    assert_eq!(place.open().list().len(), 1);
    assert!(place.of("a").is_dir());
    let aside = fs::read_to_string(place.0.join("accounts.json.unreadable")).unwrap();
    assert_eq!(aside, "{{{");
    // Nor the next time, once a new list has been written.
    place.open().seen(&None, "me");
    assert_eq!(place.open().list().len(), 1);
    assert!(place.of("a").is_dir());
}

#[test]
fn what_was_left_half_added_goes() {
    let place = Place::with_one();
    let accounts = place.open();
    // As when the app is closed while the person signs in.
    let half = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let closed = |f: &Path| -> Result<(), &'static str> {
            fs::create_dir(f.join("inside")).unwrap();
            panic!("closed")
        };
        accounts.add("Half", closed, |_| Ok("x".into()))
    }));
    assert!(half.is_err());
    assert_eq!(in_all(&place), 2);
    // One that is only not listed may be of a list that was lost.
    fs::create_dir(place.of("c")).unwrap();
    place.open();
    assert!(place.of("a").is_dir() && place.of("c").is_dir());
    assert_eq!(in_all(&place), 2);
}

#[test]
fn only_listed_ones_have_a_folder() {
    let place = Place::with_one();
    let accounts = place.open();
    assert_eq!(accounts.folder(&None), Ok(None));
    assert_eq!(accounts.folder(&a()), Ok(Some(place.of("a"))));
    for id in ["../x", "zz", ""] {
        assert_eq!(accounts.folder(&Some(id.into())), Err("stale"));
    }
    let none = Accounts::none();
    assert_eq!((none.list().len(), none.chosen()), (1, None));
    none.seen(&None, "me");
    assert_eq!(none.who(&None).as_deref(), Some("me"));
}

#[test]
fn whose_it_was_is_kept() {
    let place = Place::with_one();
    place.open().seen(&a(), "other");
    assert_eq!(place.open().who(&a()).as_deref(), Some("other"));
}

fn in_all(place: &Place) -> usize {
    fs::read_dir(place.0.join("all")).unwrap().count()
}

#[test]
fn added_once_signed_in_and_chosen() {
    let place = Place::new();
    let accounts = place.open();
    let mut there = PathBuf::new();
    let signs_in = |folder: &Path| {
        assert!(folder.is_dir());
        assert_eq!(accounts.list().len(), 1);
        there = folder.into();
        Ok(())
    };
    let added = accounts
        .add(" Work ", signs_in, |_| Ok("w".into()))
        .unwrap();
    assert_eq!(accounts.folder(&added).unwrap(), Some(there));
    assert_eq!(
        (accounts.chosen(), accounts.who(&added)),
        (added, Some("w".into()))
    );
    assert_eq!(place.open().list()[1].name.as_deref(), Some("Work"));
}

#[test]
fn the_same_one_twice_is_said() {
    let place = Place::with_one();
    let accounts = place.open();
    accounts.seen(&None, "me");
    for whose in ["me", "w"] {
        let again = accounts.add("Other", |_| Ok(()), |_| Ok(whose.into()));
        assert_eq!(again, Err("sameAccount"));
    }
    assert_eq!(
        (accounts.list().len(), in_all(&place), accounts.chosen()),
        (2, 1, None)
    );
}

#[test]
fn cancelled_leaves_nothing() {
    let place = Place::with_one();
    let accounts = place.open();
    let cancelled = accounts.add(
        "Other",
        |_| Err("cancelled"),
        |_| panic!("nobody came back"),
    );
    assert_eq!(cancelled, Err("cancelled"));
    assert_eq!(
        accounts.add("Other", |_| Ok(()), |_| Err("signedOut")),
        Err("signedOut")
    );
    assert_eq!(
        accounts.add(" ", |_| panic!("without a name"), |_| Ok("x".into())),
        Err("badName")
    );
    assert_eq!(
        (accounts.list().len(), in_all(&place), accounts.chosen()),
        (2, 1, None)
    );
}

#[test]
fn no_more_than_five() {
    let place = Place::new();
    let accounts = place.open();
    for n in 1..5 {
        accounts
            .add("One", |_| Ok(()), |_| Ok(n.to_string()))
            .unwrap();
    }
    let one_more = accounts.add("One", |_| panic!("no room"), |_| Ok("x".into()));
    assert_eq!(one_more, Err("tooMany"));
}

#[test]
fn removing_takes_its_folder_and_nothing_else() {
    let place = Place::with_one();
    let theirs = place.0.join("theirs");
    fs::create_dir(&theirs).unwrap();
    fs::write(theirs.join("keep.txt"), "mine").unwrap();
    let link = std::process::Command::new("cmd")
        .args(["/c", "mklink", "/J"])
        .args([place.of("a").join("link"), theirs.clone()])
        .output()
        .unwrap();
    assert!(link.status.success() && place.of("a").join("link/keep.txt").exists());
    let accounts = place.open();
    accounts.choose(a()).unwrap();
    accounts
        .remove("a", |folder| {
            (folder == place.of("a")).then_some(()).ok_or("another")
        })
        .unwrap();
    assert!(!place.of("a").exists());
    assert_eq!(fs::read_to_string(theirs.join("keep.txt")).unwrap(), "mine");
    assert_eq!((accounts.chosen(), accounts.list().len()), (None, 1));
    assert_eq!(accounts.remove("a", |_| panic!("it is gone")), Err("stale"));
}

#[test]
fn if_it_cant_sign_out_nothing_goes() {
    let place = Place::with_one();
    let accounts = place.open();
    assert_eq!(
        accounts.remove("a", |_| Err("signOutFailed")),
        Err("signOutFailed")
    );
    assert!(place.of("a").is_dir());
    assert_eq!(accounts.list().len(), 2);
}

#[test]
fn a_list_that_cant_be_read_now_isnt_written_over() {
    use std::os::windows::fs::OpenOptionsExt;
    let place = Place::with_one();
    let before = fs::read_to_string(place.file()).unwrap();
    let mut alone = fs::OpenOptions::new();
    let held = alone.read(true).share_mode(0).open(place.file()).unwrap();
    let accounts = place.open();
    drop(held);
    accounts.seen(&None, "me");
    assert_eq!(accounts.who(&None).as_deref(), Some("me"));
    assert_eq!(accounts.rename(None, "Home"), Err("notSaved"));
    assert_eq!(accounts.list()[0].name, None);
    assert_eq!(fs::read_to_string(place.file()).unwrap(), before);
}

#[test]
fn nothing_begins_in_one_that_is_leaving() {
    let place = Place::with_one();
    let accounts = place.open();
    let cant = accounts.remove("a", |_| {
        assert_eq!(accounts.folder(&a()), Err("stale"));
        Err("signOutFailed")
    });
    assert_eq!(cant, Err("signOutFailed"));
    assert!(accounts.folder(&a()).is_ok());
}

#[test]
fn signing_in_again_takes_only_who_it_was() {
    let place = Place::with_one();
    let accounts = place.open();
    accounts.seen(&None, "me");
    assert_eq!(accounts.still(&a(), "w"), Ok(()));
    assert_eq!(accounts.still(&a(), "me"), Err("sameAccount"));
    assert_eq!(accounts.still(&a(), "x"), Err("anotherAccount"));
}
