mod investigation_support;

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use investigation_support::{
    INVESTIGATOR, check_membership, create_case, fixture, get, json, remove_membership, request,
};
use serde_json::{Value, json as value};
use sha2::{Digest, Sha256};
use tower::ServiceExt;

async fn ingest(app: &Router, base: &str, content: &str, expected: StatusCode) -> Option<Value> {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("{base}/evidence?filename=synthetic.txt"))
                .header(header::AUTHORIZATION, format!("Bearer {INVESTIGATOR}"))
                .header("idempotency-key", "synthetic-upload")
                .body(Body::from(content.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), expected);
    if expected.is_success() {
        Some(json(response).await)
    } else {
        None
    }
}

#[tokio::test]
async fn audit_records_every_mutation_and_skips_replays_and_failures() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let base = format!("/api/v1/cases/{case}");
    let content = "Synthetic receipt\nSynthetic second collection";
    let evidence = ingest(&app, &base, content, StatusCode::CREATED)
        .await
        .unwrap();
    assert_eq!(
        ingest(&app, &base, content, StatusCode::OK).await.unwrap(),
        evidence
    );
    ingest(&app, &base, "Different bytes", StatusCode::CONFLICT).await;
    ingest(&app, &base, "", StatusCode::UNPROCESSABLE_ENTITY).await;
    let evidence_id = evidence["id"].as_str().unwrap();
    let detail = get(&app, &case, &format!("evidence/{evidence_id}")).await;
    let observation = &detail["observations"][0]["id"];

    async fn post(
        app: &Router,
        path: &str,
        token: &str,
        body: Value,
        status: StatusCode,
    ) -> axum::response::Response {
        let response = request(app, "POST", path, token, &body.to_string()).await;
        assert_eq!(response.status(), status, "{path}");
        response
    }

    let claims = format!("{base}/claims");
    let mut payload = value!({
        "proposition": "A synthetic receipt exists", "kind": "observation",
        "sources": [{"observation_id": "missing", "role": "supports"}]
    });
    post(
        &app,
        &claims,
        INVESTIGATOR,
        payload.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    payload["sources"][0]["observation_id"] = observation.clone();
    let claim = json(post(&app, &claims, INVESTIGATOR, payload, StatusCode::CREATED).await).await;
    let claim_id = claim["id"].as_str().unwrap();
    let review = format!("{claims}/{claim_id}/review");
    let decision = value!({"decision": "approve", "reason": "Synthetic review note"});
    let page = get(&app, &case, "audit").await;
    check_membership(&app, &pool, &case, "audit", &page).await;
    post(
        &app,
        &review,
        INVESTIGATOR,
        decision.clone(),
        StatusCode::NO_CONTENT,
    )
    .await;
    let correction = format!(
        "{base}/observations/{}/corrections",
        observation.as_str().unwrap()
    );
    post(
        &app,
        &correction,
        INVESTIGATOR,
        value!({"content": "Synthetic update", "reason": "Synthetic correction note"}),
        StatusCode::CREATED,
    )
    .await;
    post(&app, &review, INVESTIGATOR, decision, StatusCode::CONFLICT).await;
    post(
        &app,
        &format!("{claims}/{claim_id}/revalidate"),
        INVESTIGATOR,
        value!({"reason": "Synthetic revalidation note"}),
        StatusCode::NO_CONTENT,
    )
    .await;

    let transactions = format!("{base}/transactions");
    let mut receipt = value!({
        "provider": "Synthetic Pay", "provider_reference": "synthetic-1",
        "amount_minor": 1200, "currency": "INR", "direction": "debit",
        "observation_id": observation
    });
    let transaction = json(
        post(
            &app,
            &transactions,
            INVESTIGATOR,
            receipt.clone(),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    receipt["observation_id"] = detail["observations"][1]["id"].clone();
    post(
        &app,
        &transactions,
        INVESTIGATOR,
        receipt.clone(),
        StatusCode::OK,
    )
    .await;
    post(
        &app,
        &transactions,
        INVESTIGATOR,
        receipt.clone(),
        StatusCode::OK,
    )
    .await;
    receipt["amount_minor"] = value!(1201);
    let exception = json(
        post(
            &app,
            &transactions,
            INVESTIGATOR,
            receipt,
            StatusCode::CONFLICT,
        )
        .await,
    )
    .await;
    let recovery = format!(
        "{transactions}/{}/recovery",
        transaction["id"].as_str().unwrap()
    );
    post(
        &app,
        &recovery,
        INVESTIGATOR,
        value!({"kind": "refund", "amount_minor": 1201}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let refund = json(
        post(
            &app,
            &recovery,
            INVESTIGATOR,
            value!({"kind": "refund", "amount_minor": 100}),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;

    let page = get(&app, &case, "audit").await;
    let events = page["events"].as_array().unwrap();
    let expected = [
        ("case.created", "case", case.as_str(), ""),
        (
            "evidence.ingested",
            "evidence",
            evidence_id,
            &format!("sha256={}", hex::encode(Sha256::digest(content))),
        ),
        ("claim.created", "claim", claim_id, ""),
        ("claim.reviewed", "claim", claim_id, "decision=approve"),
        (
            "observation.corrected",
            "observation",
            observation.as_str().unwrap(),
            "stale_claim_count=1",
        ),
        ("claim.revalidated", "claim", claim_id, ""),
        (
            "transaction.recorded",
            "transaction",
            transaction["id"].as_str().unwrap(),
            &format!("observation_id={}", observation.as_str().unwrap()),
        ),
        (
            "transaction.duplicate_source_added",
            "transaction",
            transaction["id"].as_str().unwrap(),
            &format!(
                "observation_id={}",
                detail["observations"][1]["id"].as_str().unwrap()
            ),
        ),
        (
            "reconciliation.exception_opened",
            "reconciliation_exception",
            exception["exception_id"].as_str().unwrap(),
            "amount_minor",
        ),
        (
            "recovery.event_recorded",
            "recovery_event",
            refund["id"].as_str().unwrap(),
            "kind=refund amount_minor=100 currency=INR",
        ),
    ];
    assert_eq!(events.len(), expected.len());
    let mut previous_hash = "0".repeat(64);
    for (index, (event, (action, kind, id, detail))) in events.iter().zip(expected).enumerate() {
        let sequence = index + 1;
        let actor = "demo-investigator";
        assert_eq!(event["sequence"], sequence);
        assert_eq!(event["actor_id"], actor);
        assert_eq!(event["action"], action);
        assert_eq!(event["target_kind"], kind);
        assert_eq!(event["target_id"], id);
        assert_eq!(event["detail"], detail);
        assert_eq!(event["previous_hash"], previous_hash);
        assert_eq!(event["request_id"], Value::Null);
        let canonical = [
            previous_hash.as_str(),
            &sequence.to_string(),
            actor,
            action,
            kind,
            id,
            detail,
            event["created_at"].as_str().unwrap(),
        ]
        .map(|field| format!("{}:{field}", field.len()))
        .join("|");
        previous_hash = hex::encode(Sha256::digest(canonical));
        assert_eq!(event["event_hash"], previous_hash);
    }
    let verified = value!({"valid": true, "events": events.len()});
    assert_eq!(get(&app, &case, "audit/verify").await, verified);
    let response = request(
        &app,
        "GET",
        &format!("{base}/audit/verify"),
        INVESTIGATOR,
        "",
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json(response).await, verified);
}

#[tokio::test]
async fn audit_paginates_and_keeps_case_chains_independent() {
    let (app, pool) = fixture().await;
    let first = create_case(&app).await;
    let second = create_case(&app).await;
    investigation_support::upload(&app, &first, "one.txt", "One").await;
    let page = get(&app, &first, "audit?limit=1").await;
    assert_eq!(page["events"].as_array().unwrap().len(), 1);
    assert_eq!(page["events"][0]["sequence"], 1);
    assert_eq!(page["next_after"], 1);
    let page = get(&app, &first, "audit?after=1&limit=1").await;
    assert_eq!(page["events"].as_array().unwrap().len(), 1);
    assert_eq!(page["events"][0]["sequence"], 2);
    assert_eq!(page["next_after"], Value::Null);
    assert_eq!(
        get(&app, &first, "audit?after=2").await,
        value!({"events":[],"next_after":null})
    );
    let page = get(&app, &second, "audit").await;
    assert_eq!(page["events"].as_array().unwrap().len(), 1);
    assert_eq!(page["events"][0]["sequence"], 1);
    assert_eq!(page["events"][0]["target_id"], second);
    assert_eq!(page["events"][0]["previous_hash"], "0".repeat(64));
    assert_eq!(
        get(&app, &second, "audit/verify").await,
        value!({"valid":true,"events":1})
    );
    check_membership(&app, &pool, &second, "audit", &page).await;
    remove_membership(&pool, &first).await;
    for route in ["audit", "audit/verify"] {
        let response = request(
            &app,
            "GET",
            &format!("/api/v1/cases/{first}/{route}"),
            INVESTIGATOR,
            "",
        )
        .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
    for query in ["limit=0", "limit=201", "after=-1"] {
        let response = request(
            &app,
            "GET",
            &format!("/api/v1/cases/{second}/audit?{query}"),
            INVESTIGATOR,
            "",
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn audit_triggers_block_edits_and_verify_detects_tampering() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    investigation_support::upload(&app, &case, "note.txt", "Synthetic note").await;
    let update = "UPDATE audit_events SET detail = 'Changed' WHERE sequence = 2";
    for statement in [
        update,
        "DELETE FROM audit_events",
        "INSERT OR REPLACE INTO audit_events SELECT * FROM audit_events",
    ] {
        let error = sqlx::query(statement).execute(&pool).await.unwrap_err();
        assert!(
            error
                .as_database_error()
                .unwrap()
                .message()
                .starts_with("audit ")
        );
    }
    sqlx::query("DROP TRIGGER audit_events_no_update")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(update).execute(&pool).await.unwrap();
    assert_eq!(
        get(&app, &case, "audit/verify").await,
        value!({
            "valid": false, "first_invalid_sequence": 2, "reason": "event hash mismatch"
        })
    );
}

#[tokio::test]
async fn audit_sequence_conflict_returns_unavailable_and_rolls_back() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let base = format!("/api/v1/cases/{case}");
    // Inject a competing row during the insert to exercise the sequence PK fallback.
    sqlx::query("DROP TRIGGER audit_events_no_replace")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "CREATE TRIGGER test_audit_conflict BEFORE INSERT ON audit_events
         WHEN NEW.detail <> 'test conflict'
         BEGIN
             INSERT INTO audit_events SELECT NEW.organization_id, NEW.case_id, NEW.sequence,
                 NEW.id, NEW.actor_id, NEW.action, NEW.target_kind, NEW.target_id, 'test conflict',
                 NEW.request_id, NEW.previous_hash, NEW.event_hash, NEW.created_at;
         END",
    )
    .execute(&pool)
    .await
    .unwrap();
    ingest(
        &app,
        &base,
        "Synthetic note",
        StatusCode::SERVICE_UNAVAILABLE,
    )
    .await;
    assert_eq!(get(&app, &case, "evidence").await, value!([]));
    assert_eq!(
        get(&app, &case, "audit/verify").await,
        value!({"valid":true,"events":1})
    );
    sqlx::query("DROP TRIGGER test_audit_conflict")
        .execute(&pool)
        .await
        .unwrap();
    ingest(&app, &base, "Synthetic note", StatusCode::CREATED).await;
    assert_eq!(
        get(&app, &case, "audit/verify").await,
        value!({"valid":true,"events":2})
    );
}
