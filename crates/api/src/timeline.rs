//! Normalize the timestamps stored on timeline observations.
//!
//! An explicit `Z` or numeric offset is converted to UTC. Text without one keeps
//! `utc = None` and `offset = Unknown`; this module never guesses a timezone.

/// Whether the raw timestamp states an explicit offset.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Offset {
    Known,
    Unknown,
}

/// The smallest unit the raw timestamp states.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Precision {
    Second,
    Minute,
    Day,
}

/// A timestamp normalized as far as its raw text allows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedTime {
    /// RFC 3339 UTC instant ending in `Z`, only when the offset was explicit.
    pub utc: Option<String>,
    pub offset: Offset,
    pub precision: Precision,
}

/// Parse an ISO-8601 / RFC 3339 timestamp.
///
/// Accepted forms are `YYYY-MM-DD`, `YYYY-MM-DD HH:MM` and
/// `YYYY-MM-DD[T ]HH:MM:SS[.fraction]`, optionally followed by `Z`, `±HH:MM`
/// or `±HHMM`. Invalid calendar fields and unrecognized text return `None`.
pub fn parse_timestamp(raw: &str) -> Option<ParsedTime> {
    if !raw.is_ascii() {
        return None;
    }
    let bytes = raw.as_bytes();
    let mut index = 0;

    let year = read_number(bytes, &mut index, 4)?;
    expect_byte(bytes, &mut index, b'-')?;
    let month = read_number(bytes, &mut index, 2)?;
    expect_byte(bytes, &mut index, b'-')?;
    let day = read_number(bytes, &mut index, 2)?;
    if !valid_date(year, month, day) {
        return None;
    }

    if index == bytes.len() {
        return Some(ParsedTime {
            utc: None,
            offset: Offset::Unknown,
            precision: Precision::Day,
        });
    }

    if !matches!(bytes[index], b'T' | b' ') {
        return None;
    }
    index += 1;

    let hour = read_number(bytes, &mut index, 2)?;
    expect_byte(bytes, &mut index, b':')?;
    let minute = read_number(bytes, &mut index, 2)?;
    if hour >= 24 || minute >= 60 {
        return None;
    }

    let mut second = 0;
    let mut precision = Precision::Minute;
    if bytes.get(index) == Some(&b':') {
        index += 1;
        second = read_number(bytes, &mut index, 2)?;
        if second >= 60 {
            return None;
        }
        precision = Precision::Second;
        if bytes.get(index) == Some(&b'.') {
            index += 1;
            let start = index;
            while bytes.get(index).is_some_and(u8::is_ascii_digit) {
                index += 1;
            }
            if index == start {
                return None;
            }
        }
    }

    let offset_minutes = if index == bytes.len() {
        None
    } else if bytes[index] == b'Z' {
        index += 1;
        Some(0)
    } else {
        let sign = bytes[index];
        if sign != b'+' && sign != b'-' {
            return None;
        }
        index += 1;
        let offset_hour = read_number(bytes, &mut index, 2)?;
        if offset_hour >= 24 {
            return None;
        }
        if bytes.get(index) == Some(&b':') {
            index += 1;
        }
        let offset_minute = read_number(bytes, &mut index, 2)?;
        if offset_minute >= 60 {
            return None;
        }
        let magnitude = offset_hour * 60 + offset_minute;
        Some(if sign == b'-' { -magnitude } else { magnitude })
    };
    if index != bytes.len() {
        return None;
    }

    let Some(offset_minutes) = offset_minutes else {
        return Some(ParsedTime {
            utc: None,
            offset: Offset::Unknown,
            precision,
        });
    };

    let seconds = days_from_civil(year, month, day) * 86_400 + hour * 3_600 + minute * 60 + second
        - offset_minutes * 60;
    let days = seconds.div_euclid(86_400);
    let within_day = seconds.rem_euclid(86_400);
    let (utc_year, utc_month, utc_day) = civil_from_days(days);
    if !(0..=9999).contains(&utc_year) {
        return None;
    }
    let utc = format!(
        "{utc_year:04}-{utc_month:02}-{utc_day:02}T{:02}:{:02}:{:02}Z",
        within_day / 3_600,
        within_day % 3_600 / 60,
        within_day % 60,
    );
    Some(ParsedTime {
        utc: Some(utc),
        offset: Offset::Known,
        precision,
    })
}

fn read_number(bytes: &[u8], index: &mut usize, digits: usize) -> Option<i64> {
    let end = index.checked_add(digits)?;
    let slice = bytes.get(*index..end)?;
    let mut value = 0;
    for &byte in slice {
        if !byte.is_ascii_digit() {
            return None;
        }
        value = value * 10 + i64::from(byte - b'0');
    }
    *index = end;
    Some(value)
}

