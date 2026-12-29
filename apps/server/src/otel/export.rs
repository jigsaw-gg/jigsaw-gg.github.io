use std::collections::HashMap;

use opentelemetry::KeyValue;
use opentelemetry::trace::TracerProvider as _;
use opentelemetry_otlp::{Protocol, SpanExporter, WithExportConfig, WithHttpConfig};
use opentelemetry_sdk::Resource;
use opentelemetry_sdk::trace::SdkTracerProvider;
use tracing_subscriber::EnvFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

use super::category::enabled_categories;
use super::spans::{bootstrap_span, server_id};

const SERVICE_NAME: &str = "jigsaw_gg_server";
const OPENOBSERVE_STREAM_NAME: &str = "default";
const OTLP_HTTP_ENDPOINT_ENV: &str = "OTLP_HTTP_ENDPOINT";

/// OpenObserve stream header. Auth and organisation live on the OTLP proxy.
fn otlp_headers() -> HashMap<String, String> {
    let mut headers = HashMap::new();
    headers.insert(
        "stream-name".to_string(),
        OPENOBSERVE_STREAM_NAME.to_string(),
    );
    headers
}

fn otlp_http_traces_endpoint(base: &str) -> String {
    let mut endpoint = base.trim().trim_end_matches('/').to_string();
    if endpoint.is_empty() {
        return endpoint;
    }
    // opentelemetry-otlp HTTP with_endpoint uses the URL as-is (does not append
    // /v1/traces). Python/Logfire treat the env as a base and append signal paths.
    if !endpoint.ends_with("/v1/traces") {
        endpoint = format!("{endpoint}/v1/traces");
    }
    endpoint
}

fn resolve_otlp_endpoint() -> Option<String> {
    let raw = std::env::var(OTLP_HTTP_ENDPOINT_ENV)
        .ok()?
        .trim()
        .to_string();
    if raw.is_empty() {
        return None;
    }
    Some(otlp_http_traces_endpoint(&raw))
}

/// Install stdout + optional OTLP tracing. Returns a provider to shut down on exit.
pub fn init_tracing() -> Result<Option<SdkTracerProvider>, Box<dyn std::error::Error + Send + Sync>>
{
    let sid = server_id();
    let enabled = enabled_categories();
    info_to_stderr(&format!(
        "server_id={sid} OTEL_ENABLED_FOR={}",
        enabled.summary()
    ));

    let env_filter = EnvFilter::from_default_env().add_directive("jigsaw_gg_server=info".parse()?);

    let otlp_endpoint = resolve_otlp_endpoint();
    if otlp_endpoint.is_none() {
        tracing_subscriber::fmt().with_env_filter(env_filter).init();
        return Ok(None);
    }
    let endpoint = otlp_endpoint.unwrap();
    let headers = otlp_headers();
    super::proxy::install(endpoint.clone(), headers.clone());
    info_to_stderr(&format!(
        "OTEL HTTP exporter: endpoint={endpoint} headers={:?}",
        headers.keys().collect::<Vec<_>>()
    ));

    let exporter = SpanExporter::builder()
        .with_http()
        .with_protocol(Protocol::HttpBinary)
        .with_endpoint(endpoint)
        .with_headers(headers)
        .build()?;

    let provider = SdkTracerProvider::builder()
        .with_batch_exporter(exporter)
        .with_resource(
            Resource::builder_empty()
                .with_attributes([
                    KeyValue::new(
                        opentelemetry_semantic_conventions::resource::SERVICE_NAME,
                        SERVICE_NAME,
                    ),
                    // Stable process identity (semconv `service.instance.id`).
                    KeyValue::new("service.instance.id", sid.to_string()),
                    KeyValue::new("server_id", sid.to_string()),
                ])
                .build(),
        )
        .build();

    let tracer = provider.tracer(SERVICE_NAME);
    let otel_layer = tracing_opentelemetry::layer().with_tracer(tracer);

    tracing_subscriber::registry()
        .with(env_filter)
        .with(tracing_subscriber::fmt::layer())
        .with(otel_layer)
        .init();

    // Smoke span so OpenObserve shows service_name / server_id even before any RPC traffic.
    // Log macros alone do not create OTLP spans — only tracing spans do.
    {
        let span = bootstrap_span("startup");
        span.record("details_2", format!("server_id={}", server_id()));
        let _guard = span.entered();
    }
    // Never fail process startup on export problems — OTEL is optional.
    match provider.force_flush() {
        Ok(()) => info_to_stderr("OTEL HTTP exporter: startup flush ok"),
        Err(err) => {
            info_to_stderr(&format!(
                "OTEL HTTP exporter: startup flush failed (continuing): {err}"
            ));
        }
    }

    Ok(Some(provider))
}

fn info_to_stderr(msg: &str) {
    // tracing may not be initialized yet when we log endpoint selection.
    eprintln!("[jigsaw-gg-server] {msg}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_traces_signal_path() {
        assert_eq!(
            otlp_http_traces_endpoint("http://localhost:15081"),
            "http://localhost:15081/v1/traces"
        );
    }

    #[test]
    fn trims_trailing_slash_before_signal() {
        assert_eq!(
            otlp_http_traces_endpoint("http://localhost:15081/"),
            "http://localhost:15081/v1/traces"
        );
    }

    #[test]
    fn keeps_full_traces_url() {
        assert_eq!(
            otlp_http_traces_endpoint("http://localhost:15081/v1/traces"),
            "http://localhost:15081/v1/traces"
        );
    }
}
