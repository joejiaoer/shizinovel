// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

use crate::models::{
    AppSettings, Book, BookSource, Chapter, LogEntry, PersistedState, Personas, TtsAudioEntry,
    UserProfile,
};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use std::fs::{self, OpenOptions};
use std::io::{Cursor, Read, Write};
use std::path::PathBuf;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

pub struct AppStorage {
    base_dir: PathBuf,
}

impl AppStorage {
    pub fn new(base_dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&base_dir).map_err(|e| format!("无法创建数据目录: {e}"))?;
        fs::create_dir_all(base_dir.join("logs")).map_err(|e| format!("无法创建日志目录: {e}"))?;
        Ok(Self { base_dir })
    }

    fn state_file(&self) -> PathBuf {
        self.base_dir.join("serial.json")
    }

    fn log_file(&self) -> PathBuf {
        let day = Utc::now().format("%Y-%m-%d");
        self.base_dir.join("logs").join(format!("shizi-{day}.log"))
    }

    pub fn load_state(&self) -> Result<PersistedState, String> {
        let path = self.state_file();
        if !path.exists() {
            return Ok(PersistedState::default());
        }
        let raw = fs::read(path).map_err(|e| format!("读取状态文件失败: {e}"))?;
        let mut state: PersistedState = serde_json::from_slice(&raw)
            .or_else(|error| {
                // 本地旧字符串大纲、缺少对话的旧首章人设只保留阅读本。
                // 新结构损坏或 ZIP 导入仍严格报错，避免吞掉其他解析错误。
                let mut data: serde_json::Value = serde_json::from_slice(&raw)?;
                let mut retired = false;
                if let Some(books) = data["shelf_books"].as_array_mut() {
                    for book in books {
                        let old_profiles = book
                            .pointer("/novel_info/opening_cast/protagonist")
                            .is_some_and(|p| {
                                p.get("name").is_some() && p.get("examples").is_none()
                            });
                        if old_profiles
                            || book
                                .pointer("/novel_info/plan/outline/0")
                                .is_some_and(|v| v.is_string())
                        {
                            book["novel_info"]["plan"] = serde_json::Value::Null;
                            book["novel_info"]["opening_cast"] = serde_json::Value::Null;
                            book["subscribed"] = false.into();
                            book["complete"] = true.into();
                            book["source"] = "imported".into();
                            retired = true;
                        }
                    }
                }
                if !retired {
                    return Err(error);
                }
                serde_json::from_value(data)
            })
            .map_err(|e| format!("无法解析 serial.json: {e}"))?;
        // 老试读书只有正文，没有首次规划必需的三份人设，保留阅读入口。
        for book in &mut state.shelf_books {
            if book.source == BookSource::Shelf
                && !book.subscribed
                && !book.complete
                && book.novel_info.as_ref().is_some_and(|info| {
                    info.plan.is_none() && info.opening_cast.is_none() && info.custom.is_none()
                })
            {
                book.source = BookSource::Imported;
                book.complete = true;
            }
        }
        state.settings.refresh_writing_defaults();
        state.settings.library.validate()?;
        Ok(state)
    }

    pub fn save_state(&self, state: &PersistedState) -> Result<(), String> {
        // 每章成功后先写同目录临时文件，写入失败时保留上一个完整存档。
        let temp = self.base_dir.join("serial.tmp");
        let bytes = serde_json::to_vec(state).map_err(|e| format!("序列化失败: {e}"))?;
        fs::write(&temp, bytes)
            .and_then(|_| fs::rename(&temp, self.state_file()))
            .map_err(|e| format!("写入状态文件失败: {e}"))
    }

    pub fn append_log(&self, enabled: bool, level: &str, category: &str, message: &str) {
        if !enabled {
            return;
        }
        let entry = LogEntry {
            timestamp: Utc::now().to_rfc3339(),
            level: level.to_string(),
            category: category.to_string(),
            message: message.to_string(),
        };
        if let Ok(line) = serde_json::to_string(&entry) {
            if let Ok(mut file) = OpenOptions::new()
                .create(true)
                .append(true)
                .open(self.log_file())
            {
                let _ = writeln!(file, "{line}");
            }
        }
    }

    pub fn read_logs(&self, limit: usize) -> Result<Vec<LogEntry>, String> {
        let dir = self.base_dir.join("logs");
        let mut files: Vec<PathBuf> = fs::read_dir(&dir)
            .map_err(|e| format!("读取日志目录失败: {e}"))?
            .filter_map(|e| e.ok().map(|v| v.path()))
            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("log"))
            .collect();
        files.sort();
        let mut entries = Vec::new();
        for path in files {
            if let Ok(raw) = fs::read_to_string(path) {
                for line in raw.lines() {
                    if let Ok(entry) = serde_json::from_str::<LogEntry>(line) {
                        entries.push(entry);
                    }
                }
            }
        }
        if entries.len() > limit {
            let start = entries.len() - limit;
            entries = entries[start..].to_vec();
        }
        Ok(entries)
    }

    pub fn clear_logs(&self) -> Result<(), String> {
        let dir = self.base_dir.join("logs");
        if dir.exists() {
            for entry in fs::read_dir(&dir).map_err(|e| format!("读取日志失败: {e}"))? {
                if let Ok(item) = entry {
                    let _ = fs::remove_file(item.path());
                }
            }
        }
        Ok(())
    }
}

