//! End-to-end tests with no interpreter in the test harness.
#[path = "../compiler/temp.gran"]
mod temp;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;
use temp::Scratch;

fn gran(dir: &Path) -> Command {
    let mut cmd = Command::new(
        std::env::var_os("GRAN_TEST_BIN").unwrap_or_else(|| env!("CARGO_BIN_EXE_gran").into()),
    );
    cmd.current_dir(dir)
        .env_remove("CARGO_TARGET_DIR")
        .env("CARGO_INCREMENTAL", "0");
    cmd
}

fn invoke(dir: &Path, args: &[&str], ok: bool) -> String {
    let result = gran(dir).args(args).output().unwrap();
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert_eq!(
        result.status.success(),
        ok,
        "{args:?}: {stderr}\n{}",
        String::from_utf8_lossy(&result.stdout)
    );
    assert!(!stderr.contains("index out of bounds"));
    String::from_utf8(result.stdout).unwrap()
}

fn run(args: &[&str]) -> String {
    invoke(Path::new("."), args, true)
}

#[test]
fn legacy_scripts_and_loops() {
    for (source, expected) in [
        ("factorial.gran", "120"),
        ("a.gran", "100"),
        ("test.gran", "57"),
        ("examples/hello_world.gran", "Hello, World!"),
        ("examples/test.gran", "120"),
    ] {
        let output = run(&[source]);
        assert!(
            output.lines().any(|line| line == expected),
            "{source} should print {expected:?} on its own line, got {output:?}"
        );
    }
    let dir = Scratch::create().unwrap();
    fs::write(
        dir.0.join("with spaces.gran"),
        "var x=0; for (var i=0;i<10;i+=1) {if i%2==0 {continue;} if i>6 {break;} x+=i;} print(x);",
    )
    .unwrap();
    assert_eq!(invoke(&dir.0, &["with spaces.gran"], true).trim(), "9");
}

#[test]
fn documentation_examples() {
    let dir = Scratch::create().unwrap();
    for path in ["README.md", "LANGUAGE_SYNTAX.md", "docs/algorithms.md"] {
        let markdown = fs::read_to_string(path).unwrap().replace("\r\n", "\n");
        let mut snippets = markdown.split("```gran\n").skip(1).peekable();
        assert!(snippets.peek().is_some(), "no examples found in {path}");
        for (index, block) in snippets.enumerate() {
            let (source, _) = block.split_once("\n```").expect("unclosed GRAN example");
            eprintln!("running {path} example {}", index + 1);
            fs::write(dir.0.join("snippet.gran"), source).unwrap();
            invoke(&dir.0, &["run", "snippet.gran"], true);
        }
    }
}

#[test]
fn feature_examples() {
    assert_eq!(
        run(&["examples/json_data.gran"]).trim(),
        r#"{"available":true,"name":"tea","units":12}"#
    );
    assert_eq!(
        run(&["examples/csv_data.gran"]).lines().collect::<Vec<_>>(),
        ["name,units", "\"tea, green\",12", "coffee,7"]
    );
    assert_eq!(run(&["examples/transform.gran"]).trim(), "12");
    assert_eq!(run(&["examples/twoSum.gran"]).trim(), "0 1");
    assert_eq!(
        run(&["examples/routes.gran"]).trim(),
        "A -> C -> B -> D (6)"
    );
    assert!(run(&["run", "examples/features.gran"]).contains("Balance: 20"));
    let report = run(&[
        "run",
        "examples/inventory.gran",
        "--",
        "examples/receipts.tsv",
    ]);
    assert_eq!(
        report.lines().collect::<Vec<_>>(),
        ["cocoa\t9", "coffee\t12", "tea\t27"]
    );
    for (path, count) in [
        ("examples/features.gran", 1),
        ("examples/inventory.gran", 2),
        ("tests/stdlib.gran", 5),
        ("tests/formats.gran", 5),
        ("examples/transform.gran", 1),
        ("tests/algorithms.gran", 8),
        ("examples/twoSum.gran", 2),
        ("examples/api", 4),
        ("examples/site", 1),
        ("examples/desktop", 1),
        ("examples/notebook", 1),
    ] {
        assert!(run(&["test", path, "--release"]).contains(&format!("{count} passed")));
    }
}

