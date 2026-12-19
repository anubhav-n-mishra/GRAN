impl Router {
    /// Drive async handlers on the shared runtime with one HTTP worker per request.
    pub fn route_async<F>(self, method: &'static str, path: &'static str, handler: F) -> Self
    where
        F: for<'a, 'b> AsyncFn(&'a Request<'b>) -> Response + Send + Sync + 'static,
    {
        self.register(
            method,
            path,
            Handler::Managed(Box::new(move |request| super::tasks::run(handler(request)))),
        )
    }
}
