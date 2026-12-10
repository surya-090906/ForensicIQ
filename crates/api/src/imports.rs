use std::{
    collections::HashSet,
    ffi::OsStr,
    fs::Metadata,
    io,
    path::{Component, Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering},
    },
    time::{Duration, UNIX_EPOCH},
};

use axum::{
    Json,
    body::Bytes,
    extract::{Path as AxumPath, State},
    http::StatusCode,
    response::IntoResponse,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use tokio::{fs, io::AsyncReadExt, sync::Notify};

use crate::{Actor, AppState, DEMO_ORGANIZATION, MAX_EVIDENCE_BYTES, database_error, evidence};

const MAX_DEPTH: usize = 4;
const RUNNING: u8 = 1;
const QUEUED: u8 = 2;

struct Root {
    path: PathBuf,
    name: String,
    id: String,
}

pub(crate) struct Importer {
    roots: Vec<Root>,
    root_ids: String,
    activity: AtomicU8,
    wake: Notify,
}

impl Importer {
    pub(crate) fn start(state: AppState, dirs: Vec<PathBuf>, interval: Duration) -> Arc<Self> {
        let mut seen = HashSet::new();
        let roots: Vec<_> = dirs
            .into_iter()
            .filter_map(|dir| {
                let path = std::path::absolute(&dir).ok()?;
                let id = digest(path.as_os_str().as_encoded_bytes());
                seen.insert(id.clone()).then(|| Root {
                    name: path.file_name().map_or_else(
                        || "root".to_owned(),
                        |name| name.to_string_lossy().into_owned(),
                    ),
                    path,
                    id,
                })
            })
            .collect();
        let root_ids =
            serde_json::json!(roots.iter().map(|root| &root.id).collect::<Vec<_>>()).to_string();
        let importer = Arc::new(Self {
            roots,
            root_ids,
            activity: AtomicU8::new(QUEUED),
            wake: Notify::new(),
        });
        tokio::spawn(Self::run(Arc::clone(&importer), state, interval));
        importer
    }

    async fn run(self: Arc<Self>, state: AppState, interval: Duration) {
        let interval = interval.max(Duration::from_secs(1));
        loop {
            if self.activity.load(Ordering::Acquire) == 0 {
                tokio::select! {
                    () = self.wake.notified() => continue,
                    () = tokio::time::sleep(interval) => {}
                }
            }
            self.activity.store(RUNNING, Ordering::Release);
            self.scan(&state).await;
            self.activity.fetch_and(!RUNNING, Ordering::AcqRel);
        }
    }

    async fn scan(&self, state: &AppState) {
        let actor = Actor::Investigator;
        let mut summary = Summary::default();
        let pending = self.pending_files(&state.pool).await;
        for root in &self.roots {
            match scan_root(state, &actor, root, &mut summary).await {
                Ok(()) => {}
                Err(reason) => {
                    eprintln!(
                        "[auto-import] event=directory_failed dir={:?} reason={reason:?}",
                        root.name
                    );
                }
            }
        }
        match pending {
            Ok(pending) => {
                for (id, root_id, path, attempts) in pending {
                    let reason =
                        "file unavailable during retry; restore it to the import directory";
                    let result = sqlx::query(
                        "UPDATE import_files SET status = 'failed', reason = ?, attempts = attempts + 1,
                             sha256 = NULL, mtime = NULL,
                             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                         WHERE path = ? AND status = 'pending' AND attempts = ?",
                    )
                    .bind(reason)
                    .bind(id)
                    .bind(attempts)
                    .execute(&state.pool)
                    .await;
                    if result.is_ok_and(|result| result.rows_affected() > 0) {
                        summary.failed += 1;
                        if let Some(root) = self.roots.iter().find(|root| root.id == root_id) {
                            log_path("file_failed", root, Path::new(&path), reason);
                        }
                    }
                }
            }
            Err(_) => eprintln!("[auto-import] event=pending_lookup_failed"),
        }
        let result = sqlx::query(
            "INSERT OR REPLACE INTO import_runs (id, last_scan_at, scanned, ingested, failed, skipped)
             VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?, ?, ?)",
        )
        .bind(summary.scanned)
        .bind(summary.ingested)
        .bind(summary.failed)
        .bind(summary.skipped)
        .execute(&state.pool)
        .await;
        eprintln!(
            "[auto-import] event=scan scanned={} ingested={} failed={} skipped={} summary_saved={}",
            summary.scanned,
            summary.ingested,
            summary.failed,
            summary.skipped,
            result.is_ok()
        );
    }

    async fn pending_files(
        &self,
        pool: &SqlitePool,
    ) -> Result<Vec<(String, String, String, i64)>, sqlx::Error> {
        sqlx::query_as(
            "SELECT path, root_id, relative_path, attempts FROM import_files
             WHERE status = 'pending' AND root_id IN (SELECT value FROM json_each(?))",
        )
        .bind(&self.root_ids)
        .fetch_all(pool)
        .await
    }
}

