use len_desktop::{eligible, option};
use serde_json::{json, Value};
use std::{
    env,
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::mpsc,
    time::{Duration, Instant},
};

struct Adapter(Child);
impl Drop for Adapter {
    fn drop(&mut self) {
        drop(self.0.stdin.take());
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mode = env::args().nth(1).unwrap_or_default();
    if !matches!(mode.as_str(), "initialize" | "account" | "read") {
        return Err("initialize | account | read".into());
    }
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()?;
    let cwd = root.to_str().ok_or("cwd")?.trim_start_matches(r"\\?\");
    let cli = std::path::PathBuf::from(env::var("USERPROFILE")?).join(".local/bin/claude.exe");
    if mode != "initialize" {
        let status = Command::new(&cli)
            .args(["auth", "status", "--json"])
            .current_dir(cwd)
            .output()?;
        let account: Value = serde_json::from_slice(&status.stdout)?;
        let overrides = env::vars_os().any(|(k, _)| {
            let k = k.to_string_lossy().to_uppercase();
            k.starts_with("ANTHROPIC_")
                || k.starts_with("CLAUDE_CODE_USE_")
                || k == "CLAUDE_CODE_OAUTH_TOKEN"
        });
        if !status.status.success() || !eligible(&account, overrides) {
            return Err("Suscripción no confirmada. Cero prompts.".into());
        }
        println!("Claude.ai: plan personal detectado");
        if mode == "account" {
            return Ok(());
        }
    }
    let mut adapter = Adapter(
        Command::new("node")
            .current_dir(cwd)
            .arg(
                ".cache/len-probe/node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js",
            )
            .env("CLAUDE_CODE_EXECUTABLE", cli)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?,
    );
    let output = adapter.0.stdout.take().unwrap();
    let input = adapter.0.stdin.as_mut().unwrap();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let mut call = |id: u8,
                    method: &str,
                    params: Value|
     -> Result<Value, Box<dyn std::error::Error>> {
        writeln!(
            input,
            "{}",
            json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})
        )?;
        let deadline = Instant::now() + Duration::from_secs(90);
        let mut chunks = 0;
        let mut tools = std::collections::HashSet::new();
        let mut completed = false;
        loop {
            let v: Value = serde_json::from_str(
                &rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))?,
            )?;
            if v["method"] == "session/update" {
                let u = &v["params"]["update"];
                if u["sessionUpdate"] == "agent_message_chunk" {
                    chunks += 1
                }
                if let Some(key) = u["toolCallId"].as_str() {
                    if u["_meta"]["claudeCode"]["toolName"] == "mcp__openlen__list_projects" {
                        tools.insert(key.to_owned());
                    }
                    if u["status"] == "completed" && tools.contains(key) {
                        completed = true
                    }
                }
            } else if v.get("method").is_some() && v.get("id").is_some() {
                let mut reply = json!({"jsonrpc":"2.0","id":v["id"]});
                if v["method"] == "session/request_permission" {
                    let p = &v["params"];
                    if let Some(key) = p["toolCall"]["toolCallId"].as_str() {
                        if p["toolCall"]["_meta"]["claudeCode"]["toolName"]
                            == "mcp__openlen__list_projects"
                        {
                            tools.insert(key.to_owned());
                        }
                    }
                    reply["result"] = json!({"outcome":match option(p){Some(o)=>json!({"outcome":"selected","optionId":o}),None=>json!({"outcome":"cancelled"})}});
                } else {
                    reply["error"] = json!({"code":-32601,"message":"Unsupported"})
                }
                writeln!(input, "{reply}")?;
            } else if v["id"] == id {
                if v.get("error").is_some() {
                    return Err(format!("ACP {method}: {}", v["error"]["code"]).into());
                }
                if id == 3 {
                    println!("Fragmentos: {chunks}. list_projects completada: {completed}");
                    if !completed || chunks == 0 || v["result"]["stopReason"] != "end_turn" {
                        return Err("Lectura no verificada".into());
                    }
                }
                return Ok(v["result"].clone());
            }
        }
    };
    let init = call(
        1,
        "initialize",
        json!({"protocolVersion":1,"clientCapabilities":{},"clientInfo":{"name":"len-probe","version":"0.1.0"}}),
    )?;
    if init["protocolVersion"] != 1 {
        return Err("Versión ACP inesperada".into());
    }
    println!(
        "ACP 1 inicializado. Reanudar: {}",
        init["agentCapabilities"]["loadSession"]
    );
    if mode == "initialize" {
        return Ok(());
    }
    let session = call(2, "session/new", json!({"cwd":cwd,"mcpServers":[]}))?;
    let sid = session["sessionId"].as_str().ok_or("sessionId")?;
    call(
        3,
        "session/prompt",
        json!({"sessionId":sid,"prompt":[{"type":"text","text":"Call only mcp__openlen__list_projects once, read only. Use no other tools. Return only the number of projects in that page or unavailable."}]}),
    )?;
    Ok(())
}
