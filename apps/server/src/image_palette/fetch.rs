//! HTTP download of a puzzle image. http and https only, with a size cap.

use std::time::Duration;

use futures_util::StreamExt;

const MAX_BYTES: usize = 20 * 1024 * 1024;

pub(super) fn normalize_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("image url is empty".into());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "invalid image url".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("image url must be http or https".into());
    }
    if parsed.host_str().is_none() {
        return Err("image url is missing a host".into());
    }
    Ok(trimmed.to_string())
}

pub(super) fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("jigsaw-gg-server")
        .build()
        .map_err(|err| format!("image palette client: {err}"))
}

pub(super) async fn download(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|err| format!("download failed: {err}"))?;
    if !response.status().is_success() {
        return Err(format!("download status {}", response.status()));
    }
    if response.content_length().unwrap_or(0) > MAX_BYTES as u64 {
        return Err("image is too large".into());
    }
    let mut buf = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|err| format!("download failed: {err}"))?;
        if buf.len() + chunk.len() > MAX_BYTES {
            return Err("image is too large".into());
        }
        buf.extend_from_slice(&chunk);
    }
    if buf.is_empty() {
        return Err("empty image".into());
    }
    Ok(buf)
}
