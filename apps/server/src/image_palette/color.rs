//! Outer-band sample. Piece edges are the image rectangle, so this is the
//! strip that sits against the table. A fully transparent band falls back to
//! the whole picture.

use super::contrast::{Palette, contrast_palette};

pub fn palette_from_bytes(bytes: &[u8]) -> Result<Palette, String> {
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
    palette_from_image(&image)
}

pub fn palette_from_image(image: &image::DynamicImage) -> Result<Palette, String> {
    let rgba = image.to_rgba8();
    let (width, height) = rgba.dimensions();
    if width == 0 || height == 0 {
        return Err("empty image".into());
    }
    let band = band_px(width, height);
    let (lin_r, lin_g, lin_b) = sample(&rgba, band, true)
        .or_else(|| sample(&rgba, band, false))
        .ok_or_else(|| "image has no opaque pixels".to_string())?;
    Ok(contrast_palette(lin_r, lin_g, lin_b))
}

fn band_px(width: u32, height: u32) -> u32 {
    let short = width.min(height);
    (short / 16).clamp(1, 32).min(short)
}

/// Mean linear RGB. `border` keeps the outer `band` pixels; otherwise every opaque pixel.
fn sample(rgba: &image::RgbaImage, band: u32, border: bool) -> Option<(f64, f64, f64)> {
    let (width, height) = rgba.dimensions();
    let mut sum = ChannelSum::default();
    for y in 0..height {
        let full_row = !border || y < band || y + band >= height;
        let left = if full_row { width } else { band.min(width) };
        sum.add_span(rgba, y, 0, left);
        if !full_row && width > band {
            sum.add_span(rgba, y, width - band, width);
        }
    }
    sum.mean()
}

#[derive(Default)]
struct ChannelSum {
    red: f64,
    green: f64,
    blue: f64,
    count: u64,
}

impl ChannelSum {
    fn add_span(&mut self, rgba: &image::RgbaImage, y: u32, x0: u32, x1: u32) {
        for x in x0..x1 {
            let pixel = rgba.get_pixel(x, y);
            if pixel[3] < 16 {
                continue;
            }
            self.red += srgb_channel_to_linear(pixel[0]);
            self.green += srgb_channel_to_linear(pixel[1]);
            self.blue += srgb_channel_to_linear(pixel[2]);
            self.count += 1;
        }
    }

    fn mean(self) -> Option<(f64, f64, f64)> {
        if self.count == 0 {
            None
        } else {
            let n = self.count as f64;
            Some((self.red / n, self.green / n, self.blue / n))
        }
    }
}

fn srgb_channel_to_linear(channel: u8) -> f64 {
    srgb_to_linear(channel as f64 / 255.0)
}

fn srgb_to_linear(channel: f64) -> f64 {
    if channel <= 0.04045 {
        channel / 12.92
    } else {
        ((channel + 0.055) / 1.055).powf(2.4)
    }
}

#[cfg(test)]
mod tests {
    use super::super::contrast::is_hex_color;
    use super::*;

    fn solid(red: u8, green: u8, blue: u8) -> Palette {
        let image = image::RgbaImage::from_pixel(24, 16, image::Rgba([red, green, blue, 255]));
        palette_from_image(&image::DynamicImage::ImageRgba8(image)).unwrap()
    }

    fn channel_max(hex: &str) -> u8 {
        let bytes = hex.as_bytes();
        let r = u8::from_str_radix(std::str::from_utf8(&bytes[1..3]).unwrap(), 16).unwrap();
        let g = u8::from_str_radix(std::str::from_utf8(&bytes[3..5]).unwrap(), 16).unwrap();
        let b = u8::from_str_radix(std::str::from_utf8(&bytes[5..7]).unwrap(), 16).unwrap();
        r.max(g).max(b)
    }

    fn channel_min(hex: &str) -> u8 {
        let bytes = hex.as_bytes();
        let r = u8::from_str_radix(std::str::from_utf8(&bytes[1..3]).unwrap(), 16).unwrap();
        let g = u8::from_str_radix(std::str::from_utf8(&bytes[3..5]).unwrap(), 16).unwrap();
        let b = u8::from_str_radix(std::str::from_utf8(&bytes[5..7]).unwrap(), 16).unwrap();
        r.min(g).min(b)
    }

    #[test]
    fn bright_edge_gets_a_dark_cloth() {
        let palette = solid(255, 255, 255);
        assert_eq!(palette.sampled_hex, "#ffffff");
        assert!(channel_max(&palette.contrast_hex) < 80);
        assert_eq!(
            palette.contrast_hex.as_bytes()[1..3],
            palette.contrast_hex.as_bytes()[3..5]
        );
    }

    #[test]
    fn dark_edge_gets_a_light_cloth() {
        let palette = solid(0, 0, 0);
        assert_eq!(palette.sampled_hex, "#000000");
        assert!(channel_min(&palette.contrast_hex) > 180);
    }

    #[test]
    fn yellow_edge_gets_a_dark_muted_cloth() {
        let palette = solid(255, 220, 40);
        assert!(channel_max(&palette.contrast_hex) < 90);
        assert_ne!(palette.contrast_hex, "#000000");
    }

    #[test]
    fn navy_edge_gets_a_light_cloth() {
        let palette = solid(8, 16, 48);
        assert!(channel_min(&palette.contrast_hex) > 170);
    }

    #[test]
    fn transparent_image_is_rejected() {
        let image = image::RgbaImage::from_pixel(8, 8, image::Rgba([0, 0, 0, 0]));
        let err = palette_from_image(&image::DynamicImage::ImageRgba8(image)).unwrap_err();
        assert!(err.contains("opaque"));
    }

    #[test]
    fn png_bytes_round_trip() {
        let image = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            4,
            4,
            image::Rgba([0, 0, 0, 255]),
        ));
        let mut bytes = Vec::new();
        image
            .write_to(
                &mut std::io::Cursor::new(&mut bytes),
                image::ImageFormat::Png,
            )
            .unwrap();
        let palette = palette_from_bytes(&bytes).unwrap();
        assert_eq!(palette.sampled_hex, "#000000");
        assert!(is_hex_color(&palette.contrast_hex));
    }
}