fn is_chapter_heading(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 64 {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("# ") {
        return Some(rest.trim().to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("## ") {
        return Some(rest.trim().to_string());
    }
    if trimmed.starts_with('第')
        && (trimmed.contains('章') || trimmed.contains('节') || trimmed.contains('回'))
    {
        return Some(trimmed.to_string());
    }
    let lower = trimmed.to_lowercase();
    if ["chapter ", "глава ", "chapitre ", "kapitel "]
        .iter()
        .any(|prefix| lower.starts_with(prefix))
    {
        return Some(trimmed.to_string());
    }
    None
}

/// 将普通 .txt / .md 文件解析为本地书架书籍（普通阅读器模式）
pub fn parse_plain_text_to_book(
    file_name: &str,
    content: &str,
    id: u64,
    profile: &UserProfile,
) -> Book {
    let clean_title = file_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(file_name)
        .trim_end_matches(".txt")
        .trim_end_matches(".TXT")
        .trim_end_matches(".md")
        .trim_end_matches(".MD")
        .trim();
    let title = if clean_title.is_empty() {
        "本地导入作品".to_string()
    } else {
        clean_title.to_string()
    };

    let mut chapters: Vec<Chapter> = Vec::new();
    let mut current_title = String::new();
    let mut current_paras: Vec<String> = Vec::new();
    let mut current_afterword = String::new();
    let mut in_afterword = false;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line == "### 作者说" || line == "## 作者说" {
            in_afterword = true;
            continue;
        }
        if let Some(heading) = is_chapter_heading(line) {
            if !current_paras.is_empty() || !current_title.is_empty() {
                chapters.push(Chapter {
                    title: if current_title.is_empty() {
                        format!("第{}章", chapters.len() + 1)
                    } else {
                        current_title.clone()
                    },
                    paragraphs: std::mem::take(&mut current_paras),
                    afterword: std::mem::take(&mut current_afterword),
                    ..Chapter::default()
                });
            }
            current_title = heading;
            in_afterword = false;
        } else if in_afterword {
            if !current_afterword.is_empty() {
                current_afterword.push('\n');
            }
            current_afterword.push_str(line);
        } else {
            current_paras.push(line.to_string());
        }
    }

    if !current_paras.is_empty() || !current_title.is_empty() {
        chapters.push(Chapter {
            title: if current_title.is_empty() {
                "全文阅读".to_string()
            } else {
                current_title
            },
            paragraphs: current_paras,
            afterword: current_afterword,
            ..Chapter::default()
        });
    }

    if chapters.is_empty() {
        chapters.push(Chapter {
            title: "正文".to_string(),
            paragraphs: vec!["（文件内容为空）".to_string()],
            afterword: String::new(),
            ..Chapter::default()
        });
    } else if chapters.len() == 1 && chapters[0].paragraphs.len() > 80 {
        // 对于无章节标记的长篇纯文本，自动切分章节以便阅读体验
        let all = std::mem::take(&mut chapters[0].paragraphs);
        chapters.clear();
        for (idx, chunk) in all.chunks(45).enumerate() {
            chapters.push(Chapter {
                title: format!("第 {} 节", idx + 1),
                paragraphs: chunk.to_vec(),
                afterword: String::new(),
                ..Chapter::default()
            });
        }
    }

    let total_chars: usize = chapters
        .iter()
        .flat_map(|c| c.paragraphs.iter())
        .map(|p| p.chars().count())
        .sum();
    let words = format!("{:.1}", (total_chars as f64 / 10000.0).max(0.1));
    let intro = chapters
        .first()
        .and_then(|c| c.paragraphs.first())
        .map(|p| p.chars().take(120).collect::<String>())
        .unwrap_or_else(|| "本地导入文本作品。".to_string());

    Book {
        id,
        title,
        author: "本地导入".to_string(),
        genre: "本地".to_string(),
        rating: 9.0,
        words,
        complete: true,
        avatar: profile.custom_author.avatar.clone(),
        intro,
        source: BookSource::Imported,
        subscribed: false,
        novel_info: None,
        chapters,
        comments_enabled: false,
        revisions: Vec::new(),
        personas: Personas {
            editor: profile.custom_editor.clone(),
            author: profile.custom_author.clone(),
            readers: Vec::new(),
        },
        comments: Vec::new(),
        cover_base64: None,
        tts_files: Vec::new(),
    }
}

pub fn render_novel_markdown(book: &Book) -> String {
    let mut md = format!(
        "# {}\n\n作者：{}\n分区：{}\n\n{}\n\n",
        book.title, book.author, book.genre, book.intro
    );
    for (idx, chapter) in book.chapters.iter().enumerate() {
        md.push_str(&format!("## 第{}章 {}\n\n", idx + 1, chapter.title));
        for p in &chapter.paragraphs {
            md.push_str(p);
            md.push_str("\n\n");
        }
        if !chapter.afterword.trim().is_empty() {
            md.push_str("### 作者说\n\n");
            md.push_str(chapter.afterword.trim());
            md.push_str("\n\n");
        }
    }
    md
}

fn decode_data_url_or_b64(input: &str) -> Result<(String, Vec<u8>), String> {
    if let Some((meta, payload)) = input.split_once(',') {
        let ext = if meta.contains("png") {
            "png"
        } else if meta.contains("jpeg") || meta.contains("jpg") {
            "jpg"
        } else if meta.contains("wav") {
            "wav"
        } else if meta.contains("mpeg") || meta.contains("mp3") {
            "mp3"
        } else {
            "webp"
        };
        let bytes = B64
            .decode(payload.trim())
            .map_err(|e| format!("Base64 解码失败: {e}"))?;
        Ok((ext.to_string(), bytes))
    } else {
        let bytes = B64
            .decode(input.trim())
            .map_err(|e| format!("Base64 解码失败: {e}"))?;
        Ok(("bin".to_string(), bytes))
    }
}

pub fn export_book_zip(book: &Book) -> Result<Vec<u8>, String> {
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cursor);
        let opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        let mut manifest = book.clone();
        // 单书导出只带当前稿，历史版本独立存入应用备份。
        manifest.revisions.clear();
        manifest.novel_info = None;
        zip.start_file("novel_info.json", opts)
            .map_err(|e| e.to_string())?;
        let info = serde_json::to_vec_pretty(&book.information()).map_err(|e| e.to_string())?;
        zip.write_all(&info).map_err(|e| e.to_string())?;
        manifest.cover_base64 = None;
        manifest.tts_files = Vec::new();
        manifest.comments = Vec::new();

        zip.start_file("book.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(
            serde_json::to_string_pretty(&manifest)
                .map_err(|e| e.to_string())?
                .as_bytes(),
        )
        .map_err(|e| e.to_string())?;

        zip.start_file("novel.md", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(render_novel_markdown(book).as_bytes())
            .map_err(|e| e.to_string())?;

        zip.start_file("personas.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(
            serde_json::to_string_pretty(&book.personas)
                .map_err(|e| e.to_string())?
                .as_bytes(),
        )
        .map_err(|e| e.to_string())?;

        zip.start_file("comments.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(
            serde_json::to_string_pretty(&book.comments)
                .map_err(|e| e.to_string())?
                .as_bytes(),
        )
        .map_err(|e| e.to_string())?;

        if let Some(cover) = &book.cover_base64 {
            if let Ok((ext, bytes)) = decode_data_url_or_b64(cover) {
                let ext = if ext == "bin" { "webp" } else { ext.as_str() };
                zip.start_file(format!("cover.{ext}"), opts)
                    .map_err(|e| e.to_string())?;
                zip.write_all(&bytes).map_err(|e| e.to_string())?;
            }
        }

        if !book.tts_files.is_empty() {
            let keys = book
                .tts_files
                .iter()
                .map(|entry| (entry.chapter_index, entry.language, &entry.voice_key))
                .collect::<Vec<_>>();
            zip.start_file("voice_keys.json", opts)
                .map_err(|e| e.to_string())?;
            zip.write_all(&serde_json::to_vec(&keys).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        }
        for tts in &book.tts_files {
            if let Ok((detected_ext, bytes)) = decode_data_url_or_b64(&tts.base64_data) {
                let ext = if tts.mime_type.contains("wav") {
                    "wav"
                } else if tts.mime_type.contains("ogg") {
                    "ogg"
                } else if detected_ext != "bin" {
                    detected_ext.as_str()
                } else {
                    "mp3"
                };
                let suffix = match tts.language {
                    crate::models::Language::Chinese => String::new(),
                    lang => format!(".{}", lang.code()),
                };
                let name = format!("tts/chapter_{:03}{suffix}.{ext}", tts.chapter_index + 1);
                zip.start_file(name, opts).map_err(|e| e.to_string())?;
                zip.write_all(&bytes).map_err(|e| e.to_string())?;
            }
        }

        zip.finish().map_err(|e| e.to_string())?;
    }
    Ok(cursor.into_inner())
}

pub fn import_book_zip(bytes: &[u8], new_id: u64) -> Result<Book, String> {
    let reader = Cursor::new(bytes);
    let mut archive = ZipArchive::new(reader).map_err(|e| format!("无法打开书籍 ZIP: {e}"))?;

    let mut info = None;
    let mut book_json_raw: Option<String> = None;
    let mut personas_raw: Option<String> = None;
    let mut comments_raw: Option<String> = None;
    let mut cover_base64: Option<String> = None;
    let mut voice_keys: Vec<(usize, crate::models::Language, String)> = vec![];
    let mut tts_files: Vec<TtsAudioEntry> = Vec::new();

    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        if file.is_dir() || file.name() == "novel.md" {
            continue;
        }
        let name = file.name().to_string();
        let mut buf = Vec::new();
        file.read_to_end(&mut buf).map_err(|e| e.to_string())?;

        if name == "novel_info.json" {
            info = Some(
                serde_json::from_slice(&buf)
                    .map_err(|e| format!("novel_info.json 格式错误: {e}"))?,
            );
        } else if name == "book.json" {
            book_json_raw = Some(String::from_utf8_lossy(&buf).to_string());
        } else if name == "personas.json" {
            personas_raw = Some(String::from_utf8_lossy(&buf).to_string());
        } else if name == "comments.json" {
            comments_raw = Some(String::from_utf8_lossy(&buf).to_string());
        } else if name.starts_with("cover.") {
            let mime = if name.ends_with(".png") {
                "image/png"
            } else if name.ends_with(".jpg") || name.ends_with(".jpeg") {
                "image/jpeg"
            } else {
                "image/webp"
            };
            cover_base64 = Some(format!("data:{mime};base64,{}", B64.encode(&buf)));
        } else if name == "voice_keys.json" {
            voice_keys = serde_json::from_slice(&buf).unwrap_or_default();
        } else if name.starts_with("tts/") {
            let stem = name
                .trim_start_matches("tts/chapter_")
                .split('.')
                .next()
                .unwrap_or("1");
            let chapter_index = stem.parse::<usize>().unwrap_or(1).saturating_sub(1);
            let mime_type = if name.ends_with(".wav") {
                "audio/wav"
            } else if name.ends_with(".ogg") {
                "audio/ogg"
            } else {
                "audio/mpeg"
            }
            .to_string();
            let language = name
                .split('.')
                .nth(1)
                .and_then(|code| serde_json::from_value(serde_json::json!(code)).ok())
                .unwrap_or_default();
            tts_files.push(TtsAudioEntry {
                voice_key: String::new(),
                language,
                chapter_index,
                mime_type: mime_type.clone(),
                base64_data: format!("data:{mime_type};base64,{}", B64.encode(&buf)),
            });
        }
    }

    let raw = book_json_raw.ok_or("ZIP 中缺少 book.json")?;
    let mut book: Book =
        serde_json::from_str(&raw).map_err(|e| format!("book.json 格式错误: {e}"))?;
    let info: crate::models::NovelInfo = info.ok_or("ZIP 中缺少 novel_info.json")?;
    crate::pipeline::validate_design(&info)?;
    if book.source == BookSource::Shelf && info.opening_cast.is_none() && info.custom.is_none() {
        return Err("缺少首章角色人设".into());
    }
    if book.chapters.is_empty()
        || info.display_title() != book.title
        || book.subscribed != info.plan.is_some()
    {
        return Err("小说信息不完整".into());
    }
    if let Some(plan) = &info.plan {
        if plan.chapters().count() < book.chapters.len() {
            return Err("缺少本章细纲".into());
        }
    }
    book.novel_info = Some(info);
    if let Some(raw) = personas_raw {
        book.personas =
            serde_json::from_str(&raw).map_err(|e| format!("personas.json 格式错误: {e}"))?;
    }
    if let Some(raw) = comments_raw {
        book.comments =
            serde_json::from_str(&raw).map_err(|e| format!("comments.json 格式错误: {e}"))?;
    }
    book.revisions.clear();
    book.id = new_id;
    if cover_base64.is_some() {
        book.cover_base64 = cover_base64;
    }
    if !tts_files.is_empty() {
        for entry in &mut tts_files {
            if let Some((_, _, key)) = voice_keys
                .iter()
                .find(|(i, lang, _)| entry.chapter_index == *i && entry.language == *lang)
            {
                entry.voice_key.clone_from(key);
            }
        }
        book.tts_files = tts_files;
    }
    for comment in &mut book.comments {
        comment.book_id = new_id;
    }
    Ok(book)
}

pub fn export_full_backup_zip(state: &PersistedState) -> Result<Vec<u8>, String> {
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cursor);
        let opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        zip.start_file("user_data.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(
            serde_json::to_string_pretty(&state.profile)
                .map_err(|e| e.to_string())?
                .as_bytes(),
        )
        .map_err(|e| e.to_string())?;

        zip.start_file("settings.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(
            serde_json::to_string_pretty(&state.settings)
                .map_err(|e| e.to_string())?
                .as_bytes(),
        )
        .map_err(|e| e.to_string())?;

        zip.start_file("discoveries.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(
            serde_json::to_string_pretty(&state.discoveries)
                .map_err(|e| e.to_string())?
                .as_bytes(),
        )
        .map_err(|e| e.to_string())?;

        zip.start_file("extra_state.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(
            serde_json::to_string_pretty(&state.extra_json)
                .map_err(|e| e.to_string())?
                .as_bytes(),
        )
        .map_err(|e| e.to_string())?;

        let history = state
            .shelf_books
            .iter()
            .filter(|b| !b.revisions.is_empty())
            .map(|b| (b.id, &b.revisions))
            .collect::<std::collections::BTreeMap<_, _>>();
        zip.start_file("edits.json", opts)
            .map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut zip, &state.edits).map_err(|e| e.to_string())?;
        zip.start_file("history.json", opts)
            .map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut zip, &history).map_err(|e| e.to_string())?;
        for book in &state.shelf_books {
            let book_zip = export_book_zip(book)?;
            zip.start_file(format!("books/{}.zip", book.id), opts)
                .map_err(|e| e.to_string())?;
            zip.write_all(&book_zip).map_err(|e| e.to_string())?;
        }

        zip.finish().map_err(|e| e.to_string())?;
    }
    Ok(cursor.into_inner())
}

