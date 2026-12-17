//! One in-flight job per key. Later callers wait for that job.

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use futures_util::FutureExt;
use futures_util::future::Shared;
use tokio::sync::Mutex;

pub type BoxFut<T> = Pin<Box<dyn Future<Output = T> + Send>>;

struct Flight<T> {
    id: u64,
    fut: Shared<BoxFut<Result<T, Arc<str>>>>,
}

impl<T> Clone for Flight<T> {
    fn clone(&self) -> Self {
        Self {
            id: self.id,
            fut: self.fut.clone(),
        }
    }
}

pub struct FlightSet<T> {
    flights: Mutex<HashMap<String, Flight<T>>>,
    next_id: AtomicU64,
}

impl<T> FlightSet<T>
where
    T: Clone + Send + Sync + 'static,
{
    pub fn new() -> Self {
        Self {
            flights: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
        }
    }

    /// `cached` runs under the flight lock, before a new job starts.
    /// `work` builds the shared job; it must not await.
    pub async fn run<C, F>(&self, key: &str, cached: C, work: F) -> Result<T, Arc<str>>
    where
        C: FnOnce() -> Option<T>,
        F: FnOnce() -> BoxFut<Result<T, Arc<str>>>,
    {
        let flight = {
            let mut map = self.flights.lock().await;
            if let Some(existing) = map.get(key) {
                existing.clone()
            } else if let Some(hit) = cached() {
                return Ok(hit);
            } else {
                let id = self.next_id.fetch_add(1, Ordering::Relaxed);
                let flight = Flight {
                    id,
                    fut: work().shared(),
                };
                map.insert(key.to_string(), flight.clone());
                flight
            }
        };
        let result = flight.fut.clone().await;
        let mut map = self.flights.lock().await;
        if map.get(key).is_some_and(|current| current.id == flight.id) {
            map.remove(key);
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[tokio::test]
    async fn concurrent_callers_share_one_job() {
        let flights = Arc::new(FlightSet::<String>::new());
        let calls = Arc::new(AtomicUsize::new(0));
        let mut tasks = tokio::task::JoinSet::new();
        for _ in 0..16 {
            let flights = flights.clone();
            let calls = calls.clone();
            tasks.spawn(async move {
                flights
                    .run(
                        "same",
                        || None,
                        || {
                            let calls = calls.clone();
                            async move {
                                calls.fetch_add(1, Ordering::SeqCst);
                                tokio::time::sleep(std::time::Duration::from_millis(40)).await;
                                Ok("done".to_string())
                            }
                            .boxed()
                        },
                    )
                    .await
                    .unwrap()
            });
        }
        while let Some(joined) = tasks.join_next().await {
            assert_eq!(joined.unwrap(), "done");
        }
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn cache_hit_under_the_lock_skips_the_job() {
        let flights = FlightSet::<String>::new();
        let calls = AtomicUsize::new(0);
        let value = flights
            .run(
                "cached",
                || Some("from-disk".to_string()),
                || {
                    calls.fetch_add(1, Ordering::SeqCst);
                    async { Ok("from-job".to_string()) }.boxed()
                },
            )
            .await
            .unwrap();
        assert_eq!(value, "from-disk");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_finished_key_can_run_again() {
        let flights = Arc::new(FlightSet::<u32>::new());
        let calls = Arc::new(AtomicUsize::new(0));
        for expected in [1u32, 2] {
            let calls = calls.clone();
            let got = flights
                .run(
                    "retry",
                    || None,
                    || {
                        let calls = calls.clone();
                        async move {
                            let n = calls.fetch_add(1, Ordering::SeqCst) as u32 + 1;
                            Ok(n)
                        }
                        .boxed()
                    },
                )
                .await
                .unwrap();
            assert_eq!(got, expected);
        }
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }
}
