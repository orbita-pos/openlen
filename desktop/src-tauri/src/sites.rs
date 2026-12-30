//! Where the built-in browser can go, and whose each address is.

use crate::{links::is_web, review::is_secret};
use std::{
    net::{IpAddr, Ipv4Addr},
    path::{Path, PathBuf},
};
use tauri::Url;

/// Whose a page is: what has to be asked depends on it.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Site {
    /// Nothing was opened yet.
    Blank,
    /// Something this computer serves, or a file of the chat's folders.
    Here,
    /// Something else in the person's own network: a router, a printer.
    Home(String),
    Web(String),
}

const SHOWN: [&str; 9] = [
    "html", "htm", "svg", "pdf", "png", "jpg", "jpeg", "gif", "webp",
];

fn own(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_loopback(),
        IpAddr::V6(ip) => ip.is_loopback() || ip.to_ipv4_mapped().is_some_and(|v| v.is_loopback()),
    }
}
fn at_home(ip: IpAddr) -> bool {
    let four = |ip: Ipv4Addr| {
        let [a, b, ..] = ip.octets();
        ip.is_private()
            || ip.is_link_local()
            || ip.is_loopback()
            || ip.is_broadcast()
            || ip.is_multicast()
            || a == 0
            || (a == 100 && (64..128).contains(&b))
            || a >= 240
    };
    match ip {
        IpAddr::V4(ip) => four(ip),
        IpAddr::V6(ip) => {
            let first = ip.segments()[0];
            ip.to_ipv4_mapped().is_some_and(four)
                || ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_multicast()
                || first & 0xfe00 == 0xfc00
                || first & 0xffc0 == 0xfe80
        }
    }
}

/// `resolves`: where a name leads, for one of the internet's that is really somebody's at home.
pub fn site_of(url: &Url, resolves: impl Fn(&str) -> Vec<IpAddr>) -> Site {
    // The second is the engine's own, when a page can't be opened.
    if ["about", "chrome-error"].contains(&url.scheme()) {
        return Site::Blank;
    }
    if url.scheme() == "file" {
        return Site::Here;
    }
    // A page made by another one is that one's.
    if url.scheme() == "blob" {
        return match Url::parse(url.path()) {
            Ok(inner) if inner.scheme() != "blob" => site_of(&inner, resolves),
            _ => Site::Web("blob".into()),
        };
    }
    let name = url.host_str().unwrap_or_default().trim_end_matches('.');
    let bare = name.trim_start_matches('[').trim_end_matches(']');
    let key = match url.port() {
        Some(port) => format!("{name}:{port}"),
        None => name.to_owned(),
    };
    if name == "localhost" || name.ends_with(".localhost") {
        return Site::Here;
    }
    if let Ok(ip) = bare.parse::<IpAddr>() {
        return if own(ip) {
            Site::Here
        } else if at_home(ip) {
            Site::Home(key)
        } else {
            Site::Web(key)
        };
    }
    let home = !name.contains('.')
        || [".local", ".lan", ".home", ".internal", ".home.arpa"]
            .iter()
            .any(|end| name.ends_with(end))
        || resolves(name).into_iter().any(at_home);
    if home {
        Site::Home(key)
    } else {
        Site::Web(key)
    }
}

/// A file that can be opened: one that shows something, inside the chat's folders, and that holds no keys.
pub fn file_in(url: &Url, folders: &[PathBuf]) -> Option<PathBuf> {
    // Another computer's would be asked for over the network.
    if url.scheme() != "file" || url.host_str().is_some_and(|h| !h.is_empty()) {
        return None;
    }
    let path = url.to_file_path().ok()?;
    if path.to_string_lossy().starts_with(r"\\") {
        return None;
    }
    // As it really is: a link inside could lead outside.
    let path = path.canonicalize().ok()?;
    let kind = path.extension()?.to_str()?.to_ascii_lowercase();
    let inside = folders
        .iter()
        .filter_map(|f| f.canonicalize().ok())
        .any(|f| path.starts_with(f));
    let good = inside && SHOWN.contains(&kind.as_str()) && !is_secret(&path.to_string_lossy());
    good.then_some(path)
}

