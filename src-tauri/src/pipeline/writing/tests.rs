// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::storage::{export_book_zip, import_book_zip};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::thread::{self, JoinHandle};

fn model(state: &mut PersistedState, replies: Vec<String>) -> JoinHandle<Vec<Value>> {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint = &mut state.settings.endpoints[0];
    endpoint.base_url = format!("http://{}", server.local_addr().unwrap());
    endpoint.api_key = "local-fixture".into();
    thread::spawn(move || {
        replies.into_iter().map(|reply| {
            let (mut stream, _) = server.accept().unwrap();
            let mut reader = BufReader::new(&stream);
            let mut len = 0;
            loop {
                let mut line = String::new();
                assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                if line == "\r\n" { break; }
                if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                    len = n.trim().parse().unwrap();
                }
            }
            let mut buf = vec![0;len];
            reader.read_exact(&mut buf).unwrap();
            let request:Value=serde_json::from_slice(&buf).unwrap();
            let reply=if reply=="自动评论" {
                let prompt=request["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap();
                let jobs:Vec<Value>=serde_json::from_str(prompt.lines().last().unwrap()).unwrap();
                let comments=jobs.iter().map(|job|json!({"slot":job["slot"],"text":"好看"})).collect::<Vec<_>>();
                json!({"comments":comments}).to_string()
            }else{reply};
            let body = json!({"choices":[{"message":{"content":reply}}]}).to_string();
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
            request
        }).collect()
    })
}

#[tokio::test]
async fn editing_sends_all_chunks_and_uses_the_requested_language() {
    let mut state = PersistedState::default();
    state.settings.roles.get_mut("translator").unwrap().model = Some("test-edit".into());
    let server = model(
        &mut state,
        vec!["上篇".into(), "下篇".into(), "Hola".into()],
    );
    let client = LlmClient::new();
    let text = format!("{}\n最后一句", "河".repeat(3499));
    let edited = crate::pipeline::translate_or_polish(&client, &state, &text, "polish", "删去重复")
        .await
        .unwrap();
    assert_eq!(edited, "上篇\n下篇");
    let translated =
        crate::pipeline::translate_or_polish(&client, &state, &edited, "translate", "西班牙语")
            .await
            .unwrap();
    assert_eq!(translated, "Hola");
    let requests = server.join().unwrap();
    for request in &requests[..2] {
        assert_eq!(request["model"], "test-edit");
        assert!(request.to_string().contains("删去重复"));
    }
    assert!(requests[1].to_string().contains("最后一句"));
    assert!(requests[2].to_string().contains("翻译时使用西班牙语"));
    assert!(requests[2].to_string().contains("译成自然的西班牙语"));
}

fn opening(text: &str) -> String {
    let person = |name: &str| {
        let examples = ["阿山", "石叔", "阿竹"]
            .into_iter()
            .filter(|&s| s != name)
            .map(|other| format!("{other}：{name}，信到了吗？\n{name}：我还在等，{other}。"))
            .collect::<Vec<_>>();
        json!({"name":name,"personality":"固执","state":"故乡等信","goal":"找回失踪的家人","examples":examples})
    };
    json!({"characters":{"protagonist":person("阿山"),"supporting":[person("石叔"),person("阿竹")]},
        "paragraphs":[text],"outline":"等信未果"})
    .to_string()
}

#[test]
fn opening_examples_cover_both_peers_once_and_use_the_card_owners_voice() {
    use crate::models::OpeningCast;
    let raw: Value = serde_json::from_str(&opening("开篇")).unwrap();
    let valid: OpeningCast = serde_json::from_value(raw["characters"].clone()).unwrap();
    for bad in [
        "石叔：另外一句\n阿山：等一等",
        "阿山：自己\n阿山：回答",
        "路人：陌生人\n阿山：回答",
        "阿竹：问题\n石叔：他人代答",
        "阿竹：问题\n阿山：  ",
        "阿竹：问题\n阿山：回答\n阿竹：第三句",
        "阿竹：阿山，信到了吗？\n阿山：我还在等，石叔。",
    ] {
        let mut cast = valid.clone();
        cast.protagonist.card.examples[1] = bad.into();
        assert!(cast.validate().is_err(), "{bad}");
    }
    let mut short = valid.clone();
    short.supporting[0].card.examples.pop();
    assert!(short.validate().is_err());
    let mut extra = valid;
    extra.supporting[1]
        .card
        .examples
        .push("阿山：你好\n阿竹：好".into());
    assert!(extra.validate().is_err());
}

#[tokio::test]
async fn recommended_protagonist_bio_reaches_the_opening_author_once() {
    let mut state = PersistedState::default();
    let bio = "阿山，渡口的学徒。\n父亲在封航那天失踪，他想找回父亲。";
    let mut ideas: Value = serde_json::from_str(&cards()).unwrap();
    ideas[0]["protagonist"] = json!(bio);
    let server = model(
        &mut state,
        vec![
            ideas.to_string(),
            opening("正文"),
            opening("正文"),
            opening("正文"),
        ],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["悬疑".into()],
        &[],
        Default::default(),
    )
    .await
    .unwrap()
    .remove(0);
    assert_eq!(seed.protagonist, bio);
    start_book(&client, &state, seed.clone()).await.unwrap();
    for template in ["请写首章。", "主角简介为{{protagonist}}"] {
        state
            .settings
            .instructions
            .insert("opening".into(), template.into());
        start_book(&client, &state, seed.clone()).await.unwrap();
    }
    let requests = server.join().unwrap();
    for (i, req) in requests[1..].iter().enumerate() {
        let user = req["messages"][1]["content"].as_str().unwrap();
        assert_eq!(user.matches(bio).count(), 1);
        if i < 2 {
            assert!(user.contains(&format!("状况：{bio}")));
        }
        if i == 0 {
            assert!(user.contains(&format!("<summary>{}</summary>", seed.summary)));
        }
    }
}

#[tokio::test]
async fn opening_requires_cards_and_prose_in_the_same_reply() {
    let mut state = PersistedState::default();
    let mut no_examples: Value = serde_json::from_str(&opening("正文")).unwrap();
    no_examples["characters"]["protagonist"]
        .as_object_mut()
        .unwrap()
        .remove("examples");
    let mut no_text: Value = serde_json::from_str(&opening("正文")).unwrap();
    no_text["paragraphs"] = json!([]);
    let server = model(
        &mut state,
        vec![
            cards(),
            no_examples.to_string(),
            no_text.to_string(),
            "仅正文".into(),
        ],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        Default::default(),
    )
    .await
    .unwrap()
    .remove(0);
    for _ in 0..3 {
        assert!(start_book(&client, &state, seed.clone()).await.is_err());
    }
    server.join().unwrap();
}

