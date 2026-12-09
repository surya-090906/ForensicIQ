#[allow(dead_code)]
mod investigation_support;

use axum::http::StatusCode;
use investigation_support::{
    INVESTIGATOR, REVIEWER, check_reviewer, create_case, fixture, get, json, request,
};
use serde_json::json;

#[tokio::test]
async fn task_workflow_enforces_scope_ownership_and_dependencies() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let base = format!("/api/v1/cases/{case}/tasks");
    let create = async |actor, body: serde_json::Value, status| {
        let response = request(&app, "POST", &base, actor, &body.to_string()).await;
        assert_eq!(response.status(), status);
        response
    };
    create(
        REVIEWER,
        json!({"title": "Unavailable"}),
        StatusCode::NOT_FOUND,
    )
    .await;
    check_reviewer(&app, &pool, &case, "tasks", &json!({"items": []})).await;

    for body in [
        json!({"title": "Invalid", "due_at": "2026-02-30T00:00:00Z"}),
        json!({"title": "Unknown offset", "due_at": "2026-03-01T00:00:00"}),
        json!({"title": "Unknown offset", "due_at": "2026-03-01T00:00:00-00:00"}),
        json!({"title": "Invalid", "assignee_id": "other"}),
    ] {
        create(INVESTIGATOR, body, StatusCode::UNPROCESSABLE_ENTITY).await;
    }
    let first = json(
        create(
            INVESTIGATOR,
            json!({"title": "Check receipt", "due_at": "2026-03-02T01:00:00+02:00"}),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    let first_id = first["id"].as_str().unwrap();
    let second = json(
        create(
            REVIEWER,
            json!({"title": "Review receipt", "due_at": "2026-03-01T23:30:00Z",
            "assignee_id": "demo-investigator", "depends_on_task_id": first_id}),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    let second_id = second["id"].as_str().unwrap();
    let third = json(
        create(
            INVESTIGATOR,
            json!({"title": "Optional follow-up"}),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    let third_id = third["id"].as_str().unwrap();
    assert_eq!(
        get(&app, &case, "tasks").await["items"],
        json!([first, second, third])
    );
    assert_eq!(
        get(&app, &case, "tasks?status=open&assignee=demo-investigator").await["items"],
        json!([second])
    );
    for query in ["status=closed", "assignee=other"] {
        assert_eq!(
            request(&app, "GET", &format!("{base}?{query}"), INVESTIGATOR, "")
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
    let change = async |id: &str, action: &str, actor, status| {
        let response = request(&app, "POST", &format!("{base}/{id}/{action}"), actor, "").await;
        assert_eq!(response.status(), status);
        response
    };
    change(first_id, "complete", REVIEWER, StatusCode::FORBIDDEN).await;
    let blocked = change(second_id, "complete", INVESTIGATOR, StatusCode::CONFLICT).await;
    assert_eq!(json(blocked).await, json!({"blocked_by": first_id}));
    let error = sqlx::query("UPDATE tasks SET status = 'done' WHERE id = ?")
        .bind(second_id)
        .execute(&pool)
        .await
        .unwrap_err();
    assert_eq!(
        error.as_database_error().unwrap().message(),
        "task dependency is not done"
    );

    change(first_id, "complete", INVESTIGATOR, StatusCode::NO_CONTENT).await;
    change(second_id, "complete", INVESTIGATOR, StatusCode::NO_CONTENT).await;
    change(second_id, "cancel", REVIEWER, StatusCode::CONFLICT).await;
    change(third_id, "cancel", INVESTIGATOR, StatusCode::NO_CONTENT).await;
    change(third_id, "complete", INVESTIGATOR, StatusCode::CONFLICT).await;

    let done = get(&app, &case, "tasks?status=done").await;
    assert_eq!(done["items"].as_array().unwrap().len(), 2);
    assert_eq!(done["items"][1]["id"], second_id);
    assert!(done["items"][1]["completed_at"].is_string());
    let cancelled = get(&app, &case, "tasks?status=cancelled").await;
    assert_eq!(cancelled["items"][0]["id"], third_id);
    assert!(cancelled["items"][0]["completed_at"].is_null());

    let other = create_case(&app).await;
    assert_eq!(get(&app, &other, "tasks").await["items"], json!([]));
    assert_eq!(
        request(
            &app,
            "POST",
            &format!("/api/v1/cases/{other}/tasks/{first_id}/complete"),
            INVESTIGATOR,
            ""
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        request(
            &app,
            "POST",
            &format!("/api/v1/cases/{other}/tasks"),
            INVESTIGATOR,
            &json!({"title": "Cross-case dependency", "depends_on_task_id": first_id}).to_string()
        )
        .await
        .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let audit = get(&app, &case, "audit").await;
    let events: Vec<_> = audit["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["target_kind"] == "task")
        .map(|event| {
            (
                event["action"].as_str().unwrap(),
                event["target_id"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        events,
        [
            ("task.created", first_id),
            ("task.created", second_id),
            ("task.created", third_id),
            ("task.completed", first_id),
            ("task.completed", second_id),
            ("task.cancelled", third_id),
        ]
    );
    assert_eq!(get(&app, &case, "audit/verify").await["valid"], true);
}

#[tokio::test]
async fn list_limits_ordered_results_to_200() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    sqlx::query(
        "WITH RECURSIVE numbers(n) AS (
             SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 201
         )
         INSERT INTO tasks (organization_id, case_id, id, title, created_by, created_at)
         SELECT 'forensiciq-demo', ?, printf('%03d', n), 'Synthetic check',
                'demo-investigator', '2026-01-01T00:00:00Z'
         FROM numbers ORDER BY n DESC",
    )
    .bind(&case)
    .execute(&pool)
    .await
    .unwrap();
    let result = get(&app, &case, "tasks").await;
    let items = result["items"].as_array().unwrap();
    assert_eq!(items.len(), 200);
    assert_eq!(items[0]["id"], "001");
    assert_eq!(items[199]["id"], "200");
}
