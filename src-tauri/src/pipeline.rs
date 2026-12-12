// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

use crate::ai::LlmClient;
use crate::models::{
    Book, BookComment, BookSource, Chapter, PersistedState, Personas, TtsAudioEntry,
};
use chrono::Utc;
use std::collections::HashMap;
use uuid::Uuid;

mod writing;
pub use writing::*;

pub fn extract_json_value(raw: &str) -> Result<serde_json::Value, String> {
    let trimmed = raw.trim();
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
        return Ok(v);
    }
    if let Some(start) = trimmed.find("```json") {
        let rest = &trimmed[start + 7..];
        if let Some(end) = rest.find("```") {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(rest[..end].trim()) {
                return Ok(v);
            }
        }
    }
    if let Some(start) = trimmed.find("```") {
        let rest = &trimmed[start + 3..];
        if let Some(end) = rest.find("```") {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(rest[..end].trim()) {
                return Ok(v);
            }
        }
    }
    if let (Some(a), Some(b)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if b > a {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&trimmed[a..=b]) {
                return Ok(v);
            }
        }
    }
    if let (Some(a), Some(b)) = (trimmed.find('['), trimmed.rfind(']')) {
        if b > a {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&trimmed[a..=b]) {
                return Ok(v);
            }
        }
    }
    Err(format!(
        "未能从模型返回中解析出有效 JSON: {}",
        trimmed.chars().take(160).collect::<String>()
    ))
}

fn base_vars(state: &PersistedState) -> HashMap<&'static str, String> {
    let mut vars = HashMap::new();
    vars.insert("language", state.settings.language.prompt_name().into());
    vars.insert("language_code", state.settings.language.code().into());
    vars.insert("user", "读者".into());
    vars.insert("preferences", state.profile.preferences.clone());
    vars.insert("taboos", state.profile.taboos.clone());
    vars.insert("editor_persona", persona_text(&state.profile.custom_editor));
    vars.insert("author_persona", persona_text(&state.profile.custom_author));
    vars
}

fn text_paragraphs(raw: &str) -> Vec<String> {
    raw.lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect()
}

pub(crate) fn find_book_mut(state: &mut PersistedState, book_id: u64) -> Option<&mut Book> {
    state.shelf_books.iter_mut().find(|b| b.id == book_id)
}

mod comments;
pub use comments::generate_chapter_comments;

fn editing_prompt(
    state: &PersistedState,
    mode: &str,
    detail: &str,
) -> Result<(HashMap<&'static str, String>, String), String> {
    let mut vars = base_vars(state);
    vars.insert("char", "译者".into());
    let detail = detail.trim();
    let suffix = match mode {
        "translate" if detail.is_empty() => return Err("请输入目标语言".into()),
        "translate" => {
            vars.insert("language", detail.into());
            vars.insert("language_code", detail.into());
            format!("本次目标语言：{detail}。")
        }
        "polish" if detail.is_empty() => String::new(),
        "polish" => format!("请按以下修改意见润色：\n{detail}"),
        _ => return Err("未知的文本处理方式".into()),
    };
    let mut instruction = crate::ai::render_template(state.settings.instruction(mode), &vars);
    if !suffix.is_empty() {
        instruction.push('\n');
        instruction.push_str(&suffix);
    }
    Ok((vars, instruction))
}

// 按段落切分长章，超长单段按字符切开。拼接时保留原有换行。
fn text_chunks(mut text: &str, limit: usize) -> Vec<&str> {
    let mut chunks = Vec::new();
    while let Some((end, _)) = text.char_indices().nth(limit) {
        let split = text[..end].rfind('\n').map_or(end, |i| i + 1);
        chunks.push(&text[..split]);
        text = &text[split..];
    }
    if !text.is_empty() {
        chunks.push(text);
    }
    chunks
}

pub async fn translate_or_polish(
    client: &LlmClient,
    state: &PersistedState,
    text: &str,
    mode: &str,
    detail: &str,
) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err("正文为空".into());
    }
    let (mut vars, instruction) = editing_prompt(state, mode, detail)?;
    let prompts = crate::ai::resolve_role(&state.settings, "translator")?.prompts;
    let includes_text = prompts.iter().any(|p| p.enabled && p.content.contains("{{chapter_text}}"));
    let mut output = String::new();
    for chunk in text_chunks(text, 3500) {
        if chunk.trim().is_empty() {
            output.push_str(chunk);
            continue;
        }
        vars.insert("chapter_text", chunk.trim_end_matches('\n').into());
        let task = if includes_text {
            instruction.clone()
        } else {
            format!("{}\n\n{instruction}", vars["chapter_text"])
        };
        let result = client
            .chat_complete(&state.settings, "translator", &vars, Some(&task))
            .await?;
        if result.trim().is_empty() {
            return Err("模型未返回正文".into());
        }
        output.push_str(result.trim_end_matches('\n'));
        output.push_str(&chunk[chunk.trim_end_matches('\n').len()..]);
    }
    Ok(output)
}

