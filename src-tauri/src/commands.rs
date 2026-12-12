// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

use crate::ai::{parse_vertex_service_account, LlmClient};
use crate::generations::{Generations, Progress};
use crate::models::{
    AppSettings, Book, BookComment, BookSource, ChapterRevision, LogEntry, NovelInfo, NovelSeed,
    PersistedState, TtsAudioEntry, UserProfile, VertexServiceAccount,
};
use crate::pipeline::{
    find_book_mut, generate_chapter_comments, generate_cover_for_book, polish_custom,
    prepare_volume, revise_plan, rewrite_chapter, search_books, section_end, start_book,
    start_custom, synthesize_chapter_tts, translate_or_polish, validate_design, write_next,
    CustomContent, CustomNovel, History,
};
use crate::storage::{
    export_book_zip, export_full_backup_zip, import_book_zip as decode_book_zip,
    import_full_backup_zip, parse_plain_text_to_book, AppStorage,
};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use tauri::{ipc::Channel, State};
use tokio::sync::Mutex;

pub struct AppState {
    pub state: Mutex<PersistedState>,
    pub storage: AppStorage,
    pub ai_client: LlmClient,
}

fn next_book_id(state: &PersistedState) -> u64 {
    let max = state.shelf_books.iter().map(|b| b.id).max().unwrap_or(100);
    (chrono::Utc::now().timestamp_millis() as u64).max(max + 1)
}

#[tauri::command]
pub async fn load_persisted_state(
    app_state: State<'_, AppState>,
) -> Result<PersistedState, String> {
    let guard = app_state.state.lock().await;
    Ok(guard.clone())
}

#[tauri::command]
pub async fn save_profile(
    app_state: State<'_, AppState>,
    profile: UserProfile,
) -> Result<(), String> {
    let mut guard = app_state.state.lock().await;
    guard.profile = profile;
    app_state.storage.save_state(&guard)?;
    app_state.storage.append_log(
        guard.settings.logging_enabled,
        "info",
        "profile",
        "已更新个人资料与偏好/雷区",
    );
    Ok(())
}

#[tauri::command]
pub async fn list_models(
    app_state: State<'_, AppState>,
    endpoint: crate::models::ApiEndpointConfig,
) -> Result<Vec<String>, String> {
    app_state.ai_client.list_models(&endpoint).await
}

#[tauri::command]
pub async fn save_settings(
    app_state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    let mut guard = app_state.state.lock().await;
    settings.library.validate()?;
    guard.settings = settings;
    app_state.storage.save_state(&guard)?;
    app_state.storage.append_log(
        guard.settings.logging_enabled,
        "info",
        "settings",
        "已保存 API 与模型分工设置",
    );
    Ok(())
}

#[tauri::command]
pub fn parse_vertex_key(raw_json: String) -> Result<VertexServiceAccount, String> {
    // 只校验草稿，整批通过后与区域、模型一起由 save_settings 写入。
    parse_vertex_service_account(&raw_json)
}

#[tauri::command]
pub async fn import_plain_text_book(
    app_state: State<'_, AppState>,
    file_name: String,
    content: String,
) -> Result<Book, String> {
    let mut guard = app_state.state.lock().await;
    let id = next_book_id(&guard);
    let book = parse_plain_text_to_book(&file_name, &content, id, &guard.profile);
    guard.shelf_books.insert(0, book.clone());
    app_state.storage.save_state(&guard)?;
    app_state.storage.append_log(
        guard.settings.logging_enabled,
        "info",
        "import",
        &format!("导入本地文本书籍: {}", book.title),
    );
    Ok(book)
}

#[tauri::command]
pub async fn import_book_zip(
    app_state: State<'_, AppState>,
    bytes_base64: String,
) -> Result<Book, String> {
    let clean = bytes_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(&bytes_base64);
    let bytes = B64
        .decode(clean.trim())
        .map_err(|e| format!("ZIP Base64 解码失败: {e}"))?;
    let mut guard = app_state.state.lock().await;
    let id = next_book_id(&guard);
    let mut book = decode_book_zip(&bytes, id)?;
    book.source = BookSource::Imported;
    // 不从别人分享的单书包继承调用偏好。完整备份恢复仍保留原设置。
    book.comments_enabled = false;
    guard.shelf_books.insert(0, book.clone());
    app_state.storage.save_state(&guard)?;
    app_state.storage.append_log(
        guard.settings.logging_enabled,
        "info",
        "import",
        &format!("导入书本 ZIP: {}", book.title),
    );
    Ok(book)
}

