use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdaptiveMap {
    pub block_size: u32,
    pub image_width: u32,
    pub image_height: u32,
    pub blocks_x: u32,
    pub blocks_y: u32,
    /// Packed RGBA, row-major, `blocks_x * blocks_y * 4` bytes, standard base64.
    /// Alpha 0 marks a fully transparent block.
    pub rgba_base64: String,
}