#[test]
fn opening_cast_requires_two_distinct_complete_supporting_profiles() {
    use crate::models::OpeningCast;
    let reply: Value = serde_json::from_str(&opening("首章")).unwrap();
    let mut profiles = reply["characters"].clone();
    let mut valid: OpeningCast = serde_json::from_value(profiles.clone()).unwrap();
    assert!(valid.validate().is_ok());
    valid.supporting[0].goal.clear();
    assert!(valid.validate().is_err());
    valid.supporting[0] = valid.protagonist.clone();
    assert!(valid.validate().is_err());
    profiles["supporting"].as_array_mut().unwrap().pop();
    assert!(serde_json::from_value::<OpeningCast>(profiles).is_err());
}

fn event(title: &str) -> Value {
    json!({"title":title, "opening":"家中久无音讯", "mainline":"从渡口追查船只",
        "decision":"放弃生意赶去渡口", "ending":"父亲留下了一把伞",
        "arcs":[{"name":"阿山","change":"决定主动找人"},{"name":"石叔","change":"同意帮忙"},{"name":"阿竹","change":"帮忙找船"}]})
}

fn proposal(first: usize, outline: Vec<&str>) -> String {
    let outline = outline.into_iter().map(event).collect::<Vec<_>>();
    let sections = (0..3)
        .map(|i| {
            let start = first + i * 6;
            let stories = [start, start+3].map(|k| {
                let chapters=(k.max(2)..k+3).map(|n|json!({
                    "chapter":n,"title":format!("雨{n}"),"outline":format!("第{n}条线索"),"hint":"带伞"
                })).collect::<Vec<_>>();
                json!({"summary":format!("渡口问路{k}"),"chapters":chapters})
            });
            json!({"title":format!("段落{i}"), "event":format!("寻人{i}"),
                "states":{"小春":"在等船","石叔":"看守旧店","阿竹":"码头送信","阿山":format!("寻父途中{i}")},
                "stories":stories})
        })
        .collect::<Vec<_>>();
    let cast = [("阿山", "主角", "石叔"), ("石叔", "主要配角", "阿山"), ("阿竹", "主要配角", "石叔"), ("小春", "守望配角", "阿山")]
        .into_iter().map(|(name,role,other)| {
            let examples = (0..3).map(|i| (0..3).map(|j|
                json!([other,format!("往哪里去{first}-{i}-{j}"),format!("{name}答{first}-{i}-{j}")])
            ).collect::<Vec<_>>()).collect::<Vec<_>>();
            json!({"name":name,"role":role,"personality":"爽朗","outcome":"留在岸边守望","examples":examples})
        }).collect::<Vec<_>>();
    json!({"outline":outline,"volume":{"cast":cast,
        "sections":sections,"secrets":[{"reveal_chapter":first+4,"truth":format!("密钥{}在红伞里",first),"markers":[format!("密钥{}",first)]}]
    }}).to_string()
}
fn custom_input(state: &PersistedState) -> Value {
    json!({
        "editor": state.settings.library.editors[0].name,
        "author": state.settings.library.authors[0].name,
        "length":"短篇", "tags":["悬疑","故乡"],
        "title":"", "summary":"", "protagonist":"", "supporting":[], "free_text":""
    })
}

#[tokio::test]
async fn minimal_custom_trial_survives_restart_zip_and_subscription() {
    use crate::storage::AppStorage;
    let mut state = PersistedState::default();
    let draft = custom_input(&state);
    let client = LlmClient::new();
    let server = model(
        &mut state,
        vec![
            "阿山出门了。".into(),
            proposal(1, vec!["回乡"]),
            "第二章正文".into(),
        ],
    );
    let book = start_custom(&client, &state, serde_json::from_value(draft).unwrap())
        .await
        .unwrap();
    assert_eq!(book.title, "悬疑");
    assert_eq!(book.information().seed.title, "");
    assert_eq!(book.information().seed.protagonist, "");
    assert_eq!(book.intro, "");
    assert_eq!(book.chapters.len(), 1);
    assert!(book.information().opening_cast.is_none());
    let dir = tempfile::tempdir().unwrap();
    let storage = AppStorage::new(dir.path().into()).unwrap();
    state.shelf_books.push(book);
    storage.save_state(&state).unwrap();
    let restored = storage.load_state().unwrap().shelf_books.remove(0);
    assert!(!restored.complete && !restored.subscribed && restored.is_custom());
    let mut book = import_book_zip(&export_book_zip(&restored).unwrap(), 81).unwrap();
    assert_eq!(book.novel_info, restored.novel_info);
    assert!(write_next(&client, &state, &mut book, &mut vec![])
        .await
        .is_err());
    assert!(prepare_volume(&client, &state, &mut book).await.unwrap());
    write_next(&client, &state, &mut book, &mut vec![])
        .await
        .unwrap();
    assert!(book.subscribed && book.chapters.len() == 2);
    assert_eq!(book.information().seed, restored.information().seed);
    assert_eq!(book.information().custom, restored.information().custom);
    let requests = server.join().unwrap();
    assert!(requests[1].to_string().contains("阿山出门了。"));
    assert!(!requests[1].to_string().contains("保留三人"));
    assert!(requests[2].to_string().contains("第2条线索"));
}

#[tokio::test]
async fn custom_preview_is_separate_and_author_only_writes_prose() {
    let mut state = PersistedState::default();
    let mut input = custom_input(&state);
    input["title"] = json!("  旧渡口  ");
    input["summary"] = json!("开头\n\n结尾  ");
    input["protagonist"] = json!("  阿山\n等信 ");
    input["supporting"] = json!((1..=9)
        .map(|n| format!("  配角{n}\n描述 "))
        .collect::<Vec<_>>());
    input["free_text"] = json!("  原样保留 {{title}} \n自由段落  ");
    let client = LlmClient::new();
    state.settings.roles.get_mut("editor").unwrap().model = Some("editor-test".into());
    state.settings.roles.get_mut("author").unwrap().model = Some("writer-test".into());
    let mut reply = input.clone();
    reply["title"] = json!("新渡口");
    reply["editor"] = json!("不要采用此人");
    let server = model(
        &mut state,
        vec![
            reply.to_string(),
            "正文第一段\n正文第二段".into(),
            proposal(1, vec!["回乡"]),
        ],
    );
    let draft = || serde_json::from_value(input.clone()).unwrap();
    let preview = json!(polish_custom(&client, &state, draft()).await.unwrap());
    assert_eq!(preview["title"], "新渡口");
    assert!(preview.get("editor").is_none());
    let mut book = start_custom(&client, &state, draft()).await.unwrap();
    let original = json!(book.information());
    for key in ["title", "summary", "protagonist", "length", "tags"] {
        assert_eq!(original[key], input[key]);
    }
    for key in ["supporting", "free_text"] {
        assert_eq!(original["custom"][key], input[key]);
    }
    assert_eq!(original["editor"]["name"], input["editor"]);
    assert_eq!(original["author"]["name"], input["author"]);
    assert_eq!(book.chapters[0].paragraphs.len(), 2);
    assert!(!book.subscribed);
    prepare_volume(&client, &state, &mut book).await.unwrap();
    let requests = server.join().unwrap();
    assert_eq!(requests[0]["model"], "editor-test");
    assert_eq!(requests[1]["model"], "writer-test");
    assert_eq!(requests[2]["model"], "editor-test");
    for request in &requests {
        let text = request.to_string();
        assert!(text.contains("配角9") && text.contains("自由段落") && text.contains("{{title}}"));
        assert!(!text.contains("新渡口"));
    }
    assert!(requests[1].to_string().contains("<previous></previous>"));
    assert!(!requests[1].to_string().contains("opening_cast"));
    let restored = import_book_zip(&export_book_zip(&book).unwrap(), 82).unwrap();
    assert_eq!(restored.novel_info, book.novel_info);
}

