//! The host a terminal tab is connected to over ssh (requirements.md #107).
//!
//! When the foreground program of a terminal is `ssh`, its destination names
//! the tab (`ssh: <host>`) and, for the focused tab, the window
//! (`<name> — ssh: <host>`). When the focused tab is not ssh, a window whose
//! root is ssh (`ssh://…`) is titled with the root's host instead (契約3 の
//! 追補 4・5). Pure rules only: which process is ssh, where its
//! destination is among the arguments, how the name is cleaned and how the
//! window title is made. Looking at the processes is
//! [`super::session::TerminalManager::ssh_hosts_of`].
//!
//! The destination is taken as typed (契約1 の 3): an alias of the ssh
//! configuration stays the alias, and nothing is read or resolved. Of the
//! arguments only the destination is used; the options and the command are
//! neither kept nor shown (契約4 の 1).

use crate::agents::table::{sanitize_untrusted_text, shorten_msg};
use crate::window::title::derive_window_title;

/// The host of an ssh destination, and the user typed before `@` if any.
/// The page's `SshHost` has the same shape (`{"host": "...", "user": null}`).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct SshHost {
    pub host: String,
    pub user: Option<String>,
}

/// The longest host or user shown, in characters (契約1 の 4; the same as the
/// Agents window's text).
pub const SSH_HOST_MAX_CHARS: usize = 64;

/// What follows the window's name when the focused tab is ssh (契約3 の 1).
pub const SSH_TITLE_SEPARATOR: &str = " \u{2014} ssh: ";

/// The options of ssh that take a value (契約1 の 2).
const OPTIONS_WITH_VALUE: &[u8] = b"BbcDEeFIiJLlmOoPpQRSWw";

/// The program name of ssh.
const SSH_NAME: &str = "ssh";

/// The destination among ssh's arguments (`argv[0]` included, not looked at),
/// as typed: options are skipped (with their values, separate or glued, and
/// grouped as getopt allows), and the first word that is not an option is the
/// destination. After `--` nothing is an option. `None` when there is none.
pub fn ssh_destination(argv: &[String]) -> Option<SshHost> {
    let mut words = argv.iter().skip(1);
    while let Some(word) = words.next() {
        if word == "--" {
            return words.next().and_then(|w| split_destination(w));
        }
        let Some(flags) = word.strip_prefix('-').filter(|f| !f.is_empty()) else {
            return split_destination(word);
        };
        for (i, flag) in flags.bytes().enumerate() {
            if OPTIONS_WITH_VALUE.contains(&flag) {
                // The rest of the word is the value; with nothing left, the
                // next word is.
                if i + 1 == flags.len() {
                    words.next()?;
                }
                break;
            }
        }
    }
    None
}

/// The options of ssh that change where it connects or as whom (requirements.md
/// #120 契約1 ③): `-p`, `-l`, `-J`, `-F`, `-i`, `-S` (a ControlMaster socket
/// may lead to another host) and every `-o`.
const OPTIONS_CHANGING_CONNECTION: &[u8] = b"FiJlopS";

/// Whether ssh's arguments (`argv[0]` included, not looked at) change where it
/// connects beyond what its destination says (requirements.md #120 契約1 ③):
/// one of [`OPTIONS_CHANGING_CONNECTION`] (separate or glued value, grouped
/// flags), before the destination or right after it (OpenSSH reads options
/// again after the destination, up to the first word of the command), or an
/// `ssh://` destination with a port. The command after the destination and
/// anything after `--` are not options.
pub fn ssh_destination_unclear(argv: &[String]) -> bool {
    let mut words = argv.iter().skip(1);
    let mut after_destination = false;
    while let Some(word) = words.next() {
        if word == "--" {
            return !after_destination && words.next().is_some_and(|w| uri_has_port(w));
        }
        let Some(flags) = word.strip_prefix('-').filter(|f| !f.is_empty()) else {
            if after_destination {
                // The command begins.
                return false;
            }
            if uri_has_port(word) {
                return true;
            }
            after_destination = true;
            continue;
        };
        for (i, flag) in flags.bytes().enumerate() {
            if OPTIONS_CHANGING_CONNECTION.contains(&flag) {
                return true;
            }
            if OPTIONS_WITH_VALUE.contains(&flag) {
                if i + 1 == flags.len() && words.next().is_none() {
                    return false;
                }
                break;
            }
        }
    }
    false
}

/// Whether `destination` is `ssh://[user@]host:port[/…]` (a port written).
fn uri_has_port(destination: &str) -> bool {
    let Some(rest) = destination.strip_prefix("ssh://") else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    let host = authority.rsplit_once('@').map_or(authority, |(_, host)| host);
    match host.strip_prefix('[') {
        Some(bracketed) => bracketed.split_once(']').is_some_and(|(_, after)| after.starts_with(':')),
        None => host.contains(':'),
    }
}

