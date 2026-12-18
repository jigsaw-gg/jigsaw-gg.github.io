//! Client-matching puzzle cut geometry (see `apps/web/src/jigsaw/`).

mod cut;
mod dip;
mod random;
mod razor;

pub use cut::{Point, build_puzzle};
