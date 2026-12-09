#[allow(dead_code)]
mod investigation_support;

use axum::{Router, http::StatusCode, response::Response};
use forensiciq_api::{AppState, DemoCredentials, app};
use investigation_support::{INVESTIGATOR, REVIEWER, create_case, fixture, json, request};
use serde_json::json;

const VICTIM: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
const PORTAL: &str = "/api/v1/victim/complaints";
const STAFF: &str = "/api/v1/complaints";
const OFFICIAL: &str = "not confirmed by this system";
const GUIDANCE: &str = "If money was lost, call 1930 immediately and file at cybercrime.gov.in - ForensicIQ does not file official reports";

async fn expect(
    app: &Router,
    method: &str,
    path: &str,
    token: &str,
    body: &str,
    status: StatusCode,
) -> Response {
    let response = request(app, method, path, token, body).await;
    assert_eq!(response.status(), status, "{method} {path}");
    assert_eq!(response.headers()["cache-control"], "no-store");
    response
}

fn enabled(pool: sqlx::SqlitePool) -> Router {
    let credentials = DemoCredentials::new(INVESTIGATOR.into(), REVIEWER.into())
        .unwrap()
        .with_victim(VICTIM.into())
        .unwrap();
    app(AppState::new(pool, credentials))
}

#[tokio::test]
async fn complaint_and_reviewed_update_flow() {
    let (_, pool) = fixture().await;
    let app = enabled(pool.clone());
    let draft = json(expect(
        &app, "POST", PORTAL, VICTIM,
        r#"{"language":"hi","summary":"Synthetic complaint","incident_at_text":" last Friday? ","amount_minor":2000,"currency":"INR"}"#,
        StatusCode::CREATED,
    ).await).await;
    let id = draft["id"].as_str().unwrap();
    let portal = format!("{PORTAL}/{id}");
    let submit = format!("{portal}/submit");
    let open = format!("{STAFF}/{id}/open-case");

    assert_eq!(draft["status"], "draft");
    assert_eq!(draft["incident_at_text"], " last Friday? ");
    assert_eq!(draft["official_submission"], OFFICIAL);
    let detail = json(expect(&app, "GET", &portal, VICTIM, "", StatusCode::OK).await).await;
    assert_eq!(
        detail["guidance"][0],
        json!({"language":"en", "message":GUIDANCE})
    );
    assert_eq!(detail["guidance"][1]["language"], "hi");
    assert_eq!(detail["official_submission"], OFFICIAL);
    assert_eq!(
        json(expect(&app, "GET", STAFF, REVIEWER, "", StatusCode::OK).await).await["items"],
        json!([])
    );
    expect(&app, "POST", &open, INVESTIGATOR, "", StatusCode::CONFLICT).await;
    expect(&app, "POST", &submit, REVIEWER, "{}", StatusCode::FORBIDDEN).await;
    let submitted = json(
        expect(
            &app,
            "POST",
            &submit,
            VICTIM,
            r#"{"external_reference":"SYNTH-42"}"#,
            StatusCode::OK,
        )
        .await,
    )
    .await;
    assert_eq!(submitted["status"], "submitted");
    assert_eq!(submitted["external_reference"], "SYNTH-42");
    assert_eq!(
        submitted["external_reference_status"],
        "unverified, supplied by complainant"
    );
    assert_eq!(submitted["official_submission"], OFFICIAL);
    expect(&app, "POST", &submit, VICTIM, "{}", StatusCode::CONFLICT).await;
    for token in [INVESTIGATOR, REVIEWER] {
        assert_eq!(
            json(expect(&app, "GET", STAFF, token, "", StatusCode::OK).await).await["items"],
            json!([submitted])
        );
    }
    expect(&app, "GET", STAFF, VICTIM, "", StatusCode::FORBIDDEN).await;
    expect(&app, "POST", &open, REVIEWER, "", StatusCode::FORBIDDEN).await;
    let opened =
        json(expect(&app, "POST", &open, INVESTIGATOR, "", StatusCode::CREATED).await).await;
    let case = opened["case_id"].as_str().unwrap();
    assert_eq!(
        json(expect(&app, "POST", &open, INVESTIGATOR, "", StatusCode::CONFLICT).await).await,
        opened
    );

    let case_path = format!("/api/v1/cases/{case}");
    expect(&app, "GET", &case_path, INVESTIGATOR, "", StatusCode::OK).await;
    expect(&app, "GET", &case_path, VICTIM, "", StatusCode::NOT_FOUND).await;
    let members: Vec<String> =
        sqlx::query_scalar("SELECT actor_id FROM case_members WHERE case_id = ?")
            .bind(case)
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(members, ["demo-investigator"]);

    let updates = format!("{case_path}/updates");
    let body = |message| json!({"complaint_id":id, "message":message, "language":"en"}).to_string();
    expect(
        &app,
        "POST",
        &updates,
        REVIEWER,
        &body("We received your complaint."),
        StatusCode::FORBIDDEN,
    )
    .await;
    expect(
        &app,
        "POST",
        &updates,
        INVESTIGATOR,
        &body("Email third-party@example.test"),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let update = json(
        expect(
            &app,
            "POST",
            &updates,
            INVESTIGATOR,
            &body("We received your complaint."),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    assert_eq!(update["status"], "draft");
    let approve = format!("{updates}/{}/approve", update["id"].as_str().unwrap());
    let detail = json(expect(&app, "GET", &portal, VICTIM, "", StatusCode::OK).await).await;
    assert_eq!(detail["status"], "linked");
    assert_eq!(detail["linked_case_id"], case);
    assert_eq!(detail["updates"], json!([]));
    expect(
        &app,
        "POST",
        &approve,
        INVESTIGATOR,
        "",
        StatusCode::FORBIDDEN,
    )
    .await;
    expect(&app, "POST", &approve, VICTIM, "", StatusCode::FORBIDDEN).await;
    expect(&app, "POST", &approve, REVIEWER, "", StatusCode::NOT_FOUND).await;
    sqlx::query("INSERT INTO case_members VALUES ('forensiciq-demo', ?, 'demo-reviewer')")
        .bind(case)
        .execute(&pool)
        .await
        .unwrap();
    expect(&app, "POST", &approve, REVIEWER, "", StatusCode::NO_CONTENT).await;
    let detail = json(expect(&app, "GET", &portal, VICTIM, "", StatusCode::OK).await).await;
    assert_eq!(detail["updates"].as_array().unwrap().len(), 1);
    assert_eq!(
        detail["updates"][0]["message"],
        "We received your complaint."
    );
    assert!(detail["updates"][0].get("approved_by").is_none());
    assert_eq!(detail["official_submission"], OFFICIAL);
    assert_eq!(detail["guidance"][0]["message"], GUIDANCE);

    let events: Vec<(String, String)> = sqlx::query_as(
        "SELECT action, actor_id FROM audit_events WHERE case_id = ? ORDER BY sequence",
    )
    .bind(case)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        events
            .iter()
            .map(|(action, actor)| (action.as_str(), actor.as_str()))
            .collect::<Vec<_>>(),
        [
            ("case.created", "demo-investigator"),
            ("complaint.linked", "demo-investigator"),
            ("case_update.created", "demo-investigator"),
            ("case_update.approved", "demo-reviewer"),
        ]
    );
}

#[tokio::test]
async fn victims_are_denied_on_all_existing_case_routes() {
    let (_, pool) = fixture().await;
    let app = enabled(pool);
    let case = create_case(&app).await;
    let base = format!("/api/v1/cases/{case}");
    let item = "11111111-1111-4111-8111-111111111111";

    expect(
        &app,
        "GET",
        "/api/v1/cases",
        VICTIM,
        "",
        StatusCode::FORBIDDEN,
    )
    .await;
    expect(
        &app,
        "POST",
        "/api/v1/cases",
        VICTIM,
        r#"{"title":"Synthetic","purpose":"Test"}"#,
        StatusCode::FORBIDDEN,
    )
    .await;
    for suffix in [
        String::new(),
        "/audit".into(),
        "/audit/verify".into(),
        "/requests".into(),
        format!("/requests/{item}"),
        "/tasks".into(),
        "/handover".into(),
        "/manifest".into(),
        "/evidence".into(),
        format!("/evidence/{item}"),
        "/identifiers".into(),
        "/search?q=synthetic".into(),
        "/graph".into(),
        "/timeline".into(),
        "/findings".into(),
        "/gaps".into(),
        "/independence".into(),
        "/transactions".into(),
        "/recovery".into(),
        "/claims".into(),
    ] {
        expect(
            &app,
            "GET",
            &format!("{base}{suffix}"),
            VICTIM,
            "",
            StatusCode::NOT_FOUND,
        )
        .await;
    }
    let mut posts = vec![
        "/requests".into(),
        "/tasks".into(),
        format!("/tasks/{item}/complete"),
        format!("/tasks/{item}/cancel"),
        format!("/evidence/{item}/certificate-draft"),
        "/evidence?filename=synthetic.txt".into(),
        "/ask".into(),
        "/transactions".into(),
        format!("/transactions/{item}/recovery"),
        "/claims".into(),
        format!("/claims/{item}/review"),
        format!("/claims/{item}/revalidate"),
        format!("/observations/{item}/corrections"),
    ];
    posts.extend(
        [
            "submit",
            "decision",
            "mock-send",
            "acknowledge",
            "response",
            "close",
        ]
        .map(|action| format!("/requests/{item}/{action}")),
    );
    for suffix in posts {
        expect(
            &app,
            "POST",
            &format!("{base}{suffix}"),
            VICTIM,
            "{}",
            StatusCode::NOT_FOUND,
        )
        .await;
    }
}

#[tokio::test]
async fn victim_identity_and_complaints_are_scoped_and_validated() {
    let (disabled, pool) = fixture().await;
    expect(
        &disabled,
        "GET",
        PORTAL,
        VICTIM,
        "",
        StatusCode::UNAUTHORIZED,
    )
    .await;
    for invalid in [INVESTIGATOR, REVIEWER, "not-hex"] {
        assert!(
            DemoCredentials::new(INVESTIGATOR.into(), REVIEWER.into())
                .unwrap()
                .with_victim(invalid.into())
                .is_err()
        );
    }

    let app = enabled(pool.clone());
    for token in [INVESTIGATOR, REVIEWER] {
        expect(&app, "GET", PORTAL, token, "", StatusCode::FORBIDDEN).await;
        expect(&app, "POST", PORTAL, token, "{}", StatusCode::FORBIDDEN).await;
    }
    for body in [
        r#"{"language":"fr","summary":"Synthetic"}"#,
        r#"{"language":"en","summary":"Synthetic","amount_minor":0}"#,
        r#"{"language":"en","summary":"Synthetic","amount_minor":-100}"#,
        r#"{"language":"en","summary":"Synthetic","currency":"inr"}"#,
    ] {
        expect(
            &app,
            "POST",
            PORTAL,
            VICTIM,
            body,
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    }
    let other = "22222222-2222-4222-8222-222222222222";
    sqlx::query(
        "INSERT INTO complaints (organization_id, id, complainant_id, language, summary)
         VALUES ('forensiciq-demo', ?, 'other-victim', 'en', 'Synthetic')",
    )
    .bind(other)
    .execute(&pool)
    .await
    .unwrap();
    let other_path = format!("{PORTAL}/{other}");
    expect(&app, "GET", &other_path, VICTIM, "", StatusCode::NOT_FOUND).await;
    expect(
        &app,
        "POST",
        &format!("{other_path}/submit"),
        VICTIM,
        "{}",
        StatusCode::NOT_FOUND,
    )
    .await;

    let own = json(
        expect(
            &app,
            "POST",
            PORTAL,
            VICTIM,
            r#"{"language":"ta","summary":"Synthetic"}"#,
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    let own_path = format!("{PORTAL}/{}", own["id"].as_str().unwrap());
    let detail = json(expect(&app, "GET", &own_path, VICTIM, "", StatusCode::OK).await).await;
    assert!(detail["incident_at_text"].is_null());
    assert_eq!(
        detail["guidance"],
        json!([{"language":"en", "message":GUIDANCE}])
    );
    let list = json(expect(&app, "GET", PORTAL, VICTIM, "", StatusCode::OK).await).await;
    assert_eq!(list["items"], json!([own]));
    assert_eq!(list["official_submission"], OFFICIAL);
    let submitted = json(
        expect(
            &app,
            "POST",
            &format!("{own_path}/submit"),
            VICTIM,
            "{}",
            StatusCode::OK,
        )
        .await,
    )
    .await;
    assert!(submitted["external_reference"].is_null());
    assert_eq!(submitted["official_submission"], OFFICIAL);
}
