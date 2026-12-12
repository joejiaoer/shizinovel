// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::storage::{export_book_zip, import_book_zip, parse_plain_text_to_book};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::thread;

fn fixture() -> (PersistedState, u64) {
    let mut state = PersistedState::default();
    let mut book = parse_plain_text_to_book("旧城.md", "起点", 202, &state.profile);
    book.chapters = (1..=5)
        .map(|i| Chapter {
            title: format!("章节{i}"),
            outline: Some(format!("大纲{i}{}尾{i}", "长".repeat(1500))),
            paragraphs: vec![format!("第{i}章")],
            ..Chapter::default()
        })
        .collect();
    book.personas.editor.style = "绝对不可见的私有规划".into();
    book.chapters[3].paragraphs = (1..=100)
        .map(|i| format!("🌰第{i}段{}最后一句", "文".repeat(40)))
        .collect();
    state.shelf_books.push(book);
    (state, 202)
}

fn check_name(s: &str) {
    let tail = s.strip_prefix("柿子读者_").unwrap();
    assert_eq!(tail.len(), 8);
    assert!(tail.bytes().all(|b| b.is_ascii_alphanumeric()));
    assert!(tail.bytes().any(|b| b.is_ascii_uppercase()));
    assert!(tail.bytes().any(|b| b.is_ascii_lowercase()));
    assert!(tail.bytes().any(|b| b.is_ascii_digit()));
}

#[test]
fn username_and_sampling_are_bounded() {
    let mut rng = StdRng::seed_from_u64(3141);
    for n in 1..=500 {
        check_name(&random_reader_name(&mut rng));
        let (a, b) = sample_lines(n, &mut rng);
        assert_eq!(a.len(), ((n * 15 + 50) / 100).max(1));
        assert_eq!(b.len(), ((n * 10 + 50) / 100).max(1));
        if n > 1 {
            assert!(!a.iter().any(|k| b.contains(k)));
        }
        for v in [a, b] {
            assert!(v.windows(2).all(|p| p[0] < p[1]));
            assert!(v.iter().all(|k| (1..=n).contains(k)));
        }
    }
}

#[test]
fn repeat_text_and_non_bmp_use_ui_offsets() {
    let chapter = Chapter {
        paragraphs: vec!["同句".into(), "🌰".into(), "同句".into()],
        ..Chapter::default()
    };
    let numbered = lines(&chapter);
    assert_eq!((numbered[2].start, numbered[2].end), (4, 6));
    assert_eq!(numbered[2].text, "同句");
}

