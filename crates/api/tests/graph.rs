mod investigation_support;

use investigation_support::{check_membership, create_case, fixture, get, upload};
use serde_json::json;

#[tokio::test]
async fn graph_keeps_evidence_separate_and_links_each_identifier_to_its_sources() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other = create_case(&app).await;
    let first = upload(
        &app,
        &case,
        "first.txt",
        "A@Example.com b@example.com\nb@example.com",
    )
    .await;
    let second = upload(&app, &case, "second.txt", "a@example.com").await;
    let isolated = upload(&app, &case, "isolated.txt", "Synthetic notes").await;
    upload(&app, &other, "other.txt", "b@example.com").await;

    let graph = get(&app, &case, "graph").await;
    let nodes = graph["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 5);
    for (id, name) in [
        (&first, "first.txt"),
        (&second, "second.txt"),
        (&isolated, "isolated.txt"),
    ] {
        assert!(
            nodes.contains(
                &json!({"id": format!("evidence:{id}"), "kind": "evidence", "label": name})
            )
        );
    }
    for (value, shared) in [("a@example.com", true), ("b@example.com", false)] {
        assert!(nodes.contains(&json!({
            "id": format!("identifier:email:{value}"), "kind": "identifier", "label": value, "shared": shared
        })));
    }

    let edges = graph["edges"].as_array().unwrap();
    assert_eq!(edges.len(), 4);
    for (id, sources) in [
        (
            &first,
            &[
                ("a@example.com", 0),
                ("b@example.com", 0),
                ("b@example.com", 1),
            ][..],
        ),
        (&second, &[("a@example.com", 0)][..]),
    ] {
        let detail = get(&app, &case, &format!("evidence/{id}")).await;
        for &(value, index) in sources {
            let observation = &detail["observations"][index];
            assert!(edges.contains(&json!({
                "source": format!("evidence:{id}"), "target": format!("identifier:email:{value}"),
                "observation_id": observation["id"], "locator": observation["locator"]
            })));
        }
    }
    check_membership(&app, &pool, &case, "graph", &graph).await;
}
