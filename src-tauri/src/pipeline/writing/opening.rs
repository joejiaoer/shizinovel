// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::models::OpeningCast;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpeningReply {
    characters: OpeningCast,
    paragraphs: Vec<String>,
    outline: String,
}

// 首章单独组装请求，避免普通续写的偏好、署名和“只返回正文”指令混入。
pub(super) async fn write(
    client: &LlmClient,
    state: &PersistedState,
    info: &NovelInfo,
) -> Result<(Chapter, OpeningCast), String> {
    let seed = &info.seed;
    let (characters, examples) = cast::for_author(info, 1, true)?;
    let vars = Vars::from([
        ("author_personality", seed.author.personality.clone()),
        ("author_style", seed.author.style.clone()),
        ("editor_personality", seed.editor.personality.clone()),
        ("taboos", state.profile.taboos.clone()),
        ("language", state.settings.language.prompt_name().into()),
        ("title", seed.title.clone()),
        ("chapter_title", seed.opening_title.clone()),
        ("tags", seed.tags.join("、")),
        ("summary", seed.summary.clone()),
        ("protagonist", seed.protagonist.clone()),
        ("characters", characters),
    ]);
    let system = render_template(state.settings.instruction("opening_system"), &vars);
    let mut user = render_template(state.settings.instruction("opening"), &vars);
    // 自定义首章模板可能省略角色块，仍须交付选题时确定的主角简介。
    if !["opening_system", "opening"].iter().any(|key| {
        let template = state.settings.instruction(key);
        template.contains("{{characters}}") || template.contains("{{protagonist}}")
    }) {
        user.push_str(&format!(
            "\n<characters>\n{}\n</characters>",
            vars["characters"]
        ));
    }
    if let Some(examples) = examples {
        user.push('\n');
        user.push_str(&examples);
    }
    let messages = vec![("system".into(), system), ("user".into(), user)];
    let request = world_books::inject(&messages, &state.settings.world_books, &seed.world_book_ids);
    let raw = client.author_turn(&state.settings, request).await?;
    let reply: OpeningReply = serde_json::from_str(raw.trim())
        .map_err(|_| "首章须以 JSON 同时返回一主两配的完整角色卡、正文段落和梗概")?;
    reply.characters.validate()?;
    if reply.paragraphs.is_empty() || reply.paragraphs.iter().any(|p| p.trim().is_empty()) {
        return Err("作者未返回有效正文".into());
    }
    if reply.outline.trim().is_empty() {
        return Err("缺少本章细纲".into());
    }
    let brief = ChapterPlan {
        chapter: 1,
        title: seed.opening_title.clone(),
        outline: reply.outline,
        hint: String::new(),
    };
    let chapter = checked_chapter(info, brief, &reply.paragraphs.join("\n\n"))?;
    Ok((chapter, reply.characters))
}
