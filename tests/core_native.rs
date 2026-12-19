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
fn core_guide_programs() {
    let mut snippets = include_str!("../docs/specification/core3.md")
        .split("~~~gran")
        .skip(1);
    for expected in ["9\n", "empty\n", "negative count\n"] {
        let program = snippets.next().unwrap().split_once("~~~").unwrap().0;
        for flag in backends() {
            assert_eq!(ok(run(program, flag)), expected)
        }
    }
    assert!(snippets.next().is_none());
}
#[test]
fn generic_results_and_exponents() {
    let program = r#"
 fn wrap<T>(v:T)->Result<T,String>{return Ok(v);}
 fn unwrap_or<T>(v:Result<T,String>, fallback:T)->T{
     match v{Ok(value)=>{return value;}, Err(_)=>{return fallback;}}
 }
 fn main(){
     let bad:Result<Float,String>=Err("failed");
     print(unwrap_or(bad, 15e-1));
     print(unwrap_or(wrap(3.25e+1f32), 0f32));
     print(unwrap_or(wrap("abc"),""));
 }
 "#;
    for flag in backends() {
        assert_eq!(ok(run(program, flag)), "1.5\n32.5\nabc\n")
    }
}

#[test]
fn phase_three_examples() {
    for flag in backends() {
        for (file, expected) in [
            ("examples/core_shapes.gran", "10\n1.75\ndone\n"),
            (
                "examples/core_results.gran",
                "25\nunder half\ncount must be nonzero\n",
            ),
        ] {
            assert_eq!(
                ok(gran().args(["run", flag, file]).output().unwrap()),
                expected
            );
        }
    }
}

#[test]
fn float_width_rounding_specials_and_comparisons() {
    let program = r#"fn main(){
 let x:F32=16777216.0f32;
 print(x+1f32==x);
 let y:F64=16777216.0;
 print(y+1.0==y);
 print(-0.0);print(0.1+0.2);print(1.0/0.0);
 print(3.5f32-1.0f32);print(-2.0f32*3f32);print(1f32/2f32);
 let nan=0.0/0.0;
 print(nan);print(nan==nan);print(nan!=nan);print(nan<1.0);print(1.0>=nan);
 print(0.000001); print(1.25>1.0);
 }"#;
    for flag in backends() {
        assert_eq!(
            ok(run(program, flag)),
            "true\nfalse\n-0\n0.30000000000000004\ninf\n2.5\n-6\n0.5\nNaN\nfalse\ntrue\nfalse\nfalse\n9.9999999999999995e-7\ntrue\n"
        );
    }
}

#[test]
fn specialization_and_pattern_scope() {
    let program = r#"
 fn pick<T>(left:T,right:T,n:Int)->T{
    if n==0{return left;}else{return pick(right,left,n-1);}
 }
 fn inspect(x:Int)->Int{print("once");return x;}
 fn select(x:Int)->String{
    match inspect(x){
      -1=>{return "negative";},
      0=>{return "zero";},
      _=>{return "other";}
    }
 }
 fn compute(ok:Bool)->Result<Int,String>{
    if ok{return Ok(9);}else{return Err("failed");}
 }
 fn convert(ok:Bool)->Result<String,String>{
    let n=compute(ok)?;
    return Ok(select(n));
 }
 fn show(flag:Bool){
    match convert(flag){
      Err(e)=>{print(e);},
      Ok(item)=>{print(item);}
    }
 }
 fn main(){
    print(pick("a","b",1));print(pick(9,7,2));
    show(false);show(true);print(select(-1));
    match "x" {"x"=>{print(3);},_=>{print(4);}}
 }
 "#;
    for flag in backends() {
        assert_eq!(
            ok(run(program, flag)),
            "b\n9\nfailed\nonce\nother\nonce\nnegative\n3\n"
        );
    }
}

#[test]
fn phase_three_rejections() {
    for (program, message) in [
        ("fn main(){ print(1.0+2f32) }", "operator"),
        ("fn main(){let x:F32=1.0;}", "expected F32"),
        ("fn main(){print(1.0e999)}", "overflowing"),
        ("fn f<T>(x:T,y:T){} fn main(){f(1,true)}", "expected Int"),
        ("fn f<T>(){} fn main(){}", "generic type"),
        ("fn f<T: Missing>(x:T){} fn main(){}", "unknown interface"),
        (
            "interface A{fn f(x:Self);} fn g<T:A>(x:T){} fn main(){g(1)}",
            "does not implement",
        ),
        (
            "interface A{fn f(x:Self)->Int;} struct B{} impl A for B{fn f(x:B)->Bool{return true;}}fn main(){}",
            "signature",
        ),
        (
            "interface A{fn f(x:Self);fn g(x:Self);} struct B{} impl A for B{fn f(x:B){}}fn main(){}",
            "missing interface method",
        ),
        ("fn main(){match true{true=>{}}}", "non-exhaustive"),
        ("fn main(){match 1{1=>{},1=>{},_=>{}}}", "duplicate match"),
        ("fn main(){match 1{_=>{},2=>{}}}", "unreachable match"),
        ("fn main(){match 2{Ok(x)=>{},_=>{}}}", "require Result"),
        (
            "fn main(){match Ok(3){Ok(x)=>{},Err(e)=>{}} print(x)}",
            "unknown binding",
        ),
        ("fn main(){let y=1?;}", "requires Result"),
        ("fn main(){let x=Ok(1)?;}", "return type"),
        ("fn main(){Ok(1)}", "unhandled Result"),
        (
            "fn f()->Result<Int,String>{return Err(3);}fn main(){}",
            "expected String",
        ),
        (
            "fn f()->Result<Int,String>{return Ok(false);}fn main(){}",
            "expected Result",
        ),
        ("fn main(){Err(\"bad\")}", "Result return"),
    ] {
        let out = run(program, "--reference");
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(1), "{program}: {stderr}");
        assert!(stderr.contains(message), "{program}: {stderr}");
        assert!(out.stdout.is_empty());
    }
}

#[test]
fn imported_diagnostics_and_module_boundaries() {
    let tmp = temp::Scratch::create().unwrap();
    let root = tmp.0.join("main.gran");
    let child = tmp.0.join("rates.gran");
    fs::write(&root, "mod rates; fn main(){rates::read()}").unwrap();
    let check = || {
        let out = gran()
            .args(["check", "--reference", "--json"])
            .arg(&root)
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(1));
        json::parse(&String::from_utf8(out.stdout).unwrap()).unwrap()
    };
    assert!(
        check()["diagnostics"][0]["message"]
            .to_string()
            .contains("cannot load module")
    );
    fs::write(&child, "fn read(){\n let bad: Bool = 3;\n}").unwrap();
    let report = check();
    let err = &report["diagnostics"][0];
    assert!(err["path"].to_string().ends_with("rates.gran"));
    assert_eq!(err["line"], 2);
    fs::write(&child, "mod main; fn read(){}").unwrap();
    assert!(
        check()["diagnostics"][0]["message"]
            .to_string()
            .contains("cyclic")
    );
    fs::write(&root, "mod main; fn main(){}").unwrap();
    assert!(
        check()["diagnostics"][0]["message"]
            .to_string()
            .contains("cyclic")
    );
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
