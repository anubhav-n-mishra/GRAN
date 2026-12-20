#[path = "../compiler/temp.gran"]
mod temp;
use std::fs;
use std::process::Command;

fn compiler() -> Command {
    let mut command = Command::new(
        std::env::var_os("GRAN_TEST_BIN").unwrap_or_else(|| env!("CARGO_BIN_EXE_gran").into()),
    );
    command.env_remove("CARGO_TARGET_DIR");
    command
}

fn output(cmd: &mut Command) -> String {
    let result = cmd.output().unwrap();
    assert!(
        result.status.success(),
        "{cmd:?}: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    String::from_utf8(result.stdout)
        .unwrap()
        .replace("\r\n", "\n")
}

// An independent oracle prevents a bug shared by two backends from passing.
#[test]
fn signed_arithmetic_and_control_flow() {
    let dir = temp::Scratch::create().unwrap();
    let path = dir.0.join("signed.gran");
    let js = dir.0.join("signed.js");
    let mut program = String::from(
        "fn sample(a: Int, b: Int) {
            print(a / b);
            print(a % b);
            print(a + b * 2);
            if a < b { print(b - a); } else { print(a - b); }
        }
        fn main() {\n",
    );
    let mut expected = String::new();
    for a in [-999_i64, -17, -1, 0, 1, 17, 999] {
        for b in [-7, -2, -1, 1, 2, 7] {
            program.push_str(&format!("sample({a}, {b});\n"));
            expected.push_str(&format!(
                "{}\n{}\n{}\n{}\n",
                a / b,
                a % b,
                a + b * 2,
                (a - b).abs()
            ));
        }
    }
    program.push_str("}\n");
    fs::write(&path, program).unwrap();
    assert_eq!(
        output(compiler().args(["run", "--reference"]).arg(&path)),
        expected
    );
    assert_eq!(output(compiler().arg("run").arg(&path)), expected);
    if cfg!(all(
        target_arch = "x86_64",
        any(target_os = "linux", windows)
    )) {
        assert_eq!(
            output(compiler().args(["run", "--core"]).arg(&path)),
            expected
        );
    }
    output(
        compiler()
            .args(["build", "--js"])
            .arg(&path)
            .arg("-o")
            .arg(&js),
    );
    assert_eq!(output(Command::new("node").arg(js)), expected);
}

#[test]
fn invalid_input_never_replaces_output() {
    let dir = temp::Scratch::create().unwrap();
    let path = dir.0.join("bad.gran");
    let dest = dir.0.join("last-good.js");
    fs::write(&dest, "previous").unwrap();
    for bad in ["fn main() { print(missing); }", "fn main() { print( ; }"] {
        fs::write(&path, bad).unwrap();
        let result = compiler()
            .args(["build", "--js"])
            .arg(&path)
            .arg("-o")
            .arg(&dest)
            .output()
            .unwrap();
        assert!(!result.status.success());
        assert!(!result.stderr.is_empty());
        assert_eq!(fs::read_to_string(&dest).unwrap(), "previous");
    }
}
