use std::collections::HashSet;

use serde_json::Value;

/// Observations kept per evidence item; excess rows are not stored.
pub(crate) const MAX_OBSERVATIONS: usize = 10_000;
/// Longest detail we keep from a failed parse.
const MAX_PARSE_DETAIL: usize = 300;

#[derive(Clone, Copy)]
pub(crate) enum Format {
    Csv,
    Tsv,
    Pdf,
    Json,
    Text,
    Image(super::ocr::ImageFormat),
}

impl Format {
    pub(crate) fn media_type(self) -> &'static str {
        match self {
            Self::Csv => "text/csv",
            Self::Tsv => "text/tab-separated-values",
            Self::Pdf => "application/pdf",
            Self::Json => "application/json",
            Self::Text => "text/plain",
            Self::Image(image) => image.media_type(),
        }
    }

    pub(crate) fn parser_version(self) -> &'static str {
        match self {
            Self::Csv => "csv@1",
            Self::Tsv => "tsv@1",
            Self::Pdf => "pdf@1",
            Self::Json => "json@1",
            Self::Text => "text@1",
            Self::Image(_) => "ocr-tesseract@1",
        }
    }
}

#[derive(Debug)]
pub(crate) struct Draft {
    pub(crate) locator: String,
    pub(crate) content: String,
}

#[derive(Clone, Copy)]
pub(crate) enum ParseStatus {
    Parsed,
    Truncated,
    Failed,
}

impl ParseStatus {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Parsed => "parsed",
            Self::Truncated => "truncated",
            Self::Failed => "failed",
        }
    }
}

pub(crate) fn parse(format: Format, text: &str) -> (ParseStatus, Option<String>, Vec<Draft>) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (mut status, mut detail, mut drafts) = match format {
        Format::Csv | Format::Tsv => match parse_table(
            text,
            if matches!(format, Format::Tsv) {
                '\t'
            } else {
                ','
            },
        ) {
            Ok(drafts) => (ParseStatus::Parsed, None, drafts),
            Err(message) => (ParseStatus::Failed, Some(message), Vec::new()),
        },
        Format::Json => match parse_json(text) {
            Ok(drafts) => (ParseStatus::Parsed, None, drafts),
            Err(message) => (ParseStatus::Failed, Some(message), Vec::new()),
        },
        Format::Pdf => return parse_pdf(text.as_bytes()),
        Format::Text => (ParseStatus::Parsed, None, parse_text(text)),
        Format::Image(_) => (
            ParseStatus::Failed,
            Some("ocr_failed".to_owned()),
            Vec::new(),
        ),
    };
    if drafts.len() > MAX_OBSERVATIONS {
        drafts.truncate(MAX_OBSERVATIONS);
        status = ParseStatus::Truncated;
        detail = Some(format!(
            "observation limit of {MAX_OBSERVATIONS} reached; remaining rows were not stored"
        ));
    }
    (status, detail.map(truncate_detail), drafts)
}

pub(crate) fn parse_pdf(bytes: &[u8]) -> (ParseStatus, Option<String>, Vec<Draft>) {
    match std::panic::catch_unwind(|| pdf_drafts(bytes)) {
        Ok(Ok(result)) => result,
        Ok(Err(reason)) => (ParseStatus::Failed, Some(reason), Vec::new()),
        Err(_) => (
            ParseStatus::Failed,
            Some("PDF parser rejected malformed input".to_owned()),
            Vec::new(),
        ),
    }
}