#[test]
fn desktop_packages() {
    let tmp = Scratch::create().unwrap();
    let dest = tmp.0.join("portable notebook");
    let path = dest.to_str().unwrap();
    let args = ["package", "examples/notebook", "--locked", "-o", path];
    invoke(
        Path::new("."),
        &["package", "examples/site", "-o", path],
        false,
    );
    assert!(!dest.exists());
    assert_eq!(run(&args).trim(), path);
    assert!(dest.join("RUN.txt").is_file());
    if std::env::var("GRAN_TARGET").is_ok_and(|v| v == "wasm") {
        for file in [
            "app.wasm",
            "Launch.cmd",
            "runner.mjs",
            "desktop.mjs",
            "desktop.tcl",
            "windows-wasi.mjs",
        ] {
            assert!(dest.join(file).is_file());
        }
    } else {
        assert!(
            dest.join(format!("notebook{}", std::env::consts::EXE_SUFFIX))
                .is_file()
        );
    }
    fs::write(dest.join("RUN.txt"), "keep").unwrap();
    invoke(Path::new("."), &args, false);
    assert_eq!(fs::read_to_string(dest.join("RUN.txt")).unwrap(), "keep");
}

#[test]
fn release_contracts() {
    let dir = Scratch::create().unwrap();
    for (source, expected) in [
        ("fn f(n:Int) requires(n>0) {} f(0);", "requires"),
        (
            "fn f()->Int ensures(result>0){return -1;} print(f());",
            "ensures",
        ),
    ] {
        fs::write(dir.0.join("bad.gran"), source).unwrap();
        let result = gran(&dir.0)
            .args(["run", "bad.gran", "--release"])
            .output()
            .unwrap();
        let err = String::from_utf8_lossy(&result.stderr);
        assert!(!result.status.success());
        assert!(
            err.contains(&format!("{expected} failed in f at bad.gran:1")),
            "{err}"
        );
    }
}

#[test]
fn source_diagnostics() {
    let dir = Scratch::create().unwrap();
    for (bad, message) in [
        ("let n: Int = \"x\";", "mismatched types"),
        ("let n=1; n+=1;", "immutable"),
        ("let s=text(\"x\"); let t=s; print(s);", "moved value"),
        ("unsafe { print(1); }", "unsafe"),
        ("mod missing;", "missing module"),
        ("print(1];", "expected"),
    ] {
        fs::write(dir.0.join("err.gran"), format!("// café\r\n{bad}")).unwrap();
        let report = json::parse(&invoke(&dir.0, &["check", "err.gran", "--json"], false)).unwrap();
        assert!(
            report["diagnostics"]
                .members()
                .any(|d| d["line"] == 2 && d["message"].to_string().contains(message)),
            "{report}"
        );
    }
}

#[test]
fn agent_interfaces() {
    let outline = run(&["outline", "examples/transform.gran", "--json"]);
    assert!(outline.contains("report::select::positive"), "{outline}");
    let api = json::parse(&run(&["api", "--json"])).unwrap();
    for name in [
        "strings::split",
        "json::parse",
        "csv::stringify",
        "graphs::Graph::shortest_path",
        "structures::SegmentTree::query",
        "algorithms::lower_bound",
        "desktop::Window::input",
        "web::Router::get",
        "web::Router::route_async",
        "sqlite::Database::transaction",
        "tasks::run",
    ] {
        assert!(api["symbols"].members().any(|i| i["name"] == name));
    }
    assert!(run(&["outline", "examples/api", "--json"]).contains("Plan::annual"));
    let result = json::parse(&run(&["check", "examples/site", "--locked", "--json"])).unwrap();
    assert_eq!(result["ok"], true);
    assert!(run(&["emit", "factorial.gran"]).contains("fn factorial"));
}