#[tokio::test]
async fn custom_rejects_missing_or_unavailable_choices_and_too_many_characters() {
    let state = PersistedState::default();
    let client = LlmClient::new();
    for (key, value) in [
        ("tags", json!([])),
        ("tags", json!(["  "])),
        ("author", json!("")),
        ("editor", json!("不存在")),
        ("supporting", json!(vec!["甲"; 10])),
    ] {
        let mut input = custom_input(&state);
        input[key] = value;
        let draft = || serde_json::from_value(input.clone()).unwrap();
        assert!(start_custom(&client, &state, draft()).await.is_err());
        assert!(polish_custom(&client, &state, draft()).await.is_err());
    }
    let mut input = custom_input(&state);
    input.as_object_mut().unwrap().remove("length");
    assert!(serde_json::from_value::<CustomNovel>(input).is_err());
}

fn cards() -> String {
    json!((1..=9).map(|i|json!({"slot":i,"title":format!("山雨{i}"),"protagonist":"阿山","summary":"他找不到家人。","opening_title":"初遇"})).collect::<Vec<_>>()).to_string()
}

fn with_length(length: NovelLength) -> CreatorSelection {
    CreatorSelection {
        length: Some(length),
        ..Default::default()
    }
}

#[tokio::test]
async fn chosen_creators_and_span_are_bound_before_generation_by_slot() {
    let mut state = PersistedState::default();
    let editor = state.settings.library.editors[1].clone();
    let author = state.settings.library.authors[2].clone();
    let mut reversed: Vec<Value> = serde_json::from_str(&cards()).unwrap();
    reversed.reverse();
    let mut repeated = reversed.clone();
    repeated[0]["slot"] = json!(1);
    let server = model(
        &mut state,
        vec![json!(reversed).to_string(), json!(repeated).to_string()],
    );
    let client = LlmClient::new();
    let selected = CreatorSelection {
        author: Some(author.name.clone()),
        editor: Some(editor.name.clone()),
        length: Some(NovelLength::Long),
    };
    let seeds = search_books(&client, &state, vec!["历史".into()], &[], selected)
        .await
        .unwrap();
    for (i, seed) in seeds.iter().enumerate() {
        assert_eq!(seed.title, format!("山雨{}", i + 1));
        assert_eq!(seed.editor, editor);
        assert_eq!(seed.length, NovelLength::Long);
        assert_eq!(seed.author, author);
        assert_eq!(seed.tags, ["历史"]);
    }
    assert!(search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        Default::default()
    )
    .await
    .is_err());
    let requests = server.join().unwrap();
    let task = requests[0]["messages"].as_array().unwrap().last().unwrap()["content"]
        .as_str()
        .unwrap();
    let assignments: Vec<Value> = serde_json::from_str(task.lines().last().unwrap()).unwrap();
    assert_eq!(assignments.len(), 9);
    for (i, row) in assignments.iter().enumerate() {
        assert_eq!(
            row,
            &json!({"slot":i+1,"主编":editor.name,"篇幅":"长篇","大事件":"全书 3 个","写手":author.name})
        );
    }
    state.settings.library.editors[1].enabled = false;
    assert!(draw_creators(&state.settings.library.editors, Some(&editor.name)).is_err());
    assert!(draw_creators(&state.settings.library.authors, Some("不存在")).is_err());
}

#[tokio::test]
async fn cards_use_only_enabled_creators_and_keep_their_snapshots() {
    let mut state = PersistedState::default();
    let library = &mut state.settings.library;
    let mut editor = library.editors[0].clone();
    editor.name = "新主编".into();
    let mut author = library.authors[1].clone();
    author.name = "新作者".into();
    for p in library.editors.iter_mut().chain(&mut library.authors) {
        p.enabled = false;
    }
    assert!(library.validate().is_err());
    assert!(draw_creators(&library.authors, None).is_err());
    library.editors.push(editor.clone());
    library.authors.push(author.clone());
    library.validate().unwrap();
    state.settings.roles.get_mut("fast").unwrap().prompts[0]
        .content
        .push_str("{{editor_persona}} {{author_persona}}");
    let server = model(&mut state, vec![cards(), opening("开篇")]);
    let client = LlmClient::new();
    let seeds = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        Default::default(),
    )
    .await
    .unwrap();
    assert_eq!(seeds.len(), 9);
    assert!(seeds
        .iter()
        .all(|s| s.editor == editor && s.author == author));
    state.settings.library = Default::default();
    let book = start_book(&client, &state, seeds[0].clone()).await.unwrap();
    assert_eq!(book.personas.editor, editor);
    assert_eq!(book.personas.author, author);
    let requests = server.join().unwrap();
    let prompt = requests[0].to_string();
    assert!(prompt.contains("9. 新主编") && prompt.contains("9. 新作者"));
    assert!(!prompt.contains(&state.profile.custom_editor.name));
    assert!(!prompt.contains(&state.profile.custom_author.name));
    assert!(!requests[1].to_string().contains("新作者"));
    assert!(requests[1]["messages"][0]["content"]
        .as_str()
        .unwrap()
        .contains(&author.personality));
}

#[tokio::test]
async fn preset_authors_send_their_full_multiline_style() {
    let mut state = PersistedState::default();
    let authors = state.settings.library.authors.clone();
    let mut replies = vec![cards()];
    replies.extend(vec![opening("开篇正文"); authors.len()]);
    let server = model(&mut state, replies);
    let client = LlmClient::new();
    let mut seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        Default::default(),
    )
    .await
    .unwrap()
    .remove(0);
    for author in &authors {
        seed.author = author.clone();
        start_book(&client, &state, seed.clone()).await.unwrap();
    }
    let requests = server.join().unwrap();
    for (author, request) in authors.iter().zip(&requests[1..]) {
        let system = request["messages"][0]["content"].as_str().unwrap();
        assert!(!system.contains(&author.name) && !system.contains("{{") && !system.contains("}"));
        assert!(system.contains(&author.personality));
        assert!(system.contains(&author.style));
        assert_eq!(system.matches("<writing_style>").count(), 1);
        assert!(system.contains("\n</writing_style>\n"));
    }
}

