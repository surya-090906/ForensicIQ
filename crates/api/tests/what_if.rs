mod investigation_support;

use axum::{
    Router,
    http::{StatusCode, header},
    response::Response,
};
use investigation_support::{
    INVESTIGATOR, REVIEWER, check_reviewer, create_case, fixture, get, json as response_json,
    request, upload,
};
use serde_json::{Value, json};
use sqlx::SqlitePool;

async fn post(app: &Router, case: &str, route: &str, token: &str, body: Value) -> Response {
    request(
        app,
        "POST",
        &format!("/api/v1/cases/{case}/{route}"),
        token,
        &body.to_string(),
    )
    .await
}

fn exclusions(evidence: &[&str], observations: &[&str]) -> Value {
    json!({"exclude_evidence_ids": evidence, "exclude_observation_ids": observations})
}

async fn scenario(app: &Router, case: &str, token: &str, body: Value) -> Value {
    let response = post(app, case, "what-if", token, body).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    response_json(response).await
}

async fn observation(app: &Router, case: &str, evidence: &str) -> String {
    get(app, case, &format!("evidence/{evidence}")).await["observations"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn row_counts(pool: &SqlitePool) -> Vec<(String, i64)> {
    let tables: Vec<String> =
        sqlx::query_scalar("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
            .fetch_all(pool)
            .await
            .unwrap();
    let mut counts = Vec::new();
    for table in tables {
        let count = sqlx::query_scalar(&format!(
            "SELECT COUNT(*) FROM \"{}\"",
            table.replace('"', "\"\"")
        ))
        .fetch_one(pool)
        .await
        .unwrap();
        counts.push((table, count));
    }
    counts
}

async fn total_changes(pool: &SqlitePool) -> i64 {
    // The fixture uses one connection for every request.
    sqlx::query_scalar("SELECT total_changes()")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn compares_sources_and_rules_without_writing_to_the_case() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let receipt = upload(&app, &case, "receipt.txt", "Payment by demo@example.com").await;
    let copy = upload(&app, &case, "copy.txt", "Payment by demo@example.com").await;
    upload(
        &app,
        &case,
        "statement.txt",
        "Bank confirms demo@example.com",
    )
    .await;
    let first = observation(&app, &case, &receipt).await;
    let second = observation(&app, &case, &copy).await;
    let response = post(
        &app,
        &case,
        "claims",
        INVESTIGATOR,
        json!({
            "proposition": "Synthetic payment recorded", "kind": "observation",
            "sources": [{"observation_id": first, "role": "supports"}]
        }),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let claim = response_json(response).await;

    let mut transaction_id = Value::Null;
    for (id, status) in [(&first, StatusCode::CREATED), (&second, StatusCode::OK)] {
        let response = post(
            &app,
            &case,
            "transactions",
            INVESTIGATOR,
            json!({
                "provider": "Synthetic bank", "provider_reference": "demo-1", "amount_minor": 500,
                "currency": "USD", "direction": "debit", "observation_id": id
            }),
        )
        .await;
        assert_eq!(response.status(), status);
        transaction_id = response_json(response).await["id"].clone();
    }

    let routes = [
        "graph",
        "findings",
        "gaps",
        "claims",
        "transactions",
        "independence",
        "timeline",
        "recovery",
        "audit",
        "audit/verify",
    ];
    let mut before = Vec::new();
    for route in routes {
        before.push(get(&app, &case, route).await);
    }
    let counts = row_counts(&pool).await;
    assert!(
        counts
            .iter()
            .any(|(table, count)| table == "audit_events" && *count > 0)
    );
    assert_eq!(before[9]["valid"], true);
    let changes = total_changes(&pool).await;

    let result = scenario(&app, &case, INVESTIGATOR, exclusions(&[&copy], &[])).await;
    assert_eq!(result["exclusions"], exclusions(&[&copy], &[]));
    assert_eq!(
        result["baseline_version"],
        json!({"last_audit_sequence": before[9]["events"], "claims_version_sum": claim["version"]})
    );
    assert_eq!(
        result["notice"],
        "Hypothetical: nothing was changed and no finding was altered."
    );
    let diff = &result["diff"];
    assert_eq!(diff["findings"], json!({"removed": [], "added": []}));
    assert_eq!(
        diff["graph"],
        json!({
            "nodes_removed": [format!("evidence:{copy}")], "nodes_no_longer_shared": [],
            "edges_removed": 1
        })
    );
    assert_eq!(
        diff["transactions"],
        json!([{
            "transaction_id": transaction_id, "source_count_before": 2, "source_count_after": 1,
            "would_be_unsupported": false
        }])
    );
    assert_eq!(diff["claims"], json!([]));
    assert_eq!(diff["recovery_unaffected"], true);

    let result = scenario(&app, &case, INVESTIGATOR, exclusions(&[&copy], &[&first])).await;
    let diff = &result["diff"];
    assert_eq!(
        diff["claims"],
        json!([{
            "claim_id": claim["id"], "proposition": claim["proposition"], "would_lose_support": true,
            "remaining_supporting_sources": 0, "would_have_no_support_left": true
        }])
    );
    assert_eq!(
        diff["transactions"],
        json!([{
            "transaction_id": transaction_id, "source_count_before": 2, "source_count_after": 0,
            "would_be_unsupported": true
        }])
    );
    assert_eq!(
        diff["gaps"]["added"],
        json!([{
            "rule_id": "claim-without-support", "subject": claim["id"]
        }])
    );
    assert_eq!(
        diff["graph"]["nodes_no_longer_shared"],
        json!(["identifier:email:demo@example.com"])
    );
    assert_eq!(
        diff["findings"]["removed"],
        json!([{
            "rule_id": "shared-identifier", "subject": "identifier:email:demo@example.com"
        }])
    );

    assert_eq!(row_counts(&pool).await, counts);
    assert_eq!(total_changes(&pool).await, changes);
    for (route, expected) in routes.into_iter().zip(before) {
        assert_eq!(get(&app, &case, route).await, expected, "{route}");
    }
}

#[tokio::test]
async fn validates_scope_and_allows_assigned_reviewers() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other = create_case(&app).await;
    let own = upload(&app, &case, "own.txt", "demo@example.com").await;
    let foreign = upload(&app, &other, "foreign.txt", "demo@example.com").await;
    let foreign_observation = observation(&app, &other, &foreign).await;
    let own_observation = observation(&app, &case, &own).await;

    for body in [
        exclusions(&[], &[]),
        exclusions(&[&foreign], &[]),
        exclusions(&[], &[&foreign_observation]),
        exclusions(&[own.as_str(); 51], &[]),
        exclusions(&[], &[own_observation.as_str(); 51]),
        json!({"exclude_evidence_ids": [own], "exclude_observation_ids": [], "extra": true}),
    ] {
        assert_eq!(
            post(&app, &case, "what-if", INVESTIGATOR, body)
                .await
                .status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    let body = exclusions(&[&own], &[]);
    assert_eq!(
        post(&app, &case, "what-if", REVIEWER, body.clone())
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    let graph = get(&app, &case, "graph").await;
    check_reviewer(&app, &pool, &case, "graph", &graph).await;
    let result = scenario(&app, &case, REVIEWER, body).await;
    assert_eq!(
        result["diff"]["graph"],
        json!({
            "nodes_removed": [format!("evidence:{own}"), "identifier:email:demo@example.com"],
            "nodes_no_longer_shared": [], "edges_removed": 1
        })
    );
    assert_eq!(
        post(
            &app,
            &other,
            "what-if",
            REVIEWER,
            exclusions(&[&foreign], &[])
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );

    upload(&app, &case, "second.txt", "Confirmed demo@example.com").await;
    let result = scenario(&app, &case, INVESTIGATOR, exclusions(&[&own], &[])).await;
    assert_eq!(
        result["diff"]["graph"],
        json!({
            "nodes_removed": [format!("evidence:{own}")],
            "nodes_no_longer_shared": ["identifier:email:demo@example.com"],
            "edges_removed": 1
        })
    );
}