#[tauri::command]
pub async fn export_book_zip_cmd(
    app_state: State<'_, AppState>,
    book_id: u64,
) -> Result<String, String> {
    let guard = app_state.state.lock().await;
    let book = guard
        .shelf_books
        .iter()
        .find(|b| b.id == book_id)
        .ok_or_else(|| format!("未找到可导出的书本 ID={book_id}"))?;
    let zip_bytes = export_book_zip(book)?;
    Ok(B64.encode(zip_bytes))
}

#[tauri::command]
pub async fn export_full_backup_zip_cmd(
    app_state: State<'_, AppState>,
    extra_json: serde_json::Value,
) -> Result<String, String> {
    let mut guard = app_state.state.lock().await;
    guard.extra_json = extra_json;
    let zip_bytes = export_full_backup_zip(&guard)?;
    app_state.storage.append_log(
        guard.settings.logging_enabled,
        "info",
        "backup",
        "导出完整数据备份 ZIP",
    );
    Ok(B64.encode(zip_bytes))
}

#[tauri::command]
pub async fn import_full_backup_zip_cmd(
    app_state: State<'_, AppState>,
    bytes_base64: String,
) -> Result<PersistedState, String> {
    let clean = bytes_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(&bytes_base64);
    let bytes = B64
        .decode(clean.trim())
        .map_err(|e| format!("备份 ZIP Base64 解码失败: {e}"))?;
    let restored = import_full_backup_zip(&bytes)?;
    let mut guard = app_state.state.lock().await;
    app_state.storage.save_state(&restored)?;
    *guard = restored.clone();
    Ok(restored)
}

fn find_book(state: &PersistedState, id: u64) -> Result<&Book, String> {
    state
        .shelf_books
        .iter()
        .find(|b| b.id == id)
        .ok_or_else(|| format!("未找到书籍 ID={id}"))
}

// 中断时只同步已落盘的目标书，不经 IPC 重传整座书架和接口配置。
#[tauri::command]
pub async fn load_book(
    app_state: State<'_, AppState>,
    book_id: u64,
) -> Result<Option<Book>, String> {
    let state = app_state.state.lock().await;
    Ok(state.shelf_books.iter().find(|b| b.id == book_id).cloned())
}

#[tauri::command]
pub async fn remove_book(app_state: State<'_, AppState>, book_id: u64) -> Result<(), String> {
    let mut guard = app_state.state.lock().await;
    guard.shelf_books.retain(|b| b.id != book_id);
    guard.edits.remove(&book_id);
    app_state.storage.save_state(&guard)
}

#[tauri::command]
pub fn cmd_stop_generation(jobs: State<'_, Generations>, task_id: u32) {
    jobs.stop(task_id);
}

#[tauri::command]
pub async fn cmd_search_books(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    tags: Vec<String>,
    world_book_ids: Vec<String>,
    character_ids: Vec<String>,
    creators: crate::pipeline::CreatorSelection,
) -> Result<Vec<NovelSeed>, String> {
    jobs.run(&progress, async {
        let state = writing_context(&app_state).await;
        let mut results =
            search_books(&app_state.ai_client, &state, tags, &character_ids, creators).await?;
        for seed in &mut results {
            seed.world_book_ids.clone_from(&world_book_ids);
        }
        let mut guard = app_state.state.lock().await;
        guard.discoveries = results.clone();
        app_state.storage.save_state(&guard)?;
        Ok(results)
    })
    .await
}

// 不把整座书架、封面和音频复制进写作上下文。
async fn writing_context(app: &AppState) -> PersistedState {
    let state = app.state.lock().await;
    PersistedState {
        profile: state.profile.clone(),
        settings: state.settings.clone(),
        ..Default::default()
    }
}

async fn book_context(app: &AppState, id: u64) -> Result<PersistedState, String> {
    let mut context = writing_context(app).await;
    let guard = app.state.lock().await;
    context.shelf_books.push(find_book(&guard, id)?.clone());
    Ok(context)
}

