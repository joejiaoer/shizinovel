// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::ai::LlmClient;
use crate::generations::Generations;
use crate::models::AppSettings;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};

fn accept(server: &TcpListener) -> (TcpStream, String) {
    let (socket, _) = server.accept().unwrap();
    let mut reader = BufReader::new(&socket);
    let mut size = 0;
    loop {
        let mut line = String::new();
        assert!(reader.read_line(&mut line).unwrap() > 0);
        if line == "\r\n" {
            break;
        }
        if let Some(n) = line.to_lowercase().strip_prefix("content-length: ") {
            size = n.trim().parse().unwrap();
        }
    }
    let mut body = vec![0; size];
    reader.read_exact(&mut body).unwrap();
    (socket, String::from_utf8(body).unwrap())
}

fn local() -> (TcpListener, AppSettings) {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut s = AppSettings::default();
    s.endpoints[0].base_url = format!("http://{}", server.local_addr().unwrap());
    s.endpoints[0].api_key = "test-secret-key".into();
    (server, s)
}

fn channel(events: Arc<Mutex<Vec<Value>>>, signal: mpsc::Sender<()>) -> Channel<Progress> {
    Channel::new(move |message| {
        let InvokeResponseBody::Json(json) = message else {
            panic!()
        };
        assert!(!json.contains("test-secret-key"));
        let v: Value = serde_json::from_str(&json).unwrap();
        if v["text"] == "春" {
            let _ = signal.send(());
        }
        events.lock().unwrap().push(v);
        Ok(())
    })
}

#[tokio::test]
async fn reports_partial_utf8_before_server_finishes_and_preserves_wire_body() {
    let (server, s) = local();
    let events = Arc::new(Mutex::new(Vec::new()));
    let (signal, wait) = mpsc::channel();
    let progress = channel(events.clone(), signal);
    let first = ": ping\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"春\"}}]}\r\n\r\n";
    let second = "data: {\"choices\":[{\"delta\":{\"content\":\"雨\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
    let worker = std::thread::spawn(move || {
        let (mut socket, body) = accept(&server);
        assert_eq!(
            serde_json::from_str::<Value>(&body).unwrap()["stream"],
            true
        );
        write!(
            socket,
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let (head, tail) = first.as_bytes().split_at(first.find('春').unwrap() + 1);
        socket.write_all(head).unwrap();
        std::thread::sleep(Duration::from_millis(15));
        socket.write_all(tail).unwrap();
        wait.recv_timeout(Duration::from_secs(4)).unwrap();
        socket.write_all(second.as_bytes()).unwrap();
        body
    });
    let client = LlmClient::new();
    let answer = Generations::default()
        .run(
            &progress,
            client.author_turn(&s, vec![("user".into(), "请写两个字".into())]),
        )
        .await
        .unwrap();
    assert_eq!(answer, "春雨");
    let sent = worker.join().unwrap();
    let log = events.lock().unwrap();
    assert_eq!(log[1]["body"], sent);
    assert_eq!(log[1]["role"], "author");
    let raw: String = log.iter().filter_map(|v| v["raw"].as_str()).collect();
    assert_eq!(raw, format!("{first}{second}"));
}

#[tokio::test]
async fn retries_only_rejected_streams_and_does_not_publish_broken_output() {
    let (server, s) = local();
    let events = Arc::new(Mutex::new(Vec::new()));
    let progress = channel(events.clone(), mpsc::channel().0);
    let worker = std::thread::spawn(move || {
        for (code, data, stream) in [
            (
                "400 Bad Request",
                "stream unsupported test-secret-key",
                true,
            ),
            (
                "200 OK",
                r#"{"choices":[{"message":{"content":"兼容"}}]}"#,
                false,
            ),
            (
                "200 OK",
                "data: {\"choices\":[{\"delta\":{\"content\":\"半章\"}}]}\n\n",
                true,
            ),
        ] {
            let (mut socket, body) = accept(&server);
            assert_eq!(
                serde_json::from_str::<Value>(&body).unwrap()["stream"] == true,
                stream
            );
            write!(socket, "HTTP/1.1 {code}\r\nConnection: close\r\n\r\n{data}").unwrap();
        }
    });
    let client = LlmClient::new();
    let jobs = Generations::default();
    let turn = || client.author_turn(&s, vec![("user".into(), "写一章".into())]);
    assert_eq!(jobs.run(&progress, turn()).await.unwrap(), "兼容");
    assert_eq!(
        jobs.run(&progress, turn()).await.unwrap_err(),
        "流式响应意外中断"
    );
    worker.join().unwrap();
    let log = events.lock().unwrap();
    assert!(log
        .iter()
        .any(|v| v["raw"] == "stream unsupported [REDACTED]"));
    assert!(log.iter().any(|v| v["text"] == "半章"));
}

#[test]
fn provider_events_separate_output_and_metadata() {
    let mut google = Decoder::default();
    google.parse("data: {\"candidates\":[{\"content\":{\"parts\":[{\"thought\":true,\"text\":\"内部\"},{\"text\":\"正文\"}]},\"finishReason\":\"STOP\"}]}\n\n",
        &ApiProviderKind::Gemini, "author", false).unwrap();
    assert_eq!(google.output, "正文");
    assert!(google.finished);
    let mut a = Decoder::default();
    a.parse("event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\ndata: \"delta\":{\"text\":\"下雨了\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        &ApiProviderKind::Anthropic, "reader", false).unwrap();
    assert_eq!(a.output, "下雨了");
    assert!(a.done);
    assert!(a
        .event(
            r#"{"delta":{"stop_reason":"max_tokens"}}"#,
            &ApiProviderKind::Anthropic,
            "reader"
        )
        .is_err());
    assert!(a
        .event(
            r#"{"error":{"message":"failed"}}"#,
            &ApiProviderKind::OpenAiCompatible,
            "reader"
        )
        .is_err());
}

#[tokio::test]
async fn structured_and_http_429_are_distinct_from_unrelated_error_text() {
    let kind = ApiProviderKind::VertexAi;
    for (json, limited) in [
        (r#"{"error":{"code":429,"message":"exhausted"}}"#, true),
        (r#"{"error":{"code":400,"message":"invalid 429"}}"#, false),
    ] {
        let error = Decoder::default()
            .feed(json, &kind, "author", 200, "", true)
            .unwrap_err();
        assert_eq!(error.rate_limited, limited);
    }
    let (server, s) = local();
    let worker = std::thread::spawn(move || {
        for _ in 0..2 {
            let (mut socket, _) = accept(&server);
            write!(
                socket,
                "HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\nbusy"
            )
            .unwrap();
        }
    });
    let client = LlmClient::new();
    let mut role = crate::ai::resolve_role(&s, "author").unwrap();
    role.endpoint.kind = kind;
    let req = || client.http.post(&role.endpoint.base_url);
    let error = complete("author", &role, Value::Null, "", |_| req())
        .await
        .unwrap_err();
    assert!(error.rate_limited);
    let error = media(req(), "image", "demo", &Value::Null, "")
        .await
        .err()
        .unwrap();
    assert!(error.rate_limited);
    worker.join().unwrap();
}