#[tokio::test]
async fn search_preview_subscription_and_cached_section() {
    let mut state = PersistedState::default();
    // 随机抽取的创作者人设也可能提到冷幽默，使用独立标记检测读者偏好。
    const PREFERENCE: &str = "读者偏好测试标记-冷幽默";
    state.profile.preferences = PREFERENCE.into();
    state.profile.taboos = "忌离别".into();
    let server = model(
        &mut state,
        vec![
            cards(),
            opening("初遇正文"),
            proposal(1, vec!["回乡"]),
            "上一章开头\n\n上一章末尾".into(),
            "第三章正文".into(),
            "第四章正文".into(),
            "第五章正文".into(),
            "第六章正文".into(),
        ],
    );
    let client = LlmClient::new();
    let seeds = search_books(
        &client,
        &state,
        vec!["悬疑".into(), "自定义".into(), "悬疑".into()],
        &[],
        with_length(NovelLength::Short),
    )
    .await
    .unwrap();
    assert_eq!(seeds.len(), 9);
    assert_eq!(seeds[0].tags.len(), 2);
    let mut seed = seeds[0].clone();
    seed.world_book_ids.push("one".into());
    state.settings.world_books = serde_json::from_value(json!([{
        "id":"one","name":"示例","enabled":true,"entries":[{
            "name":"地理","content":"河畔有一座石塔","enabled":true,"constant":true,
            "keys":[],"secondary":[],"logic":0,"case_sensitive":false,
            "scan_depth":4,"position":1,"depth":4,"order":100
        }]
    }]))
    .unwrap();
    let mut book = start_book(&client, &state, seed).await.unwrap();
    assert!(!book.subscribed && book.information().plan.is_none());
    assert!(prepare_volume(&client, &state, &mut book).await.unwrap());
    assert!(book.subscribed);
    write_next(&client, &state, &mut book, &mut vec![])
        .await
        .unwrap();
    assert_eq!(section_end(&book).unwrap(), 6);
    let mut history = vec![];
    for _ in 3..=6 {
        write_next(&client, &state, &mut book, &mut history)
            .await
            .unwrap();
    }
    assert_eq!(section_end(&book).unwrap(), 12);
    let requests = server.join().unwrap();
    assert!(
        requests[0].to_string().contains(PREFERENCE) && requests[0].to_string().contains("自定义")
    );
    for (i, request) in requests.iter().enumerate() {
        assert_eq!(
            request.to_string().matches("河畔有一座石塔").count(),
            usize::from(i != 0 && i != 2)
        );
    }
    assert!(requests[1].to_string().contains("阿山"));
    assert!(requests[1]["messages"][1]["content"]
        .as_str()
        .unwrap()
        .contains("<characters>\n## 主角\n性格：结合开篇处境设计\n状况：阿山"));
    let opening_request = requests[1].to_string();
    assert!(requests[1]["messages"][0]["content"]
        .as_str()
        .unwrap()
        .contains("三张卡共六条"));
    let opening_prompt = requests[1]["messages"][1]["content"].as_str().unwrap();
    let sample_line = opening_prompt
        .lines()
        .find(|s| s.starts_with("{\"characters\":"))
        .unwrap();
    let sample: Value = serde_json::from_str(sample_line).unwrap();
    let sample_cards: crate::models::OpeningCast =
        serde_json::from_value(sample["characters"].clone()).unwrap();
    sample_cards.validate().unwrap();
    assert!(opening_prompt.contains("用 \\n 换行"));
    assert!(!opening_request.contains(PREFERENCE) && opening_request.contains("忌离别"));
    assert!(opening_request.contains(&book.personas.editor.personality));
    assert!(!opening_request.contains(&book.personas.editor.name));
    assert_eq!(book.chapters[0].paragraphs, ["初遇正文"]);
    assert_eq!(book.chapters[0].outline.as_deref(), Some("等信未果"));
    let first_plan = requests[2].to_string();
    assert!(first_plan.contains("首次规划") && first_plan.contains("初遇正文"));
    assert!(first_plan.contains("阿竹") && first_plan.contains("opening_cast"));
    let planning = requests[2]["messages"][1]["content"].as_str().unwrap();
    let editor_system = requests[2]["messages"][0]["content"].as_str().unwrap();
    assert!(editor_system.contains(&book.personas.author.personality));
    assert!(!editor_system.contains("{{") && !editor_system.contains("}"));
    assert!(planning.contains("5 至 7 章") && planning.contains("3500~4500 字"));
    assert!(planning.contains("第 2 章") && !planning.contains("{{"));
    let context: Value = serde_json::from_str(
        planning
            .lines()
            .find(|s| s.starts_with("{\"book\":"))
            .unwrap(),
    )
    .unwrap();
    assert_eq!(context["book"]["title"], book.title);
    assert_eq!(context["book"]["summary"], book.intro);
    let generated: Value = serde_json::from_str(&opening("初遇正文")).unwrap();
    assert_eq!(context["opening_cast"], generated["characters"]);
    assert_eq!(
        context["first_chapter"],
        json!({"text":"初遇正文","title":"初遇"})
    );
    assert_eq!(
        context["opening_cast"]["supporting"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let sample: Value = serde_json::from_str(
        planning
            .lines()
            .find(|s| s.starts_with("{\"outline\":"))
            .unwrap(),
    )
    .unwrap();
    assert!(sample["outline"][0]["decision"].is_string());
    assert!(sample["volume"]["sections"][0]["states"].is_object());
    assert_eq!(
        sample["volume"]["sections"][0]["stories"][0]["chapters"][0]["chapter"],
        2
    );
    let block = "<characters>\n## 主角\n性格：爽朗\n状况：阿山，寻父途中0\n\n## 配角\n石叔：爽朗，看守旧店\n阿竹：爽朗，码头送信\n小春：爽朗，在等船\n\n</characters>";
    for r in &requests[3..] {
        let turn = r["messages"].as_array().unwrap().last().unwrap()["content"]
            .as_str()
            .unwrap();
        assert_eq!(turn.matches(block).count(), 1);
        assert!(!turn.contains("留在岸边守望") && !turn.contains("寻父途中1"));
    }
    assert!(requests[3]
        .to_string()
        .contains("<previous>初遇正文</previous>"));
    for (i, r) in requests[4..].iter().enumerate() {
        let m = r["messages"].as_array().unwrap();
        assert_eq!(m.len(), 2 + 2 * i);
        assert_eq!(m[0]["role"], "system");
        assert_eq!(m[1]["role"], "user");
        let prompt = m[1]["content"].as_str().unwrap();
        assert!(prompt.contains("3500~4500字") && prompt.contains("上一章开头\n\n上一章末尾"));
        if i > 0 {
            assert!(m.starts_with(requests[3 + i]["messages"].as_array().unwrap()));
            assert_eq!(m[m.len() - 2]["role"], "assistant");
            assert!(!m.last().unwrap().to_string().contains("<previous>"));
        }
        let turn = m.last().unwrap()["content"].as_str().unwrap();
        assert_eq!(turn.contains("密钥1"), i == 2);
        if i < 2 {
            assert!(!r.to_string().contains("密钥1"))
        }
        if i == 2 {
            assert!(turn.contains("<Hint>带伞\n密钥1在红伞里</Hint>"))
        }
    }
    let restored = import_book_zip(&export_book_zip(&book).unwrap(), 777).unwrap();
    assert_eq!(restored.novel_info, book.novel_info);
    assert_eq!(restored.chapters.len(), 6);
    let mut plan = restored.information().plan.unwrap();
    plan.volumes[0].sections[0].stories[0].chapters[2].hint = "泄露密钥1".into();
    assert!(validate_plan(&plan, restored.information().seed.length).is_err());
}

#[tokio::test]
async fn plan_one_volume_at_a_time() {
    for (span_name, count) in [
        (NovelLength::Short, 1),
        (NovelLength::Medium, 2),
        (NovelLength::Long, 3),
        (NovelLength::Infinite, 2),
    ] {
        let mut state = PersistedState::default();
        let infinite = span_name == NovelLength::Infinite;
        state.settings.library.editors.truncate(1);
        let mut replies = vec![
            cards(),
            opening("出发"),
            proposal(1, vec!["起因"; if infinite { 1 } else { count }]),
        ];
        for i in 1..count {
            replies.push(proposal(
                i * 18 + 1,
                if infinite { vec!["后续"] } else { vec![] },
            ))
        }
        replies.push("本卷最后一章".into());
        let server = model(&mut state, replies);
        let client = LlmClient::new();
        let seed = search_books(
            &client,
            &state,
            vec!["历史".into()],
            &[],
            with_length(span_name),
        )
        .await
        .unwrap()
        .remove(0);
        let mut book = start_book(&client, &state, seed).await.unwrap();
        for i in 0..count {
            assert!(prepare_volume(&client, &state, &mut book).await.unwrap());
            assert!(!prepare_volume(&client, &state, &mut book).await.unwrap());
            let plan = book.novel_info.as_mut().unwrap().plan.as_mut().unwrap();
            assert_eq!(plan.volumes.len(), i + 1);
            assert_eq!(plan.outline.len(), if infinite { i + 1 } else { count });
            if i == 0 {
                plan.outline[0].title = "手改的事件".into()
            }
            assert_eq!(plan.outline[0].title, "手改的事件");
            book.chapters.resize((i + 1) * 18, Chapter::default());
        }
        book.chapters.pop();
        write_next(&client, &state, &mut book, &mut vec![])
            .await
            .unwrap();
        assert_eq!(book.complete, !infinite);
        let requests = server.join().unwrap();
        let editor = &book.personas.editor;
        let prompt = requests[2].to_string();
        assert!(prompt.contains(&editor.name));
        assert!(prompt.contains(&editor.personality));
        assert!(prompt.contains(&editor.style));
        if count > 1 {
            let next = requests[3]["messages"][1]["content"].as_str().unwrap();
            assert!(next.contains("手改的事件") && next.contains("渡口问路1"));
            assert!(!next.contains("首次规划") && !next.contains("opening_cast"));
            assert!(!next.contains("第2条线索") && !next.contains("{{"));
            assert_eq!(next.contains("空数组 []"), !infinite);
            assert_eq!(next.contains("这一个新大事件"), infinite);
            assert!(next.contains("第 19 章"));
        }
    }
}

#[tokio::test]
async fn plan_validation_counts_nested_chapters_and_guards_section_states() {
    let mut state = PersistedState::default();
    let server = model(
        &mut state,
        vec![cards(), opening("开篇"), proposal(1, vec!["回乡"])],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        with_length(NovelLength::Short),
    )
    .await
    .unwrap()
    .remove(0);
    let mut book = start_book(&client, &state, seed).await.unwrap();
    prepare_volume(&client, &state, &mut book).await.unwrap();
    server.join().unwrap();
    let length = book.information().seed.length;
    let valid = book.information().plan.unwrap();
    let mut plan = valid.clone();
    let mut story = plan.volumes[0].sections[2].stories[0].clone();
    for d in &mut story.chapters {
        d.chapter += 6;
    }
    plan.volumes[0].sections[2].stories.push(story);
    for count in (5..=9).rev() {
        assert_eq!(
            validate_plan(&plan, length).is_ok(),
            (6..=8).contains(&count)
        );
        let stories = &mut plan.volumes[0].sections[2].stories;
        stories.last_mut().unwrap().chapters.pop();
        if stories.last().unwrap().chapters.is_empty() {
            stories.pop();
        }
    }
    let mut plan = valid.clone();
    let s = &mut plan.volumes[0].sections[0];
    let d = s.stories[1].chapters.remove(0);
    s.stories[0].chapters.push(d);
    assert!(validate_plan(&plan, length).is_err());
    let mut plan = valid.clone();
    plan.volumes[0].sections[0].states.remove("小春");
    assert!(validate_plan(&plan, length).is_err());
    plan.volumes[0].sections[0]
        .states
        .insert("小春".into(), "找到密钥1".into());
    assert!(validate_plan(&plan, length).is_err());
    let mut plan = valid.clone();
    plan.outline[0].opening.clear();
    assert!(validate_plan(&plan, length).is_err());
    let mut old = json!(valid);
    old["outline"] = json!(["旧大纲"]);
    assert!(serde_json::from_value::<NovelPlan>(old).is_err());
    assert_eq!(NovelLength::Infinite.volumes(), None);
}

#[tokio::test]
async fn revise_only_future_sections_and_reject_extra_infinite_events() {
    let mut state = PersistedState::default();
    let change = |section| {
        json!({
            "outline":[event("新目标")],
            "chapters":[{"chapter":7,"title":"走小路","outline":"阿山找人"}],
            "sections":[{"section":section, "event":"北上","stories":["找路","抵达"],
                "states":{"阿山":"准备出发","石叔":"看守旧店","阿竹":"码头送信","小春":"在等船"}}]
        })
        .to_string()
    };
    let server = model(
        &mut state,
        vec![
            cards(),
            opening("开篇"),
            proposal(1, vec!["起因"]),
            change(1),
            change(2),
            proposal(19, vec!["第二卷", "多余的一卷"]),
        ],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        with_length(NovelLength::Infinite),
    )
    .await
    .unwrap()
    .remove(0);
    let mut book = start_book(&client, &state, seed).await.unwrap();
    prepare_volume(&client, &state, &mut book).await.unwrap();
    assert!(revise_plan(&client, &state, &mut book, "改已开写的处境")
        .await
        .is_err());
    revise_plan(&client, &state, &mut book, "走小路")
        .await
        .unwrap();
    let info = book.information();
    assert!(cast::for_author(&info, 7, true)
        .unwrap()
        .0
        .contains("准备出发"));
    assert!(!cast::for_author(&info, 2, true)
        .unwrap()
        .0
        .contains("准备出发"));
    book.chapters.resize(18, Chapter::default());
    assert!(prepare_volume(&client, &state, &mut book).await.is_err());
    assert_eq!(book.information(), info);
    let requests = server.join().unwrap();
    let prompt = requests[4]["messages"][1]["content"].as_str().unwrap();
    assert!(prompt.contains("第 1 卷起的 1 个大事件") && !prompt.contains("{{"));
}

#[tokio::test]
async fn section_resumes_at_first_unwritten_chapter_after_restart() {
    use crate::commands::{continue_story, Action, AppState};
    use crate::storage::AppStorage;
    let mut state = PersistedState::default();
    let server = model(
        &mut state,
        vec![
            cards(),
            opening("第一章"),
            proposal(1, vec!["回乡"]),
            "第二章".into(),
            "第三章".into(),
            "{}".into(),
            "第四章".into(),
            "第五章".into(),
            "第六章".into(),
        ],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        with_length(NovelLength::Short),
    )
    .await
    .unwrap()
    .remove(0);
    state
        .shelf_books
        .push(start_book(&client, &state, seed).await.unwrap());
    let folder = tempfile::tempdir().unwrap();
    let app = AppState {
        state: state.into(),
        storage: AppStorage::new(folder.path().into()).unwrap(),
        ai_client: client,
    };
    let sub = continue_story(&app, 0, Action::Subscribe, |_| {})
        .await
        .unwrap();
    assert_eq!(sub.book.chapters.len(), 2);
    assert!(continue_story(&app, 0, Action::Section, |_| {})
        .await
        .is_err());
    let saved = app.storage.load_state().unwrap();
    assert_eq!(saved.shelf_books[0].chapters.len(), 3);
    let app = AppState {
        state: saved.into(),
        ..app
    };
    let finished = continue_story(&app, 0, Action::Section, |_| {})
        .await
        .unwrap();
    assert_eq!(finished.book.chapters.len(), 6);
    let requests = server.join().unwrap();
    assert_eq!(requests[6]["messages"].as_array().unwrap().len(), 2);
    assert!(requests[6]
        .to_string()
        .contains("<previous>第三章</previous>"));
}

#[tokio::test]
async fn feedback_routes_and_private_history_survive_restart() {
    use crate::commands::{apply_feedback, AppState, Feedback};
    use crate::storage::{export_full_backup_zip, import_full_backup_zip, AppStorage};
    let mut state = PersistedState::default();
    for key in ["author", "editor"] {
        state.settings.roles.get_mut(key).unwrap().model = Some(format!("test-{key}"));
    }
    let patch = |n| {
        json!({"outline":[event("追寻旧船")],"chapters":[{"chapter":n,"title":"上船","outline":"渡河去北岸","hint":"注意船票"}]}).to_string()
    };
    let server = model(
        &mut state,
        vec![
            cards(),
            opening("路边有棵树"),
            proposal(1, vec!["找人"]),
            "旧稿只有一只鞋".into(),
            patch(2),
            patch(3),
            "第二稿只有一把扇子".into(),
            "{}".into(),
            "终稿有一枚铜钱".into(),
            "抵达北岸".into(),
        ],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["悬疑".into()],
        &[],
        with_length(NovelLength::Short),
    )
    .await
    .unwrap()
    .remove(0);
    let mut book = start_book(&client, &state, seed).await.unwrap();
    book.id = 123;
    prepare_volume(&client, &state, &mut book).await.unwrap();
    write_next(&client, &state, &mut book, &mut vec![])
        .await
        .unwrap();
    book.tts_files.push(TtsAudioEntry {
        chapter_index: 1,
        language: Default::default(),
        mime_type: "audio/mpeg".into(),
        base64_data: "AA==".into(),
        voice_key: "v".into(),
    });
    state.shelf_books.push(book.clone());
    let folder = tempfile::tempdir().unwrap();
    let app = AppState {
        state: state.into(),
        storage: AppStorage::new(folder.path().into()).unwrap(),
        ai_client: client,
    };
    assert!(apply_feedback(&app, 123, 0, Feedback::Outline, " ")
        .await
        .is_err());
    assert!(
        apply_feedback(&app, 123, 0, Feedback::Outline, "回头改过去")
            .await
            .is_err()
    );
    assert_eq!(
        app.state.lock().await.shelf_books[0].novel_info,
        book.novel_info
    );
    let revised = apply_feedback(&app, 123, 0, Feedback::Outline, "下一章请坐船")
        .await
        .unwrap();
    assert_eq!(revised.chapters, book.chapters);
    assert_eq!(
        revised.information().plan.unwrap().outline[0].title,
        "追寻旧船"
    );
    let changed = apply_feedback(&app, 123, 1, Feedback::Chapter, "鞋子不合适")
        .await
        .unwrap();
    assert!(changed.tts_files.is_empty());
    assert_eq!(changed.chapters[0], book.chapters[0]);
    assert_eq!(changed.revisions[0].chapter, book.chapters[1]);
    assert!(apply_feedback(&app, 123, 1, Feedback::Chapter, "无效输出")
        .await
        .is_err());
    assert_eq!(
        app.storage.load_state().unwrap().shelf_books[0]
            .revisions
            .len(),
        1
    );
    let result = apply_feedback(&app, 123, 1, Feedback::Chapter, "改成铜钱")
        .await
        .unwrap();
    let disk = app.storage.load_state().unwrap();
    let saved = import_full_backup_zip(&export_full_backup_zip(&disk).unwrap()).unwrap();
    assert_eq!(saved.shelf_books[0].revisions.len(), 2);
    assert_eq!(
        saved.shelf_books[0].revisions[1].chapter,
        changed.chapters[1]
    );
    let single = export_book_zip(&result).unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&single)).unwrap();
    assert!(zip.by_name("history.json").is_err());
    for i in 0..zip.len() {
        let mut buf = String::new();
        zip.by_index(i).unwrap().read_to_string(&mut buf).unwrap();
        assert!(!buf.contains("旧稿只有") && !buf.contains("第二稿只有"));
    }
    let mut imported = import_book_zip(&single, 8).unwrap();
    assert!(imported.revisions.is_empty());
    assert_eq!(imported.chapters[1].paragraphs, ["终稿有一枚铜钱"]);
    write_next(&app.ai_client, &disk, &mut imported, &mut vec![])
        .await
        .unwrap();
    let requests = server.join().unwrap();
    assert_eq!(requests[5]["model"], "test-editor");
    assert!(requests[5].to_string().contains("下一章请坐船"));
    assert_eq!(requests[6]["model"], "test-author");
    let req = requests[6].to_string();
    assert!(
        req.contains("鞋子不合适") && req.contains("旧稿只有一只鞋") && req.contains("路边有棵树")
    );
    assert!(!req.contains("密钥1") && !req.contains("追寻旧船"));
    let next = requests[9].to_string();
    assert!(next.contains("渡河去北岸") && next.contains("终稿有一枚铜钱"));
}