#[derive(serde::Serialize)]
pub struct PublishedBook {
    #[serde(flatten)]
    pub book: Book,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_error: Option<String>,
}

#[tauri::command]
pub async fn cmd_polish_custom(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    draft: CustomNovel,
) -> Result<CustomContent, String> {
    jobs.run(&progress, async {
        let state = writing_context(&app_state).await;
        polish_custom(&app_state.ai_client, &state, draft).await
    })
    .await
}

#[tauri::command]
pub async fn cmd_start_custom(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    draft: CustomNovel,
) -> Result<PublishedBook, String> {
    jobs.run(&progress, async {
        let state = writing_context(&app_state).await;
        let book = start_custom(&app_state.ai_client, &state, draft).await?;
        publish_trial(&app_state, book, false, |event| {
            let _ = progress.send(event);
        })
        .await
    })
    .await
}

#[tauri::command]
pub async fn cmd_start_book(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    seed: NovelSeed,
    comments_enabled: bool,
) -> Result<PublishedBook, String> {
    jobs.run(
        &progress,
        start_story(&app_state, seed, comments_enabled, |event| {
            let _ = progress.send(event);
        }),
    )
    .await
}

pub(crate) async fn start_story(
    app_state: &AppState,
    seed: NovelSeed,
    comments_enabled: bool,
    progress: impl Fn(Progress),
) -> Result<PublishedBook, String> {
    let state = writing_context(app_state).await;
    let book = start_book(&app_state.ai_client, &state, seed).await?;
    publish_trial(app_state, book, comments_enabled, progress).await
}

async fn publish_trial(
    app_state: &AppState,
    mut book: Book,
    comments_enabled: bool,
    progress: impl Fn(Progress),
) -> Result<PublishedBook, String> {
    let mut guard = app_state.state.lock().await;
    // 定制作品允许重名，尤其是只填写必选项的作品。
    if let Some(b) = guard.shelf_books.iter().find(|b| {
        !book.is_custom() && !b.is_custom() && b.title == book.title && b.intro == book.intro
    }) {
        return Ok(PublishedBook {
            book: b.clone(),
            comment_error: None,
        });
    }
    book.id = next_book_id(&guard);
    book.comments_enabled = comments_enabled;
    let book_id = book.id;
    guard.shelf_books.insert(0, book);
    if let Err(e) = app_state.storage.save_state(&guard) {
        guard.shelf_books.remove(0);
        return Err(e);
    }
    drop(guard);
    progress(Progress::Saved {
        book_id,
        chapter: 1,
    });
    let comment_error = add_reader_comments(app_state, book_id, 0, progress)
        .await
        .err();
    let guard = app_state.state.lock().await;
    Ok(PublishedBook {
        book: find_book(&guard, book_id)?.clone(),
        comment_error,
    })
}

#[tauri::command]
pub async fn cmd_save_design(
    app_state: State<'_, AppState>,
    book_id: u64,
    info: NovelInfo,
    written: usize,
) -> Result<Book, String> {
    let mut guard = app_state.state.lock().await;
    let book = find_book(&guard, book_id)?;
    if book.chapters.len() != written {
        return Err("章节已更新，请重新打开设计".into());
    }
    validate_design(&info)?;
    if let Some(plan) = &info.plan {
        if plan.chapters().count() < written {
            return Err("章节已更新，请重新打开设计".into());
        }
    } else if book.subscribed {
        return Err("缺少本章细纲".into());
    }
    if book.is_custom() || info.custom.is_some() {
        let original = book.novel_info.as_ref().ok_or("小说信息不完整")?;
        if original.custom != info.custom || original.seed != info.seed {
            return Err("小说信息不完整".into());
        }
    }
    if info.display_title() != book.title
        || info.seed.summary != book.intro
        || (!book.complete && !book.is_custom() && info.seed.protagonist.trim().is_empty())
    {
        return Err("小说信息不完整".into());
    }
    let book = find_book_mut(&mut guard, book_id).unwrap();
    let previous = book.novel_info.replace(info);
    if let Err(e) = app_state.storage.save_state(&guard) {
        find_book_mut(&mut guard, book_id).unwrap().novel_info = previous;
        return Err(e);
    }
    Ok(find_book(&guard, book_id)?.clone())
}

