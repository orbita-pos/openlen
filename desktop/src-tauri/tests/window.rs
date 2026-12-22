use len_desktop::{links::is_web, own_page};
use tauri::Url;

fn page(url: &str) -> bool {
    let dev = Url::parse("http://127.0.0.1:1420").unwrap();
    own_page(&Url::parse(url).unwrap(), Some(&dev))
}

#[test]
fn only_its_own_pages() {
    assert!(page("http://tauri.localhost/index.html"));
    assert!(page("tauri://localhost/"));
    assert!(page("http://127.0.0.1:1420/"));
    for other in [
        "https://openlen.com/",
        "https://tauri.localhost.example.com/",
        "http://tauri.localhost:8080/",
        "http://127.0.0.1:3000/",
        "file:///C:/Windows/win.ini",
        "javascript:alert(1)",
        "data:text/html,x",
    ] {
        assert!(!page(other), "{other}");
    }
}

#[test]
fn only_web_pages_leave_for_the_browser() {
    let web = |u: &str| is_web(&Url::parse(u).unwrap());
    assert!(web("https://openlen.com/a?b=c#d"));
    assert!(web("http://127.0.0.1:3000/"));
    for other in [
        "file:///C:/Windows/System32/calc.exe",
        "ms-settings:privacy",
        "javascript:alert(1)",
        "data:text/html,x",
        "search-ms:query=x",
        "https://openlen.com@example.com/",
        "https://user:word@example.com/",
    ] {
        assert!(!web(other), "{other}");
    }
}
