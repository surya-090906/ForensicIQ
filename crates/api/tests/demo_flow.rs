#[allow(dead_code)]
mod investigation_support;

use std::{path::PathBuf, sync::Arc};

use axum::{Router, http::StatusCode};
use forensiciq_api::{AppState, DemoCredentials, FsEvidenceStore, app, migrate};
use investigation_support::{INVESTIGATOR, REVIEWER, create_case, get, json as payload, request};
use serde_json::{Value, json};
use sqlx::sqlite::SqlitePoolOptions;
use uuid::Uuid;

const RECEIPT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../fixtures/synthetic/receipt.csv"
));
const COPY: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../fixtures/synthetic/receipt-copy.csv"
));
const BANK: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../fixtures/synthetic/bank-statement.csv"
));
const CHAT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../fixtures/synthetic/chat-notes.txt"
));

// The fixture uses whole rupees. The API takes paise.
const PAISE: i64 = 100;
const LOSS: i64 = 75_000 * PAISE;
const PHONE: &str = "+919000011111";
const IP: &str = "203.0.113.10";

struct EvidenceDirectory(PathBuf);

impl Drop for EvidenceDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Demo {
    app: Router,
    case: String,
}

impl Demo {
    async fn get(&self, route: &str) -> Value {
        get(&self.app, &self.case, route).await
    }

    // There is no single-claim route, so read the claim from the list.
    async fn claim_status(&self, claim_id: &str) -> Value {
        let claims = self.get("claims").await;
        items(&claims)
            .iter()
            .find(|claim| id(claim) == claim_id)
            .unwrap()["status"]
            .clone()
    }

    async fn post(&self, route: &str, actor: &str, body: Value, status: StatusCode) -> Value {
        let response = request(
            &self.app,
            "POST",
            &format!("/api/v1/cases/{}/{route}", self.case),
            actor,
            &body.to_string(),
        )
        .await;
        assert_eq!(response.status(), status, "{route}");
        if status == StatusCode::NO_CONTENT {
            Value::Null
        } else {
            payload(response).await
        }
    }

    async fn ingest(&self, filename: &str, contents: &str) -> Value {
        let response = request(
            &self.app,
            "POST",
            &format!("/api/v1/cases/{}/evidence?filename={filename}", self.case),
            INVESTIGATOR,
            contents,
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED, "{filename}");
        let uploaded = payload(response).await;
        self.get(&format!("evidence/{}", id(&uploaded))).await
    }

    async fn transaction(&self, observation: &str, amount: i64, status: StatusCode) -> Value {
        self.post(
            "transactions",
            INVESTIGATOR,
            json!({
                "provider": "Synthetic Pay", "provider_reference": "UPI-DEMO-0001",
                "currency": "INR", "direction": "debit", "amount_minor": amount,
                "observation_id": observation,
            }),
            status,
        )
        .await
    }
}

fn id(value: &Value) -> &str {
    value["id"].as_str().unwrap()
}

fn items(value: &Value) -> &[Value] {
    value.as_array().unwrap()
}

fn observation<'a>(evidence: &'a Value, locator: &str) -> &'a Value {
    items(&evidence["observations"])
        .iter()
        .find(|row| row["locator"] == locator)
        .unwrap()
}

fn assert_evidence_ids(rows: &[Value], expected: &[&str]) {
    let mut actual: Vec<_> = rows
        .iter()
        .map(|row| row["evidence_id"].as_str().unwrap())
        .collect();
    actual.sort_unstable();
    let mut expected = expected.to_vec();
    expected.sort_unstable();
    assert_eq!(actual, expected);
}

fn has_gap(gaps: &Value, rule: &str, subject: &str) -> bool {
    items(&gaps["gaps"])
        .iter()
        .any(|gap| gap["rule_id"] == rule && gap["subject_id"] == subject)
}

