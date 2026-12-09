use std::{
    fs::File,
    future::Future,
    io::{self, Read},
    path::PathBuf,
    pin::Pin,
};

use sha2::{Digest, Sha256};

use crate::MAX_EVIDENCE_BYTES;

pub type StoreFuture = Pin<Box<dyn Future<Output = io::Result<()>> + Send>>;
pub type HashFuture = Pin<Box<dyn Future<Output = io::Result<Option<String>>> + Send>>;

/// Durable storage for original bytes, addressed by an opaque key.
pub trait EvidenceStore: Send + Sync {
    fn put(&self, key: String, bytes: Vec<u8>) -> StoreFuture;
    fn delete(&self, key: String) -> StoreFuture;
    /// Hash the stored bytes, returning None if they exceed the evidence cap.
    fn sha256(&self, key: String) -> HashFuture;
}

/// Filesystem store that publishes each object with a staged write and rename.
pub struct FsEvidenceStore {
    root: PathBuf,
}

impl FsEvidenceStore {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }
}

impl EvidenceStore for FsEvidenceStore {
    fn put(&self, key: String, bytes: Vec<u8>) -> StoreFuture {
        let root = self.root.clone();
        Box::pin(async move {
            if !safe_key(&key) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "unsafe evidence storage key",
                ));
            }
            let path = root.join(&key);
            let parent = path
                .parent()
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "invalid key"))?;
            tokio::fs::create_dir_all(parent).await?;
            let staged = path.with_extension("partial");
            if let Err(error) = tokio::fs::write(&staged, bytes).await {
                let _ = tokio::fs::remove_file(&staged).await;
                return Err(error);
            }
            if let Err(error) = tokio::fs::rename(&staged, &path).await {
                let _ = tokio::fs::remove_file(&staged).await;
                return Err(error);
            }
            Ok(())
        })
    }

    fn delete(&self, key: String) -> StoreFuture {
        let root = self.root.clone();
        Box::pin(async move {
            if !safe_key(&key) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "unsafe evidence storage key",
                ));
            }
            match tokio::fs::remove_file(root.join(&key)).await {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(error),
            }
        })
    }

    fn sha256(&self, key: String) -> HashFuture {
        let root = self.root.clone();
        Box::pin(async move {
            if !safe_key(&key) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "unsafe evidence storage key",
                ));
            }
            tokio::task::spawn_blocking(move || {
                let mut file = File::open(root.join(key))?.take(MAX_EVIDENCE_BYTES as u64 + 1);
                let mut hash = Sha256::new();
                let mut buffer = [0; 8192];
                loop {
                    let read = file.read(&mut buffer)?;
                    if file.limit() == 0 {
                        return Ok(None);
                    }
                    if read == 0 {
                        return Ok(Some(hex::encode(hash.finalize())));
                    }
                    hash.update(&buffer[..read]);
                }
            })
            .await
            .map_err(io::Error::other)?
        })
    }
}

fn safe_key(key: &str) -> bool {
    !key.is_empty()
        && key.split('/').all(|segment| {
            !segment.is_empty()
                && segment != ".."
                && segment
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        })
}

#[cfg(test)]
mod tests {
    use super::safe_key;

    #[test]
    fn storage_keys_reject_traversal_and_empty_segments() {
        assert!(safe_key("forensiciq-demo/2f2a1c00/9a8b7c6d"));
        assert!(!safe_key(""));
        assert!(!safe_key("../escape"));
        assert!(!safe_key("forensiciq-demo/../../escape"));
        assert!(!safe_key("forensiciq-demo//evidence"));
        assert!(!safe_key("forensiciq-demo/case/evidence.txt"));
    }
}
