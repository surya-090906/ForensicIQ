mod investigation_support;

use axum::{Router, http::StatusCode, response::Response};
use investigation_support::{
    INVESTIGATOR, REVIEWER, check_reviewer, create_case, fixture, get, json, request, upload,
};
use serde_json::{Value, json};

async fn transaction(app: &Router, case: &str, currency: &str, direction: &str) -> String {
    let filename = format!("{currency}-{direction}.txt");
    let evidence_id = upload(app, case, &filename, "Synthetic receipt").await;
    let evidence = get(app, case, &format!("evidence/{evidence_id}")).await;
    let body = json!({
        "provider": "Synthetic Pay",
        "provider_reference": filename,
        "amount_minor": 75000,
        "currency": currency,
        "direction": direction,
        "observation_id": evidence["observations"][0]["id"],
    });
    let response = request(
        app,
        "POST",
        &format!("/api/v1/cases/{case}/transactions"),
        INVESTIGATOR,
        &body.to_string(),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    json(response).await["id"].as_str().unwrap().to_owned()
}

async fn post(app: &Router, case: &str, id: &str, token: &str, body: Value) -> Response {
    request(
        app,
        "POST",
        &format!("/api/v1/cases/{case}/transactions/{id}/recovery"),
        token,
        &body.to_string(),
    )
    .await
}

async fn apply(app: &Router, case: &str, id: &str, body: Value) -> Value {
    let response = post(app, case, id, INVESTIGATOR, body).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    json(response).await
}

fn event(kind: &str, amount_minor: i64) -> Value {
    json!({"kind": kind, "amount_minor": amount_minor})
}

fn reversal(original: &Value) -> Value {
    json!({
        "kind": "reversal",
        "amount_minor": original["amount_minor"],
        "reverses_event_id": original["id"],
    })
}

fn totals(refunded: i64, held: i64) -> Value {
    json!({
        "loss_minor": 75000,
        "refunded_minor": refunded,
        "held_minor": held,
        "outstanding_minor": 75000 - refunded,
        "unaccounted_minor": 75000 - refunded - held,
    })
}

#[tokio::test]
async fn reports_the_blueprint_example_and_reverses_each_event_kind() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let id = transaction(&app, &case, "INR", "debit").await;
    transaction(&app, &case, "USD", "debit").await;
    let refund = apply(&app, &case, &id, event("refund", 15000)).await;
    let before_hold = get(&app, &case, "recovery").await;
    let hold = apply(&app, &case, &id, event("hold", 25000)).await;
    let summary = get(&app, &case, "recovery").await;
    let expected = json!({
        "loss_minor": 75000, "refunded_minor": 15000, "held_minor": 25000,
        "outstanding_minor": 60000, "unaccounted_minor": 35000,
    });
    assert_eq!(
        summary["totals_by_currency"],
        json!({"INR": expected, "USD": totals(0, 0)})
    );
    assert_eq!(
        before_hold["totals_by_currency"]["INR"]["outstanding_minor"],
        60000
    );
    let row = summary["transactions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["transaction_id"] == id.as_str())
        .unwrap();
    let mut expected_row = expected;
    expected_row["transaction_id"] = json!(id);
    expected_row["currency"] = json!("INR");
    assert_eq!(row, &expected_row);

    let release = apply(&app, &case, &id, event("release", 10000)).await;
    assert_eq!(
        get(&app, &case, "recovery").await["totals_by_currency"]["INR"],
        totals(15000, 15000)
    );
    for (original, refunded, held) in [(&release, 15000, 25000), (&hold, 15000, 0), (&refund, 0, 0)]
    {
        let reversed = apply(&app, &case, &id, reversal(original)).await;
        assert_eq!(reversed["reverses_event_id"], original["id"]);
        assert_eq!(reversed["currency"], "INR");
        assert_eq!(
            get(&app, &case, "recovery").await["totals_by_currency"]["INR"],
            totals(refunded, held)
        );
    }
}

#[tokio::test]
async fn rejects_inconsistent_allocations_without_changing_totals() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let id = transaction(&app, &case, "INR", "debit").await;
    let credit = transaction(&app, &case, "INR", "credit").await;
    assert_eq!(
        post(&app, &case, &credit, INVESTIGATOR, event("refund", 1))
            .await
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let hold = apply(&app, &case, &id, event("hold", 25000)).await;
    let release = apply(&app, &case, &id, event("release", 20000)).await;
    let refund = apply(&app, &case, &id, event("refund", 70000)).await;
    apply(&app, &case, &id, reversal(&refund)).await;
    apply(&app, &case, &id, event("refund", 70000)).await;
    let before = get(&app, &case, "recovery").await;
    assert_eq!(before["totals_by_currency"]["INR"], totals(70000, 5000));
    let mut wrong_amount = reversal(&release);
    wrong_amount["amount_minor"] = json!(1);
    for (body, rule) in [
        (
            event("refund", 75001),
            "refunded amount must be between zero and loss",
        ),
        (
            event("refund", 1),
            "refunded amount plus held amount cannot exceed loss",
        ),
        (event("release", 5001), "held amount below zero"),
        (reversal(&hold), "held amount below zero"),
        (
            reversal(&release),
            "refunded amount plus held amount cannot exceed loss",
        ),
        (reversal(&refund), "unreversed"),
        (wrong_amount, "must match"),
    ] {
        let response = post(&app, &case, &id, INVESTIGATOR, body).await;
        assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert!(
            json(response).await["error"]
                .as_str()
                .unwrap()
                .contains(rule)
        );
    }
    assert_eq!(
        post(
            &app,
            &case,
            &id,
            INVESTIGATOR,
            json!({"kind": "hold", "amount_minor": 1, "currency": "USD"})
        )
        .await
        .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(get(&app, &case, "recovery").await, before);
}

#[tokio::test]
async fn scopes_reads_writes_and_reversal_targets() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other_case = create_case(&app).await;
    let id = transaction(&app, &case, "INR", "debit").await;
    let local_other = transaction(&app, &case, "USD", "debit").await;
    let foreign_id = transaction(&app, &other_case, "INR", "debit").await;
    let foreign = apply(&app, &other_case, &foreign_id, event("refund", 1)).await;
    let other = apply(&app, &case, &local_other, event("hold", 1)).await;
    let expected = get(&app, &case, "recovery").await;

    assert_eq!(
        post(&app, &case, &id, REVIEWER, event("refund", 1))
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    check_reviewer(&app, &pool, &case, "recovery", &expected).await;
    assert_eq!(
        post(&app, &case, &id, REVIEWER, event("refund", 1))
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        post(&app, &case, &foreign_id, INVESTIGATOR, event("refund", 1))
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    for original in [&foreign, &other] {
        assert_eq!(
            post(&app, &case, &id, INVESTIGATOR, reversal(original))
                .await
                .status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    assert_eq!(get(&app, &case, "recovery").await, expected);
}

#[tokio::test]
async fn valid_operations_preserve_allocation_conservation() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let id = transaction(&app, &case, "INR", "debit").await;
    let (mut refunded, mut held) = (0, 0);
    let mut seed = 0x8bc4_219f_u64;
    for _ in 0..128 {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        let free = 75000 - refunded - held;
        let (kind, limit) = match (seed >> 32) % 3 {
            0 => ("refund", free),
            1 => ("hold", free),
            _ => ("release", held),
        };
        if limit == 0 {
            continue;
        }
        let amount = 1 + ((seed >> 40) as i64 % limit.min(1000));
        apply(&app, &case, &id, event(kind, amount)).await;
        match kind {
            "refund" => refunded += amount,
            "hold" => held += amount,
            _ => held -= amount,
        }
        let summary = get(&app, &case, "recovery").await;
        let actual = &summary["totals_by_currency"]["INR"];
        assert!(
            actual["refunded_minor"].as_i64().unwrap() + actual["held_minor"].as_i64().unwrap()
                <= actual["loss_minor"].as_i64().unwrap()
        );
        assert_eq!(actual, &totals(refunded, held));
    }
}