#[tauri::command]
pub async fn set_comments_enabled(
    app_state: State<'_, AppState>,
    book_id: u64,
    enabled: bool,
) -> Result<(), String> {
    let mut guard = app_state.state.lock().await;
    let book = find_book_mut(&mut guard, book_id).ok_or("书籍不存在")?;
    if book.comments_enabled == enabled {
        return Ok(());
    }
    book.comments_enabled = enabled;
    if let Err(e) = app_state.storage.save_state(&guard) {
        find_book_mut(&mut guard, book_id).unwrap().comments_enabled = !enabled;
        return Err(e);
    }
    Ok(())
}

#[tauri::command]
pub async fn cmd_comment(
    app_state: State<'_, AppState>,
    book_id: u64,
    id: String,
    comment: Option<BookComment>,
) -> Result<(), String> {
    let mut guard = app_state.state.lock().await;
    let book = find_book_mut(&mut guard, book_id).ok_or("书籍不存在")?;
    book.comments.retain(|c| c.id != id);
    if let Some(c) = comment {
        book.comments.insert(0, c);
    } else {
        // 只移除被举报的那一条，保留其他读者的发言。
        for c in &mut book.comments {
            if c.reply_to.as_ref() == Some(&id) {
                c.reply_to = None
            }
        }
    }
    app_state.storage.save_state(&guard)
}

async fn commit_story(
    app: &AppState,
    book: &Book,
    before: &Option<NovelInfo>,
    written: usize,
) -> Result<(), String> {
    let mut guard = app.state.lock().await;
    let live = find_book_mut(&mut guard, book.id).ok_or("书籍不存在")?;
    if live.chapters.len() != written
        || live.revisions.len() != book.revisions.len()
        || &live.novel_info != before
    {
        return Err("书本设计或章节已更新，请重试".into());
    }
    let previous = (live.words.clone(), live.subscribed, live.complete);
    live.chapters.extend_from_slice(&book.chapters[written..]);
    live.novel_info.clone_from(&book.novel_info);
    live.words.clone_from(&book.words);
    live.subscribed = book.subscribed;
    live.complete = book.complete;
    if let Err(e) = app.storage.save_state(&guard) {
        let live = find_book_mut(&mut guard, book.id).unwrap();
        live.chapters.truncate(written);
        live.novel_info.clone_from(before);
        (live.words, live.subscribed, live.complete) = previous;
        return Err(e);
    }
    Ok(())
}

#[derive(serde::Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Subscribe,
    Next,
    Section,
}

#[tauri::command]
pub async fn cmd_continue_book(
    app_state: State<'_, AppState>,
    book_id: u64,
    action: Action,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
) -> Result<PublishedBook, String> {
    jobs.run(
        &progress,
        continue_story(&app_state, book_id, action, |event| {
            let _ = progress.send(event);
        }),
    )
    .await
}

pub(crate) async fn continue_story(
    app_state: &AppState,
    book_id: u64,
    action: Action,
    progress: impl Fn(Progress),
) -> Result<PublishedBook, String> {
    let state = writing_context(app_state).await;
    let mut book = {
        let guard = app_state.state.lock().await;
        find_book(&guard, book_id)?.clone()
    };
    if book.complete {
        return Err("已完结".into());
    }
    if action == Action::Subscribe && book.subscribed {
        return Ok(PublishedBook {
            book,
            comment_error: None,
        });
    }
    if action != Action::Subscribe && !book.subscribed {
        return Err("请先订阅".into());
    }
    let before = book.novel_info.clone();
    let written = book.chapters.len();
    if before
        .as_ref()
        .and_then(|i| i.plan.as_ref())
        .is_none_or(|plan| plan.chapters().count() <= written)
    {
        progress(Progress::Planning);
    }
    if prepare_volume(&app_state.ai_client, &state, &mut book).await? {
        commit_story(app_state, &book, &before, written).await?;
    }
    let end = if action == Action::Section {
        section_end(&book)?
    } else {
        written + 1
    };
    let expected = book.novel_info.clone();
    let mut history = History::new();
    let mut comment_error = None;
    while book.chapters.len() < end {
        let start = book.chapters.len();
        progress(Progress::Writing {
            chapter: start + 1,
            end,
        });
        write_next(&app_state.ai_client, &state, &mut book, &mut history).await?;
        commit_story(app_state, &book, &expected, start).await?;
        progress(Progress::Saved {
            book_id,
            chapter: start + 1,
        });
        // 正文已落盘，评论失败不能中断整节续写。
        if let Err(error) = add_reader_comments(app_state, book_id, start, &progress).await {
            comment_error.get_or_insert(error);
        }
    }
    let guard = app_state.state.lock().await;
    Ok(PublishedBook {
        book: find_book(&guard, book_id)?.clone(),
        comment_error,
    })
}