#[derive(Default)]
struct Summary {
    scanned: i64,
    ingested: i64,
    failed: i64,
    skipped: i64,
}

#[derive(Default, Serialize, sqlx::FromRow)]
struct Counts {
    ingested: i64,
    failed: i64,
    skipped: i64,
    pending: i64,
}

#[derive(Serialize, sqlx::FromRow)]
struct ImportFile {
    id: String,
    path: String,
    status: String,
    reason: Option<String>,
    evidence_id: Option<String>,
    case_id: String,
    attempts: i64,
    updated_at: String,
}

#[derive(Default, Serialize)]
pub(crate) struct ImportStatus {
    enabled: bool,
    dirs: Vec<String>,
    last_scan_at: Option<String>,
    scanning: bool,
    counts: Counts,
    files: Vec<ImportFile>,
}

pub(crate) async fn list(
    _actor: Actor,
    State(state): State<AppState>,
) -> Result<Json<ImportStatus>, StatusCode> {
    let Some(importer) = &state.imports else {
        return Ok(Json(ImportStatus::default()));
    };
    let mut db = state.pool.begin().await.map_err(database_error)?;
    let counts = sqlx::query_as(
        "SELECT COUNT(CASE WHEN status = 'ingested' THEN 1 END) AS ingested,
                COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
                COUNT(CASE WHEN status = 'skipped' THEN 1 END) AS skipped,
                COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending
         FROM import_files WHERE root_id IN (SELECT value FROM json_each(?))",
    )
    .bind(&importer.root_ids)
    .fetch_one(&mut *db)
    .await
    .map_err(database_error)?;
    let files = sqlx::query_as(
        "SELECT path AS id, relative_path AS path, status, reason, evidence_id, case_id,
                attempts, updated_at
         FROM import_files WHERE root_id IN (SELECT value FROM json_each(?))
         ORDER BY updated_at DESC, id LIMIT 1000",
    )
    .bind(&importer.root_ids)
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;
    let last_scan_at = sqlx::query_scalar("SELECT last_scan_at FROM import_runs WHERE id = 1")
        .fetch_optional(&mut *db)
        .await
        .map_err(database_error)?;
    Ok(Json(ImportStatus {
        enabled: true,
        dirs: importer
            .roots
            .iter()
            .map(|root| root.name.clone())
            .collect(),
        last_scan_at,
        scanning: importer.activity.load(Ordering::Acquire) != 0,
        counts,
        files,
    }))
}

