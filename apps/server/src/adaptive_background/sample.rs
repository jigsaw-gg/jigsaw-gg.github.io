//! Downsample the puzzle image onto a block grid the client can reuse.

use base64::Engine;

use super::AdaptiveQuery;
pub use super::model::AdaptiveMap;
use super::raster::{downsample_blocks, linear_to_u8};

pub fn from_bytes(
    bytes: &[u8],
    query: &AdaptiveQuery,
    block_size: u32,
) -> Result<AdaptiveMap, String> {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8_000);
    limits.max_image_height = Some(8_000);
    limits.max_alloc = Some(128 * 1024 * 1024);
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|err| format!("image format: {err}"))?;
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|err| format!("image decode: {err}"))?;
    from_image(&image, query, block_size)
}

pub fn from_image(
    image: &image::DynamicImage,
    query: &AdaptiveQuery,
    block_size: u32,
) -> Result<AdaptiveMap, String> {
    let rgba = image.to_rgba8();
    let (img_w, img_h) = rgba.dimensions();
    if img_w == 0 || img_h == 0 {
        return Err("empty image".into());
    }
    let block = block_size.max(1);
    let blocks_x = query.image_width.div_ceil(block);
    let blocks_y = query.image_height.div_ceil(block);
    let colors = downsample_blocks(
        &rgba,
        query.image_width,
        query.image_height,
        block,
        blocks_x,
        blocks_y,
    );
    let mut packed = vec![0u8; colors.len() * 4];
    for (index, color) in colors.iter().enumerate() {
        if !color.opaque {
            continue;
        }
        let offset = index * 4;
        packed[offset] = linear_to_u8(color.r);
        packed[offset + 1] = linear_to_u8(color.g);
        packed[offset + 2] = linear_to_u8(color.b);
        packed[offset + 3] = 255;
    }

    Ok(AdaptiveMap {
        block_size: block,
        image_width: query.image_width,
        image_height: query.image_height,
        blocks_x,
        blocks_y,
        rgba_base64: base64::engine::general_purpose::STANDARD.encode(packed),
    })
}
