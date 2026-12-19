#[path = "../compiler/temp.gran"]
mod temp;
use std::fs;
use std::process::{Command, Output};

fn gran() -> Command {
    Command::new(
        std::env::var_os("GRAN_TEST_BIN").unwrap_or_else(|| env!("CARGO_BIN_EXE_gran").into()),
    )
}

fn success(output: Output) -> String {
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout)
        .unwrap()
        .replace("\r\n", "\n")
}

#[test]
fn javascript_matches_reference() {
    let dir = temp::Scratch::create().unwrap();
    for name in [
        "core",
        "core_trace",
        "core_native",
        "core_shapes",
        "core_results",
    ] {
        let src = format!("examples/{name}.gran");
        let js = dir.0.join(format!("{name}.js"));
        success(
            gran()
                .args(["build", "--js", &src, "-o"])
                .arg(&js)
                .output()
                .unwrap(),
        );
        if name == "core_results" {
            let verify = r#"
                const code = require('fs').readFileSync(process.argv[1], 'utf8');
                const data = JSON.parse(decodeURIComponent(code.split('charset=utf-8,').pop()));
                const map = new (require('module').SourceMap)(data);
                const lines = code.split('\n');
                const mapped = lines.map((_, i) => map.findEntry(i, 0).originalSource);
                for (const file of ['core_results.gran','core_rates.gran']) {
                    require('assert')(mapped.includes(file));
                }
            "#;
            success(
                Command::new("node")
                    .args(["-e", verify])
                    .arg(&js)
                    .output()
                    .unwrap(),
            );
        }
        let expected = success(gran().args(["run", "--reference", &src]).output().unwrap());
        assert_eq!(
            success(Command::new("node").arg(&js).output().unwrap()),
            expected,
            "{name}"
        );
        assert_eq!(
            success(gran().args(["inspect", "js", &src]).output().unwrap()),
            fs::read_to_string(js).unwrap().replace("\r\n", "\n")
        );
    }
}

#[test]
fn runtime_traps() {
    let dir = temp::Scratch::create().unwrap();
    let src = dir.0.join("trap.gran");
    for (expr, error) in [
        ("1 / 0", "division by zero"),
        ("9223372036854775807 + 1", "Int overflow"),
        ("[1][2]", "index out of bounds"),
    ] {
        fs::write(&src, format!("fn main() {{ print({expr}); }}")).unwrap();
        let js = success(gran().args(["inspect", "js"]).arg(&src).output().unwrap());
        let result = Command::new("node").args(["-e", &js]).output().unwrap();
        assert!(!result.status.success());
        assert!(String::from_utf8_lossy(&result.stderr).contains(error));
    }
}

#[test]
fn browser_contract() {
    let dir = temp::Scratch::create().unwrap();
    let src = dir.0.join("view.gran");
    let html = dir.0.join("app.html");
    for bad in [
        r#"fn main() { ui::button("Go","go"); }"#,
        r#"fn main() { ui::text(1); }"#,
        r#"fn main() { ui::text("ok"); } fn update() {}"#,
    ] {
        fs::write(&src, bad).unwrap();
        assert!(
            !gran()
                .args(["check", "--web"])
                .arg(&src)
                .output()
                .unwrap()
                .status
                .success()
        );
    }
    fs::write(&src, r#"fn main() { ui::text("</script><script>"); }"#).unwrap();
    assert!(
        !gran()
            .args(["run", "--reference"])
            .arg(&src)
            .output()
            .unwrap()
            .status
            .success()
    );
    let build = || {
        gran()
            .args(["build", "--web"])
            .arg(&src)
            .arg("-o")
            .arg(&html)
            .output()
            .unwrap()
    };
    success(build());
    let page = fs::read_to_string(&html).unwrap();
    assert_eq!(page.matches("</script>").count(), 1);
    assert!(page.contains("sourceMappingURL=data:"));
    assert!(!build().status.success());
    fs::write(src.with_extension("css"), "</STYLE>").unwrap();
    assert!(
        !gran()
            .args(["check", "--web"])
            .arg(src)
            .output()
            .unwrap()
            .status
            .success()
    );
    success(
        gran()
            .args(["check", "--web", "examples/core_daymark.gran"])
            .output()
            .unwrap(),
    );
}