fn pdf_drafts(bytes: &[u8]) -> Result<(ParseStatus, Option<String>, Vec<Draft>), String> {
    const MAX_PAGES: usize = 50;
    const MAX_TEXT_BYTES: usize = 512 * 1024;
    const MAX_DECOMPRESSED: usize = 1024 * 1024;
    let document = lopdf::Document::load_mem_with_options(
        bytes,
        lopdf::LoadOptions {
            strict: true,
            ..lopdf::LoadOptions::with_max_decompressed_size(MAX_DECOMPRESSED)
        },
    )
    .map_err(|_| "invalid PDF structure".to_owned())?;
    let pages = document.page_iter().take(MAX_PAGES + 1).count();
    if pages > MAX_PAGES {
        return Err(format!("PDF exceeds the {MAX_PAGES}-page limit"));
    }
    let mut drafts = Vec::new();
    let mut remaining = MAX_TEXT_BYTES;
    for page in 1..=pages {
        let text = document
            .extract_text_with_limit(&[page as u32], MAX_DECOMPRESSED)
            .map_err(|_| format!("could not extract PDF text on page {page}"))?;
        for (line, content) in text.lines().enumerate() {
            if content.trim().is_empty() {
                continue;
            }
            if content.len() > remaining || drafts.len() == MAX_OBSERVATIONS {
                if drafts.is_empty() {
                    return Err("PDF text exceeds the extraction limit".to_owned());
                }
                return Ok((
                    ParseStatus::Truncated,
                    Some("PDF text or observation limit reached".to_owned()),
                    drafts,
                ));
            }
            remaining -= content.len();
            drafts.push(Draft {
                locator: format!("page:{page}/line:{}", line + 1),
                content: Value::String(content.to_owned()).to_string(),
            });
        }
    }
    if drafts.is_empty() {
        return Err("PDF has no extractable text layer".to_owned());
    }
    Ok((ParseStatus::Parsed, None, drafts))
}

fn truncate_detail(mut message: String) -> String {
    if message.chars().count() > MAX_PARSE_DETAIL {
        message = message.chars().take(MAX_PARSE_DETAIL).collect();
        message.push('…');
    }
    message
}

fn parse_text(text: &str) -> Vec<Draft> {
    text.lines()
        .enumerate()
        .filter(|(_, line)| !line.trim().is_empty())
        .map(|(index, line)| Draft {
            locator: format!("line:{}", index + 1),
            content: Value::String(line.to_owned()).to_string(),
        })
        .collect()
}

fn parse_json(text: &str) -> Result<Vec<Draft>, String> {
    let value: Value = serde_json::from_str(text)
        .map_err(|error| format!("invalid JSON at line {}: {error}", error.line()))?;
    let drafts = match value {
        Value::Array(items) => items
            .into_iter()
            .enumerate()
            .map(|(index, item)| Draft {
                locator: format!("$[{index}]"),
                content: item.to_string(),
            })
            .collect(),
        other => vec![Draft {
            locator: "$".to_owned(),
            content: other.to_string(),
        }],
    };
    Ok(drafts)
}

fn parse_table(text: &str, delimiter: char) -> Result<Vec<Draft>, String> {
    let records = parse_csv_records(text, delimiter)?;
    let Some((header, rows)) = records.split_first() else {
        return Err("CSV is empty".to_owned());
    };
    let mut seen = HashSet::new();
    for (index, column) in header.iter().enumerate() {
        if column.trim().is_empty() {
            return Err(format!("header column {} is empty", index + 1));
        }
        if !seen.insert(column.as_str()) {
            return Err(format!("header column {column} is duplicated"));
        }
    }

    let mut drafts = Vec::new();
    for (offset, row) in rows.iter().enumerate() {
        if row.iter().all(|field| field.trim().is_empty()) {
            continue;
        }
        if row.len() != header.len() {
            return Err(format!(
                "row {} has {} fields but the header has {}",
                offset + 2,
                row.len(),
                header.len()
            ));
        }
        let object: serde_json::Map<String, Value> = header
            .iter()
            .cloned()
            .zip(row.iter().cloned().map(Value::String))
            .collect();
        drafts.push(Draft {
            locator: format!("row:{}", offset + 2),
            content: Value::Object(object).to_string(),
        });
    }
    Ok(drafts)
}

