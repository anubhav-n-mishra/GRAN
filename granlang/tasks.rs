use std::sync::OnceLock;
pub use tokio::spawn;
pub use tokio::task::{spawn_blocking, yield_now};
pub use tokio::time::{sleep, timeout};

/// Drive a future from a synchronous entry point or HTTP worker.
pub fn run<T>(future: impl std::future::Future<Output = T>) -> T {
    static RUNTIME: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RUNTIME
        .get_or_init(|| {
            tokio::runtime::Builder::new_multi_thread()
                .enable_time()
                .build()
                .expect("cannot initialize async runtime")
        })
        .block_on(future)
}