#[test]
fn binary_file_operations() {
    let dir = Scratch::create().unwrap();
    fs::write(
        dir.0.join("binary.gran"),
        r#"fn main() -> AppResult {
            assert!(files::read_bytes("missing.bin").is_err());
            files::append_bytes("bytes.bin", &[1])?;
            files::write_bytes("bytes.bin", &[0, 255])?;
            files::append_bytes("bytes.bin", &[128, 13, 10])?;
            assert_eq!(files::read_bytes("bytes.bin")?, [0, 255, 128, 13, 10]);
            assert!(files::read("bytes.bin").is_err());
            Ok(())
        }"#,
    )
    .unwrap();
    invoke(&dir.0, &["binary.gran"], true);
    assert_eq!(
        fs::read(dir.0.join("bytes.bin")).unwrap(),
        [0, 255, 128, 13, 10]
    );
}

#[test]
fn templates_and_locks() {
    let dir = Scratch::create().unwrap();
    let go = |args: &[&str]| invoke(&dir.0, args, true);
    go(&["new", "hello"]);
    invoke(&dir.0, &["new", "hello"], false);
    invoke(&dir.0, &["check", "hello", "--locked"], false);
    go(&["check", "hello"]);
    assert_eq!(
        go(&["run", "hello", "--locked", "--", "Ada Lovelace"]).trim(),
        "Hello, Ada Lovelace!"
    );
    for kind in ["desktop", "web", "console", "lib"] {
        let name = format!("test-{kind}");
        go(&["new", &name, &format!("--{kind}")]);
        assert!(go(&["test", &name]).contains("1 passed"));
    }
    fs::write(
        dir.0.join("hello/Cargo.toml"),
        "[package]\nname='bad'\nmetadata=2\n",
    )
    .unwrap();
    invoke(&dir.0, &["check", "hello"], false);
}

#[test]
fn library_rebuilds() {
    let dir = Scratch::create().unwrap();
    let go = |args: &[&str]| invoke(&dir.0, args, true);
    go(&["new", "math-kit", "--lib"]);
    go(&["new", "app"]);
    fs::OpenOptions::new()
        .append(true)
        .open(dir.0.join("app/Cargo.toml"))
        .unwrap()
        .write_all(b"\n[dependencies]\nmath-kit={path='../math-kit'}\n")
        .unwrap();
    fs::write(
        dir.0.join("app/main.gran"),
        "let n=math_kit::double(6); print(f\"answer {n}\");",
    )
    .unwrap();
    assert_eq!(go(&["run", "app"]).trim(), "answer 12");
    assert!(Path::new(go(&["build", "math-kit"]).trim()).is_file());
    fs::write(
        dir.0.join("math-kit/lib.gran"),
        "pub fn double(n:Int)->Int {n*3}",
    )
    .unwrap();
    assert_eq!(go(&["run", "app"]).trim(), "answer 18");
    invoke(&dir.0, &["run", "math-kit"], false);
}

