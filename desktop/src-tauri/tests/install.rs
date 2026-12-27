use len_desktop::install::{Installer, Recipe};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};

fn node() -> PathBuf {
    let path = std::env::var_os("PATH").unwrap();
    let mut all = std::env::split_paths(&path).map(|d| d.join("node.exe"));
    all.find(|p| p.is_file()).expect("node")
}

struct Place(PathBuf);
impl Place {
    fn new(name: &str) -> Place {
        let dir = std::env::temp_dir().join(format!("len-install-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("leaves")).unwrap();
        Place(dir)
    }
    fn installer(&self) -> Installer {
        Installer::with_room(self.0.join("scratch"), 1)
    }
    fn recipe(&self, script: &str, program: fn() -> Option<PathBuf>) -> Recipe {
        let mut command = Command::new(node());
        command.arg("-e").arg(script).env("PLACE", &self.0);
        Recipe {
            command,
            program,
            leaves: Some(self.0.join("leaves")),
        }
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn wait_for(file: &Path) {
    let until = Instant::now() + Duration::from_secs(20);
    while !file.exists() {
        assert!(Instant::now() < until, "{file:?}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn what_is_already_there_is_left_as_it_is() {
    let place = Place::new("there");
    let ran = "require('fs').writeFileSync(process.env.PLACE + '/ran', '')";
    let done = place.installer().run(place.recipe(ran, || Some(node())));
    assert_eq!(done, Ok(()));
    assert!(!place.0.join("ran").exists());
}

#[test]
fn it_is_there_and_answers_and_nothing_else_stays() {
    static AT: OnceLock<PathBuf> = OnceLock::new();
    let place = Place::new("good");
    AT.set(place.0.join("done")).unwrap();
    let script = "const fs = require('fs'); fs.writeFileSync(process.env.TEMP + '/big', 'x'); \
                  fs.writeFileSync(process.env.PLACE + '/done', process.env.TEMP)";
    let its = place.recipe(script, || AT.get().filter(|p| p.exists()).map(|_| node()));
    assert_eq!(place.installer().run(its), Ok(()));
    let worked_in = fs::read_to_string(place.0.join("done")).unwrap();
    assert_eq!(PathBuf::from(worked_in), place.0.join("scratch"));
    assert!(!place.0.join("scratch").exists());
}

#[test]
fn without_a_program_that_answers_it_failed() {
    static AT: OnceLock<PathBuf> = OnceLock::new();
    let place = Place::new("bad");
    AT.set(place.0.join("half.exe")).unwrap();
    let none = place.installer().run(place.recipe("", || None));
    assert_eq!(none, Err("installFailed"));
    let fails = place
        .installer()
        .run(place.recipe("process.exit(3)", || None));
    assert_eq!(fails, Err("installFailed"));
    // Half of it is taken away: the next time it isn't found.
    let half = "require('fs').writeFileSync(process.env.PLACE + '/half.exe', 'MZ')";
    let its = place.recipe(half, || AT.get().filter(|p| p.exists()).cloned());
    assert_eq!(place.installer().run(its), Err("installFailed"));
    assert!(!place.0.join("half.exe").exists());
}

#[test]
fn cancelled_all_of_it_ends_and_only_what_it_brought_goes() {
    let place = Place::new("cancel");
    fs::write(place.0.join("leaves/theirs"), "x").unwrap();
    let script = "const fs = require('fs'), P = process.env.PLACE; \
        fs.writeFileSync(P + '/leaves/half', 'x'); \
        require('child_process').spawn(process.execPath, ['-e', \
          'let n = 0; setInterval(() => require(\"fs\").writeFileSync(process.env.PLACE + \"/beat\", String(++n)), 20)'], \
          { stdio: 'ignore' }); setInterval(() => {}, 1000)";
    let installer = Arc::new(place.installer());
    let (its, one) = (place.recipe(script, || None), installer.clone());
    let going = std::thread::spawn(move || one.run(its));
    wait_for(&place.0.join("beat"));
    assert_eq!(installer.run(place.recipe("", || None)), Err("busy"));
    installer.cancel();
    assert_eq!(going.join().unwrap(), Err("cancelled"));
    assert!(place.0.join("leaves/theirs").exists());
    assert!(!place.0.join("leaves/half").exists());
    std::thread::sleep(Duration::from_millis(200));
    let beat = fs::read_to_string(place.0.join("beat")).unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(fs::read_to_string(place.0.join("beat")).unwrap(), beat);
}

#[test]
fn without_room_nothing_begins() {
    let place = Place::new("room");
    let installer = Installer::with_room(place.0.join("scratch"), u64::MAX);
    let ran = "require('fs').writeFileSync(process.env.PLACE + '/ran', '')";
    let done = installer.run(place.recipe(ran, || None));
    assert_eq!(done, Err("noSpace"));
    assert!(!place.0.join("ran").exists());
}
