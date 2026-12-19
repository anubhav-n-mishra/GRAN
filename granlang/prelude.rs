pub type Int = i64;
pub type Float = f64;
pub type Bool = bool;
pub type Text = String;
pub type List<T> = Vec<T>;
pub type Map<K, V> = std::collections::HashMap<K, V>;
pub type Set<T> = std::collections::HashSet<T>;
pub type Deque<T> = std::collections::VecDeque<T>;
pub type Heap<T> = std::collections::BinaryHeap<T>;
pub type OrderedMap<K, V> = std::collections::BTreeMap<K, V>;
pub type OrderedSet<T> = std::collections::BTreeSet<T>;
pub type LinkedList<T> = std::collections::LinkedList<T>;
pub type AppResult<T = ()> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

pub use std::{env, fs, io, path, sync, thread, time};

#[derive(Debug, PartialEq, Eq)]
pub struct ParseError {
    pub format: &'static str,
    pub line: usize,
    pub column: usize,
    pub message: &'static str,
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} line {}, column {}: {}", self.format, self.line, self.column, self.message)
    }
}

impl std::error::Error for ParseError {}

// Advance on character boundaries and compute coordinates only on failure.
struct DataCursor<'a> {
    format: &'static str,
    rest: &'a str,
    source: &'a str,
}

impl<'a> DataCursor<'a> {
    fn new(format: &'static str, source: &'a str) -> Self {
        Self { format, rest: source, source }
    }

    fn peek(&self) -> Option<char> {
        self.rest.chars().next()
    }

    fn take(&mut self) -> Option<char> {
        let c = self.peek()?;
        self.rest = &self.rest[c.len_utf8()..];
        Some(c)
    }

    fn eat(&mut self, c: char) -> bool {
        if self.peek() != Some(c) { return false; }
        self.take();
        true
    }

    fn error(&self, message: &'static str) -> ParseError {
        let prefix = &self.source[..self.source.len() - self.rest.len()];
        let (mut line, mut column) = (1, 1);
        let mut chars = prefix.chars().peekable();
        while let Some(c) = chars.next() {
            if c == '\r' || c == '\n' {
                if c == '\r' { chars.next_if_eq(&'\n'); }
                line += 1;
                column = 1;
            } else {
                column += 1;
            }
        }
        ParseError { format: self.format, line, column, message }
    }
}

#[allow(unused_macros)]
macro_rules! map {
    () => { $crate::gran::Map::new() };
    ($($key:expr => $value:expr),+ $(,)?) => {
        $crate::gran::Map::from([$(($key, $value)),+])
    };
}

#[allow(unused_macros)]
macro_rules! set {
    () => { $crate::gran::Set::new() };
    ($($item:expr),+ $(,)?) => {
        $crate::gran::Set::from([$($item),+])
    };
}

pub(crate) use {map, set};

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
