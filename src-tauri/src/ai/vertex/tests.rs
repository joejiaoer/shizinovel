// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::generations::Generations;
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;
use tauri::ipc::{Channel, InvokeResponseBody};

fn account(name: &str) -> VertexServiceAccount {
    serde_json::from_value(json!({
        "project_id": name, "client_email": format!("{name}@test.invalid"), "private_key": "fake"
    }))
    .unwrap()
}

async fn fixture() -> (LlmClient, AppSettings) {
    let client = LlmClient::new();
    let mut settings = AppSettings::default();
    settings.vertex_accounts = vec![account("a"), account("b")];
    for sa in &settings.vertex_accounts {
        client.vertex.lock().await.tokens.insert(
            credential_id(sa),
            CachedToken {
                access_token: format!("token-{}", sa.project_id),
                expires_at: Utc::now().timestamp() + 3600,
            },
        );
    }
    (client, settings)
}

#[test]
fn legacy_settings_and_global_or_regional_urls() {
    let mut sa = account("a");
    assert_eq!(sa.location, "global");
    for region in ["global", " GLOBAL ", ""] {
        sa.location = region.into();
        assert_eq!(model_url(&sa, "models/gemini-4-argon").unwrap(),
            "https://aiplatform.googleapis.com/v1/projects/a/locations/global/publishers/google/models/gemini-4-argon");
    }
    sa.location = "us-central1".into();
    assert_eq!(model_url(&sa, "gemini-3.8-flash").unwrap(),
        "https://us-central1-aiplatform.googleapis.com/v1/projects/a/locations/us-central1/publishers/google/models/gemini-3.8-flash");
    let mut s: AppSettings = serde_json::from_value(json!({"vertex_account":sa})).unwrap();
    assert_eq!(s.vertex_accounts[0].location, "us-central1");
    assert!(s.vertex_retry.rotate && !s.vertex_retry.pvp);
    assert_eq!(s.vertex_retry.wait_seconds, 60);
    assert_eq!(
        resolve_role(&s, "author").unwrap().model,
        "gemini-2.5-flash"
    );
    s.vertex_accounts.push(account("b"));
    s.vertex_model = "gemini-3.8-flash".into();
    s.vertex_retry.pvp = true;
    s.vertex_retry.wait_seconds = 17;
    let mut restored: AppSettings =
        serde_json::from_value(serde_json::to_value(s).unwrap()).unwrap();
    assert_eq!(restored.vertex_accounts.len(), 2);
    assert!(restored.vertex_retry.pvp);
    assert_eq!(restored.vertex_retry.wait_seconds, 17);
    assert_eq!(
        resolve_role(&restored, "author").unwrap().model,
        "gemini-3.8-flash"
    );
    let role = restored.roles.get_mut("author").unwrap();
    role.api_id = Some("__vertex__".into());
    role.model = Some("gemini-4-argon".into());
    assert_eq!(
        resolve_role(&restored, "author").unwrap().model,
        "gemini-4-argon"
    );
    let empty: AppSettings = serde_json::from_value(json!({"vertex_account":null})).unwrap();
    assert!(empty.vertex_accounts.is_empty());
    let old = credential_id(&sa);
    sa.private_key = "changed".into();
    assert_ne!(old, credential_id(&sa));
}

#[tokio::test]
async fn rotation_keeps_correct_token_and_prefers_last_success() {
    let (client, s) = fixture().await;
    let started = Instant::now();
    let value = client
        .with_vertex(&s, |sa, token| async move {
            assert_eq!(token, format!("token-{}", sa.project_id));
            if sa.project_id == "a" {
                return Err(ApiError::status(503, "busy".into()));
            }
            Ok(token)
        })
        .await
        .unwrap();
    assert_eq!(value, "token-b");
    assert!(started.elapsed() >= Duration::from_secs(3));
    assert_eq!(
        client
            .with_vertex(&s, |_, token| async { Ok(token) })
            .await
            .unwrap(),
        "token-b"
    );
}

#[tokio::test]
async fn pvp_waits_only_after_the_whole_round_and_resets_at_its_start() {
    let (client, mut s) = fixture().await;
    s.vertex_retry.pvp = true;
    s.vertex_retry.wait_seconds = 1;
    let mut attempts = vec![];
    let times = std::sync::Mutex::new(&mut attempts);
    let value = client
        .with_vertex(&s, |_, token| {
            let mut log = times.lock().unwrap();
            log.push((token.clone(), Instant::now()));
            let index = log.len();
            async move {
                match index {
                    1 => Err(ApiError::status(429, "limited".into())),
                    2 => Err(ApiError::status(503, "busy".into())),
                    _ => Ok(token),
                }
            }
        })
        .await
        .unwrap();
    assert_eq!(value, "token-a");
    assert_eq!(
        attempts.iter().map(|v| v.0.as_str()).collect::<Vec<_>>(),
        ["token-a", "token-b", "token-a"]
    );
    assert!(attempts[1].1 - attempts[0].1 >= Duration::from_secs(3));
    let between = attempts[2].1 - attempts[1].1;
    assert!((Duration::from_secs(1)..Duration::from_secs(4)).contains(&between));
}

#[tokio::test]
async fn pvp_without_rotation_retries_only_429() {
    let (client, mut s) = fixture().await;
    s.vertex_retry.rotate = false;
    s.vertex_retry.pvp = true;
    s.vertex_retry.wait_seconds = 1;
    let calls = AtomicUsize::new(0);
    let result = client
        .with_vertex(&s, |_, token| {
            assert_eq!(token, "token-a");
            let index = calls.fetch_add(1, Ordering::SeqCst);
            async move {
                match index {
                    0 => Err(ApiError::status(429, "limited".into())),
                    1 => Err(ApiError::status(400, "invalid 429".into())),
                    _ => Ok(()),
                }
            }
        })
        .await;
    assert_eq!(result.unwrap_err(), "invalid 429");
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn rotate_once_then_stop_without_pvp() {
    let (client, s) = fixture().await;
    let calls = AtomicUsize::new(0);
    let result = client
        .with_vertex(&s, |_, _| {
            assert!(calls.fetch_add(1, Ordering::SeqCst) < 2);
            async { Err::<(), _>(ApiError::status(429, "limited".into())) }
        })
        .await;
    assert!(result.unwrap_err().contains("limited"));
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn task_stop_interrupts_both_vertex_waits() {
    for pvp in [false, true] {
        let (client, mut s) = fixture().await;
        s.vertex_retry.rotate = !pvp;
        s.vertex_retry.pvp = pvp;
        let jobs = Generations::default();
        let (signal, mut waits) = tokio::sync::mpsc::unbounded_channel();
        let channel = Channel::new(move |message| {
            let InvokeResponseBody::Json(json) = message else {
                panic!()
            };
            let v: serde_json::Value = serde_json::from_str(&json).unwrap();
            if v["stage"] == "vertex_wait" {
                signal.send(v).unwrap();
            }
            Ok(())
        });
        let work = client.with_vertex(&s, |_, _| async {
            Err::<(), _>(ApiError::status(429, "limited".into()))
        });
        tokio::time::timeout(Duration::from_secs(2), async {
            let (out, ()) = tokio::join!(jobs.run(&channel, work), async {
                let event = waits.recv().await.unwrap();
                assert_eq!(event["seconds"], if pvp { 60 } else { 3 });
                assert_eq!(event["pvp"], pvp);
                jobs.stop(channel.id());
            });
            assert_eq!(out.unwrap_err(), "GENERATION_STOPPED");
        })
        .await
        .unwrap();
    }
}
