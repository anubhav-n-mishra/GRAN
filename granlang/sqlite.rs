pub use rusqlite::{Connection, OptionalExtension, Result, params};
use std::sync::{Arc, Mutex};

/// Clones share a single connection and queue access before entering the blocking pool.
#[derive(Clone)]
pub struct Database {
    connection: Arc<Mutex<Connection>>,
    gate: Arc<tokio::sync::Semaphore>,
}

#[derive(Debug)]
pub enum Error {
    Sql(rusqlite::Error),
    Worker(tokio::task::JoinError),
    Unavailable,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sql(e) => write!(f, "SQLite: {e}"),
            Self::Worker(e) => write!(f, "database worker: {e}"),
            Self::Unavailable => write!(f, "database connection unavailable"),
        }
    }
}
impl std::error::Error for Error {}

impl Database {
    pub fn open(path: impl AsRef<std::path::Path>) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.busy_timeout(std::time::Duration::from_secs(5))?;
        connection.pragma_update(None, "foreign_keys", true)?;
        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
            gate: Arc::new(tokio::sync::Semaphore::new(1)),
        })
    }
    pub async fn call<T: Send + 'static>(
        &self,
        job: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> std::result::Result<T, Error> {
        let permit = self
            .gate
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| Error::Unavailable)?;
        let connection = self.connection.clone();
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let mut db = connection.lock().map_err(|_| Error::Unavailable)?;
            job(&mut db).map_err(Error::Sql)
        })
        .await
        .map_err(Error::Worker)?
    }
    pub async fn transaction<T: Send + 'static>(
        &self,
        job: impl FnOnce(&rusqlite::Transaction<'_>) -> Result<T> + Send + 'static,
    ) -> std::result::Result<T, Error> {
        self.call(move |db| {
            let tx = db.transaction()?;
            let value = job(&tx)?;
            tx.commit()?;
            Ok(value)
        })
        .await
    }
}