#[tokio::test]
async fn feedback_at_volume_boundary_plans_only_next_volume() {
    let mut state = PersistedState::default();
    let server = model(
        &mut state,
        vec![
            cards(),
            opening("今天下雨"),
            proposal(1, vec!["前因", "后果"]),
            proposal(19, vec!["新路线"]),
        ],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["悬疑".into()],
        &[],
        with_length(NovelLength::Medium),
    )
    .await
    .unwrap()
    .remove(0);
    let mut book = start_book(&client, &state, seed).await.unwrap();
    prepare_volume(&client, &state, &mut book).await.unwrap();
    book.chapters.resize(18, Chapter::default());
    revise_plan(&client, &state, &mut book, "改走山路")
        .await
        .unwrap();
    let plan = book.information().plan.unwrap();
    assert_eq!(json!(plan.outline), json!([event("前因"), event("新路线")]));
    assert_eq!(plan.volumes.len(), 2);
    assert_eq!(book.chapters.len(), 18);
    assert!(server.join().unwrap()[3].to_string().contains("改走山路"));
}

#[tokio::test]
async fn comments_follow_new_chapters_and_never_block_the_story() {
    use crate::commands::{continue_story, start_story, Action, AppState};
    use crate::storage::AppStorage;
    let mut state = PersistedState::default();
    let mut replies = vec![cards(), opening("第一章")];
    let comments = vec!["自动评论".to_string(); 3];
    replies.extend(comments.clone());
    replies.extend([proposal(1, vec!["回乡"]), "第二章".into()]);
    replies.extend(comments.clone());
    replies.extend(["第三章".into(), "第四章".into(), "{}".into()]);
    for chapter in ["第五章", "第六章"] {
        replies.push(chapter.into());
        replies.extend(comments.clone());
    }
    let server = model(&mut state, replies);
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        with_length(NovelLength::Short),
    )
    .await
    .unwrap()
    .remove(0);
    let folder = tempfile::tempdir().unwrap();
    let app = AppState {
        state: state.into(),
        storage: AppStorage::new(folder.path().into()).unwrap(),
        ai_client: client,
    };
    let first = start_story(&app, seed, true, |_| {}).await.unwrap();
    assert!(first.comment_error.is_none());
    assert!(!first.book.comments.is_empty());
    let id = first.book.id;
    let sub = continue_story(&app, id, Action::Subscribe, |_| {})
        .await
        .unwrap();
    assert!(sub.book.comments.iter().any(|c| c.chapter_index == 1));
    app.state.lock().await.shelf_books[0].comments_enabled = false;
    let next = continue_story(&app, id, Action::Next, |_| {})
        .await
        .unwrap();
    assert_eq!(next.book.comments.len(), sub.book.comments.len());
    app.state.lock().await.shelf_books[0].comments_enabled = true;
    let batch = continue_story(&app, id, Action::Section, |_| {})
        .await
        .unwrap();
    assert!(batch.comment_error.is_some());
    let saved = app.storage.load_state().unwrap();
    let book = &saved.shelf_books[0];
    assert_eq!(book.chapters.len(), 6);
    for i in 0..6 {
        assert_eq!(
            book.comments.iter().any(|c| c.chapter_index == i),
            [0, 1, 4, 5].contains(&i)
        );
    }
    let requests = server.join().unwrap();
    assert_eq!(requests.len(), 21);
    assert!(requests[2].to_string().contains("第一章"));
}