#[test]
fn malformed_or_missing_slots_are_not_published() {
    assert!(parse_turn(
        r#"{"comments":[{"slot":1,"text":"A"},{"slot":1,"text":"B"}]}"#,
        2
    )
    .is_err());
    assert!(parse_turn(r#"{"comments":[{"slot":2,"text":"A"}]}"#, 2).is_err());
    assert!(parse_turn(r#"{"comments":[{"slot":0,"text":"A"}]}"#, 1).is_err());
    assert!(parse_turn(r#"{"comments":[{"slot":1,"text":" "}]}"#, 1).is_err());
    assert_eq!(
        parse_turn(r#"[{"slot":2,"text":"B"},{"slot":1,"text":"A"}]"#, 2).unwrap(),
        ["A", "B"]
    );
}

#[test]
fn current_and_two_previous_outlines_only() {
    let (state, _) = fixture();
    let book = &state.shelf_books[0];
    let context = recent_outlines(book, 3);
    for n in [2, 3, 4] {
        assert!(context.contains(book.chapters[n - 1].outline.as_deref().unwrap()));
    }
    assert!(!context.contains("大纲1") && !context.contains("大纲5"));
    assert!(!recent_outlines(book, 0).contains("大纲2"));
}

#[test]
fn identities_are_fixed_and_distinct() {
    let profiles = AppSettings::default().library.wanderers;
    assert_eq!(profiles.len(), 50);
    AppSettings::default().library.validate().unwrap();
    for tag in crate::models::tag_categories().keys() {
        assert!(
            profiles
                .iter()
                .filter(|p| p.primary_tags.contains(tag))
                .count()
                >= 3,
            "{tag}"
        );
    }
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    let mut voices = HashSet::new();
    let mut preferences = HashSet::new();
    for p in profiles {
        assert!(!p.id.is_empty() && ids.insert(p.id));
        assert!(!p.name.is_empty() && names.insert(p.name));
        assert!(!p.personality.is_empty() && voices.insert(p.personality));
        assert!(!p.focus.is_empty() && preferences.insert(p.focus));
        assert!(matches!(p.avatar, crate::models::Avatar::Seed(0..=8)));
    }
}

#[test]
fn one_reply_each_without_self_replies_even_after_exhaustion() {
    let main = AppSettings::default().library.wanderers[..5].to_vec();
    let mut rng = StdRng::seed_from_u64(8);
    for n in [4, 10, 15, 20, 50, 120, 400] {
        let roots = (0..n)
            .map(|n| comment(20, 0, &main[n % 3], format!("原评{n}"), None, None))
            .collect::<Vec<_>>();
        for _ in 0..10 {
            let pairs = reply_assignments(
                &roots,
                &main,
                &AppSettings::default().library.wanderers,
                &mut rng,
            );
            assert!((n.div_ceil(2)..=n * 7 / 10).contains(&pairs.len()));
            let mut seen = HashSet::new();
            let mut readers = HashSet::new();
            for (i, (k, r)) in pairs.iter().enumerate() {
                assert!(seen.insert(*k));
                assert_ne!(r.name, roots[*k].author_name);
                if i < 50 {
                    assert!(readers.insert(r.id.clone()));
                }
            }
        }
    }
}

// 本地接口按每轮真实请求的 slot 列表返回乱序评论，故意带伪造署名。
#[tokio::test]
async fn complete_chat_retains_context_names_and_reply_links() {
    let (mut state, id) = fixture();
    state.shelf_books[0].genre = "武侠".into();
    for p in &mut state.settings.library.wanderers[..6] {
        p.primary_tags = vec!["武侠".into(), "奇幻".into(), "都市".into()];
    }
    state.settings.library.wanderers.truncate(7);
    state.settings.library.wanderers[6].primary_tags =
        vec!["游戏".into(), "奇幻".into(), "都市".into()];
    state.settings.library.wanderers[0].name = "只读尾声".into();
    state.settings.library.wanderers[0].avatar = crate::models::Avatar::Pattern {
        formula: "cos(4*t)".into(),
        ink: "#deff42".into(),
        background: "#181820".into(),
    };
    state
        .settings
        .instructions
        .insert("extra".into(), "第二轮自定义测试".into());
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    state.settings.endpoints[0].base_url = format!("http://{}", server.local_addr().unwrap());
    state.settings.endpoints[0].api_key = "test".into();
    let worker = thread::spawn(move || {
        let mut history = vec![];
        let mut assignments = vec![];
        for round in 1..=3 {
            let (mut socket, _) = server.accept().unwrap();
            let mut reader = BufReader::new(&socket);
            let mut len = 0;
            loop {
                let mut header = String::new();
                assert_ne!(reader.read_line(&mut header).unwrap(), 0);
                if header == "\r\n" {
                    break;
                }
                if let Some(n) = header.to_lowercase().strip_prefix("content-length:") {
                    len = n.trim().parse().unwrap();
                }
            }
            let mut bytes = vec![0; len];
            reader.read_exact(&mut bytes).unwrap();
            let req: Value = serde_json::from_slice(&bytes).unwrap();
            let messages = req["messages"].as_array().unwrap();
            assert!(messages.starts_with(&history));
            assert_eq!(messages.len(), round * 2);
            let prompt = messages.last().unwrap()["content"].as_str().unwrap();
            if round == 2 {
                assert!(prompt.contains("第二轮自定义测试"));
            }
            if round == 1 {
                assert!(prompt.contains("[100] 🌰第100段"));
                assert!(prompt.contains("尾2") && prompt.contains("尾3") && prompt.contains("尾4"));
                assert!(
                    !prompt.contains("大纲1")
                        && !prompt.contains("大纲5")
                        && !prompt.contains("绝对不可见")
                );
                let profiles: Vec<Value> = serde_json::from_str(
                    prompt
                        .split("本轮主要读者画像\n")
                        .nth(1)
                        .unwrap()
                        .lines()
                        .next()
                        .unwrap(),
                )
                .unwrap();
                assert!((3..=5).contains(&profiles.len()));
                for profile in profiles {
                    for key in ["id", "name", "personality", "focus"] {
                        assert!(profile[key].is_string());
                    }
                    assert!(profile.get("avatar").is_none());
                }
            }
            let jobs: Vec<Value> = serde_json::from_str(prompt.lines().last().unwrap()).unwrap();
            let comments=jobs.iter().rev().map(|job|json!({
                "slot":job["slot"],"text":format!("第{round}轮第{}条",job["slot"]),"author_name":"伪造昵称"
            })).collect::<Vec<_>>();
            let content = json!({"comments":comments}).to_string();
            assignments.push(jobs);
            history = messages.clone();
            history.push(json!({"role":"assistant","content":content}));
            let body = json!({"choices":[{"message":{"content":content}}]}).to_string();
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
        }
        assignments
    });
    let folder = tempfile::tempdir().unwrap();
    let app = crate::commands::AppState {
        state: state.clone().into(),
        storage: crate::storage::AppStorage::new(folder.path().into()).unwrap(),
        ai_client: LlmClient::new(),
    };
    assert!(
        crate::commands::add_reader_comments(&app, id, 3, |_| panic!("disabled"))
            .await
            .unwrap()
            .is_empty()
    );
    app.state.lock().await.shelf_books[0].comments_enabled = true;
    let progress = std::cell::RefCell::new(Vec::new());
    let generated = crate::commands::add_reader_comments(&app, id, 3, |event| {
        progress.borrow_mut().push(event)
    })
    .await
    .unwrap();
    assert_eq!(
        progress.into_inner(),
        (1..=3)
            .map(|round| crate::generations::Progress::Comments { chapter: 4, round })
            .collect::<Vec<_>>()
    );
    assert_eq!(
        app.storage.load_state().unwrap().shelf_books[0]
            .comments
            .len(),
        generated.len()
    );
    let jobs = worker.join().unwrap();
    assert_eq!(jobs[0].len(), 16);
    assert_eq!(jobs[1].len(), 10);
    assert!((13..=18).contains(&jobs[2].len()));
    assert_eq!(generated.len(), 26 + jobs[2].len());
    assert_eq!(generated[0].text, "第1轮第1条");
    assert_eq!(generated[15].quote, None);
    let mut unique = HashSet::new();
    for c in &generated[16..26] {
        check_name(&c.author_name);
        assert!(unique.insert(&c.author_name));
    }
    let eligible = &state.settings.library.wanderers[..6];
    let primary: HashSet<_> = generated[..16]
        .iter()
        .map(|c| c.author_id.as_ref().unwrap())
        .collect();
    assert!((3..=5).contains(&primary.len()));
    assert!(primary
        .iter()
        .all(|id| eligible.iter().any(|p| &p.id == *id)));
    assert!(generated[26..26 + primary.len() - 1]
        .iter()
        .all(|c| primary.contains(c.author_id.as_ref().unwrap())));
    for (d, job) in generated[26..].iter().zip(&jobs[2]) {
        let parent = generated
            .iter()
            .find(|c| Some(&c.id) == d.reply_to.as_ref())
            .unwrap();
        assert_eq!(parent.text, job["parent"]["text"]);
        assert_eq!(d.author_id.as_deref(), job["reader"]["id"].as_str());
        assert_ne!(parent.author_name, d.author_name);
        assert_eq!(
            (parent.start, parent.end, &parent.quote),
            (d.start, d.end, &d.quote)
        );
        let reader = eligible
            .iter()
            .find(|p| Some(&p.id) == d.author_id.as_ref())
            .unwrap();
        assert_eq!(d.author_name, reader.name);
        assert!(job["reader"].get("avatar").is_none());
        assert_eq!(d.author_avatar, reader.avatar);
    }
    let mut book = state.shelf_books[0].clone();
    book.comments = generated;
    let restored = import_book_zip(&export_book_zip(&book).unwrap(), 500).unwrap();
    for (after, before) in restored.comments.iter().zip(&book.comments) {
        assert_eq!(after.author_avatar, before.author_avatar);
    }
    assert_eq!(restored.comments[26].reply_to, book.comments[26].reply_to);
    assert_eq!(restored.comments[26].author_id, book.comments[26].author_id);
}

#[test]
fn categories_and_small_pools() {
    let (mut state, _) = fixture();
    let book = &mut state.shelf_books[0];
    let pool = &state.settings.library.wanderers;
    book.personas.readers = pool.clone();
    assert!(matching_readers(book, pool).is_empty());
    let mut info = book.information();
    info.seed.tags = vec!["自定义".into(), "东方玄幻".into(), "仙侠".into()];
    book.novel_info = Some(info);
    let matches = matching_readers(book, pool);
    assert_eq!(
        matches.len(),
        pool.iter()
            .filter(|p| p.primary_tags.iter().any(|t| t == "玄幻" || t == "仙侠"))
            .count()
    );
    let single = &matches[..1];
    let roots = matches[..2]
        .iter()
        .map(|p| comment(1, 0, p, "原评".into(), None, None))
        .collect::<Vec<_>>();
    let mut rng = StdRng::seed_from_u64(1);
    assert!(reply_assignments(&roots, &[], &[], &mut rng).is_empty());
    let replies = reply_assignments(&roots, single, single, &mut rng);
    assert_eq!(replies.len(), 1);
    assert_eq!(replies[0].0, 1);

    let repeated = vec![roots[0].clone(); 12];
    let two = &matches[..2];
    let replies = reply_assignments(&repeated, two, two, &mut rng);
    assert!(replies.len() >= 6);
    assert!(replies.iter().all(|(_, p)| p.id == two[1].id));
}

#[test]
fn legacy_reader_preferences_survive_rename() {
    use crate::models::PersonaLibrary;
    let defaults = PersonaLibrary::default();
    let mut raw = json!(defaults);
    for p in raw["wanderers"].as_array_mut().unwrap() {
        p.as_object_mut().unwrap().remove("primary_tags");
    }
    raw["wanderers"][0]["name"] = json!("改名");
    raw["wanderers"][1]["id"] = json!("custom");
    let mut loaded: PersonaLibrary = serde_json::from_value(raw).unwrap();
    loaded.validate().unwrap();
    assert_eq!(loaded.wanderers[0].name, "改名");
    assert_eq!(
        loaded.wanderers[0].primary_tags,
        defaults.wanderers[0].primary_tags
    );
    loaded.wanderers[0].primary_tags = vec!["玄幻".into(); 3];
    assert!(loaded.validate().is_err());
}
