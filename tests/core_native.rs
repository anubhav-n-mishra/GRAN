#[path = "../compiler/temp.gran"]
mod temp;
use std::fs;
use std::process::{Command, Output};

fn gran() -> Command {
    Command::new(
        std::env::var_os("GRAN_TEST_BIN").unwrap_or_else(|| env!("CARGO_BIN_EXE_gran").into()),
    )
}
fn run(text: &str, flag: &str) -> Output {
    let dir = temp::Scratch::create().unwrap();
    let source = dir.0.join("with spaces.gran");
    fs::write(&source, text).unwrap();
    gran().args(["run", flag]).arg(source).output().unwrap()
}
fn ok(output: Output) -> String {
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}
fn backends() -> Vec<&'static str> {
    if cfg!(all(
        target_arch = "x86_64",
        any(target_os = "linux", windows)
    )) {
        vec!["--reference", "--core"]
    } else {
        vec!["--reference"]
    }
}

#[test]
fn application_and_value_semantics() {
    let program = r#"
 mod math { fn inc(n: UInt) -> UInt {return n+1u} }
 fn first(s: Nested) -> Byte {return s.row.b}
 struct Row { b: Byte }
 struct Nested { row: Row }
 fn main(){
   let empty:List<Int>=[];
   let xs=append(empty,-3);
   print(len(empty));print(xs[0]);
   print(first(Nested(Row(255u8))));
   print(math::inc(18446744073709551614u));
   print(18446744073709551615u>0u);
   print(255u8/2u8);print(7u%3u);print(4u8*5u8);
   print(-7/2);print(-7%2);
   print("hé🙂"=="hé🙂");print("x"!="xy");print("");print("a\n\"b");
   print(!false);
 }"#;
    for flag in backends() {
        assert_eq!(
            ok(run(include_str!("../examples/core_native.gran"), flag)),
            "Doubled total\n34\n4\n3\n255\n"
        );
        assert_eq!(
            ok(run(include_str!("../examples/core.gran"), flag)),
            "1\n2\n6\n24\n120\n720\n"
        );
        assert_eq!(
            ok(run(program, flag)),
            "0\n-3\n255\n18446744073709551615\ntrue\n127\n1\n20\n-3\n-1\ntrue\ntrue\n\na\n\"b\ntrue\n"
        );
    }
}

#[test]
fn sorted_sets_do_not_mutate_inputs() {
    let text = r#"fn main(){
 let s:Set<Int>=set([4,-2,4,0]);
 let a=insert(insert(insert(s,-9),2),4);
 print(len(s));print(len(a));print(contains(a,-2));print(contains(s,2));
 print(contains(a,2));print(contains(a,-9));
 print(contains(insert(set([]),5),5));
 }"#;
    for flag in backends() {
        assert_eq!(ok(run(text, flag)), "3\n5\ntrue\nfalse\ntrue\ntrue\ntrue\n")
    }
}
#[test]
fn invalid_types_and_modules() {
    for (source, msg) in [
        ("fn main(){print(256u8)}", "Byte"),
        ("fn main(){print(18446744073709551616u)}", "UInt"),
        ("fn main(){print(1u+2)}", "operator"),
        ("fn main(){let a=[1,true];}", "collection"),
        ("fn main(){contains([],1)}", "collection"),
        ("fn main(){set([])[0]}", "collection"),
        ("fn main(){insert(set([]),false)}", "collection"),
        ("fn main(){print([1][false])}", "collection"),
        ("fn main(){print([1].bad)}", "struct"),
        ("struct A{x:Int} fn main(){print(A(1).y)}", "unknown field"),
        ("struct A{x:Int,x:Int} fn main(){}", "duplicate"),
        ("struct A{x:Int} fn main(){A(false)}", "expected Int"),
        (
            "struct A{} struct B{} fn main(){let x:A=B();}",
            "expected Record",
        ),
        ("mod a{} mod a{} fn main(){}", "duplicate module"),
        ("mod a{fn f(){}} fn main(){f()}", "unknown function"),
        ("fn main(){missing::f()}", "unknown function"),
        ("fn main(){print([])}", "scalar"),
    ] {
        let out = run(source, "--reference");
        assert_eq!(out.status.code(), Some(1), "{source}");
        assert!(
            String::from_utf8_lossy(&out.stderr).contains(msg),
            "{source}: {:?}",
            out.stderr
        );
    }
}
#[test]
fn runtime_checks() {
    for (stmt, msg) in [
        ("print(0u-1u)", "unsigned overflow"),
        ("print(255u8+1u8)", "unsigned overflow"),
        ("print(18446744073709551615u*2u)", "unsigned overflow"),
        ("print(9223372036854775807+1)", "Int overflow"),
        ("print((-9223372036854775807-1)/-1)", "Int overflow"),
        ("print(1/0)", "division by zero"),
        ("print([1][-1])", "index out of bounds"),
        ("print([][0])", "index out of bounds"),
        ("main()", "call depth"),
        ("while true {}", "budget exhausted"),
        ("var a=[];while true {a=append(a,1);}", "aggregate budget"),
    ] {
        for flag in backends() {
            let out = run(&format!("fn main(){{{stmt}}}"), flag);
            let err = String::from_utf8_lossy(&out.stderr);
            assert_eq!(out.status.code(), Some(1), "{flag} {stmt}: {err}");
            assert!(err.contains(msg), "{flag} {stmt}: {err}");
        }
    }
}

#[cfg(all(target_arch = "x86_64", any(target_os = "linux", windows)))]
#[test]
fn standalone_without_toolchain_and_no_overwrite() {
    let dir = temp::Scratch::create().unwrap();
    let exe = dir
        .0
        .join(format!("test binary{}", std::env::consts::EXE_SUFFIX));
    let file = "examples/core_native.gran";
    let asm = ok(gran().args(["inspect", "asm", file]).output().unwrap());
    assert!(asm.contains("call gran_fn_") && asm.contains("imul rax,rsi"));
    let build = || {
        gran()
            .args(["build", "--core", file, "-o"])
            .arg(&exe)
            .env("RUSTC", "missing")
            .env("CARGO", "missing")
            .output()
            .unwrap()
    };
    ok(build());
    let again = build();
    assert_eq!(again.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&again.stderr).contains("cannot create"));
    assert_eq!(
        ok(Command::new(exe)
            .current_dir(&dir.0)
            .env("PATH", "")
            .output()
            .unwrap()),
        "Doubled total\n34\n4\n3\n255\n"
    );
}