pub async fn generate_cover_for_book(
    client: &LlmClient,
    state: &PersistedState,
    book_id: u64,
) -> Result<String, String> {
    let snapshot = state
        .shelf_books
        .iter()
        .find(|b| b.id == book_id)
        .ok_or_else(|| format!("未找到书籍 ID={book_id}"))?;
    let mut vars = base_vars(state);
    vars.insert("char", "插画师".into());
    vars.insert("title", snapshot.title.clone());
    vars.insert("genre", snapshot.genre.clone());
    client.generate_image(&state.settings, &vars).await
}

pub async fn synthesize_chapter_tts(
    client: &LlmClient,
    state: &PersistedState,
    book_id: u64,
    chapter_index: usize,
) -> Result<TtsAudioEntry, String> {
    let snapshot = state
        .shelf_books
        .iter()
        .find(|b| b.id == book_id)
        .ok_or_else(|| format!("未找到书籍 ID={book_id}"))?;
    let voice_key = LlmClient::voice_key(&state.settings);
    if let Some(existing) = snapshot.tts_files.iter().find(|t| {
        t.chapter_index == chapter_index
            && t.language == state.settings.language
            && t.voice_key == voice_key
    }) {
        return Ok(existing.clone());
    }
    let chapter = snapshot
        .chapters
        .get(chapter_index)
        .ok_or_else(|| "章节索引超出范围".to_string())?;
    let text = format!("{}\n{}", chapter.title, chapter.paragraphs.join("\n"));
    let (mime_type, base64_data) = client.synthesize_tts(&state.settings, &text).await?;
    let entry = TtsAudioEntry {
        voice_key,
        language: state.settings.language,
        chapter_index,
        mime_type,
        base64_data,
    };
    Ok(entry)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editing_uses_custom_target_and_preserves_every_character() {
        let state = PersistedState::default();
        let (vars, task) = editing_prompt(&state, "translate", "冰岛语").unwrap();
        assert_eq!(vars["language"], "冰岛语");
        assert!(task.contains("译成自然的冰岛语"));
        assert!(editing_prompt(&state, "translate", " ").is_err());
        let (_, task) = editing_prompt(&state, "polish", "保留 {{language}}").unwrap();
        assert!(task.contains("保留 {{language}}"));
        let text = format!("第一段\n\n{}\n最后一段", "雪🌨".repeat(4500));
        let chunks = text_chunks(&text, 3500);
        assert_eq!(chunks.concat(), text);
        assert!(chunks.iter().all(|s| s.chars().count() <= 3500));
    }

    #[test]
    fn language_controls_prompt_variables_and_survives_settings_roundtrip() {
        let mut state = PersistedState::default();
        for (code, name) in [
            ("zh-CN", "中文"),
            ("zh-TW", "繁體中文"),
            ("en-US", "英语"),
            ("ru-RU", "俄语"),
            ("fr-FR", "法语"),
            ("de-DE", "德语"),
            ("ja-JP", "日语"),
        ] {
            state.settings = serde_json::from_value(serde_json::json!({"language":code})).unwrap();
            let vars = base_vars(&state);
            assert!(
                editing_prompt(&state, "translate", name).unwrap().1.contains(&format!("译成自然的{name}"))
            );
            assert!(editing_prompt(&state, "polish", "").unwrap().1.contains("保持原文语言"));
            assert_eq!(vars["language"], name);
            assert_eq!(vars["language_code"], code);
            assert_eq!(
                serde_json::to_value(&state.settings).unwrap()["language"],
                code
            );
            let msgs = crate::ai::render_prompt_messages(
                &state.settings.roles["translator"].prompts,
                &vars,
            );
            assert!(msgs[0].1.contains(&format!("翻译时使用{name}")));
        }
        for saved in ["{}", r#"{"language":"unrecognized"}"#] {
            state.settings = serde_json::from_str(saved).unwrap();
            assert_eq!(base_vars(&state)["language_code"], "zh-CN");
        }
    }

    #[test]
    fn test_extract_json_value_fenced() {
        let raw = "以下是结果：\n```json\n[{\"title\":\"风起青萍\",\"hook\":\"少年入京\"}]\n```";
        let val = extract_json_value(raw).expect("parse fenced json");
        assert_eq!(val[0]["title"], "风起青萍");
    }
}