/// RFC 4180-style records: quoted fields may contain commas, quotes, and newlines.
fn parse_csv_records(input: &str, delimiter: char) -> Result<Vec<Vec<String>>, String> {
    let mut records = Vec::new();
    let mut record = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut quoted = false;
    let mut ended_with_newline = false;
    let mut characters = input.chars().peekable();

    while let Some(character) = characters.next() {
        if in_quotes {
            if character == '"' {
                if characters.peek() == Some(&'"') {
                    characters.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(character);
            }
            continue;
        }
        if quoted && character != delimiter && !matches!(character, '\r' | '\n') {
            return Err(format!(
                "unexpected character after a closing quote in record {}",
                records.len() + 1
            ));
        }
        match character {
            '"' if field.is_empty() && !quoted => {
                in_quotes = true;
                quoted = true;
            }
            '"' => {
                return Err(format!(
                    "unexpected quote in unquoted field in record {}",
                    records.len() + 1
                ));
            }
            c if c == delimiter => {
                record.push(std::mem::take(&mut field));
                quoted = false;
            }
            '\r' | '\n' => {
                if character == '\r' && characters.peek() == Some(&'\n') {
                    characters.next();
                }
                record.push(std::mem::take(&mut field));
                records.push(std::mem::take(&mut record));
                quoted = false;
                ended_with_newline = true;
                continue;
            }
            _ => field.push(character),
        }
        ended_with_newline = false;
    }

    if in_quotes {
        return Err("CSV has an unterminated quoted field".to_owned());
    }
    if !ended_with_newline || !field.is_empty() || !record.is_empty() {
        record.push(field);
        records.push(record);
    }
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_csv(text: &str) -> Result<Vec<Draft>, String> {
        parse_table(text, ',')
    }

    #[test]
    fn tsv_preserves_row_numbers_and_commas_inside_fields() {
        let (status, _, drafts) = parse(Format::Tsv, "id\tnote\n1\tfee, confirmed\n\n2\tother");
        assert!(matches!(status, ParseStatus::Parsed));
        assert_eq!(drafts[0].locator, "row:2");
        assert_eq!(drafts[1].locator, "row:4");
        assert!(drafts[0].content.contains("fee, confirmed"));
    }

    #[test]
    fn csv_records_keep_quoted_commas_newlines_and_escaped_quotes() {
        let records = parse_csv_records(
            "id,note\n1,\"refund, \"\"confirmed\"\"\"\n2,\"line\nbreak\"\n",
            ',',
        )
        .unwrap();
        assert_eq!(
            records,
            vec![
                vec!["id".to_owned(), "note".to_owned()],
                vec!["1".to_owned(), "refund, \"confirmed\"".to_owned()],
                vec!["2".to_owned(), "line\nbreak".to_owned()],
            ]
        );
    }

    #[test]
    fn csv_rejects_duplicate_and_empty_headers() {
        assert_eq!(
            parse_csv("id,id\n1,2\n").unwrap_err(),
            "header column id is duplicated"
        );
        assert_eq!(
            parse_csv("id, \n1,2\n").unwrap_err(),
            "header column 2 is empty"
        );
    }

    #[test]
    fn csv_rejects_characters_around_quotes_in_wrong_positions() {
        assert!(parse_csv("id\n\"a\"b\n").is_err());
        assert!(parse_csv("id\nab\"c\n").is_err());
        assert!(parse_csv("id\n\"unterminated\n").is_err());
    }

    #[test]
    fn text_skips_blank_lines_but_keeps_their_positions() {
        let drafts = parse_text("alpha\n\nbeta\r\n");
        assert_eq!(drafts.len(), 2);
        assert_eq!(drafts[0].locator, "line:1");
        assert_eq!(drafts[1].locator, "line:3");
        assert_eq!(drafts[1].content, "\"beta\"");
    }

    #[test]
    fn json_arrays_use_index_locators_and_objects_use_the_root() {
        let array = parse_json("[{\"a\":1},2]").unwrap();
        assert_eq!(array[0].locator, "$[0]");
        assert_eq!(array[1].content, "2");
        let object = parse_json("{\"a\":1}").unwrap();
        assert_eq!(object.len(), 1);
        assert_eq!(object[0].locator, "$");
    }

    #[test]
    fn failed_json_parse_reports_the_line() {
        let (status, detail, drafts) = parse(Format::Json, "{\"amount\": 500,");
        assert!(matches!(status, ParseStatus::Failed));
        assert!(detail.unwrap().contains("invalid JSON"));
        assert!(drafts.is_empty());
    }

    #[test]
    fn observation_limit_truncates_instead_of_dropping_the_ingest() {
        let text = "x\n".repeat(MAX_OBSERVATIONS + 5);
        let (status, detail, drafts) = parse(Format::Text, &text);
        assert!(matches!(status, ParseStatus::Truncated));
        assert_eq!(drafts.len(), MAX_OBSERVATIONS);
        assert!(detail.unwrap().contains("observation limit"));
    }
}