#[test]
fn console_and_files() {
    let mut pipe = gran(Path::new("."))
        .args(["run", "examples/console.gran"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    pipe.stdin
        .take()
        .unwrap()
        .write_all(b"red green\nblue\n")
        .unwrap();
    let result = pipe.wait_with_output().unwrap();
    assert_eq!(String::from_utf8(result.stdout).unwrap().trim(), "3");
    let dir = Scratch::create().unwrap();
    let sub = dir.0.join("nested");
    fs::create_dir(&sub).unwrap();
    for n in 0..200 {
        fs::write(sub.join(format!("{n}-café.txt")), "").unwrap();
    }
    fs::write(
        dir.0.join("storage.gran"),
        r#"
        fn main() -> AppResult {
            let file="nested/data.txt";
            files::write(file,"a\n")?;
            files::append(file,"b")?;
            let entries=files::entries("nested")?;
            assert_eq!(entries.len(),201);
            assert!(entries.iter().any(|p|p.ends_with("199-café.txt")));
            print(join(&files::read_lines(file)?, "/"));
            Ok(())
        }
    "#,
    )
    .unwrap();
    assert_eq!(invoke(&dir.0, &["storage.gran"], true).trim(), "a/b");
}

#[test]
fn bench() {
    let result = json::parse(&run(&[
        "bench",
        "examples/console.gran",
        "--iterations",
        "2",
        "--json",
        "--",
        "--text",
        "abc",
    ]))
    .unwrap();
    assert_eq!(result["samples"], 2);
    assert!(result["median_ms"].as_f64().unwrap() <= result["p95_ms"].as_f64().unwrap());
    invoke(Path::new("."), &["bench", "examples/site"], false);
}

#[test]
fn concurrent_checks_share_outputs() {
    let dir = Scratch::create().unwrap();
    let path = &dir.0;
    invoke(path, &["new", "app"], true);
    std::thread::scope(|s| {
        for _ in 0..4 {
            s.spawn(|| {
                let report = invoke(path, &["check", "app", "--json"], true);
                assert_eq!(json::parse(&report).unwrap()["ok"], true);
            });
        }
    });
    assert!(path.join("app/.gran/main.rs").is_file());
}

#[cfg(unix)]
#[test]
fn rejects_redirected_generated_directory() {
    let dir = Scratch::create().unwrap();
    let path = &dir.0;
    invoke(path, &["new", "app"], true);
    fs::create_dir(path.join("other")).unwrap();
    std::os::unix::fs::symlink(path.join("other"), path.join("app/.gran")).unwrap();
    let report = invoke(path, &["check", "app", "--json"], false);
    assert!(report.contains("symlink"));
    assert!(!path.join("other/main.rs").exists());
}

struct Server(Child, u16, Scratch);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn serve(path: &str) -> Server {
    let bin = PathBuf::from(run(&["build", path, "--locked"]).trim());
    start_server(&bin, None)
}

fn start_server(bin: &Path, database: Option<&Path>) -> Server {
    let tmp = Scratch::create().unwrap();
    let mut cmd = if bin.extension().is_some_and(|s| s == "wasm") {
        let mut c = Command::new("node");
        c.arg("--disable-warning=ExperimentalWarning")
            .arg("granlang/runner.mjs")
            .arg(bin)
            .args(["serve", "0"]);
        c
    } else {
        let mut c = Command::new(bin);
        c.env("GRAN_ADDR", "127.0.0.1:0");
        c
    };
    if let Some(path) = database {
        cmd.env("GRAN_TASKS_DB", path);
    }
    let log = tmp.0.join("log");
    let file = fs::File::create(&log).unwrap();
    let child = cmd
        .stdout(file.try_clone().unwrap())
        .stderr(file)
        .spawn()
        .unwrap();
    let mut server = Server(child, 0, tmp);
    for _ in 0..200 {
        // The server may still be writing the address (even part of the port).
        // Only accept a complete readiness line from either runtime.
        let output = fs::read_to_string(&log).unwrap();
        for line in output.split_inclusive('\n') {
            if line.ends_with('\n') && line.starts_with("Listening on ") {
                server.1 = line.trim_end().rsplit(':').next().unwrap().parse().unwrap();
                return server;
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("server failed: {}", fs::read_to_string(log).unwrap());
}

fn request(port: u16, method: &str, path: &str, body: &[u8]) -> (u16, String, String) {
    request_with_type(
        port,
        method,
        path,
        body,
        "application/x-www-form-urlencoded",
    )
}

fn request_with_type(
    port: u16,
    method: &str,
    path: &str,
    body: &[u8],
    kind: &str,
) -> (u16, String, String) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    write!(stream,"{method} {path} HTTP/1.0\r\nHost: localhost\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();
    stream.write_all(body).unwrap();
    let mut reader = BufReader::new(stream);
    let mut lines = String::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
            break;
        }
        lines.push_str(&line);
    }
    let status = lines.split_whitespace().nth(1).unwrap().parse().unwrap();
    let text = read_body(&mut reader, &lines)
        .unwrap_or_else(|err| panic!("{method} {path} returned {status}: {err}"));
    (status, lines.to_lowercase(), text)
}

fn read_body(reader: &mut impl Read, headers: &str) -> std::io::Result<String> {
    // Early rejection of a large upload may reset the connection after the
    // response. Stop at the declared byte count and still fail on a short read.
    let length = headers.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("content-length")
            .then(|| value.trim().parse::<usize>().unwrap())
    });
    if let Some(n) = length {
        let mut body = vec![0; n];
        reader.read_exact(&mut body)?;
        return String::from_utf8(body).map_err(std::io::Error::other);
    }
    let mut body = String::new();
    reader.read_to_string(&mut body)?;
    Ok(body)
}

#[test]
fn http_body_framing() {
    let headers = "Content-Length: 2\r\n";
    let mut input = "éextra".as_bytes();
    assert_eq!(read_body(&mut input, headers).unwrap(), "é");
    assert_eq!(input, b"extra");
    assert_eq!(
        read_body(&mut &b"x"[..], headers).unwrap_err().kind(),
        std::io::ErrorKind::UnexpectedEof
    );
    assert_eq!(read_body(&mut &b"ok"[..], "").unwrap(), "ok");
}

#[test]
fn tasks_api() {
    if std::env::var("GRAN_TARGET").as_deref() == Ok("wasm") {
        let message = invoke(
            Path::new("."),
            &["check", "examples/tasks", "--wasm", "--json"],
            false,
        );
        assert!(message.contains("require --native"), "{message}");
        return;
    }
    assert!(
        run(&[
            "test",
            "examples/tasks",
            "--native",
            "--locked",
            "--release"
        ])
        .contains("2 passed")
    );
    let bin = PathBuf::from(run(&["build", "examples/tasks", "--native", "--locked"]).trim());
    let tmp = Scratch::create().unwrap();
    let path = tmp.0.join("data file.sqlite3");
    let server = start_server(&bin, Some(&path));
    let send = |port, method: &str, url: &str, body: &str| {
        request_with_type(
            port,
            method,
            url,
            body.as_bytes(),
            "application/json; charset=utf-8",
        )
    };
    let port = server.1;
    assert_eq!(send(port, "GET", "/tasks", "").2, "[]");
    assert_eq!(request(port, "POST", "/tasks", b"{}").0, 415);
    let bad = send(port, "POST", "/tasks", "{");
    assert_eq!(bad.0, 400);
    assert_eq!(json::parse(&bad.2).unwrap()["line"], 1);
    for body in [
        r#"{"title":" "}"#,
        r#"{"title":1}"#,
        r#"{"title":"x","id":3}"#,
    ] {
        assert_eq!(send(port, "POST", "/tasks", body).0, 422);
    }
    let created = send(
        port,
        "POST",
        "/tasks",
        r#"{"title":"  O'Brien \"test\" ✓ "}"#,
    );
    assert_eq!(created.0, 201);
    assert_eq!(
        json::parse(&created.2).unwrap()["title"],
        "O'Brien \"test\" ✓"
    );
    assert_eq!(send(port, "GET", "/tasks/1", "").2, created.2);
    assert_eq!(send(port, "GET", "/tasks/-1", "").0, 400);
    let denied = send(port, "POST", "/tasks/1", "");
    assert_eq!(denied.0, 405);
    assert!(denied.1.contains("allow: delete, get, put"));
    assert_eq!(
        send(port, "PUT", "/tasks/1", r#"{"title":"updated"}"#).0,
        200
    );
    std::thread::scope(|scope| {
        let jobs: Vec<_> = (0..8)
            .map(|_| scope.spawn(|| send(port, "POST", "/tasks", r#"{"title":"parallel"}"#)))
            .collect();
        let mut ids = std::collections::HashSet::new();
        for job in jobs {
            let response = job.join().unwrap();
            assert_eq!(response.0, 201);
            assert!(ids.insert(json::parse(&response.2).unwrap()["id"].as_u64().unwrap()));
        }
    });
    drop(server);
    let restarted = start_server(&bin, Some(&path));
    let port = restarted.1;
    assert_eq!(
        json::parse(&send(port, "GET", "/tasks", "").2)
            .unwrap()
            .len(),
        9
    );
    assert_eq!(
        json::parse(&send(port, "GET", "/tasks/1", "").2).unwrap()["title"],
        "updated"
    );
    assert_eq!(send(port, "DELETE", "/tasks/1", "").0, 204);
    assert_eq!(send(port, "GET", "/tasks/1", "").0, 404);
    assert_eq!(send(port, "DELETE", "/tasks/1", "").0, 404);
}

#[test]
fn api_routes() {
    let server = serve("examples/api");
    for (method, path, status, body) in [
        ("GET", "/health", 200, "ok"),
        ("GET", "/plans/team?ref=test", 200, "72000"),
        ("GET", "/missing", 404, "not found"),
        ("POST", "/health", 405, "method not allowed"),
    ] {
        let (actual, headers, text) = request(server.1, method, path, b"");
        assert_eq!(actual, status);
        assert!(headers.contains("application/json"));
        assert!(text.contains(body), "{text}");
    }
}

#[test]
fn fullstack_round_trip() {
    let server = serve("examples/pressroom");
    let port = server.1;
    let (status, headers, html) = request(port, "GET", "/", b"");
    assert_eq!(status, 200);
    assert!(headers.contains("default-src 'self'"));
    assert!(html.contains("/_gran/client.js") && html.contains("/_gran/client.css"));
    let (_, headers, script) = request(port, "GET", "/_gran/client.js", b"");
    assert!(headers.contains("text/javascript"));
    assert!(script.contains("sourceMappingURL"));
    assert!(!script.contains("tiny_http") && !script.contains("fn quote(req"));
    let (_, headers, style) = request(port, "GET", "/_gran/client.css", b"");
    assert!(headers.contains("text/css") && style.contains(".result"));
    assert_eq!(request(port, "GET", "/main.gran", b"").0, 404);
    assert_eq!(
        request(port, "GET", "/api/stock", b"").2,
        r#"{"available":"500"}"#
    );
    let send = |body: &str| {
        request_with_type(
            port,
            "POST",
            "/api/quote",
            body.as_bytes(),
            "application/json; charset=utf-8",
        )
    };
    assert_eq!(request(port, "POST", "/api/quote", b"{}").0, 415);
    assert_eq!(send("{").0, 400);
    for bad in [
        r#"{"copies":10,"color":true}"#,
        r#"{"copies":"10","color":"true"}"#,
        r#"{"copies":"01","color":false}"#,
        r#"{"copies":"9223372036854775808","color":false}"#,
        r#"{"copies":"2","color":false,"rate":"0"}"#,
        r#"{"copies":"3"}"#,
        r#"{"copies":"0","color":false}"#,
        r#"{"copies":"501","color":true}"#,
    ] {
        assert_eq!(send(bad).0, 422, "{bad}");
    }
    for (body, expected) in [
        (
            r#"{"copies":"1","color":false}"#,
            r#"{"service":"Black ink","total":"14"}"#,
        ),
        (
            r#"{"color":true,"copies":"500"}"#,
            r#"{"service":"Full color","total":"2512"}"#,
        ),
    ] {
        let (status, headers, data) = send(body);
        assert_eq!(status, 200);
        assert!(headers.contains("application/json"));
        assert_eq!(data, expected);
    }
}

#[test]
fn fullstack_starter_rebuilds_shared_rules() {
    let tmp = Scratch::create().unwrap();
    invoke(&tmp.0, &["new", "studio", "--fullstack"], true);
    let project = tmp.0.join("studio");
    let file = project.join("shared.gran");
    let original = fs::read_to_string(&file).unwrap();
    let mut last = String::new();
    for (limit, status) in [(100, 200), (8, 422)] {
        fs::write(&file, original.replace("<= 100;", &format!("<= {limit};"))).unwrap();
        let binary = invoke(&project, &["build", "."], true);
        let app = start_server(Path::new(binary.trim()), None);
        let script = request(app.1, "GET", "/_gran/client.js", b"").2;
        assert_ne!(script, last);
        assert!(script.contains(&format!("s.push({limit}n)")));
        last = script;
        let result = request_with_type(
            app.1,
            "POST",
            "/double",
            br#"{"count":"9"}"#,
            "application/json",
        );
        assert_eq!(result.0, status);
    }
}

#[test]
fn fullstack_rejects_server_imports_and_incompatible_records() {
    let dir = Scratch::create().unwrap();
    for name in ["Cargo.toml", "main.gran", "shared.gran", "client.gran"] {
        fs::copy(Path::new("examples/pressroom").join(name), dir.0.join(name)).unwrap();
    }
    let client = dir.0.join("client.gran");
    for (file, bad, expected) in [
        (
            "client.gran",
            "mod main; fn main() {}",
            "cannot import modules",
        ),
        (
            "client.gran",
            "use sqlite::Database; fn main() {}",
            "cannot import modules",
        ),
        ("shared.gran", "mod main;", "cannot import modules"),
        (
            "shared.gran",
            "struct Invalid { cost: Float }",
            "shared fields must be",
        ),
    ] {
        fs::write(&client, "fn main() {}").unwrap();
        fs::write(dir.0.join(file), bad).unwrap();
        let out = gran(&dir.0).args(["check", "."]).output().unwrap();
        let message = String::from_utf8_lossy(&out.stderr);
        assert!(
            !out.status.success() && message.contains(expected),
            "{message}"
        );
        assert!(!dir.0.join(".gran/main.rs").exists());
    }
}

#[test]
fn web_routes() {
    let server = serve("examples/site");
    let port = server.1;
    let (status, headers, text) = request(port, "POST", "/", b"source=%3Ctag%3E+tea+tea+%C3%A9");
    assert_eq!(status, 200);
    assert!(headers.contains("frame-ancestors 'none'"));
    assert!(text.contains("&lt;tag&gt; tea tea é"));
    assert!(!text.contains("<tag>"));
    assert!(
        request(port, "GET", "/style.css", b"")
            .1
            .contains("text/css")
    );
    assert!(
        request(port, "PUT", "/", b"")
            .1
            .contains("allow: get, post")
    );
    for bad in [
        "source=%zz",
        "source=%ff",
        "source=a&source=b",
        "source=%00",
        "missing=1",
    ] {
        assert_eq!(request(port, "POST", "/", bad.as_bytes()).0, 400);
    }
    assert_eq!(request(port, "POST", "/", b"\xff").0, 400);
    let (status, headers, body) = request(port, "POST", "/", &vec![b'a'; 65537]);
    assert_eq!(status, 413);
    assert!(headers.contains("content-length: 14"));
    assert_eq!(body, "Body too large");
    std::thread::scope(|scope| {
        for i in 0..4 {
            scope.spawn(move || {
                for n in 0..6 {
                    let value = format!("request-{i}-{n}");
                    let (_, _, page) =
                        request(port, "POST", "/", format!("source={value}").as_bytes());
                    assert!(page.contains(&format!(">{value}</textarea>")));
                }
            });
        }
    });
    assert!(server.2.0.exists());
}
