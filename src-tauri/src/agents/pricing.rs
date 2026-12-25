//! The price table of the Usage window's estimates (requirements.md #104
//! 追補a の A6): Anthropic's public API prices per model, in USD per million
//! tokens, as of [`PRICES_AS_OF`]. A model not in the table has no price: its
//! cost is shown as `—` and left out of every total.

use super::usage_log::TokenCounts;

/// The day the prices below were taken from the public price list.
pub const PRICES_AS_OF: &str = "2026-11-03";

/// One model's prices (USD per million tokens). A one-hour cache write costs
/// twice the input ([`ModelPrice::cache_write_1h`]).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ModelPrice {
    pub input: f64,
    pub cache_write_5m: f64,
    pub cache_read: f64,
    pub output: f64,
}

impl ModelPrice {
    pub fn cache_write_1h(&self) -> f64 {
        self.input * 2.0
    }
}

const fn price(input: f64, cache_write_5m: f64, cache_read: f64, output: f64) -> ModelPrice {
    ModelPrice { input, cache_write_5m, cache_read, output }
}

/// The table (2026-11-03): input, 5-minute cache write, cache read, output.
/// The two 5.6 rows were taken on 2026-12-22 (Issue #1101).
const PRICES: &[(&str, ModelPrice)] = &[
    ("claude-fable-5-2", price(8.0, 10.0, 0.20, 40.0)),
    ("claude-mythos-5-2", price(8.0, 10.0, 0.20, 40.0)),
    ("claude-fable-5-1", price(10.0, 12.5, 0.25, 50.0)),
    ("claude-mythos-5-1", price(10.0, 12.5, 0.25, 50.0)),
    ("claude-fable-5", price(10.0, 12.5, 1.00, 50.0)),
    ("claude-mythos-5", price(10.0, 12.5, 1.00, 50.0)),
    ("claude-opus-5-6", price(4.0, 5.0, 0.20, 20.0)),
    ("claude-opus-5-5", price(4.0, 5.0, 0.20, 20.0)),
    ("claude-opus-5", price(5.0, 6.25, 0.50, 25.0)),
    ("claude-opus-4-8", price(5.0, 6.25, 0.50, 25.0)),
    ("claude-opus-4-7", price(5.0, 6.25, 0.50, 25.0)),
    ("claude-opus-4-6", price(5.0, 6.25, 0.50, 25.0)),
    ("claude-sonnet-5-6", price(2.0, 2.5, 0.10, 10.0)),
    ("claude-sonnet-5-5", price(2.0, 2.5, 0.10, 10.0)),
    ("claude-sonnet-5", price(2.0, 2.5, 0.20, 10.0)),
    ("claude-sonnet-4-6", price(3.0, 3.75, 0.30, 15.0)),
    ("claude-haiku-5-5", price(0.10, 0.125, 0.01, 0.50)),
    ("claude-haiku-4-5", price(1.0, 1.25, 0.10, 5.0)),
];

/// The model's name without a trailing bracketed suffix (`[1m]`) and then
/// without a trailing date (`-YYYYMMDD`).
pub fn normalize_model_name(model: &str) -> String {
    let mut name = model.trim();
    if name.ends_with(']') {
        if let Some(open) = name.rfind('[') {
            name = &name[..open];
        }
    }
    if let Some((head, tail)) = name.rsplit_once('-') {
        if tail.len() == 8 && tail.bytes().all(|b| b.is_ascii_digit()) {
            name = head;
        }
    }
    name.to_string()
}

/// The prices of `model`: the normalized name must match a name of the table
/// exactly (no prefix match).
pub fn price_of(model: &str) -> Option<ModelPrice> {
    let name = normalize_model_name(model);
    PRICES.iter().find(|(known, _)| *known == name).map(|(_, price)| *price)
}

const PER_TOKEN: f64 = 1.0 / 1_000_000.0;

/// The estimated cost of `tokens` at `price` (USD).
pub fn cost_usd(price: &ModelPrice, tokens: &TokenCounts) -> f64 {
    (tokens.input as f64 * price.input
        + tokens.cache_write_5m as f64 * price.cache_write_5m
        + tokens.cache_write_1h as f64 * price.cache_write_1h()
        + tokens.cache_read as f64 * price.cache_read
        + tokens.output as f64 * price.output)
        * PER_TOKEN
}

/// What reading from the cache saved, against paying the input price for the
/// same tokens (USD).
pub fn cache_savings_usd(price: &ModelPrice, tokens: &TokenCounts) -> f64 {
    tokens.cache_read as f64 * (price.input - price.cache_read) * PER_TOKEN
}
