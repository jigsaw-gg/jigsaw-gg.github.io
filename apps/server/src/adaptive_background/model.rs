use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdaptiveMap {
    pub block_size: u32,
    pub image_width: u32,
    pub image_height: u32,
    pub cols: u32,
    pub rows: u32,
    pub cell_w: f64,
    pub cell_h: f64,
    pub pieces: Vec<AdaptivePiece>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdaptivePiece {
    pub col: u32,
    pub row: u32,
    /// Block origin in assembled-image space (may be negative for outer pads).
    pub origin_x: i32,
    pub origin_y: i32,
    pub width: u32,
    pub height: u32,
    /// Packed RGBA, row-major, `width * height * 4` bytes, standard base64.
    pub rgba_base64: String,
}
