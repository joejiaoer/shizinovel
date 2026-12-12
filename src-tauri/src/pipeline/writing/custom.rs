// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::models::CustomDetails;
use serde::Serialize;

#[derive(Deserialize, Serialize)]
pub struct CustomContent {
    title: String,
    summary: String,
    protagonist: String,
    #[serde(flatten)]
    details: CustomDetails,
}

#[derive(Deserialize, Serialize)]
pub struct CustomNovel {
    editor: String,
    author: String,
    length: NovelLength,
    tags: Vec<String>,
    #[serde(flatten)]
    content: CustomContent,
}

pub(super) fn validate(tags: &[String], details: &CustomDetails) -> Result<(), String> {
    if tags.is_empty() || tags.iter().any(|tag| tag.trim().is_empty()) {
        return Err("请选择或输入标签".into());
    }
    if details.supporting.len() > 9 {
        return Err("配角最多 9 位".into());
    }
    Ok(())
}

impl CustomNovel {
    fn seed(&self, state: &PersistedState) -> Result<NovelSeed, String> {
        validate(&self.tags, &self.content.details)?;
        let library = &state.settings.library;
        let person = |people: &[Persona], name: &str| {
            people
                .iter()
                .find(|p| p.enabled && !name.trim().is_empty() && p.name == name)
                .cloned()
                .ok_or("指定的写手或主编不可用，请重新选择")
        };
        Ok(NovelSeed {
            editor: person(&library.editors, &self.editor)?,
            author: person(&library.authors, &self.author)?,
            length: self.length,
            tags: self.tags.clone(),
            title: self.content.title.clone(),
            summary: self.content.summary.clone(),
            protagonist: self.content.protagonist.clone(),
            opening_title: self.tags[0].clone(),
            specified_characters: vec![],
            world_book_ids: vec![],
        })
    }
}

pub async fn polish_custom(
    client: &LlmClient,
    state: &PersistedState,
    draft: CustomNovel,
) -> Result<CustomContent, String> {
    let seed = draft.seed(state)?;
    let mut vars = editor_base(state, &seed);
    vars.insert("volume", "1".into());
    vars.insert("event_rules", "本轮只润色定制资料，不规划卷章。".into());
    vars.insert("outline", json!(draft).to_string());
    vars.insert("task", r#"保留指定主编、写手、篇幅和标签，尊重读者的原意，润色并补全标题、简介、主角及配角信息和自由输入中的创作要求。配角按原顺序逐人保留，按需补充，总数最多 9 位。不要写正文。仅返回 {"title":"书名","summary":"简介","protagonist":"主角信息","supporting":["配角信息"],"free_text":"创作要求"}。"#.into());
    let raw = ask_editor(client, state, &vars).await?;
    let preview: CustomContent =
        serde_json::from_value(extract_json_value(&raw)?).map_err(|_| "主编返回格式有误")?;
    validate(&seed.tags, &preview.details)?;
    if preview.title.trim().is_empty()
        || preview.summary.trim().is_empty()
        || preview.protagonist.trim().is_empty()
        || preview.details.supporting.len() < draft.content.details.supporting.len()
        || preview
            .details
            .supporting
            .iter()
            .any(|s| s.trim().is_empty())
        || (!draft.content.details.free_text.trim().is_empty()
            && preview.details.free_text.trim().is_empty())
    {
        return Err("主编返回格式有误".into());
    }
    Ok(preview)
}

pub async fn start_custom(
    client: &LlmClient,
    state: &PersistedState,
    draft: CustomNovel,
) -> Result<Book, String> {
    let seed = draft.seed(state)?;
    let genre = seed.tags[0].clone();
    let brief = ChapterPlan {
        chapter: 1,
        title: seed.opening_title.clone(),
        outline: if seed.summary.trim().is_empty() {
            seed.tags.join("、")
        } else {
            seed.summary.clone()
        },
        hint: format!(
            "根据以下定制资料用{}写第一章，未指定处可自行发挥。只输出本章正文。\n{}",
            state.settings.language.prompt_name(),
            json!(draft)
        ),
    };
    let info = NovelInfo {
        seed,
        custom: Some(draft.content.details),
        opening_cast: None,
        plan: None,
        notes: String::new(),
    };
    let first = write_chapter(client, state, &info, brief, "", &mut vec![], None).await?;
    Ok(trial_book(info, first, genre))
}
