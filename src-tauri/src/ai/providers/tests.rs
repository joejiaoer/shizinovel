// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::models::PersistedState;
use crate::storage::{export_full_backup_zip, import_full_backup_zip};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::thread;

#[test]
fn library_and_instructions_survive_backup() {
    let mut state = PersistedState::default();
    let settings = &mut state.settings;
    settings.library.editors.truncate(1);
    settings.library.editors[0].name = "新主编".into();
    settings.library.authors[1].style = "对白短促".into();
    settings.library.authors[1].enabled = false;
    settings.library.wanderers.truncate(1);
    settings.library.wanderers[0].focus = "伏笔".into();
    settings
        .instructions
        .insert("reply".into(), "只提问".into());
    settings.media.tts = "gemini".into();
    settings.media.profiles.insert(
        "tts:gemini".into(),
        MediaConfig {
            voice: "Kore".into(),
            ..Default::default()
        },
    );
    let saved = export_full_backup_zip(&state).unwrap();
    let restored = import_full_backup_zip(&saved).unwrap();
    assert_eq!(json!(state.settings), json!(restored.settings));
    assert_eq!(restored.settings.instruction("reply"), "只提问");
    assert_eq!(restored.settings.library.wanderers[0].id, "wander-001");
    for group in ["editors", "authors", "wanderers"] {
        let mut v = json!(state.settings.library);
        v[group] = json!([]);
        state.settings.library = serde_json::from_value(v).unwrap();
        let invalid = export_full_backup_zip(&state).unwrap();
        assert!(import_full_backup_zip(&invalid).is_err());
        state.settings.library = restored.settings.library.clone();
    }
    let defaults: AppSettings = serde_json::from_str("{}").unwrap();
    assert_eq!(defaults.library.wanderers.len(), 50);
    assert!(defaults
        .library
        .editors
        .iter()
        .chain(&defaults.library.authors)
        .all(|p| p.enabled));
    assert!(!defaults.instruction("primary").is_empty());
}

#[test]
fn no_default_chat_messages_or_text_model_for_media() {
    let mut s = AppSettings::default();
    for key in ["image", "tts"] {
        assert!(s.roles[key].prompts.is_empty());
        assert!(resolve_role(&s, key).unwrap().prompts.is_empty());
        assert_ne!(
            media_config(&s, key).unwrap().1.model,
            s.endpoints[0].default_model
        );
    }
    let old = voice_key(&s);
    s.endpoints[0].api_key = "test".into();
    assert_eq!(voice_key(&s), old);
    s.roles.get_mut("tts").unwrap().prompts.push(PromptBlock {
        name: String::new(),
        role: "system".into(),
        content: "nova".into(),
        enabled: true,
    });
    assert_eq!(media_config(&s, "tts").unwrap().1.voice, "alloy");
    assert_eq!(voice_key(&s), old);
    s.media.profiles.insert(
        "tts:".into(),
        MediaConfig {
            voice: "nova".into(),
            ..Default::default()
        },
    );
    assert_eq!(media_config(&s, "tts").unwrap().1.voice, "nova");
    assert_ne!(voice_key(&s), old);
    assert!(url("https://{WorkspaceId}.example.org", "models").is_err());
}

