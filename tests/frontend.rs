#![allow(dead_code)]
#[path = "../compiler/lower.gran"]
mod lower;
#[path = "../compiler/syntax.gran"]
mod syntax;
use lower::compile;

#[test]
fn delimiters_and_raw_literals() {
    let src = r###"/* outer /* inner */ end */
        let s = r##"var } { print( // "##;
        let c = '}';
        log!(var print);
        print(s);"###;
    let out = compile("test.gran", src, true, false).unwrap();
    assert!(out.code.contains(r###"r##"var } { print( // "##"###));
    assert!(out.code.contains("let c = '}'"));
    assert!(out.code.contains("log!(var print)"));
}

#[test]
fn named_tests_use_single_separators() {
    let out = compile("test.gran", r#"test "A, B: C!" {}"#, true, false).unwrap();
    assert!(out.code.contains("fn test_1_a_b_c()"));
}

#[test]
fn malformed_syntax() {
    for src in [
        "fn f(]",
        "fn foo(",
        "/*",
        "print(\"x);",
        "class Test(a) {}",
        "mod nested { print(1); }",
        "mod nested { mod external; }",
        "class Test<T:>(a: T) {}",
        "class Test<T,,U>(a: T) {}",
        "fn missing<T: Fn() -> Int(x: T) {}",
        "fn f() requires() {}",
        "fn f() ensures true {}",
        "fn main() {} print(1);",
        "for (var i = 0; i < 2) {}",
    ] {
        let Err(error) = compile("demo.gran", src, true, false) else {
            panic!("unexpected success {src}")
        };
        assert_eq!(error.diagnostic["line"], 1);
        assert!(error.message.contains("demo.gran:1:"));
    }
    assert!(compile("deep.gran", &"(".repeat(2000), true, false).is_err());
}

#[test]
fn utf8_spans() {
    let source = "print(\"☀\"); var count: Int = \"bad\";";
    let output = compile("x.gran", source, true, false).unwrap();
    let byte = output.code.find("\"bad\"").unwrap();
    assert_eq!(output.locate(byte), source.find("\"bad\""));
    let error = syntax::located("x.gran", source, output.locate(byte).unwrap(), "mismatch");
    assert_eq!(
        error.diagnostic["column"].as_usize(),
        Some(source[..source.find("\"bad\"").unwrap()].chars().count() + 1)
    );
}

#[test]
fn arbitrary_tokens_do_not_panic() {
    let words = [
        "fn",
        "class",
        "test",
        "pub",
        "func",
        "mod",
        "private",
        "async",
        "var",
        "print",
        "requires",
        "ensures",
        "old",
        "()",
        "{}",
        "(",
        ")",
        "}",
        "[]",
        "\"",
        "/*",
        "=>",
        ";",
        ":",
        "\"x\"",
        "name",
        ",",
        "!",
        "impl",
        "fn()",
        "#",
        "interface",
        "🎯",
        "'",
        "r#",
        "const",
        "'a",
        "f",
        "&",
        "self",
        "for",
        "<",
        ">",
        "//",
        "var",
        "r#\"",
        "x",
        ".",
    ];
    let mut seed = 20261219u64;
    let mut next = || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        (seed >> 32) as usize
    };
    for _ in 0..25000 {
        let mut source = String::new();
        for _ in 0..(next() % 32 + 1) {
            source.push_str(words[next() % words.len()]);
            if next() % 3 != 0 {
                source.push(' ');
            }
        }
        let _ = compile("fuzz.gran", &source, true, false);
    }
}
