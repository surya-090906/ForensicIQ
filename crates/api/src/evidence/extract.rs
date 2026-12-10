use std::net::Ipv6Addr;

use crate::timeline_view::timestamps;

pub(super) const KINDS: [&str; 5] = ["email", "phone", "ipv4", "url", "timestamp"];

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Extracted<'a> {
    pub(super) kind: &'static str,
    pub(super) raw: &'a str,
    pub(super) normalized: String,
}

pub(super) fn extract(mut content: &str) -> Vec<Extracted<'_>> {
    let timestamps = timestamps(content);
    let mut items = Vec::new();
    while !content.is_empty() {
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
            ("email", bare)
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
    items.extend(timestamps.map(|(raw, _)| Extracted {
        kind: "timestamp",
        raw,
        normalized: raw.to_owned(),
    }));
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
        "phone" => normalize_phone(value),
        "url" => normalize_url(value),
        "timestamp" => Some(value.to_owned()),
        _ => None,
    }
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
}
