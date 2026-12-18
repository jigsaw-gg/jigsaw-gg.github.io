//! Port of client `chooseGrid` / deterministic initial scatter.

mod choose;
mod layout;
mod scatter;

#[cfg(test)]
mod tests;

pub use choose::{choose_grid, setups_equivalent, validate_setup};
pub use scatter::{initial_board, scatter_reserve};