#[tokio::test]
async fn cancelling_during_comments_preserves_the_saved_chapter() {
    use crate::commands::{start_story, AppState};
    use crate::generations::{Generations, Progress};
    use crate::storage::AppStorage;
    use std::time::Duration;

    let mut state = PersistedState::default();
    let server = model(&mut state, vec![cards(), opening("保留这一章")]);
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        Default::default(),
    )
    .await
    .unwrap()
    .remove(0);
    let folder = tempfile::tempdir().unwrap();
    let app = AppState {
        state: state.into(),
        storage: AppStorage::new(folder.path().into()).unwrap(),
        ai_client: client,
    };
    // 让第一轮评论等待 HTTP 响应，确认停止操作无需等服务端返回。
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let (sent, received) = tokio::sync::oneshot::channel();
    let waiting = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut buf = [0; 1024];
        assert!(socket.read(&mut buf).unwrap() > 0);
        sent.send(socket).unwrap();
    });
    let jobs = Generations::default();
    let channel = tauri::ipc::Channel::new(|_| Ok(()));
    let events = std::cell::RefCell::new(Vec::new());
    let work = start_story(&app, seed, true, |event| {
        if matches!(event, Progress::Saved { .. }) {
            app.state.try_lock().unwrap().settings.endpoints[0].base_url = address.clone();
        }
        events.borrow_mut().push(event);
    });
    let (result, _socket) = tokio::time::timeout(Duration::from_secs(5), async {
        tokio::join!(jobs.run(&channel, work), async {
            let socket = received.await.unwrap();
            jobs.stop(channel.id());
            socket
        })
    })
    .await
    .unwrap();
    assert_eq!(result.err().unwrap(), "GENERATION_STOPPED");
    let saved = app.storage.load_state().unwrap();
    let book = &saved.shelf_books[0];
    assert_eq!(book.chapters[0].paragraphs, ["保留这一章"]);
    assert!(book.comments.is_empty());
    assert_eq!(
        events.into_inner(),
        [
            Progress::Saved {
                book_id: book.id,
                chapter: 1
            },
            Progress::Comments {
                chapter: 1,
                round: 1
            },
        ]
    );
    assert_eq!(server.join().unwrap().len(), 2);
    waiting.join().unwrap();
}

