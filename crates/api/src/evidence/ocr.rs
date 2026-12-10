use std::{io, process::Stdio, time::Duration};

use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    time::timeout,
};

use super::parse::{Draft, Format, ParseStatus, parse};

const OCR_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_OUTPUT_BYTES: usize = 200 * 1024;

#[derive(Clone, Copy)]
pub(crate) enum ImageFormat {
    Png,
    Jpeg,
}

impl ImageFormat {
    pub(super) fn media_type(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
        }
    }

    fn matches_magic(self, bytes: &[u8]) -> bool {
        match self {
            Self::Png => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            Self::Jpeg => bytes.starts_with(b"\xff\xd8\xff"),
        }
    }
}

enum OcrError {
    Unavailable,
    Failed,
}

trait OcrRunner {
    async fn recognize(&self, bytes: &[u8]) -> Result<String, OcrError>;
}

pub(super) struct Tesseract;

impl OcrRunner for Tesseract {
    async fn recognize(&self, bytes: &[u8]) -> Result<String, OcrError> {
        let mut child = Command::new("tesseract")
            .args(["stdin", "stdout", "-l", "eng", "--psm", "6"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| match error.kind() {
                io::ErrorKind::NotFound => OcrError::Unavailable,
                _ => OcrError::Failed,
            })?;
        let mut stdin = child.stdin.take().ok_or(OcrError::Failed)?;
        let stdout = child.stdout.take().ok_or(OcrError::Failed)?;

        let result = timeout(OCR_TIMEOUT, async {
            tokio::try_join!(
                async move {
                    stdin.write_all(bytes).await?;
                    drop(stdin);
                    Ok(())
                },
                async move {
                    let mut output = Vec::new();
                    stdout
                        .take((MAX_OUTPUT_BYTES + 1) as u64)
                        .read_to_end(&mut output)
                        .await?;
                    if output.len() > MAX_OUTPUT_BYTES {
                        return Err(io::Error::other("OCR output exceeded its size limit"));
                    }
                    Ok(output)
                },
                child.wait(),
            )
        })
        .await;

        match result {
            Ok(Ok(((), output, status))) if status.success() => {
                String::from_utf8(output).map_err(|_| OcrError::Failed)
            }
            // Dropping the child kills it if it is still running.
            _ => Err(OcrError::Failed),
        }
    }
}

pub(super) async fn parse_image(
    runner: &Tesseract,
    format: ImageFormat,
    bytes: &[u8],
) -> (ParseStatus, Option<String>, Vec<Draft>) {
    parse_with_runner(runner, format, bytes).await
}

async fn parse_with_runner(
    runner: &impl OcrRunner,
    format: ImageFormat,
    bytes: &[u8],
) -> (ParseStatus, Option<String>, Vec<Draft>) {
    if !format.matches_magic(bytes) {
        return failed("image_magic_mismatch");
    }
    let text = match runner.recognize(bytes).await {
        Ok(text) => text,
        Err(OcrError::Unavailable) => return failed("ocr_unavailable"),
        Err(OcrError::Failed) => return failed("ocr_failed"),
    };
    let (status, detail, drafts) = parse(Format::Text, &text);
    if drafts.is_empty() {
        return failed("ocr_no_text");
    }
    let detail = match detail {
        Some(detail) => format!("machine_read_ocr: {detail}"),
        None => "machine_read_ocr".to_owned(),
    };
    (status, Some(detail), drafts)
}

fn failed(reason: &str) -> (ParseStatus, Option<String>, Vec<Draft>) {
    (ParseStatus::Failed, Some(reason.to_owned()), Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";
    const JPEG: &[u8] = b"\xff\xd8\xff";

    struct FakeRunner(&'static str);

    impl OcrRunner for FakeRunner {
        async fn recognize(&self, bytes: &[u8]) -> Result<String, OcrError> {
            assert_eq!(bytes, PNG);
            Ok(self.0.to_owned())
        }
    }

    #[test]
    fn image_magic_matches_the_declared_format() {
        assert!(ImageFormat::Png.matches_magic(PNG));
        assert!(ImageFormat::Jpeg.matches_magic(JPEG));
        assert!(!ImageFormat::Png.matches_magic(JPEG));
        assert!(!ImageFormat::Jpeg.matches_magic(PNG));
        assert!(!ImageFormat::Png.matches_magic(&PNG[..4]));
        assert!(!ImageFormat::Jpeg.matches_magic(&JPEG[..2]));
    }

    #[tokio::test]
    async fn ocr_maps_nonempty_lines_and_preserves_line_numbers() {
        let (status, detail, drafts) = parse_with_runner(
            &FakeRunner("Email alice@example.test\r\n \r\nAmount INR 500\n"),
            ImageFormat::Png,
            PNG,
        )
        .await;
        assert_eq!(status.as_str(), "parsed");
        assert_eq!(detail.as_deref(), Some("machine_read_ocr"));
        assert_eq!(drafts.len(), 2);
        assert_eq!(drafts[0].locator, "line:1");
        assert_eq!(drafts[0].content, r#""Email alice@example.test""#);
        assert_eq!(drafts[1].locator, "line:3");
        assert_eq!(drafts[1].content, r#""Amount INR 500""#);
    }

    #[tokio::test]
    async fn blank_ocr_and_mismatched_images_fail_without_observations() {
        for (bytes, reason) in [(PNG, "ocr_no_text"), (JPEG, "image_magic_mismatch")] {
            let (status, detail, drafts) =
                parse_with_runner(&FakeRunner(" \n\x0c"), ImageFormat::Png, bytes).await;
            assert_eq!(status.as_str(), "failed");
            assert_eq!(detail.as_deref(), Some(reason));
            assert!(drafts.is_empty());
        }
    }
}