/// Whether the browser may be at that address at all.
pub fn may_open(url: &Url, folders: &[PathBuf]) -> bool {
    match url.scheme() {
        "about" => matches!(url.path(), "blank" | "srcdoc"),
        "blob" => Url::parse(url.path()).is_ok_and(|inner| is_web(&inner)),
        "file" => file_in(url, folders).is_some(),
        _ => is_web(url),
    }
}

/// What somebody writes to go somewhere: an address, with or without its beginning, or a file.
pub fn address(text: &str, folders: &[PathBuf]) -> Option<Url> {
    let text = text.trim();
    if text.is_empty() || text.starts_with(r"\\") || text.starts_with("//") {
        return None;
    }
    let lower = text.to_ascii_lowercase();
    if ["http://", "https://", "file://"]
        .iter()
        .any(|s| lower.starts_with(s))
    {
        return Url::parse(text)
            .ok()
            .filter(|u| u.as_str() != "about:blank" && may_open(u, folders));
    }
    let path = Path::new(text);
    let its = folders.iter().map(|f| f.join(path)).find(|p| p.is_file());
    if let Some(url) = its.and_then(|p| Url::from_file_path(p).ok()) {
        return may_open(&url, folders).then_some(url);
    }
    if text.contains(char::is_whitespace) || path.is_absolute() {
        return None;
    }
    let host = lower.split(['/', '?', '#']).next().unwrap_or_default();
    let name = host.rsplit_once(':').map_or(host, |(name, port)| {
        if port.parse::<u16>().is_ok() {
            name
        } else {
            host
        }
    });
    let ip = name
        .trim_start_matches('[')
        .trim_end_matches(']')
        .parse::<IpAddr>();
    let own = name == "localhost" || name.ends_with(".localhost") || ip.is_ok();
    if !own && !name.contains('.') {
        return None;
    }
    let url = Url::parse(&format!("{}://{text}", if own { "http" } else { "https" })).ok()?;
    may_open(&url, folders).then_some(url)
}