#[tauri::command]
pub async fn cmd_generate_chapter_comments(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    book_id: u64,
    chapter_index: usize,
) -> Result<Vec<BookComment>, String> {
    jobs.run(
        &progress,
        add_reader_comments(&app_state, book_id, chapter_index, |event| {
            let _ = progress.send(event);
        }),
    )
    .await
}

pub(crate) async fn add_reader_comments(
    app: &AppState,
    book_id: u64,
    chapter_index: usize,
    progress: impl Fn(Progress),
) -> Result<Vec<BookComment>, String> {
    let enabled = || async {
        let guard = app.state.lock().await;
        find_book(&guard, book_id).is_ok_and(|b| b.comments_enabled)
    };
    if !enabled().await {
        return Ok(Vec::new());
    }
    let snapshot = book_context(app, book_id).await?;
    let comments = generate_chapter_comments(
        &app.ai_client,
        &snapshot,
        book_id,
        chapter_index,
        enabled,
        |round| {
            progress(Progress::Comments {
                chapter: chapter_index + 1,
                round,
            })
        },
    )
    .await?;
    let mut guard = app.state.lock().await;
    let book = find_book_mut(&mut guard, book_id).ok_or("书籍不存在")?;
    if !book.comments_enabled || comments.is_empty() {
        return Ok(Vec::new());
    }
    if book.chapters.get(chapter_index) != snapshot.shelf_books[0].chapters.get(chapter_index) {
        return Err("本章已更新，请重试".into());
    }
    let previous = book.comments.len();
    book.comments.extend_from_slice(&comments);
    if let Err(e) = app.storage.save_state(&guard) {
        find_book_mut(&mut guard, book_id)
            .unwrap()
            .comments
            .truncate(previous);
        return Err(e);
    }
    Ok(comments)
}

#[tauri::command]
pub async fn save_book_edits(
    app_state: State<'_, AppState>,
    book_id: u64,
    edits: crate::models::BookEdits,
) -> Result<(), String> {
    let mut guard = app_state.state.lock().await;
    if !guard.shelf_books.iter().any(|book| book.id == book_id) {
        return Err("书籍已不存在".into());
    }
    guard.edits.insert(book_id, edits);
    app_state.storage.save_state(&guard)
}

#[tauri::command]
pub async fn cmd_translate_or_polish(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    text: String,
    mode: String,
    detail: String,
) -> Result<String, String> {
    jobs.run(&progress, async {
        let state_clone = writing_context(&app_state).await;
        translate_or_polish(&app_state.ai_client, &state_clone, &text, &mode, &detail).await
    })
    .await
}

#[tauri::command]
pub async fn cmd_generate_book_cover(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    book_id: u64,
) -> Result<String, String> {
    jobs.run(&progress, async {
        let state_clone = book_context(&app_state, book_id).await?;
        let url = generate_cover_for_book(&app_state.ai_client, &state_clone, book_id).await?;
        let mut guard = app_state.state.lock().await;
        let book =
            find_book_mut(&mut guard, book_id).ok_or_else(|| format!("未找到书籍 ID={book_id}"))?;
        book.cover_base64 = Some(url.clone());
        app_state.storage.save_state(&guard)?;
        Ok(url)
    })
    .await
}

