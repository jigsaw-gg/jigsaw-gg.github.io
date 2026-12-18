//! Download a puzzle image, sample its outer band, and remember the cloth color.
//!
//! Cache files live in [`ImagePalette`]'s directory, one JSON file per URL.
//! A hit returns without downloading. Concurrent misses for the same URL share
//! one download; the file is written before that shared job resolves, so the
//! next caller reads the file instead of starting another download.

mod cache;
mod color;
mod contrast;
pub(crate) mod fetch;
pub(crate) mod flight;
#[cfg(test)]
mod tests;

use std::path::PathBuf;
use std::sync::Arc;

use cache::{cache_key, read_cache, write_cache};
pub use contrast::Palette;
use fetch::{download, normalize_url};
use flight::{BoxFut, FlightSet};

type Loader = Arc<dyn Fn(String) -> BoxFut<Result<Vec<u8>, String>> + Send + Sync>;

#[derive(Debug)]
pub enum AnalyzeError {
    /// The URL is empty or not http(s).
    Invalid(String),
    /// Download, decode, or cache write failed. Not stored.
    Failed(String),
}

impl AnalyzeError {
    pub fn message(&self) -> &str {
        match self {
            Self::Invalid(message) | Self::Failed(message) => message,
        }
    }
}

#[derive(Clone)]
pub struct ImagePalette {
    inner: Arc<Inner>,
}

struct Inner {
    cache_dir: PathBuf,
    flights: FlightSet<Palette>,
    load: Loader,
}

impl ImagePalette {
    pub fn open(cache_dir: impl Into<PathBuf>) -> Result<Self, String> {
        let cache_dir = cache_dir.into();
        std::fs::create_dir_all(&cache_dir).map_err(|err| format!("image palette cache: {err}"))?;
        let client = Arc::new(fetch::http_client()?);
        Ok(Self::from_loader(
            cache_dir,
            Arc::new(move |url| {
                let client = Arc::clone(&client);
                Box::pin(async move { download(&client, &url).await })
            }),
        ))
    }

    fn from_loader(cache_dir: PathBuf, load: Loader) -> Self {
        Self {
            inner: Arc::new(Inner {
                cache_dir,
                flights: FlightSet::new(),
                load,
            }),
        }
    }

    pub async fn analyze(&self, url: &str) -> Result<Palette, AnalyzeError> {
        let url = normalize_url(url).map_err(AnalyzeError::Invalid)?;
        let key = cache_key(&url);
        if let Some(hit) = read_cache(&self.inner.cache_dir, &key) {
            return Ok(hit);
        }
        let cache_dir = self.inner.cache_dir.clone();
        let key_for_cache = key.clone();
        let job = Arc::clone(&self.inner);
        let url_for_job = url;
        let key_for_job = key.clone();
        self.inner
            .flights
            .run(
                &key,
                move || read_cache(&cache_dir, &key_for_cache),
                move || {
                    let job = Arc::clone(&job);
                    Box::pin(async move { job.compute(&url_for_job, &key_for_job).await })
                },
            )
            .await
            .map_err(|err| AnalyzeError::Failed(err.to_string()))
    }
}

impl Inner {
    async fn compute(&self, url: &str, key: &str) -> Result<Palette, Arc<str>> {
        if let Some(hit) = read_cache(&self.cache_dir, key) {
            return Ok(hit);
        }
        let bytes = (self.load)(url.to_string())
            .await
            .map_err(Arc::<str>::from)?;
        let palette = tokio::task::spawn_blocking(move || color::palette_from_bytes(&bytes))
            .await
            .map_err(|err| Arc::<str>::from(err.to_string()))?
            .map_err(Arc::<str>::from)?;
        let dir = self.cache_dir.clone();
        let key = key.to_string();
        let stored = palette.clone();
        tokio::task::spawn_blocking(move || write_cache(&dir, &key, &stored))
            .await
            .map_err(|err| Arc::<str>::from(err.to_string()))?
            .map_err(Arc::<str>::from)?;
        Ok(palette)
    }
}