/// How the keys that services give begin.
const KEYS: [&str; 14] = [
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "ghr_",
    "github_pat_",
    "glpat-",
    "sk-",
    "sk_live_",
    "sk_test_",
    "xoxb-",
    "AKIA",
    "AIza",
    "-----BEGIN",
];
/// What the person writes in the bar: where to go or, when it isn't a place, what to look for in Google. What looks like an
/// address that can't be opened, a path of this computer or a secret goes nowhere.
pub fn whereto(text: &str, folders: &[PathBuf]) -> Option<(Url, bool)> {
    if let Some(url) = address(text, folders) {
        return Some((url, true));
    }
    let text = text.trim();
    let mut all = text.split_whitespace();
    let (first, more) = (all.next()?, all.next().is_some());
    let bare = text.trim_start_matches(['"', '\'', '`']);
    let drive = matches!(bare.as_bytes(), [d, b':', b'/' | b'\\', ..] if d.is_ascii_alphabetic());
    let path = drive || bare.starts_with(['/', '\\']);
    let scheme =
        !more && first.starts_with(|c: char| c.is_ascii_alphabetic()) && first.contains(':');
    // «name:password@place».
    let secret = text.split_whitespace().any(|word| {
        let signed = word
            .rsplit_once('@')
            .is_some_and(|(who, _)| who.contains(':'));
        signed
            || KEYS
                .iter()
                .any(|k| word.trim_start_matches(['"', '\'', '`']).starts_with(k))
    });
    if path || scheme || secret || text.contains("://") || text.len() > 1000 {
        return None;
    }
    let url = Url::parse_with_params("https://www.google.com/search", [("q", text)]).ok()?;
    Some((url, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site(url: &str) -> Site {
        site_of(&Url::parse(url).unwrap(), |name| match name {
            "sneaky.example.com" => vec!["192.168.1.1".parse().unwrap()],
            _ => vec!["93.184.216.34".parse().unwrap()],
        })
    }

    #[test]
    fn each_address_is_somebodys() {
        for here in [
            "http://localhost:3000/a",
            "http://app.localhost/",
            "http://127.0.0.1:8080/",
            "http://127.9.9.9/",
            "http://[::1]:3000/",
            "http://2130706433/",
            "file:///C:/a/index.html",
            "blob:http://localhost:3000/x",
        ] {
            assert_eq!(site(here), Site::Here, "{here}");
        }
        for (home, key) in [
            ("http://192.168.1.1/", "192.168.1.1"),
            ("http://10.0.0.2:81/", "10.0.0.2:81"),
            ("http://169.254.169.254/", "169.254.169.254"),
            ("http://0.0.0.0:3000/", "0.0.0.0:3000"),
            ("http://[fd00::1]/", "[fd00::1]"),
            ("http://[::ffff:192.168.1.1]/", "[::ffff:c0a8:101]"),
            ("http://router/", "router"),
            ("http://nas.local/", "nas.local"),
            ("https://sneaky.example.com/", "sneaky.example.com"),
        ] {
            assert_eq!(site(home), Site::Home(key.into()), "{home}");
        }
        for (web, key) in [
            ("https://example.com/a", "example.com"),
            ("https://localhost.example.com/", "localhost.example.com"),
            ("https://example.com.:8443/", "example.com:8443"),
            ("blob:https://example.com/x", "example.com"),
        ] {
            assert_eq!(site(web), Site::Web(key.into()), "{web}");
        }
        assert_eq!(site("about:blank"), Site::Blank);
    }

    #[test]
    fn only_what_shows_something_of_the_folder_opens() {
        let at = std::env::temp_dir().join(format!("len-sites-{}", std::process::id()));
        let inside = at.join("in");
        std::fs::create_dir_all(&inside).unwrap();
        for file in ["in/index.html", "in/notes.txt", "in/.env.html", "out.html"] {
            std::fs::write(at.join(file), "x").unwrap();
        }
        let folders = [inside.clone()];
        let to = |text: &str| address(text, &folders).map(|u| u.to_string());
        let url = Url::from_file_path(inside.join("index.html")).unwrap();
        assert_eq!(to("index.html"), Some(url.to_string()));
        assert_eq!(to(url.as_str()), Some(url.to_string()));
        assert_eq!(
            to(&inside.join("index.html").to_string_lossy()),
            Some(url.to_string())
        );
        for no in [
            "notes.txt",
            ".env.html",
            "../out.html",
            r"\\server\share\a.html",
            "file://server/share/a.html",
            "gone",
        ] {
            assert_eq!(to(no), None, "{no}");
        }
        std::fs::remove_dir_all(&at).unwrap();
    }

    #[test]
    fn what_is_written_is_understood_as_people_write_it() {
        let to = |text: &str| address(text, &[]).map(|u| u.to_string());
        for (text, url) in [
            ("localhost:3000", "http://localhost:3000/"),
            (" 127.0.0.1:80/a ", "http://127.0.0.1/a"),
            ("example.com/a?b=c", "https://example.com/a?b=c"),
            ("HTTP://example.com", "http://example.com/"),
        ] {
            assert_eq!(to(text).as_deref(), Some(url), "{text}");
        }
        for no in [
            "",
            "how to cook",
            "word",
            "javascript:alert(1)",
            "data:text/html,x",
            "ms-settings:privacy",
            "https://a:b@example.com/",
            "about:blank",
            "edge://settings",
        ] {
            assert_eq!(to(no), None, "{no}");
        }
    }

    #[test]
    fn what_isnt_a_place_is_looked_for_and_a_secret_goes_nowhere() {
        let to = |text: &str| whereto(text, &[]).map(|(u, place)| (u.to_string(), place));
        let google = |q: &str| Some((format!("https://www.google.com/search?q={q}"), false));
        assert_eq!(to("google"), google("google"));
        assert_eq!(to(" cómo hacer pan "), google("c%C3%B3mo+hacer+pan"));
        assert_eq!(to("site:example.com pan"), google("site%3Aexample.com+pan"));
        assert_eq!(to("a & b"), google("a+%26+b"));
        assert_eq!(to("16:9"), google("16%3A9"));
        assert_eq!(to("google.com"), Some(("https://google.com/".into(), true)));
        for no in [
            "",
            "javascript:alert(1)",
            "ms-settings:privacy",
            "about:blank",
            "https://a:b@example.com/",
            "ana:hunter2@example.com",
            "my key ana:hunter2@example.com",
            "ghp_0123456789abcdef",
            "key sk-0123456789abcdef",
            r"C:\Users\ana\taxes 2026.pdf",
            r"\\server\share",
            "/etc/hosts",
            "see file:///C:/x",
        ] {
            assert_eq!(to(no), None, "{no}");
        }
    }
}
