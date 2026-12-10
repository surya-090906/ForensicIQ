use std::net::Ipv6Addr;

pub(super) const KINDS: [&str; 10] = [
    "email",
    "phone",
    "ipv4",
    "url",
    "timestamp",
    "upi_id",
    "transaction_id",
    "ifsc",
    "account_number",
    "amount",
];

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Extracted<'a> {
    pub(super) kind: &'static str,
    pub(super) raw: &'a str,
    pub(super) normalized: String,
}

pub(super) fn extract(mut content: &str) -> Vec<Extracted<'_>> {
    let mut items = Vec::new();
    while !content.is_empty() {
        if let Some((kind, raw, normalized)) = financial_token(content) {
            items.push(Extracted {
                kind,
                raw,
                normalized,
            });
            if matches!(kind, "account_number" | "transaction_id") {
                // A labelled account or transaction id must not also be published as a phone.
                let end = raw.as_ptr() as usize - content.as_ptr() as usize + raw.len();
                content = &content[end..];
                continue;
            }
        }
        let token = if url_parts(content).is_some() {
            first_token(content, |c| {
                c.is_whitespace() || matches!(c, '"' | '<' | '>' | '\\')
            })
        } else if content.starts_with('(') {
            "("
        } else {
            first_token(content, token_boundary)
        };
        if token.is_empty() {
            content = &content[content.chars().next().map_or(0, char::len_utf8)..];
            continue;
        }
        let bare = token.trim_end_matches('.');
        let (kind, raw) = if url_parts(token).is_some() {
            ("url", token)
        } else if bare.contains('@') {
            (
                if bare
                    .split_once('@')
                    .is_some_and(|(_, domain)| domain.contains('.'))
                {
                    "email"
                } else {
                    "upi_id"
                },
                bare,
            )
        } else if bare.contains('.') {
            ("ipv4", bare)
        } else if token.starts_with(|c: char| c.is_ascii_digit() || matches!(c, '+' | '(')) {
            let prefix_len = usize::from(content.starts_with('+'));
            let number = first_token(&content[prefix_len..], |c| {
                !matches!(c, '0'..='9' | '(' | ')' | '-' | ' ' | '\t')
            })
            .trim_end_matches([' ', '\t']);
            let phone = &content[..prefix_len + number.len()];
            if phone.starts_with(token)
                && content[phone.len()..].chars().next().is_none_or(|c| {
                    token_boundary(c)
                        || c == '.'
                            && !content[phone.len() + 1..].starts_with(|c: char| c.is_ascii_digit())
                })
            {
                ("phone", phone)
            } else {
                ("phone", token)
            }
        } else {
            content = &content[token.len()..];
            continue;
        };
        let consumed = token.len().max(raw.len());
        if let Some(normalized) = normalize(kind, raw) {
            items.push(Extracted {
                kind,
                raw,
                normalized,
            });
        }
        content = &content[consumed..];
    }
    items
}

fn token_boundary(c: char) -> bool {
    c.is_whitespace() || "\"<>\\,;:=[]{}()/?!".contains(c)
}

fn first_token(content: &str, boundary: impl FnMut(char) -> bool) -> &str {
    &content[..content.find(boundary).unwrap_or(content.len())]
}

