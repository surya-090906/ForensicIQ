use std::net::Ipv4Addr;

use super::*;

fn digits(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit())
}

// Independent scanner for the fixture grammar. It discovers spans from the input
// without using annotated strings, template IDs, or the generated labels.
fn reference(input: &str) -> Value {
    let mut entities = Vec::new();
    let mut cursor = 0;
    while cursor < input.len() {
        let rest = &input[cursor..];
        let first = rest.chars().next().unwrap();
        if !(first.is_ascii_alphanumeric() || matches!(first, '+' | '₹')) {
            cursor += first.len_utf8();
            continue;
        }

        let boundary = |ch: char| ch.is_whitespace() || "[]<>()|;".contains(ch);
        let token = rest
            .split(boundary)
            .next()
            .unwrap()
            .trim_end_matches(['.', ',']);
        let raw = if rest.starts_with("+91 ") {
            let end = rest
                .char_indices()
                .filter(|(_, ch)| boundary(*ch))
                .nth(2)
                .map_or(rest.len(), |(index, _)| index);
            rest[..end].trim_end_matches(['.', ','])
        } else {
            token
        };
        let lower = raw.to_ascii_lowercase();
        let prefix = input[..cursor]
            .trim_end_matches(|ch: char| ch.is_whitespace() || ":[".contains(ch))
            .to_ascii_lowercase();
        let after = |labels: &[&str]| {
            labels
                .iter()
                .any(|label| prefix.ends_with(&format!(" {label}")))
        };
        let entity = if lower.starts_with("https://") && lower.contains(".example.test/") {
            let (host, path) = raw[8..].split_once('/').unwrap();
            Some((
                "url",
                json!(format!("https://{}/{path}", host.to_ascii_lowercase())),
            ))
        } else if let Some((_, domain)) = lower.split_once('@') {
            match domain {
                "example.test" => Some(("email", json!(lower))),
                "mockpsp" | "alttpsp" => Some(("upi_id", json!(lower))),
                _ => None,
            }
        } else if let Ok(ip) = raw.parse::<Ipv4Addr>() {
            assert!(ip.is_documentation());
            Some(("ipv4", json!(ip.to_string())))
        } else if let Some(local) = raw.strip_prefix("+91 ") {
            let local = local.replace(' ', "");
            assert!(digits(&local) && local.len() == 10 && local.starts_with("90000"));
            Some(("phone", json!(format!("+91{local}"))))
        } else if let Some(amount) = raw.strip_prefix('₹') {
            let (whole, fraction) = amount.split_once('.').unwrap();
            let minor = whole.replace(',', "").parse::<u64>().unwrap() * 100
                + fraction.parse::<u64>().unwrap();
            Some(("amount", json!(minor)))
        } else if digits(raw) && after(&["utr", "rrn", "txn", "ref", "order id"]) {
            assert!(raw.starts_with("0007"));
            Some(("transaction_id", json!(raw)))
        } else if digits(raw) && after(&["a/c", "account"]) {
            assert!(raw.starts_with("0000000"));
            Some(("account_number", json!(raw)))
        } else if lower == "zzzz0fx0001" {
            Some(("ifsc", json!(raw.to_ascii_uppercase())))
        } else {
            None
        };
        if let Some((kind, normalized)) = entity {
            let start = input[..cursor].chars().count();
            entities.push(json!({
                "kind": kind, "raw": raw, "normalized": normalized,
                "start": start, "end": start + raw.chars().count()
            }));
        }
        cursor += raw.len().max(first.len_utf8());
    }
    json!(entities)
}

#[test]
fn fixture_labels_agree_with_reference_scanner() {
    let mut rng = SplitMix64(42);
    for index in 0..100 {
        for row in records(&format!("FX-{index:05}"), &mut rng) {
            if row["task"] == "extract_entities" {
                let input = row["input"].as_str().unwrap();
                assert_eq!(row["output"], reference(input), "{input}");
            }
        }
    }
}

#[test]
fn suggestions_have_grounded_values_and_fictional_identifiers() {
    let mut rng = SplitMix64(42);
    for index in 0..100 {
        for row in records(&format!("FX-{index:05}"), &mut rng) {
            if row["task"] != "suggest_matches" {
                continue;
            }
            let suggestion = &row["output"][0];
            let reason = suggestion["reason"].as_str().unwrap();
            let values = suggestion["values"].as_array().unwrap();
            let input = row["input"].as_array().unwrap();
            if reason == "none" {
                assert_eq!(suggestion["tier"], "none");
                assert!(values.is_empty());
                continue;
            }
            assert_eq!(values.len(), 2);
            for (value, snippet) in values.iter().zip(input) {
                assert_eq!(value["evidence_id"], snippet["id"]);
                assert!(
                    snippet["text"]
                        .as_str()
                        .unwrap()
                        .contains(value["raw"].as_str().unwrap())
                );
            }
            let left = values[0]["raw"].as_str().unwrap();
            let right = values[1]["raw"].as_str().unwrap();
            let tier = match reason {
                "phone_same_last10" => {
                    assert!(right.starts_with("90000") && right.len() == 10 && digits(right));
                    assert_eq!(left.replace(' ', ""), format!("+91{right}"));
                    "normalized"
                }
                "email_edit_distance_1" => {
                    assert!(left.ends_with("@example.test") && right.ends_with("@example.test"));
                    assert_eq!(left.len(), right.len());
                    assert_eq!(
                        left.bytes()
                            .zip(right.bytes())
                            .filter(|(a, b)| a != b)
                            .count(),
                        1
                    );
                    "near"
                }
                "upi_same_handle_other_psp" => {
                    let (left_handle, left_psp) = left.split_once('@').unwrap();
                    let (right_handle, right_psp) = right.split_once('@').unwrap();
                    assert_eq!(left_handle, right_handle);
                    assert_eq!((left_psp, right_psp), ("mockpsp", "alttpsp"));
                    "near"
                }
                "ip_same_slash24" => {
                    let left: Ipv4Addr = left.parse().unwrap();
                    let right: Ipv4Addr = right.parse().unwrap();
                    assert!(left.is_documentation() && right.is_documentation());
                    assert_ne!(left, right);
                    assert_eq!(left.octets()[..3], right.octets()[..3]);
                    "near"
                }
                "url_same_host" => {
                    let host = |url: &str| url.split('/').nth(2).unwrap().to_owned();
                    assert!(host(left).ends_with(".example.test"));
                    assert_eq!(host(left), host(right));
                    assert_ne!(left, right);
                    "normalized"
                }
                "transaction_id_same_ignoring_leading_zeros" => {
                    assert!(left.starts_with("0007") && digits(left) && digits(right));
                    assert_eq!(left.trim_start_matches('0'), right);
                    "normalized"
                }
                "amount_equal_across_evidence" => {
                    assert_eq!(
                        left.strip_prefix('₹').unwrap().replace(',', ""),
                        right.strip_prefix("INR ").unwrap()
                    );
                    "exact"
                }
                _ => panic!("unexpected reason {reason}"),
            };
            assert_eq!(suggestion["tier"], tier);
        }
    }
}
