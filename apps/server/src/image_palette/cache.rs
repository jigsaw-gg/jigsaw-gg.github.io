//! One JSON file per image URL. The name is the SHA-256 of the trimmed URL.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::contrast::{Palette, is_hex_color};

pub(super) fn cache_key(url: &str) -> String {
    let digest = Sha256::digest(url.as_bytes());
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push(b"0123456789abcdef"[(byte >> 4) as usize] as char);
        out.push(b"0123456789abcdef"[(byte & 0xf) as usize] as char);
    }
    out
}

pub(super) fn read_cache(dir: &Path, key: &str) -> Option<Palette> {
    let bytes = std::fs::read(cache_path(dir, key)).ok()?;
    let palette: Palette = serde_json::from_slice(&bytes).ok()?;
    if is_hex_color(&palette.sampled_hex) && is_hex_color(&palette.contrast_hex) {
        Some(palette)
    } else {
        None
    }
}

pub(super) fn write_cache(dir: &Path, key: &str, palette: &Palette) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|err| format!("image palette cache: {err}"))?;
    let body = serde_json::to_vec(palette).map_err(|err| format!("image palette cache: {err}"))?;
    let dest = cache_path(dir, key);
    let tmp = dir.join(format!(".{key}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, &body).map_err(|err| format!("image palette cache: {err}"))?;
    std::fs::rename(&tmp, &dest).map_err(|err| {
        let _ = std::fs::remove_file(&tmp);
        format!("image palette cache: {err}")
    })?;
    Ok(())
}

fn cache_path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("{key}.json"))
}