#[tokio::test]
async fn synthetic_demo_runs_offline_through_handover() {
    let directory =
        EvidenceDirectory(std::env::temp_dir().join(format!("forensiciq-demo-{}", Uuid::new_v4())));
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    migrate(&pool).await.unwrap();
    let credentials = DemoCredentials::new(INVESTIGATOR.into(), REVIEWER.into()).unwrap();
    let app = app(AppState::new_with_store(
        pool.clone(),
        credentials,
        Arc::new(FsEvidenceStore::new(&directory.0)),
    ));
    let case = create_case(&app).await;
    let demo = Demo { app, case };
    sqlx::query(
        "INSERT INTO case_members (organization_id, case_id, actor_id)
                 VALUES ('forensiciq-demo', ?, 'demo-reviewer')",
    )
    .bind(&demo.case)
    .execute(&pool)
    .await
    .unwrap();

    let receipt = demo.ingest("receipt.csv", RECEIPT).await;
    let copy = demo.ingest("receipt-copy.csv", COPY).await;
    assert_eq!(receipt["sha256"], copy["sha256"]);
    assert_ne!(id(&receipt), id(&copy));
    for evidence in [&receipt, &copy] {
        let custody = items(&evidence["custody_events"]);
        assert_eq!(custody.len(), 1);
        assert_eq!(custody[0]["kind"], "collected");
    }
    let independence = demo.get("independence").await;
    let groups = items(&independence["groups"]);
    assert_eq!(groups.len(), 1);
    let mut receipt_ids = [id(&receipt), id(&copy)];
    receipt_ids.sort_unstable();
    assert_eq!(groups[0]["sha256"], receipt["sha256"]);
    assert_eq!(groups[0]["evidence_ids"], json!(receipt_ids));
    assert_eq!(groups[0]["copies"], 2);
    assert_eq!(groups[0]["independent_origin"], "unverified");
    assert!(
        independence["limitations"]
            .as_str()
            .unwrap()
            .contains("origin not verified")
    );

    let receipt_row = observation(&receipt, "row:2");
    let copy_row = observation(&copy, "row:2");
    let claim = demo
        .post(
            "claims",
            INVESTIGATOR,
            json!({
                "kind": "observation", "proposition": "The receipt records a payment of INR 75000.",
                "sources": [{"observation_id": id(receipt_row), "role": "supports"}],
            }),
            StatusCode::CREATED,
        )
        .await;
    let claim_id = id(&claim);
    let claim_route = format!("claims/{claim_id}");
    let transaction = demo
        .transaction(id(receipt_row), LOSS, StatusCode::CREATED)
        .await;
    let transaction_id = id(&transaction);
    assert_eq!(transaction["source_count"], 1);
    let attached = demo.transaction(id(copy_row), LOSS, StatusCode::OK).await;
    assert_eq!(id(&attached), transaction_id);
    assert_eq!(attached["source_count"], 2);
    assert_eq!(
        demo.get("transactions").await["transactions"],
        json!([attached])
    );
    let gaps = demo.get("gaps").await;
    assert!(has_gap(&gaps, "single-source-claim", claim_id));
    assert!(has_gap(&gaps, "transaction-copies-only", transaction_id));

    let bank = demo.ingest("bank-statement.csv", BANK).await;
    let chat = demo.ingest("chat-notes.txt", CHAT).await;
    let phones = demo
        .get("identifiers?kind=phone&value=%2B919000011111")
        .await;
    assert_evidence_ids(
        items(&phones["items"]),
        &[id(&receipt), id(&copy), id(&chat)],
    );
    let ips = demo.get("identifiers?kind=ipv4&value=203.0.113.10").await;
    let ip_items = items(&ips["items"]);
    assert_evidence_ids(ip_items, &[id(&bank), id(&bank), id(&chat)]);

    let graph = demo.get("graph").await;
    let nodes = items(&graph["nodes"]);
    assert!(nodes.iter().all(|node| node["kind"] != "person"));
    for identifier in [PHONE, IP] {
        assert!(nodes.iter().any(|node| node["kind"] == "identifier"
            && node["label"] == identifier
            && node["shared"] == true));
    }
    let timeline = demo.get("timeline").await;
    let events = items(&timeline["events"]);
    assert_eq!(events.len(), 7);
    for (event, raw, utc) in [
        (
            &events[0],
            "2026-03-01T10:15:04+05:30",
            "2026-03-01T04:45:04Z",
        ),
        (
            &events[1],
            "2026-03-02T09:00:00+05:30",
            "2026-03-02T03:30:00Z",
        ),
    ] {
        assert_eq!(event["evidence_id"], id(&bank));
        assert_eq!(event["raw"], raw);
        assert_eq!(event["utc"], utc);
        assert_eq!(event["offset"], "known");
    }
    let unknown = &events[2..];
    assert_evidence_ids(
        unknown,
        &[id(&receipt), id(&receipt), id(&copy), id(&copy), id(&chat)],
    );
    assert!(
        unknown
            .iter()
            .all(|event| event["utc"] == Value::Null && event["offset"] == "unknown")
    );
    let findings = demo.get("findings").await;
    for identifier in [PHONE, IP] {
        assert!(
            items(&findings["findings"])
                .iter()
                .any(|finding| finding["rule_id"] == "shared-identifier"
                    && items(&finding["observed"]).contains(&json!(identifier)))
        );
    }
    assert!(
        items(&findings["findings"])
            .iter()
            .any(|finding| finding["rule_id"] == "timestamp-offset-unknown")
    );

    let bank_row = observation(&bank, "row:2");
    let attached = demo.transaction(id(bank_row), LOSS, StatusCode::OK).await;
    assert_eq!(id(&attached), transaction_id);
    assert_eq!(attached["source_count"], 3);
    assert_evidence_ids(
        items(&attached["sources"]),
        &[id(&receipt), id(&copy), id(&bank)],
    );
    // The API has no claim source-edit route. Seed the statement citation before review.
    sqlx::query("INSERT INTO claim_sources (organization_id, case_id, claim_id, observation_id, role, cited_revision)
                 VALUES ('forensiciq-demo', ?, ?, ?, 'supports', 0)")
        .bind(&demo.case).bind(claim_id).bind(id(bank_row)).execute(&pool).await.unwrap();
    let gaps = demo.get("gaps").await;
    assert!(!has_gap(&gaps, "single-source-claim", claim_id));
    assert!(!has_gap(&gaps, "transaction-copies-only", transaction_id));

    let conflict = demo
        .transaction(id(bank_row), LOSS + PAISE, StatusCode::CONFLICT)
        .await;
    let ledger = demo.get("transactions").await;
    assert_eq!(ledger["transactions"], json!([attached]));
    let exceptions = items(&ledger["open_exceptions"]);
    assert_eq!(exceptions.len(), 1);
    assert_eq!(exceptions[0]["id"], conflict["exception_id"]);
    assert_eq!(exceptions[0]["reason"], "conflicting-duplicate");
    assert_eq!(exceptions[0]["status"], "open");
    assert_eq!(exceptions[0]["detail"], "amount_minor");

    let recovery_route = format!("transactions/{transaction_id}/recovery");
    for (kind, amount) in [("refund", 15_000), ("hold", 25_000)] {
        demo.post(
            &recovery_route,
            INVESTIGATOR,
            json!({"kind": kind, "amount_minor": amount * PAISE}),
            StatusCode::CREATED,
        )
        .await;
    }
    let recovery = demo.get("recovery").await;
    assert_eq!(
        recovery["totals_by_currency"],
        json!({"INR": {
            "loss_minor": LOSS, "refunded_minor": 15_000 * PAISE, "held_minor": 25_000 * PAISE,
            "outstanding_minor": 60_000 * PAISE, "unaccounted_minor": 35_000 * PAISE,
        }})
    );

    let review = format!("{claim_route}/review");
    let approval = json!({"decision": "approve", "reason": "Checked the cited payment records."});
    demo.post(&review, REVIEWER, approval.clone(), StatusCode::NO_CONTENT)
        .await;
    assert_eq!(demo.claim_status(claim_id).await, "approved");
    let correction = demo
        .post(
            &format!("observations/{}/corrections", id(receipt_row)),
            INVESTIGATOR,
            json!({"content": "Receipt records INR 75000 for UPI-DEMO-0001.",
               "reason": "Clarify the payment reference and currency."}),
            StatusCode::CREATED,
        )
        .await;
    assert_eq!(correction["stale_claim_ids"], json!([claim_id]));
    assert_eq!(demo.claim_status(claim_id).await, "stale");
    let blocked = demo
        .post(&review, REVIEWER, approval.clone(), StatusCode::CONFLICT)
        .await;
    assert_eq!(
        blocked["blocked_by"],
        json!(["stale", "source_revision_changed"])
    );
    demo.post(
        &format!("{claim_route}/revalidate"),
        INVESTIGATOR,
        json!({"reason": "Checked the corrected receipt against the bank statement."}),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert_eq!(demo.claim_status(claim_id).await, "draft");
    demo.post(&review, REVIEWER, approval, StatusCode::NO_CONTENT)
        .await;
    assert_eq!(demo.claim_status(claim_id).await, "approved");

    let manifest = demo.get("manifest").await;
    assert_eq!(manifest["all_verified"], true);
    assert_eq!(items(&manifest["items"]).len(), 4);
    // Case, four ingests, three transaction writes, exception, two recovery events,
    // and five claim lifecycle writes. Blocked approval does not append an event.
    assert_eq!(
        demo.get("audit/verify").await,
        json!({"valid": true, "events": 16})
    );
    let handover = demo.get("handover").await;
    assert_eq!(handover["recovery"], recovery["totals_by_currency"]);
    assert_eq!(
        handover["audit"],
        json!({"last_sequence": 16, "chain_valid": true})
    );

    let answer = demo
        .post(
            "ask",
            INVESTIGATOR,
            json!({"question": "UPI-DEMO-0001"}),
            StatusCode::OK,
        )
        .await;
    assert_eq!(answer["mode"], "deterministic");
    assert_eq!(answer["fallback_reason"], "no_provider");
    assert!(items(&answer["citations"]).contains(&json!({
        "evidence_id": id(&bank), "observation_id": id(bank_row), "locator": "row:2",
    })));
    let search = demo.get("search?q=%2B919000011111").await;
    assert_evidence_ids(
        items(&search["identifier_matches"]),
        &[id(&receipt), id(&copy), id(&chat)],
    );
}