#[tauri::command]
pub async fn cmd_synthesize_chapter_tts(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    book_id: u64,
    chapter_index: usize,
) -> Result<TtsAudioEntry, String> {
    jobs.run(&progress, async {
        let state_clone = book_context(&app_state, book_id).await?;
        let tts =
            synthesize_chapter_tts(&app_state.ai_client, &state_clone, book_id, chapter_index)
                .await?;
        let mut guard = app_state.state.lock().await;
        let book =
            find_book_mut(&mut guard, book_id).ok_or_else(|| format!("未找到书籍 ID={book_id}"))?;
        if book.chapters.get(chapter_index)
            != state_clone.shelf_books[0].chapters.get(chapter_index)
        {
            return Err("本章已更新，请重试".into());
        }
        book.tts_files
            .retain(|t| t.chapter_index != chapter_index || t.language != tts.language);
        book.tts_files.push(tts.clone());
        app_state.storage.save_state(&guard)?;
        Ok(tts)
    })
    .await
}

#[tauri::command]
pub async fn cmd_read_logs(
    app_state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<LogEntry>, String> {
    app_state.storage.read_logs(limit.unwrap_or(100))
}

#[tauri::command]
pub async fn cmd_clear_logs(app_state: State<'_, AppState>) -> Result<(), String> {
    app_state.storage.clear_logs()
}

#[derive(serde::Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Feedback {
    Outline,
    Chapter,
}

#[tauri::command]
pub async fn cmd_feedback(
    app_state: State<'_, AppState>,
    jobs: State<'_, Generations>,
    progress: Channel<Progress>,
    book_id: u64,
    chapter_index: usize,
    kind: Feedback,
    feedback: String,
) -> Result<Book, String> {
    jobs.run(
        &progress,
        apply_feedback(&app_state, book_id, chapter_index, kind, feedback.trim()),
    )
    .await
}

pub(crate) async fn apply_feedback(
    app: &AppState,
    id: u64,
    index: usize,
    kind: Feedback,
    text: &str,
) -> Result<Book, String> {
    if text.trim().is_empty() {
        return Err("请先填写意见".into());
    }
    let state = writing_context(app).await;
    let mut snapshot = {
        let guard = app.state.lock().await;
        find_book(&guard, id)?.clone()
    };
    if index >= snapshot.chapters.len() {
        return Err("章节索引超出范围".into());
    }
    let original = snapshot.novel_info.clone();
    let replacement = match kind {
        Feedback::Outline => {
            let request = format!(
                "读者正在读第{}章《{}》，从最后已写章节之后调整。意见：{}",
                index + 1,
                snapshot.chapters[index].title,
                text
            );
            revise_plan(&app.ai_client, &state, &mut snapshot, &request).await?;
            None
        }
        Feedback::Chapter => {
            Some(rewrite_chapter(&app.ai_client, &state, &snapshot, index, text).await?)
        }
    };

    // 生成期间不持锁。提交时保留读者新发的评论，拒绝覆盖已改变的正文或设计。
    let mut guard = app.state.lock().await;
    let live = find_book_mut(&mut guard, id).ok_or("书籍不存在")?;
    if live.chapters != snapshot.chapters
        || live.novel_info != original
        || live.revisions.len() != snapshot.revisions.len()
    {
        return Err("书本设计或章节已更新，请重试".into());
    }
    let before = live.clone();
    if let Some(chapter) = replacement {
        let old = std::mem::replace(&mut live.chapters[index], chapter);
        live.revisions.push(ChapterRevision {
            chapter_index: index,
            saved_at: chrono::Utc::now().timestamp_millis(),
            chapter: old,
        });
        live.tts_files.retain(|t| t.chapter_index != index);
        let body = live.chapters[index].paragraphs.concat();
        for c in live
            .comments
            .iter_mut()
            .filter(|c| c.chapter_index == index && c.quote.is_some())
        {
            let quote = c.quote.as_deref().unwrap();
            // 书签偏移与 WebView 字符串一致，按 UTF-16 计数。原句消失时保留发言作章评。
            if let Some((prefix, _)) = body.split_once(quote) {
                let start = prefix.encode_utf16().count();
                c.start = Some(start);
                c.end = Some(start + quote.encode_utf16().count());
            } else {
                c.quote = None;
                c.start = None;
                c.end = None;
            }
        }
        crate::pipeline::update_words(live);
    } else {
        live.novel_info = snapshot.novel_info;
    }
    if let Err(e) = app.storage.save_state(&guard) {
        *find_book_mut(&mut guard, id).unwrap() = before;
        return Err(e);
    }
    Ok(find_book(&guard, id)?.clone())
}
