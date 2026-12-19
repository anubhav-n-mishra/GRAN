//! HTTP routing shared by the native and WASI adapters.
use super::{AppResult, Map, Text};
const BODY_LIMIT: usize = 64 * 1024;
const URL_LIMIT: usize = 8192;
const RESPONSE_LIMIT: usize = 4 * 1024 * 1024;

pub struct Response {
    pub status: u16,
    pub body: Text,
    kind: &'static str,
    allow: Text,
}

pub fn json(status: u16, body: impl Into<Text>) -> Response {
    assert!((200..=599).contains(&status));
    Response {
        status,
        body: body.into(),
        kind: "application/json",
        allow: Text::new(),
    }
}

pub fn html(status: u16, body: impl Into<Text>) -> Response {
    Response {
        kind: "text/html",
        ..json(status, body)
    }
}

pub fn plain(status: u16, body: impl Into<Text>) -> Response {
    Response {
        kind: "text/plain",
        ..json(status, body)
    }
}

pub fn javascript(body: impl Into<Text>) -> Response {
    Response {
        kind: "text/javascript",
        ..json(200, body)
    }
}

pub fn css(body: impl Into<Text>) -> Response {
    Response {
        kind: "text/css",
        ..json(200, body)
    }
}

/// Escape text or quoted attribute values. Do not use this for URLs, scripts or CSS.
pub fn escape(value: &str) -> Text {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn decode(value: &str) -> Option<Text> {
    let mut out = Vec::with_capacity(value.len());
    let mut bytes = value.bytes();
    while let Some(c) = bytes.next() {
        out.push(match c {
            b'+' => b' ',
            b'%' => {
                let high = (bytes.next()? as char).to_digit(16)?;
                let low = (bytes.next()? as char).to_digit(16)?;
                (high * 16 + low) as u8
            }
            _ => c,
        });
    }
    String::from_utf8(out).ok().filter(|s| !s.contains('\0'))
}

fn fields(encoded: &str) -> Option<Map<Text, Text>> {
    let mut out = Map::new();
    for item in encoded.split('&').filter(|s| !s.is_empty()) {
        let (key, value) = item.split_once('=').unwrap_or((item, ""));
        if out.len() >= 256 || out.insert(decode(key)?, decode(value)?).is_some() {
            return None;
        }
    }
    Some(out)
}

pub struct Request<'a> {
    pub method: &'a str,
    pub path: &'a str,
    pub query: Map<Text, Text>,
    pub params: Map<Text, Text>,
    pub body: &'a str,
    pub content_type: &'a str,
}

impl Request<'_> {
    pub fn form(&self) -> Result<Map<Text, Text>, Response> {
        if !self
            .content_type
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .eq_ignore_ascii_case("application/x-www-form-urlencoded")
        {
            return Err(plain(415, "Expected a URL-encoded form"));
        }
        fields(self.body).ok_or_else(|| plain(400, "Invalid form fields"))
    }
}

enum Handler {
    Simple(fn() -> Response),
    WithRequest(fn(&Request) -> Response),
    Managed(Box<dyn Fn(&Request) -> Response + Send + Sync>),
}

#[derive(Default)]
pub struct Router {
    routes: Map<&'static str, Map<&'static str, Handler>>,
    patterns: Vec<&'static str>,
}

impl Router {
    pub fn new() -> Self {
        Self::default()
    }

    fn register(mut self, method: &'static str, path: &'static str, handler: Handler) -> Self {
        assert!(matches!(
            method,
            "GET" | "POST" | "PUT" | "DELETE" | "PATCH"
        ));
        assert!(path.starts_with('/') && !path.contains('?'));
        if !self.routes.contains_key(path) && path.split('/').any(|s| s.starts_with(':')) {
            let mut names = std::collections::HashSet::new();
            for name in path.split('/').filter_map(|s| s.strip_prefix(':')) {
                assert!(
                    !name.is_empty()
                        && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
                        && names.insert(name),
                    "invalid route parameter in {path}"
                );
            }
            let shape = |p: &str| {
                p.split('/')
                    .map(|s| {
                        if s.starts_with(':') {
                            String::new()
                        } else {
                            format!("={s}")
                        }
                    })
                    .collect::<Vec<_>>()
            };
            assert!(
                !self.patterns.iter().any(|p| shape(p) == shape(path)),
                "ambiguous route {path}"
            );
            self.patterns.push(path);
        }
        let previous = self.routes.entry(path).or_default().insert(method, handler);
        assert!(previous.is_none(), "duplicate route: {method} {path}");
        self
    }

    pub fn get(self, path: &'static str, handler: fn() -> Response) -> Self {
        self.register("GET", path, Handler::Simple(handler))
    }

    pub fn post(self, path: &'static str, handler: fn(&Request) -> Response) -> Self {
        self.route("POST", path, handler)
    }

    pub fn route(
        self,
        method: &'static str,
        path: &'static str,
        handler: fn(&Request) -> Response,
    ) -> Self {
        self.register(method, path, Handler::WithRequest(handler))
    }

    pub fn dispatch(&self, method: &str, url: &str) -> Response {
        self.handle(method, url, "", "")
    }