fn expect_byte(bytes: &[u8], index: &mut usize, expected: u8) -> Option<()> {
    if bytes.get(*index) == Some(&expected) {
        *index += 1;
        Some(())
    } else {
        None
    }
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn valid_date(year: i64, month: i64, day: i64) -> bool {
    let days_in_month = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => return false,
    };
    (1..=days_in_month).contains(&day)
}

/// Days since 1970-01-01 for a proleptic Gregorian civil date.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let day_of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

/// Inverse of [`days_from_civil`].
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let days = days + 719_468;
    let era = if days >= 0 { days } else { days - 146_096 } / 146_097;
    let day_of_era = days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_phase = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_phase + 2) / 5 + 1;
    let month = if month_phase < 10 {
        month_phase + 3
    } else {
        month_phase - 9
    };
    (if month <= 2 { year + 1 } else { year }, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(raw: &str) -> ParsedTime {
        parse_timestamp(raw).unwrap()
    }

    #[test]
    fn zulu_timestamps_are_known_utc_at_second_precision() {
        let parsed = parse("2026-03-01T10:15:00Z");
        assert_eq!(parsed.utc.as_deref(), Some("2026-03-01T10:15:00Z"));
        assert_eq!(parsed.offset, Offset::Known);
        assert_eq!(parsed.precision, Precision::Second);
    }

    #[test]
    fn positive_offset_crosses_to_the_previous_day() {
        let parsed = parse("2026-03-01T00:15:00+05:30");
        assert_eq!(parsed.utc.as_deref(), Some("2026-02-28T18:45:00Z"));
        assert_eq!(parsed.offset, Offset::Known);
    }

    #[test]
    fn negative_offset_crosses_to_the_next_day() {
        let parsed = parse("2026-03-01T23:45:00-05:30");
        assert_eq!(parsed.utc.as_deref(), Some("2026-03-02T05:15:00Z"));
    }

    #[test]
    fn offset_can_cross_the_year_boundary() {
        let parsed = parse("2027-01-01T00:00:00+01:00");
        assert_eq!(parsed.utc.as_deref(), Some("2026-12-31T23:00:00Z"));
    }

    #[test]
    fn compact_and_minute_precision_offsets_are_converted() {
        let compact = parse("2026-03-01T10:15:00+0530");
        assert_eq!(compact.utc.as_deref(), Some("2026-03-01T04:45:00Z"));
        let minute = parse("2026-03-01 10:15+05:30");
        assert_eq!(minute.utc.as_deref(), Some("2026-03-01T04:45:00Z"));
        assert_eq!(minute.precision, Precision::Minute);
    }

    #[test]
    fn timestamps_without_an_offset_stay_unknown() {
        let parsed = parse("2026-03-01 10:15:00");
        assert_eq!(parsed.utc, None);
        assert_eq!(parsed.offset, Offset::Unknown);
        assert_eq!(parsed.precision, Precision::Second);
    }

    #[test]
    fn date_only_input_is_day_precision_and_unknown() {
        let parsed = parse("2026-03-01");
        assert_eq!(parsed.utc, None);
        assert_eq!(parsed.offset, Offset::Unknown);
        assert_eq!(parsed.precision, Precision::Day);
    }

    #[test]
    fn leap_days_are_valid_only_in_leap_years() {
        assert!(parse_timestamp("2028-02-29").is_some());
        assert!(parse_timestamp("2000-02-29").is_some());
        assert!(parse_timestamp("2027-02-29").is_none());
        assert!(parse_timestamp("1900-02-29").is_none());
    }

    #[test]
    fn fractions_are_accepted_and_truncated_to_seconds() {
        let parsed = parse("2026-03-01T10:15:00.987654Z");
        assert_eq!(parsed.utc.as_deref(), Some("2026-03-01T10:15:00Z"));
        assert_eq!(parsed.precision, Precision::Second);
        assert_eq!(
            parse("2026-03-01T10:15:00.5").utc,
            None,
            "no offset means no UTC value"
        );
    }

    #[test]
    fn invalid_calendar_fields_are_rejected() {
        for raw in [
            "2026-13-01",
            "2026-00-10",
            "2026-01-00",
            "2026-04-31",
            "2026-01-32",
            "2026-03-01T24:00:00",
            "2026-03-01T10:60:00",
            "2026-03-01T10:15:60",
        ] {
            assert!(parse_timestamp(raw).is_none(), "{raw} should be invalid");
        }
    }

    #[test]
    fn invalid_offsets_and_unrecognized_text_are_rejected() {
        for raw in [
            "",
            "garbage",
            "2026-03-01T10:15:00+24:00",
            "2026-03-01T10:15:00+05:60",
            "2026-03-01T10:15:00+05",
            "2026-03-01T10:15:00Zx",
            "2026-03-01T10",
            "2026-03-01T10:15:",
            "2026-03-01T10:15:00.",
            "2026-03-01 10:15:00 ",
            "2026-03-01Z",
        ] {
            assert!(parse_timestamp(raw).is_none(), "{raw} should be invalid");
        }
    }
}
