use axum::body::Bytes;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use prost::Message;
use serde::Serialize;
use serde::de::DeserializeOwned;
use tracing::warn;

use crate::game::StoreError;

// ===== Codec ================================================================

#[derive(Clone, Copy)]
pub(super) enum BodyFormat {
    Json,
    Proto,
}

fn content_format(headers: &HeaderMap) -> BodyFormat {
    let ct = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json");
    if ct.contains("proto") && !ct.contains("json") {
        BodyFormat::Proto
    } else {
        BodyFormat::Json
    }
}

pub(super) fn decode_body<T>(
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<(T, BodyFormat), Box<Response>>
where
    T: Message + Default + DeserializeOwned,
{
    let fmt = content_format(headers);
    match fmt {
        BodyFormat::Json => {
            if body.is_empty() {
                return Ok((T::default(), fmt));
            }
            serde_json::from_slice(body)
                .map(|v| (v, fmt))
                .map_err(|err| {
                    warn!(error = %err, "http api json decode failed");
                    Box::new(connect_error(
                        StatusCode::BAD_REQUEST,
                        "invalid_argument",
                        err.to_string(),
                        fmt,
                    ))
                })
        }
        BodyFormat::Proto => T::decode(body.as_ref()).map(|v| (v, fmt)).map_err(|err| {
            warn!(error = %err, "http api proto decode failed");
            Box::new(connect_error(
                StatusCode::BAD_REQUEST,
                "invalid_argument",
                err.to_string(),
                fmt,
            ))
        }),
    }
}

pub(super) fn encode_body<T>(msg: &T, fmt: BodyFormat) -> Response
where
    T: Message + Serialize,
{
    match fmt {
        BodyFormat::Json => match serde_json::to_vec(msg) {
            Ok(bytes) => (
                StatusCode::OK,
                [(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/json"),
                )],
                bytes,
            )
                .into_response(),
            Err(err) => connect_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal",
                err.to_string(),
                fmt,
            ),
        },
        BodyFormat::Proto => {
            let mut buf = Vec::with_capacity(msg.encoded_len());
            if let Err(err) = msg.encode(&mut buf) {
                return connect_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "internal",
                    err.to_string(),
                    fmt,
                );
            }
            (
                StatusCode::OK,
                [(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/proto"),
                )],
                buf,
            )
                .into_response()
        }
    }
}

pub(super) fn store_error(err: StoreError, fmt: BodyFormat) -> Response {
    let (status, code) = match &err {
        StoreError::NotFound => (StatusCode::NOT_FOUND, "not_found"),
        StoreError::Expired => (StatusCode::PRECONDITION_FAILED, "failed_precondition"),
        StoreError::Conflict(_) => (StatusCode::CONFLICT, "already_exists"),
        StoreError::Invalid(_) => (StatusCode::BAD_REQUEST, "invalid_argument"),
    };
    connect_error(status, code, err.message(), fmt)
}

pub(super) fn connect_error(
    status: StatusCode,
    code: &str,
    message: String,
    fmt: BodyFormat,
) -> Response {
    #[derive(Serialize)]
    struct ErrBody<'a> {
        code: &'a str,
        message: String,
    }
    match fmt {
        BodyFormat::Json => (
            status,
            [(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            )],
            serde_json::to_vec(&ErrBody { code, message }).unwrap_or_default(),
        )
            .into_response(),
        BodyFormat::Proto => (
            status,
            [(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/plain; charset=utf-8"),
            )],
            format!("{code}: {message}"),
        )
            .into_response(),
    }
}