pub(crate) async fn trigger(_actor: Actor, State(state): State<AppState>) -> StatusCode {
    if let Some(importer) = &state.imports
        && importer
            .activity
            .compare_exchange(0, QUEUED, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    {
        importer.wake.notify_one();
    }
    StatusCode::ACCEPTED
}

pub(crate) async fn retry(
    _actor: Actor,
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<StatusCode, StatusCode> {
    let importer = state.imports.as_ref().ok_or(StatusCode::NOT_FOUND)?;
    let status: Option<String> = sqlx::query_scalar(
        "UPDATE import_files SET status = 'pending', reason = NULL,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE path = ? AND status IN ('failed', 'skipped')
           AND root_id IN (SELECT value FROM json_each(?))
         RETURNING status",
    )
    .bind(id)
    .bind(&importer.root_ids)
    .fetch_optional(&state.pool)
    .await
    .map_err(database_error)?;
    if status.is_none() {
        return Err(StatusCode::NOT_FOUND);
    }
    importer.activity.fetch_or(QUEUED, Ordering::AcqRel);
    importer.wake.notify_one();
    Ok(StatusCode::ACCEPTED)
}

async fn case_for_root(state: &AppState, actor: &Actor, root: &Root) -> Result<String, StatusCode> {
    let mut db = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(database_error)?;
    let mapped = sqlx::query_scalar("SELECT case_id FROM import_roots WHERE root_id = ?")
        .bind(&root.id)
        .fetch_optional(&mut *db)
        .await
        .map_err(database_error)?;
    if let Some(case_id) = mapped {
        db.commit().await.map_err(database_error)?;
        return Ok(case_id);
    }
    let title = format!("Auto import: {}", root.name);
    let existing = sqlx::query_scalar(
        "SELECT c.id FROM cases c JOIN case_members m
           ON (m.organization_id, m.case_id) = (c.organization_id, c.id)
         WHERE c.organization_id = ? AND c.title = ? AND m.actor_id = ?
           AND NOT EXISTS (SELECT 1 FROM import_roots r WHERE r.case_id = c.id)
         ORDER BY c.created_at, c.id LIMIT 1",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&title)
    .bind(actor.id())
    .fetch_optional(&mut *db)
    .await
    .map_err(database_error)?;
    let case_id = match existing {
        Some(id) => id,
        None => {
            crate::insert_case(&mut db, actor, &title, "Automatic folder import")
                .await?
                .id
        }
    };
    sqlx::query("INSERT INTO import_roots (root_id, case_id) VALUES (?, ?)")
        .bind(&root.id)
        .bind(&case_id)
        .execute(&mut *db)
        .await
        .map_err(database_error)?;
    db.commit().await.map_err(database_error)?;
    Ok(case_id)
}

async fn scan_root(
    state: &AppState,
    actor: &Actor,
    root: &Root,
    summary: &mut Summary,
) -> Result<(), &'static str> {
    let metadata = fs::symlink_metadata(&root.path)
        .await
        .map_err(|_| "cannot access configured directory")?;
    if is_link(&metadata) || !metadata.is_dir() {
        return Err("configured path must be a directory and cannot be a symlink");
    }
    let boundary = fs::canonicalize(&root.path)
        .await
        .map_err(|_| "cannot resolve configured directory")?;
    let case_id = case_for_root(state, actor, root)
        .await
        .map_err(|_| "cannot resolve import case")?;
    evidence::require_member(&state.pool, &case_id, actor)
        .await
        .map_err(|_| "cannot access import case")?;
    let mut directories = vec![(PathBuf::new(), 0)];
    while let Some((relative_dir, depth)) = directories.pop() {
        let mut entries = match read_dir(&boundary, &relative_dir).await {
            Ok(entries) => entries,
            Err(error) => {
                log_path(
                    "directory_failed",
                    root,
                    &relative_dir,
                    &error.kind().to_string(),
                );
                continue;
            }
        };
        loop {
            let entry = match entries.next_entry().await {
                Ok(Some(entry)) => entry,
                Ok(None) => break,
                Err(error) => {
                    log_path(
                        "directory_failed",
                        root,
                        &relative_dir,
                        &error.kind().to_string(),
                    );
                    break;
                }
            };
            let name = entry.file_name();
            if name.to_string_lossy().starts_with('.') {
                continue;
            }
            let relative = relative_dir.join(name);
            let Ok(metadata) = fs::symlink_metadata(boundary.join(&relative)).await else {
                log_path("entry_failed", root, &relative, "cannot inspect entry");
                continue;
            };
            if is_link(&metadata) || is_hidden(&metadata) {
                continue;
            }
            if metadata.is_dir() && depth < MAX_DEPTH {
                directories.push((relative, depth + 1));
            } else if metadata.is_file() {
                summary.scanned += 1;
                let file = ImportCandidate {
                    root,
                    boundary: &boundary,
                    relative: &relative,
                    id: digest(
                        &[root.id.as_bytes(), relative.as_os_str().as_encoded_bytes()].concat(),
                    ),
                    case_id: &case_id,
                };
                match file.process(state, actor, metadata).await {
                    Ok(Some("ingested")) => summary.ingested += 1,
                    Ok(Some("failed")) => summary.failed += 1,
                    Ok(Some("skipped")) => summary.skipped += 1,
                    Ok(_) => {}
                    Err(_) => {
                        summary.failed += 1;
                        log_path(
                            "file_failed",
                            root,
                            &relative,
                            "cannot update import diagnostics",
                        );
                    }
                }
            }
        }
    }
    Ok(())
}

async fn read_dir(boundary: &Path, relative: &Path) -> io::Result<fs::ReadDir> {
    let path = safe_path(boundary, relative).await?;
    #[cfg(target_os = "linux")]
    {
        let directory = fs::File::open(&path).await?;
        let descriptor = checked_descriptor(&directory, &path).await?;
        fs::read_dir(descriptor).await
    }
    #[cfg(not(target_os = "linux"))]
    fs::read_dir(path).await
}

#[cfg(target_os = "linux")]
async fn checked_descriptor(file: &fs::File, path: &Path) -> io::Result<PathBuf> {
    use std::os::fd::AsRawFd;

    let descriptor = PathBuf::from(format!("/proc/self/fd/{}", file.as_raw_fd()));
    if fs::read_link(&descriptor).await?.as_path() != path {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "import path changed",
        ));
    }
    Ok(descriptor)
}

