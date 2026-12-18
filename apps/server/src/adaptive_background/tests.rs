use super::model::AdaptivePiece;
use super::sample::from_image;
use super::{AdaptiveBackground, AdaptiveQuery};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;

fn query() -> AdaptiveQuery {
    AdaptiveQuery {
        image_url: "https://example.test/p.png".into(),
        image_width: 64,
        image_height: 48,
        piece_count: 6,
        seed: 7,
    }
}

fn solid(red: u8, green: u8, blue: u8) -> image::DynamicImage {
    image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
        64,
        48,
        image::Rgba([red, green, blue, 255]),
    ))
}

fn decode_rgba(piece: &AdaptivePiece) -> Vec<u8> {
    base64::Engine::decode(
        &base64::engine::general_purpose::STANDARD,
        piece.rgba_base64.as_bytes(),
    )
    .unwrap()
}

#[test]
fn white_piece_halo_is_white_and_fades() {
    let map = from_image(&solid(255, 255, 255), &query(), 8).unwrap();
    assert_eq!(map.block_size, 8);
    assert!(!map.pieces.is_empty());
    let piece = &map.pieces[0];
    let rgba = decode_rgba(piece);
    let mut max_alpha = 0u8;
    let mut min_lit_alpha = 255u8;
    let mut saw_white = false;
    for chunk in rgba.as_chunks::<4>().0 {
        if chunk[3] == 0 {
            continue;
        }
        max_alpha = max_alpha.max(chunk[3]);
        min_lit_alpha = min_lit_alpha.min(chunk[3]);
        if chunk[0] > 240 && chunk[1] > 240 && chunk[2] > 240 {
            saw_white = true;
        }
    }
    assert!(saw_white);
    assert!(max_alpha > 80);
    assert!(min_lit_alpha < max_alpha);
}

#[test]
fn halo_padding_is_ten_brush_radii() {
    let map = from_image(&solid(255, 255, 255), &query(), 8).unwrap();
    let piece = &map.pieces[0];
    assert!(
        piece.origin_x <= -20 && piece.origin_y <= -20,
        "origin {}x{} should sit about ten brush radii outside the piece",
        piece.origin_x,
        piece.origin_y
    );
    let rgba = decode_rgba(piece);
    let mut far_lit = false;
    let lx = piece.width / 2;
    for ly in 0..8 {
        let pixel = ((ly * piece.width + lx) * 4 + 3) as usize;
        if rgba.get(pixel).copied().unwrap_or(0) > 0 {
            far_lit = true;
        }
    }
    assert!(
        far_lit,
        "the outer pad of the stamp should still carry aura"
    );
}

#[test]
fn block_size_changes_grid() {
    let fine = from_image(&solid(10, 20, 30), &query(), 4).unwrap();
    let coarse = from_image(&solid(10, 20, 30), &query(), 8).unwrap();
    assert!(fine.pieces[0].width > coarse.pieces[0].width);
}

fn png_bytes() -> Vec<u8> {
    let mut bytes = Vec::new();
    solid(255, 255, 255)
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Png,
        )
        .unwrap();
    bytes
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "jigsaw-adaptive-{}-{}",
        std::process::id(),
        unique()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn unique() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

#[tokio::test]
async fn cache_reuses_the_file() {
    let dir = temp_dir();
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_for_loader = Arc::clone(&calls);
    let service = AdaptiveBackground::from_loader(
        dir.clone(),
        8,
        Arc::new(move |_url| {
            let calls = Arc::clone(&calls_for_loader);
            Box::pin(async move {
                calls.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(20)).await;
                Ok(png_bytes())
            })
        }),
    );
    let first = service.analyze(query()).await.unwrap();
    let second = service.analyze(query()).await.unwrap();
    assert_eq!(first, second);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let _ = std::fs::remove_dir_all(&dir);
}
