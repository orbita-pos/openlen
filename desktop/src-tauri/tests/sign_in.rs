use len_desktop::sign_in::SignIn;
use std::{
    process::Command,
    sync::Arc,
    time::{Duration, Instant},
};

fn node(script: &str) -> Result<(), &'static str> {
    SignIn::default().run(command("node", &["-e", script]))
}
fn command(program: &str, args: &[&str]) -> Command {
    let mut command = Command::new(program);
    command.args(args);
    command
}

#[test]
fn it_ends_as_the_program_does() {
    assert_eq!(node(""), Ok(()));
    assert_eq!(node("process.exit(1)"), Err("signInFailed"));
    let missing = SignIn::default().run(command("this-does-not-exist", &[]));
    assert_eq!(missing, Err("notInstalled"));
}

#[test]
fn cancelling_closes_it_but_not_what_it_opened() {
    let file = std::env::temp_dir().join(format!("len-sign-in-{}", std::process::id()));
    let path = file.to_string_lossy().replace('\\', "/");
    // «The browser»: it writes its own number down once it is up, and would outlive the sign-in.
    let script = format!(
        "const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{{}},8000)'],{{detached:true,stdio:'ignore'}});require('fs').writeFileSync('{path}',process.pid+' '+c.pid);setInterval(()=>{{}},1e3)"
    );
    let sign_in = Arc::new(SignIn::default());
    let waiting = {
        let sign_in = sign_in.clone();
        std::thread::spawn(move || sign_in.run(command("node", &["-e", &script])))
    };
    let limit = Instant::now() + Duration::from_secs(10);
    let pids = loop {
        match std::fs::read_to_string(&file) {
            Ok(p) if p.contains(' ') => break p,
            _ => assert!(Instant::now() < limit),
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let _ = std::fs::remove_file(&file);
    sign_in.cancel();
    assert_eq!(waiting.join().unwrap(), Err("cancelled"));
    let alive = |pid: &str| {
        let out = Command::new("tasklist")
            .args(["/NH", "/FI", &format!("PID eq {pid}")])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).contains(pid)
    };
    let (own, browser) = pids.split_once(' ').unwrap();
    assert!(!alive(own));
    assert!(alive(browser), "the browser was closed with it");
}

#[test]
fn cancelled_while_it_gets_ready_it_never_opens() {
    let sign_in = SignIn::default();
    let file = std::env::temp_dir().join(format!("len-sign-in-no-{}", std::process::id()));
    let path = file.to_string_lossy().replace('\\', "/");
    let done = sign_in.run_once(|| {
        sign_in.cancel();
        let script = format!("require('fs').writeFileSync('{path}','')");
        Ok(command("node", &["-e", &script]))
    });
    assert_eq!(done, Err("cancelled"));
    assert!(!file.exists());
    assert_eq!(sign_in.run_once(|| Err("notApart")), Err("notApart"));
    assert_eq!(sign_in.run(command("node", &["-e", ""])), Ok(()));
}
