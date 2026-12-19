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