    pub fn handle(&self, method: &str, url: &str, content_type: &str, body: &str) -> Response {
        if body.len() > BODY_LIMIT {
            return plain(413, "Body too large");
        }
        if url.len() > URL_LIMIT {
            return plain(414, "URL too long");
        }
        if body.contains('\0') {
            return plain(400, "Invalid text");
        }
        let (path, params) = url.split_once('?').unwrap_or((url, ""));
        let Some(query) = fields(params) else {
            return plain(400, "Invalid query");
        };
        let mut captures = Map::new();
        let route = if self.routes.contains_key(path) && !self.patterns.contains(&path) {
            path
        } else {
            let Some(pattern) = self.patterns.iter().find(|p| {
                let mut parts = path.split('/');
                p.split('/').all(|s| {
                    parts.next().is_some_and(|v| {
                        if s.starts_with(':') {
                            !v.is_empty()
                        } else {
                            s == v
                        }
                    })
                }) && parts.next().is_none()
            }) else {
                return json(404, r#"{"error":"not found"}"#);
            };
            for (key, raw) in pattern.split('/').zip(path.split('/')) {
                if let Some(name) = key.strip_prefix(':') {
                    let Some(value) = decode(&raw.replace('+', "%2B"))
                        .filter(|v| !v.contains(['/', '\\']) && !v.chars().any(char::is_control))
                    else {
                        return json(400, r#"{"error":"invalid path parameter"}"#);
                    };
                    captures.insert(name.to_owned(), value);
                }
            }
            pattern
        };
        let request = Request {
            params: captures,
            method,
            path,
            query,
            content_type,
            body,
        };
        let handlers = &self.routes[route];
        let response = match handlers.get(method) {
            Some(Handler::Simple(handler)) => handler(),
            Some(Handler::WithRequest(handler)) => handler(&request),
            Some(Handler::Managed(handler)) => handler(&request),
            None => {
                let mut methods: Vec<_> = handlers.keys().copied().collect();
                methods.sort_unstable();
                Response {
                    allow: methods.join(", "),
                    ..json(405, r#"{"error":"method not allowed"}"#)
                }
            }
        };
        if response.body.len() > RESPONSE_LIMIT || !(200..=599).contains(&response.status) {
            return plain(500, "Invalid response");
        }
        response
    }

    #[cfg(not(target_os = "wasi"))]
    pub fn serve(self) -> AppResult {
        use tiny_http::Server;
        let address = std::env::var("GRAN_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".to_owned());
        let workers = match std::env::var("GRAN_WORKERS") {
            Ok(value) => value
                .parse::<usize>()
                .ok()
                .filter(|n| (1..=64).contains(n))
                .ok_or("GRAN_WORKERS must be between 1 and 64")?,
            Err(_) => 4,
        };
        let server = Server::http(address)?;
        eprintln!("Listening on http://{}", server.server_addr());
        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| {
                    for req in server.incoming_requests() {
                        self.respond(req);
                    }
                });
            }
        });
        Ok(())
    }

    #[cfg(not(target_os = "wasi"))]
    fn respond(&self, mut req: tiny_http::Request) {
        use std::io::Read;
        use tiny_http::Header;
        let mut bytes = Vec::new();
        let data = if req.body_length().is_some_and(|n| n > BODY_LIMIT) {
            plain(413, "Body too large")
        } else if req
            .as_reader()
            .take(BODY_LIMIT as u64 + 1)
            .read_to_end(&mut bytes)
            .is_err()
        {
            plain(400, "Incomplete body")
        } else if bytes.len() > BODY_LIMIT {
            plain(413, "Body too large")
        } else if let Ok(body) = std::str::from_utf8(&bytes) {
            let kind = req
                .headers()
                .iter()
                .find(|h| h.field.equiv("Content-Type"))
                .map_or("", |h| h.value.as_str());
            let (method, url) = (req.method().as_str(), req.url());
            // Discard this request on panic. Shared state must synchronize its own mutations.
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                self.handle(method, url, kind, body)
            }))
            .unwrap_or_else(|_| plain(500, "Internal error"))
        } else {
            plain(400, "Invalid UTF-8")
        };
        let mut response =
            tiny_http::Response::from_string(data.body).with_status_code(data.status);
        for (name, value) in [
            ("Content-Type", data.kind),
            ("X-Content-Type-Options", "nosniff"),
            (
                "Content-Security-Policy",
                "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
            ),
            ("Referrer-Policy", "no-referrer"),
            ("Allow", data.allow.as_str()),
        ] {
            if !value.is_empty() {
                response.add_header(Header::from_bytes(name, value).unwrap());
            }
        }
        if let Err(err) = req.respond(response) {
            eprintln!("response failed: {err}");
        }
    }

    #[cfg(target_os = "wasi")]
    pub fn serve(self) -> AppResult {
        let mut args = super::args();
        let method = args
            .next()
            .ok_or("use gran serve for a WASI web application")?;
        let url = args.next().ok_or("missing request URL")?;
        let kind = args.next().unwrap_or_default();
        let body = args.next().unwrap_or_default();
        let response = self.handle(&method, &url, &kind, &body);
        print!(
            "{}\n{}\n{}\n{}",
            response.status, response.kind, response.allow, response.body
        );
        Ok(())
    }
}
