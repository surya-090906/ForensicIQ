mod investigation_support;

use axum::http::{StatusCode, header};
use investigation_support::{
    INVESTIGATOR, REVIEWER, check_reviewer, create_case, fixture, get, json as response_json,
    request, upload,
};
use serde_json::json;

#[tokio::test]
async fn revalidation_restores_review_and_a_later_correction_blocks_approval() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other = create_case(&app).await;
    let evidence = upload(&app, &case, "notes.txt", "Synthetic note").await;
    let evidence = get(&app, &case, &format!("evidence/{evidence}")).await;
    let observation = evidence["observations"][0]["id"].as_str().unwrap();
    let claims = format!("/api/v1/cases/{case}/claims");
    let response = request(
        &app,
        "POST",
        &claims,
        INVESTIGATOR,
        &json!({
            "proposition": "A synthetic note was supplied",
            "kind": "observation",
            "sources": [{"observation_id": observation, "role": "supports"}]
        })
        .to_string(),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let claim = response_json(response).await;
    let id = claim["id"].as_str().unwrap();
    let revalidate = format!("{claims}/{id}/revalidate");
    let reason = r#"{"reason":"Confirmed corrected source"}"#;
    let cross_case = format!("/api/v1/cases/{other}/claims/{id}/revalidate");
    let unknown = format!("{claims}/{}/revalidate", uuid::Uuid::new_v4());

    assert_eq!(
        request(&app, "POST", &revalidate, REVIEWER, reason)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    check_reviewer(&app, &pool, &case, "claims", &json!([claim])).await;
    for (path, token, status) in [
        (revalidate.as_str(), REVIEWER, StatusCode::FORBIDDEN),
        (revalidate.as_str(), INVESTIGATOR, StatusCode::CONFLICT),
        (cross_case.as_str(), INVESTIGATOR, StatusCode::NOT_FOUND),
        (unknown.as_str(), INVESTIGATOR, StatusCode::NOT_FOUND),
    ] {
        assert_eq!(
            request(&app, "POST", path, token, reason).await.status(),
            status
        );
    }

    let correction = format!("/api/v1/cases/{case}/observations/{observation}/corrections");
    let correction_body = r#"{"content":"Corrected note","reason":"Synthetic correction"}"#;
    assert_eq!(
        request(&app, "POST", &correction, INVESTIGATOR, correction_body)
            .await
            .status(),
        StatusCode::CREATED
    );
    let stale = &get(&app, &case, "claims").await[0];
    assert_eq!(stale["status"], "stale");
    assert_eq!(stale["review_count"], 0);
    for invalid in [
        json!({"reason": ""}),
        json!({"reason": "x".repeat(501)}),
        json!({"reason": "Synthetic reason", "actor_id": "forged"}),
    ] {
        assert_eq!(
            request(
                &app,
                "POST",
                &revalidate,
                INVESTIGATOR,
                &invalid.to_string()
            )
            .await
            .status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    let response = request(&app, "POST", &revalidate, INVESTIGATOR, reason).await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let draft = &get(&app, &case, "claims").await[0];
    assert_eq!(draft["status"], "draft");
    assert_eq!(draft["version"], 3);
    assert!(draft["stale_reason"].is_null());
    assert!(draft["reviewed_by"].is_null());
    assert!(draft["reviewed_at"].is_null());
    assert_eq!(draft["review_count"], 1);
    let history = sqlx::query_as::<_, (i64, String, String, String)>(
        "SELECT sequence, decision, reason, actor_id FROM claim_reviews",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        history,
        (
            1,
            "revalidated".into(),
            "Confirmed corrected source".into(),
            "demo-investigator".into()
        )
    );

    let review = format!("{claims}/{id}/review");
    let approve = r#"{"decision":"approve","reason":"Reviewed corrected source"}"#;
    assert_eq!(
        request(&app, "POST", &review, REVIEWER, approve)
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let approved = &get(&app, &case, "claims").await[0];
    assert_eq!(approved["status"], "approved");
    assert_eq!(approved["review_count"], 2);
    assert_eq!(
        request(&app, "POST", &correction, INVESTIGATOR, correction_body)
            .await
            .status(),
        StatusCode::CREATED
    );
    let stale = &get(&app, &case, "claims").await[0];
    assert_eq!(stale["status"], "stale");
    let response = request(&app, "POST", &review, REVIEWER, approve).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(
        response_json(response).await,
        json!({"blocked_by": ["stale", "source_revision_changed"]})
    );
    assert_eq!(&get(&app, &case, "claims").await[0], stale);
}
