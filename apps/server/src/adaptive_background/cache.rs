//! One JSON file per puzzle identity (URL, size, piece count, seed, block size).

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::AdaptiveQuery;
use super::model::AdaptiveMap;
use super::sample::HALO_REACH;

pub(super) fn cache_key(query: &AdaptiveQuery, block_size: u32) -> String {
    let material = format!(
        "reach={HALO_REACH}\n{}\n{}x{}\n{}\n{}\n{}",
        query.image_url,
        query.image_width,
        query.image_height,
        query.piece_count,
        query.seed,
        block_size
    );
    let digest = Sha256::digest(material.as_bytes());
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push(b"0123456789abcdef"[(byte >> 4) as usize] as char);
        out.push(b"0123456789abcdef"[(byte & 0xf) as usize] as char);
    }
    out
}

pub(super) fn read_cache(dir: &Path, key: &str) -> Option<AdaptiveMap> {
    let bytes = std::fs::read(cache_path(dir, key)).ok()?;
    let map: AdaptiveMap = serde_json::from_slice(&bytes).ok()?;
    if map.block_size == 0 || map.pieces.is_empty() {
        None
    } else {
        Some(map)
    }
}

pub(super) fn write_cache(dir: &Path, key: &str, map: &AdaptiveMap) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|err| format!("adaptive background cache: {err}"))?;
    let body =
        serde_json::to_vec(map).map_err(|err| format!("adaptive background cache: {err}"))?;
    let dest = cache_path(dir, key);
    let tmp = dir.join(format!(".{key}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, &body).map_err(|err| format!("adaptive background cache: {err}"))?;
    std::fs::rename(&tmp, &dest).map_err(|err| {
        let _ = std::fs::remove_file(&tmp);
        format!("adaptive background cache: {err}")
    })?;
    Ok(())
}

fn cache_path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("{key}.json"))
}
