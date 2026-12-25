use std::collections::HashMap;
use std::sync::Arc;

use crate::errors::FsError;

use super::local::LocalProvider;
use super::provider::FileProvider;
use super::uri::Uri;

/// Registry that maps URI schemes to `FileProvider` implementations.
pub struct FileProviderRegistry {
    providers: HashMap<&'static str, Arc<dyn FileProvider>>,
    /// The same `SshProvider` as the `"ssh"` entry, typed: for what only it
    /// does (要件120 `send_drop`, 要件129 [`Self::ssh_home`]), on the same
    /// pool, known_hosts and keys as the reads. `None` once another provider
    /// is registered for `"ssh"`.
    #[cfg(feature = "provider-ssh")]
    ssh: Option<Arc<super::ssh::SshProvider>>,
}

impl FileProviderRegistry {
    /// Create a new registry with providers pre-registered for every scheme
    /// the current build supports:
    ///
    /// - `"file"` — always, backed by `LocalProvider`.
    /// - `"ssh"` — when the `provider-ssh` cargo feature is enabled (default).
    pub fn new() -> Self {
        let mut providers: HashMap<&'static str, Arc<dyn FileProvider>> = HashMap::new();
        providers.insert("file", Arc::new(LocalProvider::new()));
        #[cfg(feature = "provider-ssh")]
        let ssh = {
            let ssh = Arc::new(super::ssh::SshProvider::new());
            providers.insert("ssh", ssh.clone());
            Some(ssh)
        };
        Self {
            providers,
            #[cfg(feature = "provider-ssh")]
            ssh,
        }
    }

    /// The home folder of the user the ssh connection to `uri`'s host logs in
    /// as (requirements.md #129 契約2 の 3), read over that host's shared
    /// connection. A build without ssh has none.
    pub async fn ssh_home(&self, uri: &Uri) -> Result<String, FsError> {
        #[cfg(feature = "provider-ssh")]
        {
            match &self.ssh {
                Some(ssh) => ssh.home(uri).await,
                None => Err(FsError::UnsupportedScheme(uri.scheme.clone())),
            }
        }
        #[cfg(not(feature = "provider-ssh"))]
        {
            Err(FsError::UnsupportedScheme(uri.scheme.clone()))
        }
    }

    /// Register a provider for its scheme. Overwrites any previous provider for that scheme.
    pub fn register(&mut self, provider: Arc<dyn FileProvider>) {
        #[cfg(feature = "provider-ssh")]
        if provider.scheme() == "ssh" {
            self.ssh = None;
        }
        self.providers.insert(provider.scheme(), provider);
    }

    /// The shared `SshProvider` (the one behind `"ssh"`), or `None` when
    /// another provider was registered for that scheme.
    #[cfg(feature = "provider-ssh")]
    pub fn ssh(&self) -> Option<Arc<super::ssh::SshProvider>> {
        self.ssh.clone()
    }

    /// Resolve a URI to its matching `FileProvider`.
    ///
    /// Returns `Err(FsError::UnsupportedScheme)` if no provider is registered for the URI's scheme.
    pub fn resolve(&self, uri: &Uri) -> Result<Arc<dyn FileProvider>, FsError> {
        self.providers
            .get(uri.scheme.as_str())
            .cloned()
            .ok_or_else(|| FsError::UnsupportedScheme(uri.scheme.clone()))
    }

    /// [`Self::resolve`], for reads that let the other reads of a remote file
    /// go first (requirements.md #133 契約14: the waveform after the playback).
    pub fn resolve_after_others(&self, uri: &Uri) -> Result<Arc<dyn FileProvider>, FsError> {
        #[cfg(feature = "provider-ssh")]
        if let ("ssh", Some(ssh)) = (uri.scheme.as_str(), &self.ssh) {
            return Ok(Arc::new(ssh.after_other_reads()));
        }
        self.resolve(uri)
    }

    /// Several `(start, max_len)` of one file, in the order asked, read as
    /// [`Self::resolve_after_others`] reads. Over ssh they are asked for
    /// together, without waiting for one answer before the next (契約2).
    pub async fn read_ranges_after_others(&self, uri: &Uri, ranges: &[(u64, u64)]) -> Result<Vec<Vec<u8>>, FsError> {
        #[cfg(feature = "provider-ssh")]
        if let ("ssh", Some(ssh)) = (uri.scheme.as_str(), &self.ssh) {
            return ssh.after_other_reads().read_ranges(uri, ranges).await;
        }
        let provider = self.resolve(uri)?;
        let mut out = Vec::with_capacity(ranges.len());
        for &(start, max_len) in ranges {
            out.push(provider.read_range(uri, start, max_len).await?);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_has_local_provider() {
        let registry = FileProviderRegistry::new();
        let uri = Uri {
            scheme: "file".into(),
            authority: None,
            path: "/tmp".into(),
            raw: "file:///tmp".into(),
        };
        let provider = registry.resolve(&uri).unwrap();
        assert_eq!(provider.scheme(), "file");
    }

    #[test]
    fn resolve_unsupported_scheme() {
        let registry = FileProviderRegistry::new();
        let uri = Uri {
            scheme: "ftp".into(),
            authority: None,
            path: "/tmp".into(),
            raw: "ftp:///tmp".into(),
        };
        let result = registry.resolve(&uri);
        assert!(matches!(result, Err(FsError::UnsupportedScheme(_))));
    }

    #[cfg(feature = "provider-ssh")]
    #[test]
    fn new_has_ssh_provider_when_feature_enabled() {
        let registry = FileProviderRegistry::new();
        let uri = Uri {
            scheme: "ssh".into(),
            authority: None,
            path: "/home/alice/notes".into(),
            raw: "ssh://alice@host/home/alice/notes".into(),
        };
        let provider = registry.resolve(&uri).unwrap();
        assert_eq!(provider.scheme(), "ssh");
    }
}
