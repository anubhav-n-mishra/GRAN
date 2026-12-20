#[path = "../compiler/temp.gran"]
mod temp;
use std::fs;
use std::process::{Command, Output};

fn gran() -> Command {
    let mut cmd = Command::new(
        std::env::var_os("GRAN_TEST_BIN").unwrap_or_else(|| env!("CARGO_BIN_EXE_gran").into()),
    );
    cmd.env_remove("CARGO_TARGET_DIR");
    cmd
}
fn source(text: impl AsRef<[u8]>, args: &[&str]) -> Output {
    let dir = temp::Scratch::create().unwrap();
    let path = dir.0.join("case.gran");
    fs::write(&path, text).unwrap();
    gran().args(args).arg(path).output().unwrap()
}
fn success(output: Output) -> String {
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}
fn rejects(text: impl AsRef<[u8]>, msg: &str) {
    let output = source(text, &["run", "--reference"]);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(1), "{stderr}");
    assert!(output.stdout.is_empty());
    assert!(stderr.contains(msg), "{stderr} missing {msg}")
}

fn with_input(args: &[&str], input: &str) -> Output {
    use std::io::Write;
    use std::process::Stdio;
    let mut child = gran()
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

#[test]
fn live_editor_checks() {
    for (mode, file, source) in [
        (
            "--reference",
            "examples/core.gran",
            "fn main() { print(missing); }",
        ),
        (
            "--web",
            "examples/core_daymark.gran",
            "fn main() { ui::text(5); }",
        ),
        (
            "--fullstack",
            "examples/pressroom/client.gran",
            "fn main() { print(missing); }",
        ),
        (
            "--fullstack",
            "examples/pressroom/shared.gran",
            "struct Bad { x: Float }",
        ),
    ] {
        let saved = fs::read(file).unwrap();
        let output = with_input(&["check", "--stdin", mode, file, "--json"], source);
        assert!(!output.status.success());
        let result = json::parse(&String::from_utf8(output.stdout).unwrap()).unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["diagnostics"][0]["level"], "error");
        assert_eq!(fs::read(file).unwrap(), saved);
    }
    let args = ["check", "--stdin", "examples/hello_world.gran", "--json"];
    assert!(with_input(&args, "print(1);").status.success());
    assert!(!with_input(&args, "print(").status.success());
}

#[test]
fn reference_debug_steps() {
    let cmds = [
        r#"{"action":"continue","breakpoints":{"core.gran":[4]}}"#,
        r#"{"action":"stepIn"}"#,
        r#"{"action":"stepOut"}"#,
        r#"{"action":"next"}"#,
        r#"{"action":"continue"}"#,
    ];
    let log = success(with_input(
        &["debug", "--reference", "examples/core.gran"],
        &cmds.join("\n"),
    ));
    let events = log
        .lines()
        .map(|line| json::parse(line).unwrap())
        .collect::<Vec<_>>();
    let stops = events
        .iter()
        .filter(|e| e["event"] == "stopped")
        .collect::<Vec<_>>();
    assert_eq!(stops.len(), 4);
    assert_eq!(stops[0]["breakpoint"], true);
    assert_eq!(stops[0]["frames"][0]["variables"][0]["name"], "n");
    assert_eq!(stops[1]["frames"][0]["name"], "factorial");
    assert_eq!(stops[1]["frames"][1]["name"], "main");
    assert_eq!(stops[2]["frames"][0]["line"], 5);
    assert_eq!(stops[3]["frames"][0]["line"], 3);
    assert_eq!(events.last().unwrap()["text"], "720");
}