/// `[user@]host` or `ssh://[user@]host[:port][/…]` → host and user. The user
/// is before the last `@`; an empty user is no user. In the URI form the port
/// is dropped, and an IPv6 address keeps its brackets.
fn split_destination(destination: &str) -> Option<SshHost> {
    let (authority, is_uri) = match destination.strip_prefix("ssh://") {
        Some(rest) => (rest.split('/').next().unwrap_or(""), true),
        None => (destination, false),
    };
    let (user, host) = match authority.rsplit_once('@') {
        Some((user, host)) => (Some(user), host),
        None => (None, authority),
    };
    let host = if !is_uri {
        host
    } else if host.starts_with('[') {
        host.find(']').map_or(host, |end| &host[..=end])
    } else {
        host.split(':').next().unwrap_or("")
    };
    if host.is_empty() {
        return None;
    }
    Some(SshHost {
        host: host.to_string(),
        user: user.filter(|u| !u.is_empty()).map(str::to_string),
    })
}

/// Control characters and invisible characters dropped by
/// [`sanitize_untrusted_text`] (like the Agents window), cut at
/// [`SSH_HOST_MAX_CHARS`] characters with `…` (契約1 の 4).
pub fn clean_host_label(text: &str) -> String {
    shorten_msg(&sanitize_untrusted_text(text), SSH_HOST_MAX_CHARS)
}

/// The host of a process when it is ssh — its `p_comm` (`name`), or the last
/// path component of its `argv[0]`, is `ssh` — cleaned for showing. `None`
/// for any other program, or when no host is left.
pub fn ssh_host_from_process(name: &str, argv: &[String]) -> Option<SshHost> {
    let is_ssh = name == SSH_NAME
        || argv
            .first()
            .is_some_and(|first| first.rsplit('/').next() == Some(SSH_NAME));
    if !is_ssh {
        return None;
    }
    let raw = ssh_destination(argv)?;
    let host = clean_host_label(&raw.host);
    if host.is_empty() {
        return None;
    }
    let user = raw.user.map(|u| clean_host_label(&u)).filter(|u| !u.is_empty());
    Some(SshHost { host, user })
}

/// The window's title: `base`, followed by `— ssh: <host>` when the focused
/// tab is ssh (契約3 の 1) or, when it is not, when the window's root is ssh
/// (the root's host: 契約3 の追補 4・5; the caller passes the host, see
/// [`window_ssh_host`]). The user is not shown. The page's
/// `windowTitleWithSsh` gives the same text (契約3 の 2).
pub fn window_title_with_ssh(base: &str, host: Option<&SshHost>) -> String {
    match host {
        Some(h) => format!("{base}{SSH_TITLE_SEPARATOR}{}", h.host),
        None => base.to_string(),
    }
}

/// The host of an ssh root (`ssh://[user@]host[:port]/path`), for the window's
/// title when no terminal is ssh in front (契約3 の追補 4): the host only — the
/// user and the port are dropped, an IPv6 address keeps its brackets. `None`
/// for a root that is not ssh, no root (the history picker) or an empty host.
///
/// Issue #1048 AC8: the host is found on the raw root (brackets and port are
/// read from the raw characters) and then passed through
/// [`sanitize_untrusted_text`] for showing; it is not cut at any length (not
/// [`clean_host_label`]). `None` when nothing is left. The page's
/// `rootSshHost` (src/lib/layout/ssh-title.ts) gives the same answer.
pub fn root_ssh_host(root: Option<&str>) -> Option<SshHost> {
    let root = root.filter(|r| r.starts_with("ssh://"))?;
    let host = sanitize_untrusted_text(&split_destination(root)?.host);
    (!host.is_empty()).then_some(SshHost { host, user: None })
}

/// The host the window's title names (契約3 の追補 5): the focused tab's ssh
/// host when there is one, otherwise the root's host.
pub fn window_ssh_host(root: Option<&str>, focused: Option<&SshHost>) -> Option<SshHost> {
    focused.cloned().or_else(|| root_ssh_host(root))
}

/// The window's title for its root: the root's name, followed by the ssh part
/// of [`window_ssh_host`]. Every place that names a window after its root uses
/// this, except `terminal_ssh_status`, which writes out the same expression
/// (`window_title_with_ssh(&derive_window_title(root), window_ssh_host(..))`)
/// because its source is checked for that form (acceptance_req107 18・18b).
/// The page's band gives the same text.
pub fn window_title_for_root(root: Option<&str>, focused: Option<&SshHost>) -> String {
    window_title_with_ssh(&derive_window_title(root), window_ssh_host(root, focused).as_ref())
}

/// The title to set again when the window's root changed while
/// `terminal_ssh_status` was naming it (契約3 の 2・3): `root_before` is the
/// root the title was made from, `root_after` the root read after setting it,
/// `title_now` the window's title as far as the caller knows (None when
/// unknown). None when the root did not change or the title already names
/// the new root; otherwise the new root's name with this call's ssh part.
pub fn title_after_root_change(
    root_before: Option<&str>,
    root_after: Option<&str>,
    host: Option<&SshHost>,
    title_now: Option<&str>,
) -> Option<String> {
    if root_before == root_after {
        return None;
    }
    let title = window_title_with_ssh(&derive_window_title(root_after), host);
    (title_now != Some(title.as_str())).then_some(title)
}
