// Wire integers use decimal strings so all signed 64-bit values round trip.
mod gran_wire {
    use crate::gran::{json::Value, web};

    pub trait Field: Sized {
        fn read(value: Value) -> Option<Self>;
        fn write(self) -> Value;
    }
    impl Field for i64 {
        fn read(value: Value) -> Option<Self> {
            let Value::String(text) = value else { return None };
            let n = text.parse::<i64>().ok()?;
            (n.to_string() == text).then_some(n)
        }
        fn write(self) -> Value { Value::String(self.to_string()) }
    }
    impl Field for bool {
        fn read(value: Value) -> Option<Self> {
            if let Value::Bool(b) = value { Some(b) } else { None }
        }
        fn write(self) -> Value { Value::Bool(self) }
    }
    impl Field for String {
        fn read(value: Value) -> Option<Self> {
            if let Value::String(s) = value { Some(s) } else { None }
        }
        fn write(self) -> Value { Value::String(self) }
    }
    pub fn invalid() -> web::Response {
        web::json(422, r#"{"error":"invalid record fields"}"#)
    }
}

macro_rules! gran_record {
    ($name:ident { $($field:ident),* }) => {
        #[allow(dead_code)]
        impl $name {
            fn read(req: &crate::gran::web::Request) -> Result<Self, crate::gran::web::Response> {
                use crate::gran::{web, json};
                if !req.content_type.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("application/json") {
                    return Err(web::json(415, r#"{"error":"expected application/json"}"#));
                }
                let body = json::parse(req.body).map_err(|_| web::json(400, r#"{"error":"invalid JSON"}"#))?;
                let json::Value::Object(mut fields) = body else { return Err(gran_wire::invalid()) };
                let record = Self {
                    $($field: fields.remove(stringify!($field)).and_then(gran_wire::Field::read)
                        .ok_or_else(gran_wire::invalid)?,)*
                };
                if !fields.is_empty() { return Err(gran_wire::invalid()) }
                Ok(record)
            }
            fn reply(self, status: u16) -> crate::gran::web::Response {
                use crate::gran::{web, json};
                let mut fields = crate::gran::OrderedMap::new();
                $(fields.insert(stringify!($field).to_owned(), gran_wire::Field::write(self.$field));)*
                web::json(status, json::stringify(&json::Value::Object(fields)).unwrap())
            }
        }
    }
}