fn log_path(event: &str, root: &Root, relative: &Path, reason: &str) {
    eprintln!(
        "[auto-import] event={event} dir={:?} path={:?} reason={reason:?}",
        root.name,
        display_path(relative)
    );
}

fn display_path(relative: &Path) -> String {
    relative
        .iter()
        .map(OsStr::to_string_lossy)
        .collect::<Vec<_>>()
        .join("/")
}

fn digest(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn idempotency_key(sha256: &str, relative: &str) -> String {
    format!("auto:{sha256}:{relative}")
}

fn is_link(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn is_hidden(_metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        _metadata.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}

async fn safe_path(boundary: &Path, relative: &Path) -> io::Result<PathBuf> {
    let unsafe_path = || io::Error::new(io::ErrorKind::PermissionDenied, "unsafe import path");
    if is_link(&fs::symlink_metadata(boundary).await?) {
        return Err(unsafe_path());
    }
    let mut path = boundary.to_path_buf();
    for part in relative.components() {
        let Component::Normal(name) = part else {
            return Err(unsafe_path());
        };
        path.push(name);
        if is_link(&fs::symlink_metadata(&path).await?) {
            return Err(unsafe_path());
        }
    }
    let canonical = fs::canonicalize(path).await?;
    if canonical.starts_with(boundary) {
        Ok(canonical)
    } else {
        Err(unsafe_path())
    }
}

#[derive(sqlx::FromRow, PartialEq)]
struct Fingerprint {
    sha256: Option<String>,
    size: i64,
    mtime: Option<i64>,
}

impl Fingerprint {
    fn new(metadata: &Metadata) -> Self {
        let mtime = metadata.modified().ok().and_then(|time| {
            let nanos = match time.duration_since(UNIX_EPOCH) {
                Ok(duration) => duration.as_nanos() as i128,
                Err(error) => -(error.duration().as_nanos() as i128),
            };
            i64::try_from(nanos).ok()
        });
        Self {
            sha256: None,
            size: i64::try_from(metadata.len()).unwrap_or(i64::MAX),
            mtime,
        }
    }
}

enum FileInput {
    Ready(Vec<u8>),
    Skipped(&'static str),
    Failed(&'static str),
}

struct ImportCandidate<'a> {
    root: &'a Root,
    boundary: &'a Path,
    relative: &'a Path,
    id: String,
    case_id: &'a str,
}

impl ImportCandidate<'_> {
    async fn process(
        &self,
        state: &AppState,
        actor: &Actor,
        metadata: Metadata,
    ) -> Result<Option<&'static str>, sqlx::Error> {
        let filename = self
            .relative
            .file_name()
            .and_then(OsStr::to_str)
            .unwrap_or_default();
        let relative = display_path(self.relative);
        let mut fingerprint = Fingerprint::new(&metadata);
        let input = self.read(filename, &mut fingerprint).await;
        let previous: Option<Fingerprint> = sqlx::query_as(
            "SELECT sha256, size, mtime FROM import_files WHERE path = ? AND status <> 'pending'",
        )
        .bind(&self.id)
        .fetch_optional(&state.pool)
        .await?;
        if previous.as_ref() == Some(&fingerprint) {
            return Ok(None);
        }

        sqlx::query(
            "INSERT INTO import_files
                 (path, relative_path, root_id, case_id, sha256, size, mtime, status, attempts)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 1)
             ON CONFLICT(path) DO UPDATE SET sha256 = excluded.sha256, size = excluded.size,
                 mtime = excluded.mtime, status = 'pending', reason = NULL, evidence_id = NULL,
                 attempts = attempts + 1, updated_at = excluded.updated_at",
        )
        .bind(&self.id)
        .bind(&relative)
        .bind(&self.root.id)
        .bind(self.case_id)
        .bind(&fingerprint.sha256)
        .bind(fingerprint.size)
        .bind(fingerprint.mtime)
        .execute(&state.pool)
        .await?;

        let (status, reason, evidence_id) = match input {
            FileInput::Skipped(reason) => ("skipped", Some(reason.to_owned()), None),
            FileInput::Failed(reason) => ("failed", Some(reason.to_owned()), None),
            FileInput::Ready(bytes) => {
                let key =
                    idempotency_key(fingerprint.sha256.as_deref().unwrap_or_default(), &relative);
                match evidence::ingest(
                    state,
                    actor,
                    self.case_id,
                    filename,
                    Bytes::from(bytes),
                    evidence::IngestKey::Auto {
                        file_id: &self.id,
                        key: &key,
                    },
                )
                .await
                {
                    Ok((_, Json(evidence))) if evidence.parse_status == "failed" => (
                        "failed",
                        Some(
                            evidence
                                .parse_detail
                                .unwrap_or_else(|| "evidence parsing failed".to_owned()),
                        ),
                        Some(evidence.id),
                    ),
                    Ok((_, Json(evidence))) => ("ingested", None, Some(evidence.id)),
                    Err(error) => (
                        "failed",
                        Some(format!(
                            "ingest returned {}",
                            Err::<(), _>(error).into_response().status().as_u16()
                        )),
                        None,
                    ),
                }
            }
        };
        if status == "failed" {
            log_path(
                "file_failed",
                self.root,
                self.relative,
                reason.as_deref().unwrap_or_default(),
            );
        }
        sqlx::query(
            "UPDATE import_files SET status = ?, reason = ?, evidence_id = ?,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE path = ?",
        )
        .bind(status)
        .bind(reason)
        .bind(evidence_id)
        .bind(&self.id)
        .execute(&state.pool)
        .await?;
        Ok(Some(status))
    }

    async fn read(&self, filename: &str, fingerprint: &mut Fingerprint) -> FileInput {
        let Ok(path) = safe_path(self.boundary, self.relative).await else {
            return FileInput::Failed("file is unavailable or outside the import directory");
        };
        if !evidence::supports_filename(filename) {
            return FileInput::Skipped("unsupported extension or invalid filename");
        }
        if fingerprint.size > MAX_EVIDENCE_BYTES as i64 {
            return FileInput::Skipped("file exceeds the 2 MiB limit");
        }
        let Ok(file) = fs::File::open(&path).await else {
            return FileInput::Failed("cannot open file");
        };
        // Validate the opened file before reading on Linux, including after a rename.
        #[cfg(target_os = "linux")]
        if checked_descriptor(&file, &path).await.is_err() {
            return FileInput::Failed("file changed location before reading");
        }
        let Ok(metadata) = file.metadata().await else {
            return FileInput::Failed("cannot inspect opened file");
        };
        if !metadata.is_file() {
            return FileInput::Failed("entry is no longer a regular file");
        }
        if safe_path(self.boundary, self.relative)
            .await
            .as_deref()
            .ok()
            != Some(path.as_path())
        {
            return FileInput::Failed("file changed location before reading");
        }
        *fingerprint = Fingerprint::new(&metadata);
        if fingerprint.size > MAX_EVIDENCE_BYTES as i64 {
            return FileInput::Skipped("file exceeds the 2 MiB limit");
        }
        let mut bytes = Vec::new();
        if file
            .take(MAX_EVIDENCE_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .await
            .is_err()
        {
            return FileInput::Failed("cannot read file");
        }
        if bytes.len() > MAX_EVIDENCE_BYTES {
            return FileInput::Skipped("file exceeds the 2 MiB limit");
        }
        fingerprint.sha256 = Some(digest(&bytes));
        FileInput::Ready(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_uses_the_upload_allow_list() {
        for extension in [
            "csv", "tsv", "txt", "log", "md", "json", "pdf", "png", "jpg", "jpeg",
        ] {
            assert!(evidence::supports_filename(&format!("sample.{extension}")));
        }
        assert!(evidence::supports_filename("sample.CSV"));
        for filename in ["sample.exe", "sample", "nested/sample.txt"] {
            assert!(!evidence::supports_filename(filename));
        }
    }

    #[test]
    fn idempotency_key_includes_content_hash_and_relative_path() {
        assert_eq!(
            idempotency_key("deadbeef", "nested/sample.txt"),
            "auto:deadbeef:nested/sample.txt"
        );
        assert_ne!(
            idempotency_key("deadbeef", "nested/sample.txt"),
            idempotency_key("deadbeef", "other/sample.txt")
        );
        assert_ne!(
            idempotency_key("deadbeef", "nested/sample.txt"),
            idempotency_key("cafe", "nested/sample.txt")
        );
    }

    #[tokio::test]
    async fn unsafe_paths_and_symlinks_are_rejected() {
        let temp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let root = temp.join("inbox");
        fs::create_dir_all(&root).await.unwrap();
        let boundary = fs::canonicalize(&root).await.unwrap();
        let outside = temp.join("outside.txt");
        fs::write(&outside, b"outside").await.unwrap();
        fs::write(root.join("inside.txt"), b"inside").await.unwrap();

        let result = safe_path(&boundary, Path::new("inside.txt")).await;
        assert_eq!(result.unwrap(), boundary.join("inside.txt"));
        assert!(
            safe_path(&boundary, Path::new("../outside.txt"))
                .await
                .is_err()
        );
        assert!(safe_path(&boundary, &outside).await.is_err());

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("link.txt")).unwrap();
            std::os::unix::fs::symlink(&temp, root.join("linked-dir")).unwrap();
            std::os::unix::fs::symlink(root.join("inside.txt"), root.join("internal.txt")).unwrap();
            for name in ["link.txt", "linked-dir/outside.txt", "internal.txt"] {
                assert!(safe_path(&boundary, Path::new(name)).await.is_err());
            }
        }
        fs::remove_dir_all(temp).await.unwrap();
    }
}