pub fn import_full_backup_zip(bytes: &[u8]) -> Result<PersistedState, String> {
    let reader = Cursor::new(bytes);
    let mut archive = ZipArchive::new(reader).map_err(|e| format!("无法读取备份 ZIP: {e}"))?;

    for required in [
        "user_data.json",
        "settings.json",
        "discoveries.json",
        "extra_state.json",
    ] {
        if !archive.file_names().any(|name| name == required) {
            return Err(format!("完整备份缺少 {required}"));
        }
    }
    let mut state = PersistedState::default();
    let mut history = std::collections::HashMap::<u64, Vec<crate::models::ChapterRevision>>::new();

    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        if file.is_dir() {
            continue;
        }
        let name = file.name().to_string();
        let mut buf = Vec::new();
        file.read_to_end(&mut buf).map_err(|e| e.to_string())?;

        if name == "edits.json" {
            state.edits =
                serde_json::from_slice(&buf).map_err(|e| format!("edits.json 解析失败: {e}"))?;
        } else if name == "history.json" {
            history =
                serde_json::from_slice(&buf).map_err(|e| format!("history.json 解析失败: {e}"))?;
        } else if name == "user_data.json" {
            state.profile = serde_json::from_slice::<UserProfile>(&buf)
                .map_err(|e| format!("user_data.json 解析失败: {e}"))?;
        } else if name == "settings.json" {
            state.settings = serde_json::from_slice::<AppSettings>(&buf)
                .map_err(|e| format!("settings.json 解析失败: {e}"))?;
        } else if name == "discoveries.json" {
            state.discoveries = serde_json::from_slice(&buf)
                .map_err(|e| format!("discoveries.json 解析失败: {e}"))?;
        } else if name == "extra_state.json" {
            state.extra_json =
                serde_json::from_slice(&buf).unwrap_or_else(|_| serde_json::json!({}));
        } else if name.starts_with("books/") && name.ends_with(".zip") {
            let id = name
                .trim_start_matches("books/")
                .trim_end_matches(".zip")
                .parse::<u64>()
                .unwrap_or(1000 + i as u64);
            state.shelf_books.push(import_book_zip(&buf, id)?);
        }
    }

    for book in &mut state.shelf_books {
        book.revisions = history.remove(&book.id).unwrap_or_default();
        if book
            .revisions
            .iter()
            .any(|r| r.chapter_index >= book.chapters.len() || r.chapter.paragraphs.is_empty())
        {
            return Err("章节历史与书籍不匹配".into());
        }
    }
    if !history.is_empty() {
        return Err("章节历史与书籍不匹配".into());
    }
    state.settings.refresh_writing_defaults();
    state.settings.library.validate()?;
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::BookComment;

    #[test]
    fn retired_outline_cannot_block_local_startup_or_hide_unrelated_errors() {
        let temp = tempfile::tempdir().unwrap();
        let storage = AppStorage::new(temp.path().into()).unwrap();
        let mut state = PersistedState::default();
        let mut book = parse_plain_text_to_book("雨.md", "保留正文", 101, &state.profile);
        book.novel_info = Some(book.information());
        state.shelf_books.push(book);
        let mut data = serde_json::json!(state);
        data["shelf_books"][0]["novel_info"]["plan"] =
            serde_json::json!({"outline":["旧大纲"],"volumes":[]});
        fs::write(storage.state_file(), data.to_string()).unwrap();
        let loaded = storage.load_state().unwrap();
        let old = &loaded.shelf_books[0];
        assert!(old.complete && !old.subscribed && old.information().plan.is_none());
        assert_eq!(old.chapters[0].paragraphs, ["保留正文"]);
        data["shelf_books"][0]["novel_info"]["plan"]["outline"] = serde_json::json!([{}]);
        fs::write(storage.state_file(), data.to_string()).unwrap();
        assert!(storage.load_state().is_err());
        data["shelf_books"][0]["novel_info"]["plan"] = serde_json::Value::Null;
        data["shelf_books"][0]["novel_info"]["opening_cast"] = serde_json::json!({
            "protagonist":{"name":"主角","personality":"认真","state":"家中","goal":"出门"},
            "supporting":[]
        });
        fs::write(storage.state_file(), data.to_string()).unwrap();
        let loaded = storage.load_state().unwrap();
        let old = &loaded.shelf_books[0];
        assert!(old.complete && old.information().opening_cast.is_none());
        assert_eq!(old.chapters[0].paragraphs, ["保留正文"]);
    }

    #[test]
    fn incomplete_old_preview_is_readable_but_cannot_start_an_invalid_plan() {
        let temp = tempfile::tempdir().unwrap();
        let storage = AppStorage::new(temp.path().into()).unwrap();
        let mut state = PersistedState::default();
        let mut book = parse_plain_text_to_book("开篇.md", "第一段正文", 102, &state.profile);
        book.source = BookSource::Shelf;
        book.complete = false;
        book.novel_info = Some(book.information());
        let zip = export_book_zip(&book).unwrap();
        assert!(import_book_zip(&zip, 103).is_err());
        state.shelf_books.push(book);
        storage.save_state(&state).unwrap();
        let loaded = storage.load_state().unwrap();
        let old = &loaded.shelf_books[0];
        assert!(old.source == BookSource::Imported && old.complete && !old.subscribed);
        assert_eq!(old.chapters[0].paragraphs, ["第一段正文"]);
    }

    #[test]
    fn recognizes_localized_chapter_headings() {
        for title in [
            "Chapter 1",
            "ГЛАВА 1",
            "Chapitre 1",
            "Kapitel 1",
            "第1章",
            "第一章",
        ] {
            assert_eq!(is_chapter_heading(title).as_deref(), Some(title));
        }
    }

    #[test]
    fn test_parse_plain_text_chapters() {
        let profile = UserProfile::default();
        let md = "# 青山有信\n\n第一段文字。\n\n第二段文字。\n\n## 第二章 渡口见月\n\n船停在岸边。";
        let book = parse_plain_text_to_book("青山有信.md", md, 101, &profile);
        assert_eq!(book.title, "青山有信");
        assert_eq!(book.chapters.len(), 2);
        assert_eq!(book.chapters[0].title, "青山有信");
        assert_eq!(book.chapters[1].title, "第二章 渡口见月");
    }

    #[test]
    fn test_book_zip_roundtrip_with_cover_and_tts() {
        let profile = UserProfile::default();
        let mut book = parse_plain_text_to_book(
            "测试书.txt",
            "第1章 初遇\n\n风起于青萍之末。",
            200,
            &profile,
        );
        book.chapters[0].summary = Some("两人已约好明天再见。".into());
        assert!(!render_novel_markdown(&book).contains("明天再见"));
        book.cover_base64 = Some("data:image/png;base64,iVBORw0KGgo=".to_string());
        book.tts_files.push(TtsAudioEntry {
            voice_key: String::new(),
            language: crate::models::Language::French,
            chapter_index: 0,
            mime_type: "audio/mpeg".to_string(),
            base64_data: "data:audio/mpeg;base64,SUQzAw==".to_string(),
        });
        book.comments.push(BookComment {
            id: "c1".to_string(),
            book_id: 200,
            chapter_index: 0,
            author_id: Some("main-001".into()),
            reply_to: None,
            author_name: "山野有雾".to_string(),
            author_avatar: crate::models::Avatar::Seed(1),
            text: "很有画面感！".to_string(),
            quote: None,
            start: None,
            end: None,
            likes: 5,
            is_user: false,
            timestamp: 1700000000,
        });

        let zip_bytes = export_book_zip(&book).expect("export zip");
        let restored = import_book_zip(&zip_bytes, 305).expect("import zip");
        assert!(import_full_backup_zip(&zip_bytes).is_err());
        assert_eq!(restored.id, 305);
        assert_eq!(restored.title, "测试书");
        assert_eq!(restored.chapters.len(), 1);
        assert_eq!(restored.chapters[0].summary, book.chapters[0].summary);
        assert_eq!(restored.comments.len(), 1);
        assert_eq!(restored.comments[0].book_id, 305);
        assert!(restored.cover_base64.is_some());
        assert_eq!(restored.tts_files.len(), 1);
        assert_eq!(
            restored.tts_files[0].language,
            crate::models::Language::French
        );
    }

    #[test]
    fn test_full_backup_zip_roundtrip() {
        let mut state = PersistedState::default();
        state.profile.name = "测试读者".to_string();
        let pattern = crate::models::Avatar::Pattern {
            formula: "cos(4*t)|0.1".into(),
            ink: "#baff22".into(),
            background: "#231730".into(),
        };
        state.profile.avatar = pattern.clone();
        state.profile.custom_author.avatar = pattern.clone();
        state.settings.library.wanderers[0].avatar = pattern.clone();
        state.settings.library.validate().unwrap();
        state.profile.preferences = "科幻悬疑".to_string();
        state.edits = serde_json::from_value(serde_json::json!({
            "37": {"rules": [], "versions": [
                {"id":"first","chapter":0,"saved_at":1,"kind":"translate","detail":"西语","text":"Hola"},
                {"id":"second","chapter":0,"saved_at":2,"kind":"polish","detail":"精简","text":"你好"}
            ]}
        })).unwrap();
        state.settings.logging_enabled = true;
        state.settings.language = crate::models::Language::Japanese;
        let book = parse_plain_text_to_book(
            "星海.md",
            "# 第一章 启航\n\n星光闪烁。",
            501,
            &state.profile,
        );
        let mut book = book;
        assert!(!book.comments_enabled);
        book.comments_enabled = true;
        state.discoveries.push(book.information().seed);
        state.shelf_books.push(book);

        let zip_bytes = export_full_backup_zip(&state).expect("export full backup");
        let restored = import_full_backup_zip(&zip_bytes).expect("import full backup");
        assert_eq!(restored.profile.name, "测试读者");
        assert_eq!(restored.profile.avatar, pattern);
        assert_eq!(restored.settings.library.wanderers[0].avatar, pattern);
        assert_eq!(restored.shelf_books[0].avatar, pattern);
        assert_eq!(restored.profile.preferences, "科幻悬疑");
        assert_eq!(restored.edits[&37].versions[0].text, "Hola");
        assert_eq!(restored.edits[&37].versions[1].detail, "精简");
        assert!(restored.settings.logging_enabled);
        assert_eq!(restored.settings.language.code(), "ja-JP");
        assert_eq!(restored.discoveries, state.discoveries);
        assert_eq!(restored.shelf_books.len(), 1);
        assert_eq!(restored.shelf_books[0].title, "星海");
        assert!(restored.shelf_books[0].comments_enabled);
    }
}
