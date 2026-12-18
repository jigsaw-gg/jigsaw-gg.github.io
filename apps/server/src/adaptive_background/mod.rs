//! Per-piece edge-brush colors for the adaptive table background.
//!
//! Each piece is rasterized from the same cut the client draws. Background
//! blocks around that outline take a circular brush: piece pixels inside the
//! circle contribute with weight falling from the brush center to its rim.
//! The weighted median color is taken near the outline. Fade alpha then
//! reaches [`sample::HALO_REACH`] brush radii out from that edge.
//!
//! Cache files live under [`AdaptiveBackground`]'s directory. Concurrent
//! misses for the same puzzle share one download.

mod brush;
mod cache;
mod distance;
mod model;
mod raster;
mod sample;
#[cfg(test)]
mod tests;

use std::path::PathBuf;
use std::sync::Arc;

use crate::image_palette::fetch::{download, http_client, normalize_url};
use crate::image_palette::flight::{BoxFut, FlightSet};
use cache::{cache_key, read_cache, write_cache};

type Loader = Arc<dyn Fn(String) -> BoxFut<Result<Vec<u8>, String>> + Send + Sync>;

#[derive(Debug)]
pub enum AnalyzeError {
    Invalid(String),
    Failed(String),
}

impl AnalyzeError {
    pub fn message(&self) -> &str {
        match self {
            Self::Invalid(message) | Self::Failed(message) => message,
        }
    }
}

#[derive(Clone, Debug)]
pub struct AdaptiveQuery {
    pub image_url: String,
    pub image_width: u32,
    pub image_height: u32,
    pub piece_count: u32,
    pub seed: u32,
}

#[derive(Clone)]
pub struct AdaptiveBackground {
    inner: Arc<Inner>,
}

struct Inner {
    cache_dir: PathBuf,
    block_size: u32,
    flights: FlightSet<AdaptiveMap>,
    load: Loader,
}

impl AdaptiveBackground {
    pub fn open(cache_dir: impl Into<PathBuf>, block_size: u32) -> Result<Self, String> {
        let cache_dir = cache_dir.into();
        std::fs::create_dir_all(&cache_dir)
            .map_err(|err| format!("adaptive background cache: {err}"))?;
        let client = Arc::new(http_client()?);
        Ok(Self::from_loader(
            cache_dir,
            block_size,
            Arc::new(move |url| {
                let client = Arc::clone(&client);
                Box::pin(async move { download(&client, &url).await })
            }),
        ))
    }

    fn from_loader(cache_dir: PathBuf, block_size: u32, load: Loader) -> Self {
        Self {
            inner: Arc::new(Inner {
                cache_dir,
                block_size: block_size.clamp(1, 64),
                flights: FlightSet::new(),
                load,
            }),
        }
    }

    pub async fn analyze(&self, query: AdaptiveQuery) -> Result<AdaptiveMap, AnalyzeError> {
        let url = normalize_url(&query.image_url).map_err(AnalyzeError::Invalid)?;
        validate_query(&query).map_err(AnalyzeError::Invalid)?;
        let query = AdaptiveQuery {
            image_url: url,
            ..query
        };
        let key = cache_key(&query, self.inner.block_size);
        if let Some(hit) = read_cache(&self.inner.cache_dir, &key) {
            return Ok(hit);
        }
        let cache_dir = self.inner.cache_dir.clone();
        let key_for_cache = key.clone();
        let job = Arc::clone(&self.inner);
        let query_for_job = query.clone();
        let key_for_job = key.clone();
        self.inner
            .flights
            .run(
                &key,
                move || read_cache(&cache_dir, &key_for_cache),
                move || {
                    let job = Arc::clone(&job);
                    Box::pin(async move { job.compute(&query_for_job, &key_for_job).await })
                },
            )
            .await
            .map_err(|err| AnalyzeError::Failed(err.to_string()))
    }
}

impl Inner {
    async fn compute(&self, query: &AdaptiveQuery, key: &str) -> Result<AdaptiveMap, Arc<str>> {
        if let Some(hit) = read_cache(&self.cache_dir, key) {
            return Ok(hit);
        }
        let bytes = (self.load)(query.image_url.clone())
            .await
            .map_err(Arc::<str>::from)?;
        let query = query.clone();
        let block_size = self.block_size;
        let map =
            tokio::task::spawn_blocking(move || sample::from_bytes(&bytes, &query, block_size))
                .await
                .map_err(|err| Arc::<str>::from(err.to_string()))?
                .map_err(Arc::<str>::from)?;
        let dir = self.cache_dir.clone();
        let key = key.to_string();
        let stored = map.clone();
        tokio::task::spawn_blocking(move || write_cache(&dir, &key, &stored))
            .await
            .map_err(|err| Arc::<str>::from(err.to_string()))?
            .map_err(Arc::<str>::from)?;
        Ok(map)
    }
}

fn validate_query(query: &AdaptiveQuery) -> Result<(), String> {
    if query.image_width == 0 || query.image_height == 0 {
        return Err("image dimensions must be positive".into());
    }
    if query.image_width > 8_000 || query.image_height > 8_000 {
        return Err("image dimensions are too large".into());
    }
    if query.piece_count == 0 || query.piece_count > crate::game::constants::MAX_PIECE_COUNT {
        return Err(format!(
            "piece_count must be 1..={}",
            crate::game::constants::MAX_PIECE_COUNT
        ));
    }
    Ok(())
}

pub use model::AdaptiveMap;