#[test]
fn tts_protocols_and_decoding() {
    let c = MediaConfig {
        model: "test".into(),
        voice: "reader".into(),
        ..Default::default()
    };
    for provider in [
        "openai",
        "gemini",
        "qwen",
        "groq",
        "xai",
        "mimo",
        "volcengine",
        "deepseek",
        "step",
        "minimax",
        "fish",
        "elevenlabs",
    ] {
        let (_, body, _) = speech_body(provider, &c, "小说原文").unwrap();
        assert!(body.to_string().contains("小说原文"));
        assert!(!body.to_string().contains("system"));
    }
    let (_, wav) = audio_bytes(
        "mimo",
        b"data: {\"choices\":[{\"delta\":{\"audio\":{\"data\":\"AAE=\"}}}]}\n\ndata: [DONE]\n",
        "pcm",
        24000,
    )
    .unwrap();
    assert_eq!(&wav[..4], b"RIFF");
    assert_eq!(&wav[44..], &[0, 1]);
    assert_eq!(
        audio_bytes("minimax", br#"{"data":{"audio":"ff002a"}}"#, "mp3", 24000)
            .unwrap()
            .1,
        [255, 0, 42]
    );
    assert!(audio_bytes("qwen", b"data: {}\n", "wav", 24000).is_err());
}

#[tokio::test]
async fn api_protocols_send_only_their_own_fields() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut s = AppSettings::default();
    let base = format!("http://{}", server.local_addr().unwrap());
    s.endpoints[0].base_url = base;
    s.endpoints[0].api_key = "local-test".into();
    s.endpoints[0].default_model = "text".into();
    s.reasoning_levels
        .insert(s.endpoints[0].id.clone(), ReasoningLevel::Medium);
    let worker = thread::spawn(move || {
        for (path, response) in [
            ("GET /models ", json!({"models":[{"name":"models/test"}]})),
            (
                "POST /models/text:generateContent ",
                json!({"candidates":[{"content":{"parts":[{"text":"gemini"}]}}]}),
            ),
            ("POST /messages ", json!({"content":[{"text":"anthropic"}]})),
            (
                "POST /images/generations ",
                json!({"data":[{"b64_json":"QUJD"}]}),
            ),
            ("POST /audio/speech ", json!(null)),
        ] {
            let (mut socket, _) = server.accept().unwrap();
            let mut stream = BufReader::new(&socket);
            let mut header = String::new();
            loop {
                let mut line = String::new();
                assert!(stream.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                header.push_str(&line);
            }
            assert!(header.starts_with(path));
            let headers = header.to_lowercase();
            let size = headers
                .lines()
                .find_map(|s| s.strip_prefix("content-length: "))
                .map(|n| n.parse().unwrap())
                .unwrap_or(0);
            let mut bytes = vec![0u8; size];
            stream.read_exact(&mut bytes).unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            if path.contains("models") {
                assert!(headers.contains("x-goog-api-key: local-test"))
            }
            if path.contains("generateContent") {
                assert_eq!(
                    body["generationConfig"]["thinkingConfig"]["thinkingBudget"],
                    2000
                );
            }
            if path.contains("messages") {
                assert_eq!(body["output_config"]["effort"], "medium");
                assert!(headers.contains("x-api-key: local-test"));
                assert!(body["system"].is_string())
            }
            if path.contains("images") {
                assert_eq!(body["prompt"], "《雨》 · 青春");
                assert!(body.get("messages").is_none())
            }
            if path.contains("speech") {
                assert_eq!(body["input"], "朗读正文");
                assert_eq!(body["voice"], "alloy");
                assert!(body.get("system").is_none())
            }
            let data = if response.is_null() {
                "demo".into()
            } else {
                response.to_string()
            };
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                data.len(),
                data
            )
            .unwrap();
        }
    });
    let client = LlmClient::new();
    let vars = HashMap::from([("title", "雨".to_string()), ("genre", "青春".to_string())]);
    s.endpoints[0].kind = ApiProviderKind::Gemini;
    assert_eq!(client.list_models(&s.endpoints[0]).await.unwrap(), ["test"]);
    assert_eq!(
        client.chat_complete(&s, "fast", &vars, None).await.unwrap(),
        "gemini"
    );
    s.endpoints[0].kind = ApiProviderKind::Anthropic;
    assert_eq!(
        client.chat_complete(&s, "fast", &vars, None).await.unwrap(),
        "anthropic"
    );
    s.endpoints[0].kind = ApiProviderKind::OpenAiCompatible;
    assert!(client
        .generate_image(&s, &vars)
        .await
        .unwrap()
        .ends_with("QUJD"));
    assert!(client
        .synthesize_tts(&s, "朗读正文")
        .await
        .unwrap()
        .1
        .ends_with("ZGVtbw=="));
    worker.join().unwrap();
}
