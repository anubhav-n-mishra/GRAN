pub type Int = i64;
pub type Float = f64;
pub type Bool = bool;
pub type Text = String;
pub type List<T> = Vec<T>;
pub type Map<K, V> = std::collections::HashMap<K, V>;
pub type Set<T> = std::collections::HashSet<T>;
pub type AppResult<T = ()> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

pub use std::{env, fs, io, path, sync, thread, time};

pub fn text(value: impl ToString) -> Text {
    value.to_string()
}

pub fn args() -> impl Iterator<Item = Text> {
    env::args().skip(1)
}

pub fn input(prompt: &str) -> io::Result<Text> {
    use io::Write;
    print!("{prompt}");
    io::stdout().flush()?;
    let mut line = Text::new();
    io::stdin().read_line(&mut line)?;
    Ok(line.trim_end_matches(['\r', '\n']).to_owned())
}
