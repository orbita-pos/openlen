//! What an agent leaves when it is closed.
#![cfg(windows)]

use len_desktop::acp::Tree;
use std::{
    fs,
    process::{Command, Stdio},
    time::Duration,
};

#[test]
fn once_it_is_closed_nothing_it_started_holds_its_folder() {
    let dir = std::env::temp_dir().join(format!("len-tree-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    for n in 0..5 {
        let (at, aside) = (dir.join(format!("{n}")), dir.join(format!("{n}.gone")));
        fs::create_dir(&at).unwrap();
        // What it starts is started once it is held.
        let mut agent = Command::new("cmd");
        agent.args([
            "/d",
            "/c",
            "set /p go= & for /l %i in (1,1,8) do @start /b ping -n 60 127.0.0.1",
        ]);
        agent
            .current_dir(&at)
            .stdin(Stdio::piped())
            .stdout(Stdio::null());
        let mut agent = agent.spawn().unwrap();
        let go = agent.stdin.take();
        let tree = Tree::hold(agent, true).unwrap();
        drop(go);
        std::thread::sleep(Duration::from_millis(600));
        assert!(fs::rename(&at, &aside).is_err(), "nothing was started");
        tree.kill();
        fs::rename(&at, &aside).unwrap();
    }
    fs::remove_dir_all(&dir).unwrap();
}
