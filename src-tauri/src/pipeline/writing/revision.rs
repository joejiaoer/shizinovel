// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;

#[derive(Deserialize)]
struct Changes {
    // 仅接收当前卷及之后的大事件，已结束的卷不交给模型重写。
    outline: Vec<MajorEvent>,
    chapters: Vec<ChapterPlan>,
    #[serde(default)]
    sections: Vec<SectionChange>,
    secrets: Option<Vec<Secret>>,
}

#[derive(Deserialize)]
struct SectionChange {
    section: usize,
    event: String,
    states: Option<std::collections::BTreeMap<String, String>>,
    stories: Vec<String>,
}

pub async fn revise_plan(
    client: &LlmClient,
    state: &PersistedState,
    book: &mut Book,
    feedback: &str,
) -> Result<(), String> {
    if !book.subscribed {
        return Err("请先订阅".into());
    }
    if book.complete {
        return Err("已完结".into());
    }
    let info = book.novel_info.as_ref().ok_or("小说信息不完整")?;
    let plan = info.plan.as_ref().ok_or("缺少本章细纲")?;
    let written = book.chapters.len();
    if plan.chapters().count() == written {
        return plan_volume(client, state, book, Some(feedback))
            .await
            .map(|_| ());
    }

    let active = plan.volumes.len().checked_sub(1).ok_or("缺少本章细纲")?;
    let remaining = plan.outline.len() - active;
    let mut vars = editor_vars(state, book, info, active + 1);
    vars.insert("remaining", remaining.to_string());
    vars.insert(
        "task",
        format!(
            "{}\n{}",
            render_template(state.settings.instruction("revise"), &vars),
            json!({"feedback":feedback})
        ),
    );
    let raw = ask_editor(client, state, &vars).await?;
    let changes: Changes =
        serde_json::from_value(extract_json_value(&raw)?).map_err(|_| "主编返回格式有误")?;
    if changes.outline.len() != remaining || changes.chapters.is_empty() {
        return Err("主编只能修改未完成的卷和未写章节".into());
    }
    let mut next = plan.clone();
    next.outline.splice(active.., changes.outline);
    let current = &mut next.volumes[active];
    let mut sections = HashSet::new();
    for change in changes.sections {
        let section = change
            .section
            .checked_sub(1)
            .and_then(|i| current.sections.get_mut(i))
            .ok_or("主编返回格式有误")?;
        if !sections.insert(change.section)
            || change.stories.len() != section.stories.len()
            || section.chapters().all(|d| d.chapter <= written)
        {
            return Err("主编只能修改未完成的卷和未写章节".into());
        }
        section.event = change.event;
        if let Some(states) = change.states {
            if section.chapters().any(|d| d.chapter <= written) && states != section.states {
                return Err("主编只能修改未完成的卷和未写章节".into());
            }
            section.states = states;
        }
        for (story, summary) in section.stories.iter_mut().zip(change.stories) {
            if story.chapters.iter().all(|d| d.chapter <= written) && story.summary != summary {
                return Err("主编只能修改未完成的卷和未写章节".into());
            }
            story.summary = summary;
        }
    }
    let mut seen = HashSet::new();
    for patch in changes.chapters {
        let n = patch.chapter;
        if n <= written || !seen.insert(n) {
            return Err("主编只能修改未完成的卷和未写章节".into());
        }
        let target = current
            .sections
            .iter_mut()
            .flat_map(|s| &mut s.stories)
            .flat_map(|story| &mut story.chapters)
            .find(|d| d.chapter == n)
            .ok_or("主编返回的章节顺序或内容有误")?;
        *target = patch;
    }
    if let Some(secrets) = changes.secrets {
        let public = format!(
            "{}\n{}\n{}\n{}",
            book.title,
            book.intro,
            info.seed.tags.join("、"),
            earlier_text(book)
        );
        if secrets
            .iter()
            .any(|s| s.reveal_chapter <= written || exposes(&public, s))
        {
            return Err("暗线缺少有效的揭露章节".into());
        }
        current.secrets.retain(|s| s.reveal_chapter <= written);
        current.secrets.extend(secrets);
    }
    validate_plan(&next, info.seed.length)?;
    if next.chapters().eq(plan.chapters()) {
        return Err("主编没有修改后续大纲".into());
    }
    book.novel_info.as_mut().unwrap().plan = Some(next);
    Ok(())
}

pub async fn rewrite_chapter(
    client: &LlmClient,
    state: &PersistedState,
    book: &Book,
    index: usize,
    feedback: &str,
) -> Result<Chapter, String> {
    let info = book.information();
    let old = book.chapters.get(index).ok_or("章节索引超出范围")?;
    let mut brief = match &info.plan {
        Some(plan) => chapter_brief(plan, index + 1)?,
        None => ChapterPlan {
            chapter: index + 1,
            title: old.title.clone(),
            outline: old
                .outline
                .clone()
                .unwrap_or_else(|| info.seed.summary.clone()),
            hint: String::new(),
        },
    };
    brief.title = old.title.clone();
    let previous = index
        .checked_sub(1)
        .map(|i| book.chapters[i].paragraphs.join("\n\n"))
        .unwrap_or_default();
    let input = json!({
        "chapter":index+1, "feedback":feedback,
        "current_text":old.paragraphs.join("\n\n"),
        "has_written_sequel":index+1<book.chapters.len()
    });
    let chapter = write_chapter(
        client,
        state,
        &info,
        brief,
        &previous,
        &mut vec![],
        Some(&input),
    )
    .await?;
    if old.paragraphs == chapter.paragraphs {
        return Err("作家没有修改本章".into());
    }
    Ok(chapter)
}
