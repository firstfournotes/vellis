//! Where a Web tab may go (requirements.md #93 契約4・5 の 3). Pure: no Tauri,
//! no WebKit — the table of 契約4 の 2 / 5 and the URL field's input rule.
//!
//! Pinned by the 段階1 tests (AC-93-4・5).

use std::collections::BTreeSet;

use tauri::Url;

/// What to do with a main-frame navigation or a new-window request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// https to an allowed host: stay in the tab (a new-window request: a new
    /// Web tab next to this one).
    InTab,
    /// https elsewhere, or http: hand it to the default browser.
    Browser,
    /// Any other scheme: neither load it nor pass it on.
    Drop,
}

/// The hosts every Web tab allows (契約4 の 1). A host matches when it is one
/// of these or ends with `.` + one of these.
pub const BUILTIN_HOSTS: [&str; 2] = ["github.com", "gitlab.com"];

/// `host` is `base` or a subdomain of it (`gist.github.com` for
/// `github.com`; never `evilgithub.com` or `github.com.evil.example`).
pub fn host_matches(host: &str, base: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let base = base.trim_end_matches('.').to_ascii_lowercase();
    host == base || host.ends_with(&format!(".{base}"))
}

/// Is `host` allowed for a tab whose extra hosts (the root's remote host and
/// the hosts the user typed) are `extra`?
pub fn host_allowed(host: &str, extra: &BTreeSet<String>) -> bool {
    BUILTIN_HOSTS.iter().any(|base| host_matches(host, base))
        || extra.iter().any(|base| host.eq_ignore_ascii_case(base.trim_end_matches('.')))
}

/// The table of 契約4 の 2 (and 5, which uses the same table).
pub fn classify(url: &Url, extra: &BTreeSet<String>) -> Decision {
    match url.scheme() {
        "https" => match url.host_str() {
            Some(host) if host_allowed(host, extra) => Decision::InTab,
            Some(_) => Decision::Browser,
            None => Decision::Drop,
        },
        "http" => Decision::Browser,
        _ => Decision::Drop,
    }
}

/// The line under the URL field when the input is no URL.
pub const NOT_A_URL: &str = "This is not a URL.";
/// The line under the URL field when the input is not an https URL.
pub const ONLY_HTTPS: &str = "Only https:// pages open in a Web tab.";

/// The URL field (契約4 の 3): add `https://` when no scheme is given; refuse
/// what is not an https URL afterwards. The error is the line shown under the
/// field.
pub fn normalize_input(input: &str) -> Result<Url, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("Enter a URL.".into());
    }
    let has_scheme = trimmed
        .split_once(':')
        .map(|(scheme, _)| {
            !scheme.is_empty()
                && scheme.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
                && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
                // `github.com:443/x` is a host and a port, not a scheme.
                && !trimmed[scheme.len() + 1..].chars().next().is_some_and(|c| c.is_ascii_digit())
        })
        .unwrap_or(false);
    let candidate = if has_scheme { trimmed.to_string() } else { format!("https://{trimmed}") };
    // The reasons are fixed English lines (要件35): the input itself is not echoed.
    let url = Url::parse(&candidate).map_err(|_| NOT_A_URL.to_string())?;
    if url.scheme() != "https" {
        return Err(ONLY_HTTPS.to_string());
    }
    if url.host_str().is_none_or(|h| h.is_empty()) {
        return Err(NOT_A_URL.to_string());
    }
    Ok(url)
}

/// What the log may say about a URL (契約11 の 5): scheme, host and path —
/// no query, no fragment, no user info.
pub fn loggable(url: &Url) -> String {
    format!("{}://{}{}", url.scheme(), url.host_str().unwrap_or(""), url.path())
}