#[test]
fn comparison_with_selected_backend() {
    for (file, expected) in [
        ("examples/core.gran", "1\n2\n6\n24\n120\n720\n"),
        ("examples/core_trace.gran", "14\n"),
    ] {
        let reference = success(gran().args(["run", "--reference", file]).output().unwrap());
        assert_eq!(reference, expected);
        assert_eq!(
            reference,
            success(gran().args(["run", file]).output().unwrap())
        );
    }
}
#[test]
fn inspection_and_no_evaluation_during_check() {
    let text = "fn main() { print(3 / 0) }";
    for (stage, needle) in [
        ("tokens", "start: 18"),
        ("ast", "Op(\"/\""),
        ("hir", "Int"),
        ("mir", "0002 Do"),
    ] {
        let dump = success(source(text, &["inspect", stage]));
        assert!(dump.contains(needle), "{dump}");
    }
    assert_eq!(success(source(text, &["check", "--reference"])), "");
    rejects(text, "case.gran:1:21: division by zero");
}
#[test]
fn values_scopes_and_left_to_right() {
    let program = r#"
 fn trace(n: Int) -> Int { print(n); return n }
 fn main(){
 /* /* nested */ comment */
 let π = 8;
 if !false { let π = π - 2 - 1; print(π); }
 print(π);
 print(trace(2) + trace(3) * (4 + 1));
 print(-7 / 2);
 print(-7 % 2);
 print("hé\nllo" != "hello");
 print(1 >= 2);
 print(3 > 2);
 var i = 0;
 while i < 3 { i = i + 1; }
 print(i == 3);
 return
 }"#;
    assert_eq!(
        success(source(program, &["run", "--reference"])),
        "5\n8\n2\n3\n17\n-3\n-1\ntrue\nfalse\ntrue\ntrue\n"
    );
}
#[test]
fn failures_before_effects() {
    for (stmt, msg) in [
        ("let x=0; x=1", "immutable"),
        ("let x=1; let x=2", "duplicate"),
        ("let x=x", "unknown binding"),
        ("if true {let y=1;} print(y)", "unknown binding"),
        ("let x: Bool=1", "expected Bool"),
        ("var x=1; x=false", "expected Int"),
        ("if 1 {}", "expected Bool"),
        ("while 2 {}", "expected Bool"),
        ("print(1+false)", "operator"),
        ("print(!0)", "operator"),
        ("print(true == 1)", "operator"),
        ("print(1,2)", "print expects"),
        ("unknown()", "unknown function"),
        ("main(1)", "expects 0"),
        ("return 1", "expected Unit"),
        ("return;print(1)", "unreachable"),
        ("print(9223372036854775808)", "i64 range"),
        ("print(\"\\q\")", "escape"),
        ("let a=;", "identifier"),
        ("let x=1 print(x)", "expected ';'"),
        ("print(3 4)", "unexpected token"),
        ("print(1 @ 2)", "unexpected token"),
        ("print(\"broken)", "unterminated"),
        ("/*", "unterminated"),
    ] {
        rejects(format!("fn main(){{ print(42); {stmt} }}"), msg)
    }
    for (program, msg) in [
        ("", "expected fn main"),
        ("fn main(){} fn main(){}", "duplicate function"),
        ("fn main(x:Int){}", "main must"),
        ("fn main(){", "unclosed delimiter"),
        ("fn main(){} fn f(x:Int,x:Int){}", "duplicate binding"),
        ("fn main(){f(false)} fn f(x:Int){}", "expected Int"),
        (
            "fn main(){} fn f()->Int{if true {return 1}}",
            "missing return",
        ),
        ("fn main(){ let a:Float=1; }", "expected F64"),
        ("fn main(){print(1]}", "expected ')'"),
    ] {
        rejects(program, msg)
    }
    rejects([0xff], "UTF-8");
    rejects(" ".repeat(65537), "64 KiB");
    rejects("(".repeat(129), "128 delimiters");
    rejects(
        format!("fn main(){{print({}true)}}", "!".repeat(80)),
        "nesting",
    );
}
#[test]
fn machine_diagnostics_and_recovery() {
    let args = ["check", "--reference", "--json"];
    for (program, code) in [
        ("fn main(){let a=;}\nfn bad(){let b=;}", "G1002"),
        ("fn main(){print(x)}\nfn bad(){let a:Bool=1}", "G1003"),
    ] {
        let output = source(program, &args);
        assert_eq!(output.status.code(), Some(1));
        let result = json::parse(&String::from_utf8(output.stdout).unwrap()).unwrap();
        assert_eq!(result["ok"], false);
        let diagnostics = &result["diagnostics"];
        assert_eq!(diagnostics.len(), 2);
        for i in 0..2usize {
            assert_eq!(diagnostics[i]["code"], code);
            assert_eq!(diagnostics[i]["line"], i + 1);
        }
    }
    let result = json::parse(&success(source("fn main(){}", &args))).unwrap();
    assert_eq!(result["ok"], true);
    assert_eq!(result["diagnostics"].len(), 0);
}

#[test]
fn runtime_limits() {
    for expr in [
        "9223372036854775807+1",
        "(-9223372036854775807-1)/-1",
        "3037000500*3037000500",
        "-(-9223372036854775807-1)",
    ] {
        rejects(format!("fn main(){{print({expr})}}"), "overflow")
    }
    rejects("fn main(){while true {}}", "budget");
    rejects("fn main(){main()}", "call depth");
}
