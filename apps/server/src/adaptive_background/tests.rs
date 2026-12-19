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
    }
}

fn solid(red: u8, green: u8, blue: u8) -> image::DynamicImage {
    image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
        64,
        48,
        image::Rgba([red, green, blue, 255]),
    ))
}

fn decode_rgba(map: &super::AdaptiveMap) -> Vec<u8> {
    base64::Engine::decode(
        &base64::engine::general_purpose::STANDARD,
        map.rgba_base64.as_bytes(),
    )
    .unwrap()
}

#[test]
fn white_image_grid_is_white() {
    let map = from_image(&solid(255, 255, 255), &query(), 8).unwrap();
    assert_eq!(map.block_size, 8);
    assert_eq!(map.blocks_x, 8);
    assert_eq!(map.blocks_y, 6);
    let rgba = decode_rgba(&map);
    assert_eq!(rgba.len(), (map.blocks_x * map.blocks_y * 4) as usize);
    for chunk in rgba.as_chunks::<4>().0 {
        assert_eq!(chunk, &[255, 255, 255, 255]);
    }
}

#[test]
fn block_size_changes_grid() {
    let fine = from_image(&solid(10, 20, 30), &query(), 4).unwrap();
    let coarse = from_image(&solid(10, 20, 30), &query(), 8).unwrap();
    assert!(fine.blocks_x > coarse.blocks_x);
    assert!(fine.blocks_y > coarse.blocks_y);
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
