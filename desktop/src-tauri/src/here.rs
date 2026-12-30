//! What the person has running on this computer that can be looked at in the browser. Only the ports that the tools for building
//! pages use are tried: others may be a database's, that takes a stranger's call badly.

use serde::Serialize;
use std::{
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream},
    time::{Duration, Instant},
};

const PORTS: [u16; 38] = [
    1234, 1313, 3000, 3001, 3002, 3003, 3004, 3005, 3333, 4000, 4173, 4200, 4321, 4322, 5000, 5001,
    5173, 5174, 5175, 5176, 5177, 5500, 5501, 6006, 7000, 8000, 8001, 8008, 8080, 8081, 8082, 8787,
    8788, 8888, 9000, 9001, 9080, 9966,
];
const REACH: Duration = Duration::from_millis(250);
const ANSWER: Duration = Duration::from_millis(1500);
const MOST: usize = 16 * 1024;

/// A page of this computer's. Its title is the page's own word.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Here {
    pub port: u16,
    pub title: String,
}

pub fn pages() -> Vec<Here> {
    pages_at(&PORTS)
}
/// All at once: the ones where nobody answers take as long as they are waited for.
pub fn pages_at(ports: &[u16]) -> Vec<Here> {
    std::thread::scope(|s| {
        let all: Vec<_> = ports.iter().map(|p| s.spawn(move || page_at(*p))).collect();
        all.into_iter()
            .filter_map(|one| one.join().ok().flatten())
            .collect()
    })
}

fn page_at(port: u16) -> Option<Here> {
    // Some tools only listen in one of the two.
    let own: [IpAddr; 2] = [Ipv4Addr::LOCALHOST.into(), Ipv6Addr::LOCALHOST.into()];
    let mut call = own
        .into_iter()
        .find_map(|ip| TcpStream::connect_timeout(&SocketAddr::new(ip, port), REACH).ok())?;
    call.set_write_timeout(Some(REACH)).ok()?;
    let ask = format!(
        "GET / HTTP/1.1\r\nHost: localhost:{port}\r\nAccept: text/html\r\nConnection: close\r\n\r\n"
    );
    call.write_all(ask.as_bytes()).ok()?;
    let until = Instant::now() + ANSWER;
    let (mut said, mut piece) = (Vec::new(), [0; 4096]);
    while said.len() < MOST {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() || call.set_read_timeout(Some(left)).is_err() {
            break;
        }
        match call.read(&mut piece) {
            Ok(n) if n > 0 => said.extend_from_slice(&piece[..n]),
            _ => break,
        }
    }
    // One that is still being made hasn't said a word yet: it is there all the same.
    if said.is_empty() {
        let title = String::new();
        return (Instant::now() >= until).then_some(Here { port, title });
    }
    let title = title_of(&String::from_utf8_lossy(&said))?;
    Some(Here { port, title })
}

/// Its title, or nothing when that isn't a page.
fn title_of(said: &str) -> Option<String> {
    let (head, body) = said.split_once("\r\n\r\n").unwrap_or((said, ""));
    let head = head.to_ascii_lowercase();
    let status = head.strip_prefix("http/1.")?.split(' ').nth(1)?;
    let page = head
        .lines()
        .any(|l| l.starts_with("content-type:") && l.contains("html"));
    if !page && !status.starts_with('3') {
        return None;
    }
    // Same length: only ASCII changes.
    let low = body.to_ascii_lowercase();
    let title = low.find("<title").and_then(|at| {
        let from = at + low[at..].find('>')? + 1;
        Some(&body[from..from + low[from..].find("</title")?])
    });
    let title = title.unwrap_or_default().split_whitespace();
    let title = title.collect::<Vec<_>>().join(" ");
    Some(title.chars().take(80).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn serve(says: &'static str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for call in listener.incoming() {
                let mut call = call.unwrap();
                let _ = call.read(&mut [0; 1024]);
                let _ = call.write_all(says.as_bytes());
            }
        });
        port
    }

    #[test]
    fn only_pages_are_told_with_their_title() {
        let page = serve(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<head><TITLE>My\n shop ñ</title>",
        );
        let moves = serve("HTTP/1.1 307 Temporary Redirect\r\nLocation: /es\r\n\r\n");
        let data = serve("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{}");
        let other = serve("5.7.1-log mysql_native_password");
        let free = TcpListener::bind("127.0.0.1:0").unwrap();
        let nobody = free.local_addr().unwrap().port();
        drop(free);
        let one = |port, title: &str| Here {
            port,
            title: title.into(),
        };
        assert_eq!(
            pages_at(&[page, moves, data, other, nobody]),
            [one(page, "My shop ñ"), one(moves, "")]
        );
    }
}
