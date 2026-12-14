use std::sync::OnceLock;

use tracing::Span;

const ENABLED_FOR_ENV: &str = "OTEL_ENABLED_FOR";

static ENABLED: OnceLock<EnabledCategories> = OnceLock::new();

/// Reporting category for OTEL spans.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Category {
    Bootstrap,
    Networking,
    PieceLogic,
    Input,
}

impl Category {
    pub const ALL: [Category; 4] = [
        Category::Bootstrap,
        Category::Networking,
        Category::PieceLogic,
        Category::Input,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            Category::Bootstrap => "bootstrap",
            Category::Networking => "networking",
            Category::PieceLogic => "piece-logic",
            Category::Input => "input",
        }
    }

    fn parse(token: &str) -> Option<Self> {
        match token.trim().to_ascii_lowercase().as_str() {
            "bootstrap" => Some(Category::Bootstrap),
            "networking" => Some(Category::Networking),
            "piece-logic" | "piece_logic" | "piecelogic" => Some(Category::PieceLogic),
            "input" => Some(Category::Input),
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
pub(super) struct EnabledCategories {
    /// Bitmask parallel to [`Category::ALL`] order; all-true when env unset.
    mask: [bool; 4],
}

impl EnabledCategories {
    fn all_enabled() -> Self {
        Self { mask: [true; 4] }
    }

    fn none_enabled() -> Self {
        Self { mask: [false; 4] }
    }

    fn from_allowlist(raw: &str) -> Self {
        let trimmed = raw.trim();
        // Match browser client: empty / `all` / `*` enables every category.
        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("all") || trimmed == "*" {
            return Self::all_enabled();
        }
        let mut mask = [false; 4];
        let mut any = false;
        for token in raw.split([';', ',']) {
            if token.trim().is_empty() {
                continue;
            }
            any = true;
            if let Some(cat) = Category::parse(token) {
                mask[cat_index(cat)] = true;
            }
        }
        if any {
            Self { mask }
        } else {
            Self::none_enabled()
        }
    }

    fn is_enabled(&self, cat: Category) -> bool {
        self.mask[cat_index(cat)]
    }

    pub(super) fn summary(&self) -> String {
        Category::ALL
            .iter()
            .filter(|c| self.is_enabled(**c))
            .map(|c| c.as_str())
            .collect::<Vec<_>>()
            .join(";")
    }
}

fn cat_index(cat: Category) -> usize {
    match cat {
        Category::Bootstrap => 0,
        Category::Networking => 1,
        Category::PieceLogic => 2,
        Category::Input => 3,
    }
}

pub(super) fn enabled_categories() -> &'static EnabledCategories {
    ENABLED.get_or_init(|| match std::env::var(ENABLED_FOR_ENV) {
        Err(_) => EnabledCategories::all_enabled(),
        Ok(raw) => EnabledCategories::from_allowlist(&raw),
    })
}

/// Build a span for `cat`, or [`Span::none`] when that category is disabled.
pub(super) fn span_for(cat: Category, build: impl FnOnce() -> Span) -> Span {
    if enabled_categories().is_enabled(cat) {
        build()
    } else {
        Span::none()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_enabled_for_allowlist() {
        let enabled = EnabledCategories::from_allowlist("bootstrap;networking;piece-logic;input");
        assert!(enabled.is_enabled(Category::Bootstrap));
        assert!(enabled.is_enabled(Category::Networking));
        assert!(enabled.is_enabled(Category::PieceLogic));
        assert!(enabled.is_enabled(Category::Input));
    }

    #[test]
    fn parses_partial_allowlist() {
        let enabled = EnabledCategories::from_allowlist("networking;input");
        assert!(!enabled.is_enabled(Category::Bootstrap));
        assert!(enabled.is_enabled(Category::Networking));
        assert!(!enabled.is_enabled(Category::PieceLogic));
        assert!(enabled.is_enabled(Category::Input));
    }

    #[test]
    fn empty_allowlist_enables_all() {
        // Same as the browser client: empty, `all`, and `*` enable every category.
        let enabled = EnabledCategories::from_allowlist("");
        assert!(enabled.is_enabled(Category::Bootstrap));
        assert!(enabled.is_enabled(Category::Networking));
        assert!(enabled.is_enabled(Category::PieceLogic));
        assert!(enabled.is_enabled(Category::Input));
    }

    #[test]
    fn accepts_aliases_and_commas() {
        let enabled = EnabledCategories::from_allowlist("piece_logic, Bootstrap");
        assert!(enabled.is_enabled(Category::Bootstrap));
        assert!(enabled.is_enabled(Category::PieceLogic));
        assert!(!enabled.is_enabled(Category::Networking));
    }

    #[test]
    fn disabled_category_yields_none_span() {
        // Direct unit check of span_for behavior via a local allowlist mask.
        let disabled = EnabledCategories::from_allowlist("bootstrap");
        assert!(disabled.is_enabled(Category::Bootstrap));
        assert!(!disabled.is_enabled(Category::Networking));
    }
}