#[tokio::test]
async fn character_snapshots_and_section_dialogues_reach_the_right_model() {
    use crate::storage::{export_full_backup_zip, import_full_backup_zip};
    let mut state = PersistedState::default();
    state.settings.character_cards = serde_json::from_value(json!([{
        "id":"a","enabled":true,"source":"原书","name":"阿山","personality":"谨慎",
        "examples":["很久以前","最近一","最近二","最近三"]
    },{
        "id":"b","enabled":false,"name":"未选","personality":"不应发送","examples":[]
    }]))
    .unwrap();
    assert!(cast::selected(&state, &["b".into()]).is_err());
    let server = model(
        &mut state,
        vec![
            cards(),
            opening("首章"),
            proposal(1, vec!["回乡"]),
            "第七章".into(),
        ],
    );
    let client = LlmClient::new();
    let mut seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &["a".into()],
        with_length(NovelLength::Short),
    )
    .await
    .unwrap()
    .remove(0);
    assert_eq!(seed.specified_characters[0].examples.len(), 3);
    let backup = export_full_backup_zip(&state).unwrap();
    let restored = import_full_backup_zip(&backup).unwrap();
    assert_eq!(restored.settings.character_cards[0].card.examples.len(), 4);
    state.settings.character_cards.clear();
    let mut book = start_book(&client, &state, seed.clone()).await.unwrap();
    prepare_volume(&client, &state, &mut book).await.unwrap();
    let info = book.novel_info.as_ref().unwrap();
    let volume = &info.plan.as_ref().unwrap().volumes[0];
    let mut missing = volume.clone();
    missing.cast.truncate(3);
    assert!(cast::require_new(&missing, info, 0).is_err());
    let mut renamed = volume.clone();
    renamed.cast[1].name = "被替换的人物".into();
    assert!(cast::require_new(&renamed, info, 0).is_err());
    seed.specified_characters[0].name = "另一位".into();
    assert!(cast::require_new(
        volume,
        &NovelInfo {
            seed,
            ..info.clone()
        },
        0
    )
    .is_err());
    book.chapters.resize(6, Chapter::default());
    write_next(&client, &state, &mut book, &mut vec![])
        .await
        .unwrap();
    let requests = server.join().unwrap();
    for r in &requests[..3] {
        let prompt = r.to_string();
        assert!(prompt.contains("谨慎") && prompt.contains("最近三"));
        assert!(!prompt.contains("很久以前") && !prompt.contains("不应发送"));
    }
    let next = requests[3].to_string();
    assert!(next.contains("阿山答1-1-0"));
    assert!(!next.contains("阿山答1-0-0") && !next.contains("阿山答1-2-0"));
    assert!(next.contains("寻父途中1") && !next.contains("寻父途中0"));
}

