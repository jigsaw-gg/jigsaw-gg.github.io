//! Muted solid on the other side of mid-gray from a sampled linear color.

use serde::{Deserialize, Serialize};

/// Linear luminance of sRGB 0.5. Brighter than this → dark cloth.
const MID_GRAY_LINEAR: f64 = 0.21404114048223255;

const HEX: &[u8; 16] = b"0123456789abcdef";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Palette {
    pub sampled_hex: String,
    pub contrast_hex: String,
}

pub(super) fn contrast_palette(lin_r: f64, lin_g: f64, lin_b: f64) -> Palette {
    let (sr, sg, sb) = (
        linear_to_srgb(lin_r),
        linear_to_srgb(lin_g),
        linear_to_srgb(lin_b),
    );
    let y = 0.2126 * lin_r + 0.7152 * lin_g + 0.0722 * lin_b;
    let (hue, sat, _) = rgb_to_hsl(sr, sg, sb);
    let cloth_sat = (sat * 0.35).min(0.22);
    let cloth_light = if y > MID_GRAY_LINEAR { 0.16 } else { 0.88 };
    let (cr, cg, cb) = hsl_to_rgb(hue, cloth_sat, cloth_light);
    Palette {
        sampled_hex: hex_from_unit(sr, sg, sb),
        contrast_hex: hex_from_unit(cr, cg, cb),
    }
}

fn linear_to_srgb(channel: f64) -> f64 {
    let channel = channel.clamp(0.0, 1.0);
    if channel <= 0.0031308 {
        12.92 * channel
    } else {
        1.055 * channel.powf(1.0 / 2.4) - 0.055
    }
}

fn rgb_to_hsl(red: f64, green: f64, blue: f64) -> (f64, f64, f64) {
    let max = red.max(green).max(blue);
    let min = red.min(green).min(blue);
    let light = (max + min) / 2.0;
    let delta = max - min;
    if delta < 1e-8 {
        return (0.0, 0.0, light);
    }
    let sat = if light > 0.5 {
        delta / (2.0 - max - min)
    } else {
        delta / (max + min)
    };
    let hue = if (max - red).abs() < 1e-8 {
        let mut h = (green - blue) / delta;
        if green < blue {
            h += 6.0;
        }
        h
    } else if (max - green).abs() < 1e-8 {
        (blue - red) / delta + 2.0
    } else {
        (red - green) / delta + 4.0
    };
    (hue / 6.0, sat, light)
}

fn hsl_to_rgb(hue: f64, sat: f64, light: f64) -> (f64, f64, f64) {
    if sat < 1e-8 {
        return (light, light, light);
    }
    let q = if light < 0.5 {
        light * (1.0 + sat)
    } else {
        light + sat - light * sat
    };
    let p = 2.0 * light - q;
    (
        hue_channel(p, q, hue + 1.0 / 3.0),
        hue_channel(p, q, hue),
        hue_channel(p, q, hue - 1.0 / 3.0),
    )
}

fn hue_channel(p: f64, q: f64, mut t: f64) -> f64 {
    if t < 0.0 {
        t += 1.0;
    }
    if t > 1.0 {
        t -= 1.0;
    }
    if t < 1.0 / 6.0 {
        p + (q - p) * 6.0 * t
    } else if t < 0.5 {
        q
    } else if t < 2.0 / 3.0 {
        p + (q - p) * (2.0 / 3.0 - t) * 6.0
    } else {
        p
    }
}

fn hex_from_unit(red: f64, green: f64, blue: f64) -> String {
    format!(
        "#{:02x}{:02x}{:02x}",
        unit_to_u8(red),
        unit_to_u8(green),
        unit_to_u8(blue)
    )
}

fn unit_to_u8(channel: f64) -> u8 {
    let scaled = (channel.clamp(0.0, 1.0) * 255.0).round();
    if scaled <= 0.0 {
        0
    } else if scaled >= 255.0 {
        255
    } else {
        scaled as u8
    }
}

pub fn is_hex_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|byte| HEX.contains(byte))
}
