mod investigation_support;

use axum::http::{StatusCode, header};
use investigation_support::{
    INVESTIGATOR, REVIEWER, check_reviewer, create_case, fixture, get, json as response_json,
    request, upload,
};
use serde_json::json;

#[tokio::test]
async fn corrections_preserve_original_and_mark_every_citing_claim_stale() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let evidence = upload(&app, &case, "notes.txt", "Synthetic original").await;
    let evidence_route = format!("evidence/{evidence}");
    let original = get(&app, &case, &evidence_route).await;
    let observation = original["observations"][0]["id"].as_str().unwrap();
    let claims_path = format!("/api/v1/cases/{case}/claims");
    let mut citing_ids = Vec::new();
    for role in ["supports", "contradicts"] {
        let body = json!({
            "proposition": "Synthetic claim", "kind": "inference",
            "sources": [{"observation_id": observation, "role": role}]
        });
        let response = request(&app, "POST", &claims_path, INVESTIGATOR, &body.to_string()).await;
        assert_eq!(response.status(), StatusCode::CREATED);
        citing_ids.push(
            response_json(response).await["id"]
                .as_str()
                .unwrap()
                .to_owned(),
        );
    }
    citing_ids.sort_unstable();
    let response = request(
        &app,
        "POST",
        &claims_path,
        INVESTIGATOR,
        r#"{"proposition":"Unrelated claim","kind":"inference","sources":[]}"#,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let unrelated = response_json(response).await;
    let path = format!("/api/v1/cases/{case}/observations/{observation}/corrections");

    for (revision, content, reason) in [
        (1, "Synthetic correction", "First reason"),
        (2, "Synthetic follow-up", "Second reason"),
    ] {
        let body = json!({"content": content, "reason": reason}).to_string();
        let response = request(&app, "POST", &path, INVESTIGATOR, &body).await;
        assert_eq!(response.status(), StatusCode::CREATED);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(
            response_json(response).await,
            json!({
                "observation_id": observation, "revision": revision, "stale_claim_ids": citing_ids
            })
        );

        let claims = get(&app, &case, "claims").await;
        let claims = claims.as_array().unwrap();
        assert_eq!(claims.len(), 3);
        for id in &citing_ids {
            let claim = claims
                .iter()
                .find(|claim| claim["id"].as_str() == Some(id.as_str()))
                .unwrap();
            assert_eq!(claim["status"], "stale");
            assert_eq!(claim["stale_reason"], reason);
            assert_eq!(claim["version"], revision + 1);
            assert_eq!(claim["sources"][0]["revision"], revision);
        }
        assert!(claims.contains(&unrelated));
        assert_eq!(get(&app, &case, &evidence_route).await, original);
    }

    let revisions = sqlx::query_as::<_, (i64, String, String, String)>(
        "SELECT revision, content, reason, actor_id FROM observation_revisions ORDER BY revision",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        revisions,
        [
            (
                1,
                "Synthetic correction".to_owned(),
                "First reason".to_owned(),
                "demo-investigator".to_owned()
            ),
            (
                2,
                "Synthetic follow-up".to_owned(),
                "Second reason".to_owned(),
                "demo-investigator".to_owned()
            ),
        ]
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("PRAGMA foreign_keys")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    assert!(
        sqlx::query("PRAGMA foreign_key_check")
            .fetch_all(&pool)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn corrections_require_investigator_membership_and_a_local_observation() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other_case = create_case(&app).await;
    let evidence = upload(&app, &case, "notes.txt", "Synthetic original").await;
    let original = get(&app, &case, &format!("evidence/{evidence}")).await;
    let observation = original["observations"][0]["id"].as_str().unwrap();
    let path = format!("/api/v1/cases/{case}/observations/{observation}/corrections");
    let foreign_path = format!("/api/v1/cases/{other_case}/observations/{observation}/corrections");
    let body = r#"{"content":"Synthetic correction","reason":"First reason"}"#;

    assert_eq!(
        request(&app, "POST", &path, REVIEWER, body).await.status(),
        StatusCode::NOT_FOUND
    );
    check_reviewer(&app, &pool, &case, "claims", &json!([])).await;
    assert_eq!(
        request(&app, "POST", &path, REVIEWER, body).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        request(&app, "POST", &foreign_path, INVESTIGATOR, body)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    for invalid in [
        json!({"content": "", "reason": "Reason"}),
        json!({"content": "Correction", "reason": "a".repeat(501)}),
        json!({"content": "a".repeat(10001), "reason": "Reason"}),
        json!({"content": "Correction", "reason": "Reason", "extra": true}),
    ] {
        assert_eq!(
            request(&app, "POST", &path, INVESTIGATOR, &invalid.to_string())
                .await
                .status(),
            StatusCode::UNPROCESSABLE_ENTITY,
        );
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM observation_revisions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0,
    );
}