#[test]
fn rejects_incomplete_repeated_outside_or_spoiling_dialogues() {
    let volume = |n| {
        serde_json::from_str::<PlanningReply>(&proposal(n, vec![]))
            .unwrap()
            .volume
    };
    let mut plan = NovelPlan {
        outline: vec![],
        volumes: vec![volume(1), volume(19)],
    };
    assert!(cast::validate(&plan).is_ok());
    let previous = plan.volumes[0].cast[0].examples[0][0].clone();
    for bad in [
        previous,
        ["路人".into(), "走吗".into(), "不了".into()],
        ["阿山".into(), "走吗".into(), "不了".into()],
        ["石叔".into(), "走吗".into(), "密钥19".into()],
    ] {
        plan.volumes[1].cast[0].examples[0][0] = bad;
        assert!(cast::validate(&plan).is_err());
    }
    plan.volumes[1] = volume(19);
    plan.volumes[1].cast[0].examples[1].pop();
    assert!(cast::validate(&plan).is_err());
}

#[tokio::test]
async fn returning_cast_survives_a_volume_offstage() {
    let mut state = PersistedState::default();
    let mut middle: Value = serde_json::from_str(&proposal(19, vec![])).unwrap();
    middle["volume"]["cast"].as_array_mut().unwrap().pop();
    for section in middle["volume"]["sections"].as_array_mut().unwrap() {
        section["states"].as_object_mut().unwrap().remove("小春");
    }
    let mut last: Value = serde_json::from_str(&proposal(37, vec![])).unwrap();
    last["volume"]["cast"].as_array_mut().unwrap().reverse();
    let server = model(
        &mut state,
        vec![
            cards(),
            opening("第一章"),
            proposal(1, vec!["回乡", "离开", "重逢"]),
            middle.to_string(),
            last.to_string(),
        ],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &state,
        vec!["历史".into()],
        &[],
        with_length(NovelLength::Long),
    )
    .await
    .unwrap()
    .remove(0);
    let mut book = start_book(&client, &state, seed).await.unwrap();
    for n in [1, 18, 36] {
        book.chapters.resize(n, Chapter::default());
        prepare_volume(&client, &state, &mut book).await.unwrap();
    }
    let requests = server.join().unwrap();
    assert!(requests[4].to_string().contains("小春答1-2-2"));
    let plan = book.information().plan.unwrap();
    assert_eq!(plan.volumes[1].cast.len(), 3);
    assert_eq!(plan.volumes[2].cast[3].name, "小春");
}

#[tokio::test]
async fn selected_message_presets_survive_backup_and_keep_book_tasks() {
    use crate::storage::{export_full_backup_zip, import_full_backup_zip};
    let mut state = PersistedState::default();
    for key in ["editor", "author"] {
        let preset: crate::models::MessagePreset = serde_json::from_value(json!({
            "name":key, "imported":true, "prompts":[
                {"name":"主提示","role":"system","content":format!("{key} {{{{char}}}} 给 {{{{user}}}}"),"enabled":true},
                {"role":"assistant","content":"停用的段落","enabled":false}
            ]
        })).unwrap();
        let role = state.settings.roles.get_mut(key).unwrap();
        role.active_preset = Some(format!("preset:{key}"));
        role.draft_prompts = Some(std::mem::replace(&mut role.prompts, preset.prompts.clone()));
        state.settings.prompt_presets.push(preset);
    }
    let mut restored = import_full_backup_zip(&export_full_backup_zip(&state).unwrap()).unwrap();
    assert_eq!(json!(restored.settings), json!(state.settings));
    let server = model(
        &mut restored,
        vec![
            cards(),
            opening("首章正文"),
            proposal(1, vec!["归家"]),
            "第二章".into(),
        ],
    );
    let client = LlmClient::new();
    let seed = search_books(
        &client,
        &restored,
        vec!["历史".into()],
        &[],
        with_length(NovelLength::Short),
    )
    .await
    .unwrap()
    .remove(0);
    let mut book = start_book(&client, &restored, seed.clone()).await.unwrap();
    prepare_volume(&client, &restored, &mut book).await.unwrap();
    write_next(&client, &restored, &mut book, &mut vec![])
        .await
        .unwrap();
    let req = server.join().unwrap();
    assert!(!req[1].to_string().contains(&seed.author.name));
    assert_eq!(
        req[3]["messages"][0]["content"],
        format!("author {} 给 读者", seed.author.name)
    );
    assert_eq!(
        req[2]["messages"][0]["content"],
        format!("editor {} 给 读者", seed.editor.name)
    );
    assert!(req[1].to_string().contains(&seed.summary));
    assert!(req[1].to_string().contains("<characters>"));
    assert!(req[2].to_string().contains("首章正文") && req[2].to_string().contains("volume.cast"));
    assert!(!json!(req).to_string().contains("停用的段落"));
}
