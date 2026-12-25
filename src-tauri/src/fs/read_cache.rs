//! What has been read of remote files, kept in memory (requirements.md #133
//! 契約3).
//!
//! A file is kept in blocks (`ssh_read::BLOCK_LEN` bytes each) under its URI,
//! size and modification time, so a file that changed on the remote is read
//! again. Small ranges read on their own (`SshProvider::read_ranges`) are kept
//! beside the blocks as they were asked for: only the same range finds them.
//! Everything kept of every file together stays within a limit; what was not
//! used for the longest time goes first. Nothing is written to disk.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// The most bytes the cache holds, over all files (128 MiB).
pub const READ_CACHE_MAX_BYTES: usize = 128 * 1024 * 1024;

/// One version of a remote file: the key its blocks are kept under.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct FileVersion {
    pub uri: String,
    pub size: u64,
    pub modified: Option<i64>,
}

/// What a kept piece of a file is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Piece {
    /// Block number `n`.
    Block(u64),
    /// A range as it was asked for: its start and length.
    Range(u64, u64),
}

/// The pieces kept of one URI. Only one version of a file is kept.
struct CachedFile {
    size: u64,
    modified: Option<i64>,
    pieces: HashMap<Piece, CachedPiece>,
}

struct CachedPiece {
    /// When it was last used: its key in `Inner::by_use`.
    used: u64,
    bytes: Arc<Vec<u8>>,
}

#[derive(Default)]
struct Inner {
    files: HashMap<String, CachedFile>,
    /// Every piece by the time of its last use, the oldest first.
    by_use: BTreeMap<u64, (String, Piece)>,
    clock: u64,
    held: usize,
}

impl Inner {
    fn tick(&mut self) -> u64 {
        self.clock += 1;
        self.clock
    }

    fn drop_file(&mut self, uri: &str) {
        let Some(file) = self.files.remove(uri) else {
            return;
        };
        for piece in file.pieces.values() {
            self.by_use.remove(&piece.used);
            self.held -= piece.bytes.len();
        }
    }

    fn drop_oldest(&mut self) {
        let Some((_, (uri, which))) = self.by_use.pop_first() else {
            return;
        };
        let Some(file) = self.files.get_mut(&uri) else {
            return;
        };
        if let Some(piece) = file.pieces.remove(&which) {
            self.held -= piece.bytes.len();
        }
        if file.pieces.is_empty() {
            self.files.remove(&uri);
        }
    }
}

/// The pieces read lately, shared by every read of a provider.
pub struct ReadCache {
    max_bytes: usize,
    inner: Mutex<Inner>,
}

impl ReadCache {
    pub fn new() -> Self {
        Self::with_max_bytes(READ_CACHE_MAX_BYTES)
    }

    pub fn with_max_bytes(max: usize) -> Self {
        Self {
            max_bytes: max,
            inner: Mutex::new(Inner::default()),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Block number `block` of exactly this version of the file.
    pub fn get(&self, file: &FileVersion, block: u64) -> Option<Arc<Vec<u8>>> {
        self.get_piece(file, Piece::Block(block))
    }

    /// The range `[start, start + len)` of exactly this version of the file,
    /// when it was kept as that range.
    pub fn get_range(&self, file: &FileVersion, start: u64, len: u64) -> Option<Arc<Vec<u8>>> {
        self.get_piece(file, Piece::Range(start, len))
    }

    fn get_piece(&self, file: &FileVersion, which: Piece) -> Option<Arc<Vec<u8>>> {
        let mut guard = self.lock();
        let inner = &mut *guard;
        let used = inner.tick();
        let cached = inner.files.get_mut(&file.uri)?;
        if cached.size != file.size || cached.modified != file.modified {
            return None;
        }
        let found = cached.pieces.get_mut(&which)?;
        if let Some(key) = inner.by_use.remove(&found.used) {
            inner.by_use.insert(used, key);
        }
        found.used = used;
        Some(found.bytes.clone())
    }

    /// Keep `bytes` as block number `block` of `file`. What is kept of another
    /// version of the same URI is dropped, and then the oldest pieces until
    /// the total is within the limit.
    pub fn put(&self, file: &FileVersion, block: u64, bytes: Arc<Vec<u8>>) {
        self.put_piece(file, Piece::Block(block), bytes);
    }

    /// Keep `bytes` as the range `[start, start + bytes.len())` of `file`, the
    /// same way.
    pub fn put_range(&self, file: &FileVersion, start: u64, bytes: Arc<Vec<u8>>) {
        self.put_piece(file, Piece::Range(start, bytes.len() as u64), bytes);
    }

    fn put_piece(&self, file: &FileVersion, which: Piece, bytes: Arc<Vec<u8>>) {
        let mut guard = self.lock();
        let inner = &mut *guard;
        let other_version = inner
            .files
            .get(&file.uri)
            .is_some_and(|kept| kept.size != file.size || kept.modified != file.modified);
        if other_version {
            inner.drop_file(&file.uri);
        }
        let used = inner.tick();
        inner.held += bytes.len();
        inner.by_use.insert(used, (file.uri.clone(), which));
        let cached = inner.files.entry(file.uri.clone()).or_insert_with(|| CachedFile {
            size: file.size,
            modified: file.modified,
            pieces: HashMap::new(),
        });
        if let Some(before) = cached.pieces.insert(which, CachedPiece { used, bytes }) {
            inner.by_use.remove(&before.used);
            inner.held -= before.bytes.len();
        }
        while inner.held > self.max_bytes {
            inner.drop_oldest();
        }
    }

    /// The bytes held now.
    pub fn held_bytes(&self) -> usize {
        self.lock().held
    }
}

impl Default for ReadCache {
    fn default() -> Self {
        Self::new()
    }
}
