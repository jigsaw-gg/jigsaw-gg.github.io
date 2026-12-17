use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;

use super::ImagePalette;
use super::fetch::normalize_url;

fn png(red: u8, green: u8, blue: u8) -> Vec<u8> {
    let image = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
        8,
        8,
        image::Rgba([red, green, blue, 255]),
    ));
    let mut bytes = Vec::new();
    image
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Png,
        )
        .unwrap();
    bytes
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "jigsaw-palette-{}-{}",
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
async fn concurrent_analysis_downloads_once_and_reuses_the_file() {
    let dir = temp_dir();
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_for_loader = Arc::clone(&calls);
    let palette = ImagePalette::from_loader(
        dir.clone(),
        Arc::new(move |_url| {
            let calls = Arc::clone(&calls_for_loader);
            Box::pin(async move {
                calls.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(50)).await;
                Ok(png(255, 255, 255))
            })
        }),
    );
    let url = "https://example.test/bright.png";
    let mut tasks = tokio::task::JoinSet::new();
    for _ in 0..8 {
        let palette = palette.clone();
        tasks.spawn(async move { palette.analyze(url).await.unwrap() });
    }
    let mut first = None;
    while let Some(joined) = tasks.join_next().await {
        let got = joined.unwrap();
        match &first {
            None => first = Some(got),
            Some(expected) => assert_eq!(&got, expected),
        }
    }
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let again = palette.analyze(url).await.unwrap();
    assert_eq!(again, first.unwrap());
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_failed_analysis_is_not_cached() {
    let dir = temp_dir();
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_for_loader = Arc::clone(&calls);
    let palette = ImagePalette::from_loader(
        dir.clone(),
        Arc::new(move |_url| {
            let calls = Arc::clone(&calls_for_loader);
            Box::pin(async move {
                let n = calls.fetch_add(1, Ordering::SeqCst);
                if n == 0 {
                    Err("boom".to_string())
                } else {
                    Ok(png(0, 0, 0))
                }
            })
        }),
    );
    let url = "https://example.test/retry.png";
    assert!(palette.analyze(url).await.is_err());
    assert!(palette.analyze(url).await.is_ok());
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rejects_a_url_the_server_must_not_fetch() {
    let err = normalize_url("file:///etc/passwd").unwrap_err();
    assert!(err.contains("http"));
    assert!(normalize_url("   ").is_err());
    assert_eq!(
        normalize_url("  https://cdn.example/a.jpg  ").unwrap(),
        "https://cdn.example/a.jpg"
    );
}