pub(super) fn normalize(kind: &str, value: &str) -> Option<String> {
    match kind {
        "email" => {
            let (local, domain) = value.split_once('@')?;
            let valid_local = local.split('.').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-/=?^_`{|}~".contains(&b))
            });
            (valid_local && domain.contains('.') && valid_host(domain))
                .then(|| value.to_ascii_lowercase())
        }
        "ipv4" => {
            let mut parts = value.split('.');
            let mut octets = [0; 4];
            for octet in &mut octets {
                let part = parts.next()?;
                if part.len() > 3 || !part.bytes().all(|b| b.is_ascii_digit()) {
                    return None;
                }
                *octet = part.parse::<u8>().ok()?;
            }
            parts
                .next()
                .is_none()
                .then(|| std::net::Ipv4Addr::from(octets).to_string())
        }
        "upi_id" => {
            let (handle, psp) = value.split_once('@')?;
            (!handle.is_empty()
                && handle
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                && !psp.is_empty()
                && !psp.eq_ignore_ascii_case("localhost")
                && psp.bytes().all(|b| b.is_ascii_alphanumeric()))
            .then(|| value.to_ascii_lowercase())
        }
        "transaction_id" => ((8..=30).contains(&value.len())
            && value.bytes().all(|b| b.is_ascii_alphanumeric())
            && value.bytes().filter(u8::is_ascii_digit).count() >= 6)
            .then(|| value.to_ascii_uppercase()),
        "account_number" => ((9..=18).contains(&value.len())
            && value.bytes().all(|b| b.is_ascii_digit()))
        .then(|| value.to_owned()),
        "ifsc" => {
            let b = value.as_bytes();
            (b.len() == 11
                && b[..4].iter().all(u8::is_ascii_alphabetic)
                && b[4] == b'0'
                && b[5..].iter().all(u8::is_ascii_alphanumeric))
            .then(|| value.to_ascii_uppercase())
        }
        "amount" => normalize_amount(value),
        "phone" => normalize_phone(value),
        "url" => normalize_url(value),
        "timestamp" => Some(value.to_owned()),
        _ => None,
    }
}

fn strip_label<'a>(mut input: &'a str, label: &str) -> Option<&'a str> {
    let mut words = label.split_ascii_whitespace().peekable();
    while let Some(word) = words.next() {
        let prefix = input.get(..word.len())?;
        if !prefix.eq_ignore_ascii_case(word) {
            return None;
        }
        input = &input[word.len()..];
        if input.starts_with(char::is_whitespace) {
            input = input.trim_start();
        } else if words.peek().is_some() || !input.starts_with([':', '#', '"']) {
            return None;
        }
    }
    // Also recognize keys in serialized CSV/JSON observations.
    if let Some(rest) = input.strip_prefix("\":") {
        return Some(
            rest.trim_start()
                .strip_prefix('"')
                .unwrap_or(rest.trim_start()),
        );
    }
    Some(input.strip_prefix([':', '#']).unwrap_or(input).trim_start())
}

fn amount_number(input: &str) -> Option<&str> {
    if let Some(rest) = input.strip_prefix('\u{20b9}') {
        return Some(rest.trim_start());
    }
    for marker in ["INR", "Rs.", "Rs"] {
        if input
            .get(..marker.len())
            .is_some_and(|p| p.eq_ignore_ascii_case(marker))
        {
            return Some(input[marker.len()..].trim_start());
        }
    }
    None
}

fn financial_token(content: &str) -> Option<(&'static str, &str, String)> {
    for (kind, labels) in [
        (
            "account_number",
            &["account number", "account no.", "account no", "acct", "a/c"][..],
        ),
        (
            "transaction_id",
            &[
                "transaction id",
                "payment id",
                "order id",
                "txn id",
                "reference",
                "utr",
                "rrn",
                "txn",
                "ref",
            ][..],
        ),
    ] {
        for label in labels {
            if let Some(rest) = strip_label(content, label) {
                let raw = first_token(rest, |c| !c.is_ascii_alphanumeric());
                let tail = &rest[raw.len()..];
                if tail.chars().next().is_none_or(|c| {
                    token_boundary(c)
                        || c == '.' && !tail[1..].starts_with(|next: char| next.is_alphanumeric())
                }) && let Some(normalized) = normalize(kind, raw)
                {
                    return Some((kind, raw, normalized));
                }
            }
        }
    }
    if let Some(rest) = amount_number(content) {
        let number = first_token(rest, |c| !c.is_ascii_digit() && !matches!(c, '.' | ','));
        let tail = &rest[number.len()..];
        let number = number.trim_end_matches(['.', ',']);
        let end = content.len() - rest.len() + number.len();
        let raw = &content[..end];
        if tail.chars().next().is_none_or(token_boundary)
            && let Some(normalized) = normalize_amount(raw)
        {
            return Some(("amount", raw, normalized));
        }
    }
    let raw = first_token(content, token_boundary).trim_end_matches('.');
    normalize("ifsc", raw).map(|normalized| ("ifsc", raw, normalized))
}

fn normalize_amount(value: &str) -> Option<String> {
    if let Some(minor) = value.strip_prefix("INR:") {
        return minor
            .parse::<u64>()
            .ok()
            .map(|minor| format!("INR:{minor}"));
    }
    let number = amount_number(value)?;
    let (whole, fraction) = number
        .split_once('.')
        .map_or((number, ""), |(whole, fraction)| (whole, fraction));
    let mut groups = whole.split(',');
    let first = groups.next()?;
    if first.is_empty()
        || !first.bytes().all(|b| b.is_ascii_digit())
        || (whole.contains(',') && first.len() > 3)
    {
        return None;
    }
    let mut major = first.parse::<u64>().ok()?;
    let mut groups = groups.peekable();
    while let Some(group) = groups.next() {
        let valid_length = if groups.peek().is_none() {
            group.len() == 3
        } else {
            matches!(group.len(), 2 | 3)
        };
        if !valid_length || !group.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        major = major
            .checked_mul(10_u64.pow(group.len() as u32))?
            .checked_add(group.parse().ok()?)?;
    }
    let cents = match fraction.as_bytes() {
        [] if !number.contains('.') => 0,
        [a] if a.is_ascii_digit() => u64::from(a - b'0') * 10,
        [a, b] if a.is_ascii_digit() && b.is_ascii_digit() => {
            u64::from(a - b'0') * 10 + u64::from(b - b'0')
        }
        _ => return None,
    };
    Some(format!(
        "INR:{}",
        major.checked_mul(100)?.checked_add(cents)?
    ))
}

fn normalize_phone(value: &str) -> Option<String> {
    let (prefix, number) = value
        .strip_prefix('+')
        .map_or(("", value), |rest| ("+", rest));
    let mut normalized = prefix.to_owned();
    let mut group = false;
    if !number.starts_with(|c: char| c.is_ascii_digit() || c == '(')
        || !number.ends_with(|c: char| c.is_ascii_digit() || c == ')')
    {
        return None;
    }
    for b in number.bytes() {
        match b {
            b'0'..=b'9' => normalized.push(char::from(b)),
            b'(' if !group => group = true,
            b')' if group => group = false,
            b' ' | b'\t' | b'-' => {}
            _ => return None,
        }
    }
    (!group && normalized.len() - prefix.len() >= 7).then_some(normalized)
}

fn valid_host(host: &str) -> bool {
    host.split('.').all(|label| {
        !label.is_empty()
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    })
}

fn url_parts(value: &str) -> Option<(&str, &str)> {
    for scheme in ["https", "http"] {
        if let Some(prefix) = value.get(..scheme.len())
            && prefix.eq_ignore_ascii_case(scheme)
            && let Some(rest) = value[scheme.len()..].strip_prefix("://")
        {
            return Some((scheme, rest));
        }
    }
    None
}

fn normalize_url(value: &str) -> Option<String> {
    let (scheme, rest) = url_parts(value)?;
    let authority = first_token(rest, |c| "/?#".contains(c));
    let host_port = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    let host = if let Some(ip) = host_port.strip_prefix('[') {
        let (ip, _) = ip.split_once(']')?;
        ip.parse::<Ipv6Addr>().ok()?;
        &host_port[..ip.len() + 2]
    } else {
        let host = first_token(host_port, |c| c == ':');
        if !valid_host(host.strip_suffix('.').unwrap_or(host)) {
            return None;
        }
        host
    };
    let port = &host_port[host.len()..];
    if value
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '<' | '>' | '\\'))
        || (!port.is_empty() && {
            let digits = port.strip_prefix(':')?;
            !digits.bytes().all(|b| b.is_ascii_digit()) || digits.parse::<u16>().is_err()
        })
    {
        return None;
    }
    let host_offset = authority.len() - host_port.len();
    Some(format!(
        "{}://{}{}{}",
        scheme.to_ascii_lowercase(),
        &authority[..host_offset],
        host.to_ascii_lowercase(),
        &rest[host_offset + host.len()..]
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labelled_transaction_id_is_not_also_a_phone() {
        let json = r#"{"note":"2026-03-28T11:15:00+05:30 contact user0@example.test call +919000001000 from 203.0.113.10 see https://pay0.example.test/u/0 UTR: 4096000000","time":"2026-03-28T11:15:00+05:30"}"#;
        let found = extract(json);
        let phones: Vec<_> = found
            .iter()
            .filter(|item| item.kind == "phone")
            .map(|item| item.normalized.as_str())
            .collect();
        assert_eq!(phones, vec!["+919000001000"]);
        assert!(
            found
                .iter()
                .any(|item| item.kind == "transaction_id" && item.normalized == "4096000000")
        );
    }

    #[test]
    fn extracts_and_normalizes_each_kind() {
        let items = extract(
            "Mail <A.B+tag@Example.COM>, call +1 (202) 555-0123, IP 192.0.002.1. HTTPS://Example.COM:443/Some?Q=A#B",
        );
        let values: Vec<_> = items
            .iter()
            .map(|item| (item.kind, item.raw, item.normalized.as_str()))
            .collect();
        assert_eq!(
            values,
            [
                ("email", "A.B+tag@Example.COM", "a.b+tag@example.com"),
                ("phone", "+1 (202) 555-0123", "+12025550123"),
                ("ipv4", "192.0.002.1", "192.0.2.1"),
                (
                    "url",
                    "HTTPS://Example.COM:443/Some?Q=A#B",
                    "https://example.com:443/Some?Q=A#B"
                ),
            ]
        );
    }

    #[test]
    fn rejects_invalid_candidates_without_extracting_substrings() {
        assert!(extract("1.2.3.4.5 999.1.1.1 1234567.89 v1.2.3.4 a@localhost a..b@example.com a@-example.com 123-456 abc1234567 1234567abc http:///missing").is_empty());
    }

    #[test]
    fn financial_values_keep_their_raw_source_text() {
        let source =
            "Name@OkHdfcBank; Payment ID # ab123456; sbin0001234; A/c: 123456789012; Rs. 1,234.50";
        let values: Vec<_> = extract(source)
            .into_iter()
            .map(|item| (item.kind, item.raw, item.normalized))
            .collect();
        assert_eq!(
            values,
            [
                ("upi_id", "Name@OkHdfcBank", "name@okhdfcbank".to_owned()),
                ("transaction_id", "ab123456", "AB123456".to_owned()),
                ("ifsc", "sbin0001234", "SBIN0001234".to_owned()),
                ("account_number", "123456789012", "123456789012".to_owned()),
                ("amount", "Rs. 1,234.50", "INR:123450".to_owned()),
            ]
        );
        assert_eq!(
            extract(r#"{"Account No":"123456789012","UTR":"AB123456"}"#).len(),
            2
        );
    }

    #[test]
    fn synthetic_extraction_quality_gate() {
        use crate::timeline_view::timestamps;

        let mut counts = [[0_u32; 3]; KINDS.len()];
        for index in 0..64 {
            // Each kind gets 48 positive lines and 16 hard negatives.
            let positive = index < 48;
            let suffix = format!("{index:02}");
            let day = (index % 28) + 1;
            let (phone, email, upi, ipv4, url, timestamp, txn, ifsc, account, amount);
            if positive {
                phone = (
                    format!("+1 (202) 555-01{suffix}"),
                    format!("+120255501{suffix}"),
                );
                email = (
                    format!("User{suffix}@Example.TEST"),
                    format!("user{suffix}@example.test"),
                );
                upi = (
                    format!("User{suffix}@DemoBank"),
                    format!("user{suffix}@demobank"),
                );
                ipv4 = (format!("192.0.002.{suffix}"), format!("192.0.2.{index}"));
                url = (
                    format!("HTTPS://Example.TEST/Record{suffix}"),
                    format!("https://example.test/Record{suffix}"),
                );
                let date = format!("2026-03-{day:02}T10:15:00Z");
                timestamp = (date.clone(), date);
                let label = [
                    "UTR:",
                    "rrn #",
                    "Txn",
                    "Txn ID:",
                    "Transaction   ID",
                    "Ref:",
                    "Reference",
                    "Order ID#",
                    "Payment ID:",
                ][index % 9];
                txn = (format!("{label} ab1234{suffix}"), format!("AB1234{suffix}"));
                ifsc = (format!("sbin0AB12{suffix}"), format!("SBIN0AB12{suffix}"));
                let label = ["A/c:", "Acct #", "Account No", "Account Number:"][index % 4];
                account = (
                    format!("{label} 1234567890{suffix}"),
                    format!("1234567890{suffix}"),
                );
                let marker = ["INR ", "rs ", "rS. ", "\u{20b9}"][index % 4];
                amount = (
                    format!("{marker}1,234.{suffix}"),
                    format!("INR:{}", 123_400 + index),
                );
            } else {
                phone = (format!("202\u{ff15}5501{suffix}"), String::new());
                email = (format!("User{suffix}\u{ff20}example.test"), String::new());
                upi = (format!("User{suffix}@bad_psp"), String::new());
                ipv4 = (format!("999.0.2.{suffix}"), String::new());
                url = (format!("https:///record{suffix}"), String::new());
                timestamp = (format!("2026-13-{day:02}T10:15:00Z"), String::new());
                txn = (format!("1234567890{suffix}"), String::new());
                ifsc = (format!("SBIN\u{ff10}AB12{suffix}"), String::new());
                account = (format!("Acct: 1234{suffix}"), String::new());
                amount = (format!("INR 12.345{suffix}"), String::new());
            }
            for ((kind, count), (input, expected)) in KINDS.into_iter().zip(&mut counts).zip([
                email, phone, ipv4, url, timestamp, upi, txn, ifsc, account, amount,
            ]) {
                let line = match (index % 4, kind) {
                    (0, _) => input,
                    (1, "url") => format!("  [ {input} ]  "),
                    (2, "url") => format!("Field: {input} ,"),
                    (_, "url") => format!("( {input} )."),
                    (1, _) => format!("  [{input}]  "),
                    (2, _) => format!("Field: {input},"),
                    (_, "phone") => format!("[{input}]."),
                    _ => format!("({input})."),
                };
                let predictions: Vec<String> = if kind == "timestamp" {
                    timestamps(&line).map(|(raw, _)| raw.to_owned()).collect()
                } else {
                    extract(&line)
                        .into_iter()
                        .filter(|item| item.kind == kind)
                        .map(|item| item.normalized)
                        .collect()
                };
                let hit = positive && predictions.contains(&expected);
                count[0] += u32::from(hit);
                count[1] += predictions.len() as u32 - u32::from(hit);
                count[2] += u32::from(positive && !hit);
            }
        }
        println!("{:<20} {:>9} {:>8}", "kind", "precision", "recall");
        let mut passed = true;
        for (kind, [tp, fp, missed]) in KINDS.into_iter().zip(counts) {
            let precision = f64::from(tp) / f64::from(tp + fp);
            let recall = f64::from(tp) / f64::from(tp + missed);
            println!("{kind:<20} {precision:>9.3} {recall:>8.3}");
            passed &= precision >= 0.99 && recall >= 0.90;
        }
        assert!(passed, "synthetic extraction thresholds were not met");
    }
}
