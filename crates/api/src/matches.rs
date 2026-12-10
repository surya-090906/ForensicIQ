use std::{collections::BTreeMap, net::Ipv4Addr};

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, database_error,
    evidence::{identifiers::display_value, require_member},
};

const LIMIT: usize = 500;

#[derive(sqlx::FromRow)]
struct Source {
    kind: String,
    raw: String,
    normalized: String,
    evidence_id: String,
    observation_id: String,
    locator: String,
}

#[derive(Serialize)]
struct Observation {
    evidence_id: String,
    observation_id: String,
    locator: String,
}

#[derive(Serialize)]
struct Item {
    tier: &'static str,
    kind: String,
    reason: &'static str,
    values: Vec<String>,
    observations: [Observation; 2],
    limitations: &'static str,
}

#[derive(Serialize)]
pub(crate) struct Matches {
    items: Vec<Item>,
}

pub(crate) async fn get_matches(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Matches>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    let mut db = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *db, &case_id, &actor).await?;
    let sources: Vec<Source> = sqlx::query_as(
        "SELECT DISTINCT kind, raw, normalized, evidence_id, observation_id, locator
         FROM identifiers WHERE organization_id = ? AND case_id = ?
         ORDER BY kind, normalized, raw, evidence_id, locator, observation_id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;
    db.commit().await.map_err(database_error)?;

    let mut items = Vec::new();
    for tier in ["exact", "normalized", "near"] {
        let mut groups = BTreeMap::<_, BTreeMap<_, Vec<_>>>::new();
        for source in &sources {
            let key = match tier {
                "exact" => Some(source.raw.as_str()),
                "normalized" => Some(source.normalized.as_str()),
                _ => near_key(&source.kind, &source.normalized),
            };
            if let Some(key) = key {
                groups
                    .entry((source.kind.as_str(), key))
                    .or_default()
                    .entry(source.evidence_id.as_str())
                    .or_default()
                    .push(source);
            }
        }
        for ((kind, _), by_evidence) in groups {
            let mut evidence_groups = by_evidence.values();
            while let Some(left_sources) = evidence_groups.next() {
                for right_sources in evidence_groups.clone() {
                    for (left, right) in left_sources
                        .iter()
                        .flat_map(|left| right_sources.iter().map(move |right| (*left, *right)))
                    {
                        let rule = match tier {
                            "exact" => {
                                Some(("identical_raw", "Identical text can be copied or reused."))
                            }
                            "normalized" if left.raw != right.raw => Some((
                                "same_normalized_value",
                                "Normalization can erase meaningful formatting differences.",
                            )),
                            "near" => near_reason(kind, &left.normalized, &right.normalized),
                            _ => None,
                        };
                        if let Some((reason, limitations)) = rule {
                            let pair = [left, right];
                            let mut values: Vec<_> = pair
                                .iter()
                                .map(|source| display_value(kind, &source.raw))
                                .collect();
                            values.dedup();
                            items.push(Item {
                                tier,
                                kind: kind.to_owned(),
                                reason,
                                values,
                                observations: pair.map(|source| Observation {
                                    evidence_id: source.evidence_id.clone(),
                                    observation_id: source.observation_id.clone(),
                                    locator: source.locator.clone(),
                                }),
                                limitations,
                            });
                            if items.len() == LIMIT {
                                return Ok(Json(Matches { items }));
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(Json(Matches { items }))
}

fn url_host_path(value: &str) -> Option<(&str, &str)> {
    let (_, rest) = value.split_once("://")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let host_port = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    let host = if host_port.starts_with('[') {
        &host_port[..=host_port.find(']')?]
    } else {
        host_port.split(':').next()?
    };
    let path = rest[end..].split(['?', '#']).next()?;
    Some((
        host.trim_end_matches('.'),
        if path.is_empty() { "/" } else { path },
    ))
}

fn near_key<'a>(kind: &str, value: &'a str) -> Option<&'a str> {
    match kind {
        "phone" => {
            let digits = value.strip_prefix('+').unwrap_or(value);
            digits.get(digits.len().checked_sub(10)?..)
        }
        "email" => {
            let (local, domain) = value.split_once('@')?;
            (local.len() >= 5).then_some(domain)
        }
        "upi_id" => value.split_once('@').map(|(handle, _)| handle),
        "ipv4" => {
            let ip: Ipv4Addr = value.parse().ok()?;
            if ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_multicast()
                || ip.is_unspecified()
            {
                return None;
            }
            value.rsplit_once('.').map(|(network, _)| network)
        }
        "url" => url_host_path(value).map(|(host, _)| host),
        "transaction_id" => Some(value.trim_start_matches('0')),
        "amount" => Some(value),
        _ => None,
    }
}

fn one_edit(left: &str, right: &str) -> bool {
    let (short, long) = if left.len() <= right.len() {
        (left.as_bytes(), right.as_bytes())
    } else {
        (right.as_bytes(), left.as_bytes())
    };
    let Some(first) = short.iter().zip(long).position(|(a, b)| a != b) else {
        return long.len() - short.len() == 1;
    };
    match long.len() - short.len() {
        0 => short[first + 1..] == long[first + 1..],
        1 => short[first..] == long[first + 1..],
        _ => false,
    }
}

fn near_reason(kind: &str, left: &str, right: &str) -> Option<(&'static str, &'static str)> {
    let key = near_key(kind, left)?;
    if near_key(kind, right) != Some(key) || (left == right && kind != "amount") {
        return None;
    }
    match kind {
        "phone" => Some((
            "phone_same_last10",
            "Different prefixes can represent different numbers.",
        )),
        "email" if one_edit(left.split_once('@')?.0, right.split_once('@')?.0) => Some((
            "email_edit_distance_1",
            "Similar mailbox spellings can be independently registered.",
        )),
        "upi_id" => Some((
            "upi_same_handle_other_psp",
            "Payment providers can assign the same handle independently.",
        )),
        "ipv4" => Some((
            "ip_same_slash24",
            "A network range can contain unrelated hosts.",
        )),
        "url" if url_host_path(left)?.1 != url_host_path(right)?.1 => {
            Some(("url_same_host", "A site can host unrelated pages."))
        }
        "transaction_id" => Some((
            "transaction_id_same_ignoring_leading_zeros",
            "Leading zeros can distinguish references in the source system.",
        )),
        "amount" => Some((
            "amount_equal_across_evidence",
            "Unrelated payments can have the same amount.",
        )),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::near_reason;

    #[test]
    fn near_rules_require_their_specific_similarity() {
        for (kind, left, right, reason, negative) in [
            (
                "phone",
                "+912025550123",
                "2025550123",
                "phone_same_last10",
                "2025550124",
            ),
            (
                "email",
                "alice@example.test",
                "alixe@example.test",
                "email_edit_distance_1",
                "axixe@example.test",
            ),
            (
                "email",
                "alice@example.test",
                "aalice@example.test",
                "email_edit_distance_1",
                "alice@other.test",
            ),
            (
                "upi_id",
                "alice@pspone",
                "alice@psptwo",
                "upi_same_handle_other_psp",
                "alixe@psptwo",
            ),
            (
                "ipv4",
                "192.0.2.1",
                "192.0.2.2",
                "ip_same_slash24",
                "192.0.3.2",
            ),
            (
                "url",
                "https://example.test/a",
                "http://example.test:8080/b",
                "url_same_host",
                "https://example.test/a?q=1",
            ),
            (
                "transaction_id",
                "0012345678",
                "12345678",
                "transaction_id_same_ignoring_leading_zeros",
                "12345679",
            ),
            (
                "amount",
                "INR:1234",
                "INR:1234",
                "amount_equal_across_evidence",
                "INR:1235",
            ),
        ] {
            let (actual, limitations) = near_reason(kind, left, right).unwrap();
            assert_eq!(actual, reason);
            assert!(!limitations.is_empty());
            assert!(near_reason(kind, left, negative).is_none());
        }
        assert!(near_reason("ipv4", "10.0.0.1", "10.0.0.2").is_none());
        assert!(near_reason("email", "abce@example.test", "abcee@example.test").is_none());
    }
}
