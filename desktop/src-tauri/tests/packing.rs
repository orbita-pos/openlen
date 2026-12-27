//! What of a folder goes up to OpenLen.

use len_desktop::packing::{look, pack, Cant, Packed, Why};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, SystemTime},
};

struct Folder(PathBuf);
impl Folder {
    fn new(name: &str) -> Folder {
        let dir = std::env::temp_dir().join(format!("len-pack-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Folder(dir)
    }
    fn put(&self, files: &[(&str, &str)]) -> &Folder {
        for (path, text) in files {
            let path = self.0.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        self
    }
    fn look(&self) -> Result<Packed, Cant> {
        look(&self.0)
    }
    fn goes(&self) -> Vec<String> {
        self.look().unwrap().items.into_keys().collect()
    }
    fn stays(&self, path: &str) -> Option<Why> {
        let left = self.look().unwrap().left;
        left.iter().find(|l| l.path == path).map(|l| l.why)
    }
    fn code(&self) -> &'static str {
        self.look().unwrap_err().code
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn papers_go_only_if_the_site_names_them() {
    let f = Folder::new("papers");
    f.put(&[
        (
            "index.html",
            "<a href='carta%20de%20vinos.pdf'>x</a><script src=js/app.js></script>",
        ),
        (
            "js/app.js",
            "fetch('/data/platos.csv'); fetch('precios.json')",
        ),
        ("carta de vinos.pdf", "pdf"),
        ("data/platos.csv", "a"),
        ("data/precios.json", "{}"),
        ("data/clientes.json", "{}"),
        ("clientes.xlsx", "x"),
        ("tos.csv", "x"),
        ("notas.txt", "x"),
        ("robots.txt", "x"),
        ("server.js", "x"),
        ("img/foto.jpg", "x"),
    ]);
    let goes = [
        "carta de vinos.pdf",
        "data/platos.csv",
        "data/precios.json",
        "img/foto.jpg",
        "index.html",
        "js/app.js",
        "robots.txt",
    ];
    assert_eq!(f.goes(), goes);
    for stays in [
        "clientes.xlsx",
        "tos.csv",
        "notas.txt",
        "data/clientes.json",
        "server.js",
    ] {
        assert_eq!(f.stays(stays), Some(Why::Unused), "{stays}");
    }
    // Anybody will be able to download these: the person is told.
    let open = f.look().unwrap().open;
    assert_eq!(open, ["carta de vinos.pdf", "data/platos.csv"]);
}

#[test]
fn papers_with_the_same_name_go_only_by_their_address() {
    let f = Folder::new("same-name");
    f.put(&[
        (
            "index.html",
            "<a href=docs/contrato.pdf>a</a> <a href='mis cartas/vinos.pdf'>v</a> <a href=\"/docs/unico.pdf\">",
        ),
        ("menu/index.html", "<a href='../menu/carta.pdf'> <a href=lista.pdf>"),
        ("docs/contrato.pdf", "ours"),
        ("clientes/perez/contrato.pdf", "PRIVATE"),
        ("mis cartas/vinos.pdf", "x"),
        // Only this one has that name, but what is linked is another folder's.
        ("clientes/unico.pdf", "PRIVATE"),
        ("menu/carta.pdf", "x"),
        ("clientes/carta.pdf", "PRIVATE"),
        ("menu/lista.pdf", "x"),
        ("lista.pdf", "PRIVATE"),
        ("coverage/index.html", "x"),
    ]);
    let mut open = f.look().unwrap().open;
    let goes = [
        "docs/contrato.pdf",
        "menu/carta.pdf",
        "menu/lista.pdf",
        "mis cartas/vinos.pdf",
    ];
    open.sort();
    assert_eq!(open, goes);
    for stays in [
        "clientes/perez/contrato.pdf",
        "clientes/unico.pdf",
        "clientes/carta.pdf",
        "lista.pdf",
    ] {
        assert_eq!(f.stays(stays), Some(Why::Unused), "{stays}");
    }
    assert_eq!(f.stays("coverage/"), Some(Why::Made));
}

#[test]
fn keys_never_go_even_if_named() {
    let f = Folder::new("keys");
    f.put(&[
        (
            "index.html",
            "<script>fetch('.env'); fetch('server.key')</script>",
        ),
        (".env", "A=1"),
        ("server.key", "x"),
        ("config/.env.local", "x"),
        (".npmrc", "x"),
        (".git/config", "x"),
        (".vscode/settings.json", "x"),
        ("node_modules/a/index.js", "x"),
    ]);
    assert_eq!(f.goes(), ["index.html"]);
    for path in [".env", "server.key", "config/.env.local", ".npmrc"] {
        assert_eq!(f.stays(path), Some(Why::Secret), "{path}");
    }
}

#[test]
fn links_are_not_followed() {
    let (f, other) = (Folder::new("links"), Folder::new("links-out"));
    other.put(&[("private.html", "x")]);
    f.put(&[("index.html", "<a href=out/private.html>")]);
    #[cfg(windows)]
    let made = {
        let mut cmd = Command::new("cmd");
        cmd.args(["/c", "mklink", "/J"]);
        cmd.arg(f.0.join("out")).arg(&other.0).output().unwrap()
    };
    #[cfg(windows)]
    assert!(made.status.success());
    #[cfg(unix)]
    std::os::unix::fs::symlink(&other.0, f.0.join("out")).unwrap();
    assert_eq!(f.goes(), ["index.html"]);
    assert_eq!(f.stays("out"), Some(Why::Link));
    // Before the folder goes, so that nothing goes through it.
    let _ = fs::remove_dir(f.0.join("out")).or_else(|_| fs::remove_file(f.0.join("out")));
}

fn built(f: &Folder) {
    f.put(&[
        (
            "index.html",
            "<script type=\"module\" src=\"/src/main.tsx\"></script>",
        ),
        ("package.json", r#"{"scripts":{"build":"vite build"}}"#),
        ("src/main.tsx", "1"),
        ("README.md", "x"),
        ("clientes.xlsx", "x"),
    ]);
}
fn age(path: &Path, seconds: u64) {
    let file = File::options().write(true).open(path).unwrap();
    let then = SystemTime::now() - Duration::from_secs(seconds);
    file.set_modified(then).unwrap();
}

#[test]
fn what_is_compiled_goes_with_its_sources_and_up_to_date() {
    let f = Folder::new("built");
    built(&f);
    assert_eq!(f.code(), "notBuilt");
    f.put(&[
        ("dist/index.html", "x"),
        ("dist/assets/a.js", "x"),
        ("dist/lista.pdf", "x"),
    ]);
    let all = f.look().unwrap();
    assert_eq!(all.out, "dist");
    let goes: Vec<_> = all.items.keys().map(String::as_str).collect();
    let good = [
        "README.md",
        "dist/assets/a.js",
        "dist/index.html",
        "index.html",
        "package.json",
        "src/main.tsx",
    ];
    assert_eq!(goes, good);
    age(&f.0.join("dist/index.html"), 60);
    age(&f.0.join("dist/assets/a.js"), 60);
    age(&f.0.join("dist/lista.pdf"), 60);
    assert_eq!(f.code(), "stale");
}

#[test]
fn a_page_that_works_as_it_is_needs_nothing_compiled() {
    let f = Folder::new("plain");
    f.put(&[
        ("index.html", "<script src='main.js'></script>"),
        ("main.js", "1"),
        ("tailwind.config.js", "1"),
        ("package.json", r#"{"scripts":{"build":"tailwindcss"}}"#),
    ]);
    let all = f.look().unwrap();
    assert_eq!(all.out, "");
    assert_eq!(f.goes(), ["index.html", "main.js"]);
}

#[test]
fn what_openlen_compiles_goes_as_it_is() {
    let f = Folder::new("source");
    f.put(&[
        (
            "index.html",
            "<script type=module src=/src/main.jsx></script>",
        ),
        ("src/main.jsx", "1"),
        ("src/data.json", "{}"),
        ("package.json", "{}"),
        ("notas.txt", "x"),
    ]);
    let goes = [
        "index.html",
        "package.json",
        "src/data.json",
        "src/main.jsx",
    ];
    assert_eq!(f.goes(), goes);
}

#[test]
fn says_what_openlen_cant_show() {
    let f = Folder::new("cant");
    assert_eq!(f.code(), "noIndex");
    f.put(&[("app.py", "x")]);
    assert_eq!(f.code(), "noIndex");
    f.put(&[
        ("index.html", "x"),
        ("assets/a.css", "x"),
        ("api/a.css", "x"),
    ]);
    let said = f.look().unwrap_err();
    assert_eq!((said.code, said.files), ("taken", vec!["api/a.css".into()]));
    assert_eq!(look(&f.0.join("nowhere")).unwrap_err().code, "notFolder");
    let big = File::create(f.0.join("big.mp4")).unwrap();
    big.set_len(60 << 20).unwrap();
    assert_eq!(f.code(), "tooBig");
}

fn git(at: &Path, args: &[&str]) {
    let mut git = Command::new("git");
    let done = git.arg("-C").arg(at).args(args).output().unwrap();
    assert!(done.status.success(), "{done:?}");
}

#[test]
fn what_the_repository_ignores_stays_but_not_what_is_compiled() {
    let f = Folder::new("git");
    built(&f);
    git(&f.0, &["init", "-q"]);
    let ran = f.0.join("ran");
    let evil = format!("echo x > '{}'", ran.to_string_lossy().replace('\\', "/"));
    git(&f.0, &["config", "core.fsmonitor", &evil]);
    f.put(&[
        (".gitignore", "dist\nborrador\n"),
        ("borrador/a.html", "x"),
        ("dist/index.html", "x"),
    ]);
    assert!(f.goes().contains(&"dist/index.html".to_owned()));
    assert_eq!(f.stays("borrador/a.html"), Some(Why::Ignored));
    assert!(!ran.exists());
}

#[test]
fn only_what_was_seen_is_packed() {
    let f = Folder::new("pack");
    f.put(&[
        ("index.html", "<img src='img/ñ 1.png'>"),
        ("img/ñ 1.png", "png"),
    ]);
    let seen = f.look().unwrap();
    let zip = pack(&f.0, &seen).unwrap();
    // Another program reads it: `lib/folder-upload/zip.test.ts` has this same one.
    let sample = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lib/folder-upload/sample.zip");
    if std::env::var("LEN_WRITE_SAMPLE").is_ok() {
        fs::write(&sample, &zip).unwrap();
    }
    assert_eq!(fs::read(sample).unwrap(), zip);
    let mark = seen.mark();
    f.put(&[("index.html", "other")]);
    assert_eq!(pack(&f.0, &seen), Err("changed"));
    assert_ne!(f.look().unwrap().mark(), mark);
}
