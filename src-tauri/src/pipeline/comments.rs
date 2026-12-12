// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::ai::{render_prompt_messages, resolve_role};
use crate::models::{AppSettings, ReaderPersona};
use rand::{distributions::Alphanumeric, rngs::StdRng, seq::SliceRandom, Rng, SeedableRng};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

type Conversation = Vec<(String, String)>;

fn random_reader_name(rng: &mut impl Rng) -> String {
    loop {
        let suffix: String = (&mut *rng)
            .sample_iter(Alphanumeric)
            .take(8)
            .map(char::from)
            .collect();
        if suffix.bytes().any(|b| b.is_ascii_lowercase())
            && suffix.bytes().any(|b| b.is_ascii_uppercase())
            && suffix.bytes().any(|b| b.is_ascii_digit())
        {
            return format!("柿子读者_{suffix}");
        }
    }
}

fn matching_readers(book: &Book, readers: &[ReaderPersona]) -> Vec<ReaderPersona> {
    let categories = crate::models::tag_categories();
    let mut tags = HashSet::new();
    let labels = book
        .novel_info
        .iter()
        .flat_map(|info| &info.seed.tags)
        .chain(std::iter::once(&book.genre));
    for label in labels {
        let label = match label.trim() {
            "悬疑" => "悬疑灵异",
            "青春" => "青春校园",
            other => other,
        };
        // 有些一级标签也出现在别的分类下，例如「武侠」。优先精确匹配。
        if categories.contains_key(label) {
            tags.insert(label);
        } else {
            for (parent, children) in categories {
                if children.iter().any(|child| child == label) {
                    tags.insert(parent.as_str());
                }
            }
        }
    }
    readers
        .iter()
        .filter(|p| p.primary_tags.iter().any(|tag| tags.contains(tag.as_str())))
        .cloned()
        .collect()
}

struct Line<'a> {
    text: &'a str,
    start: usize,
    end: usize,
}

// 行号从 1 开始。前端按 paragraphs.join('') 的 UTF-16 位置定位，包括重复的段落。
fn lines(chapter: &Chapter) -> Vec<Line<'_>> {
    let mut offset = 0;
    chapter
        .paragraphs
        .iter()
        .map(|p| {
            let start = offset;
            offset += p.encode_utf16().count();
            Line {
                text: p,
                start,
                end: offset,
            }
        })
        .collect()
}

fn recent_outlines(book: &Book, index: usize) -> String {
    let plan = book.novel_info.as_ref().and_then(|n| n.plan.as_ref());
    (index.saturating_sub(2)..=index)
        .map(|i| {
            let c = &book.chapters[i];
            let outline = c
                .outline
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    plan?
                        .chapters()
                        .find(|d| d.chapter == i + 1)
                        .map(|d| d.outline.as_str())
                })
                .unwrap_or("（无细纲，勿推测）");
            format!("第{}章《{}》\n{}", i + 1, c.title, outline)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn sample_lines(count: usize, rng: &mut impl Rng) -> (Vec<usize>, Vec<usize>) {
    let mut numbers = (1..=count).collect::<Vec<_>>();
    numbers.shuffle(rng);
    let take = |percent: usize| ((count * percent + 50usize) / 100).max(1).min(count);
    let (a, b) = (take(15), take(10));
    let mut first = numbers[..a].to_vec();
    let mut second = numbers[count - b..].to_vec();
    first.sort_unstable();
    second.sort_unstable();
    (first, second)
}

fn reader_prompt(reader: &ReaderPersona) -> Value {
    json!({
        "id": reader.id, "name": reader.name,
        "personality": reader.personality, "focus": reader.focus
    })
}

fn first_message(
    state: &PersistedState,
    book: &Book,
    index: usize,
    selected: &[ReaderPersona],
    task: String,
) -> Result<Conversation, String> {
    let chapter = &book.chapters[index];
    let mut vars = base_vars(state);
    vars.insert("char", "书友".into());
    vars.insert("title", book.title.clone());
    vars.insert("genre", book.genre.clone());
    vars.insert("chapter_title", chapter.title.clone());
    vars.insert("chapter_index", (index + 1).to_string());
    vars.insert("recent_outlines", recent_outlines(book, index));
    vars.insert(
        "chapter_text",
        chapter
            .paragraphs
            .iter()
            .enumerate()
            .map(|(i, p)| format!("[{}] {p}", i + 1))
            .collect::<Vec<_>>()
            .join("\n"),
    );
    let readers = Value::Array(selected.iter().map(reader_prompt).collect());
    vars.insert("reader_personas", readers.to_string());
    vars.insert("task", task);
    let prompts = resolve_role(&state.settings, "reader")?.prompts;
    let mut messages = render_prompt_messages(&prompts, &vars);
    if messages.is_empty() {
        return Err("模型角色 \x60reader\x60 没有有效的提示词内容".into());
    }
    // 自定义旧模板只补缺少的资料。模型回答及正文不再经过模板替换。
    let missing = [
        ("recent_outlines", "最近三章细纲"),
        ("chapter_text", "本章全文"),
        ("reader_personas", "主要读者画像"),
        ("task", "本轮任务"),
    ]
    .into_iter()
    .filter(|(key, _)| {
        !prompts
            .iter()
            .any(|p| p.enabled && p.content.contains(&format!("{{{{{key}}}}}")))
    })
    .map(|(key, label)| format!("{label}\n{}", vars[key]))
    .collect::<Vec<_>>();
    if !missing.is_empty() {
        messages.push(("user".into(), missing.join("\n")));
    }
    Ok(messages)
}

fn task(instruction: &str, assignments: Vec<Value>) -> String {
    format!(
        r#"{instruction}
严格按本轮分配表写 {} 条，每个 slot 恰好一次。只返回 {{"comments":[{{"slot":1,"text":"评论内容"}}]}}，不要代填用户名或其他字段。
{}"#,
        assignments.len(),
        Value::Array(assignments)
    )
}

#[derive(Deserialize)]
struct Output {
    slot: usize,
    text: String,
}

fn parse_turn(raw: &str, count: usize) -> Result<Vec<String>, String> {
    let error = "未能从模型返回中解析出有效 JSON";
    let mut val = extract_json_value(raw).map_err(|_| error)?;
    let rows: Vec<Output> = serde_json::from_value(if val.is_array() {
        val
    } else {
        val["comments"].take()
    })
    .map_err(|_| error)?;
    if rows.len() != count {
        return Err(error.into());
    }
    let mut out = vec![String::new(); count];
    for row in rows {
        let slot = out.get_mut(row.slot.wrapping_sub(1)).ok_or(error)?;
        if !slot.is_empty() || row.text.trim().is_empty() {
            return Err(error.into());
        }
        *slot = row.text.trim().into();
    }
    Ok(out)
}

async fn turn(
    client: &LlmClient,
    settings: &AppSettings,
    history: &mut Conversation,
    count: usize,
) -> Result<Vec<String>, String> {
    let raw = client.reader_turn(settings, history, count).await?;
    let texts = parse_turn(&raw, count)?;
    history.push(("assistant".into(), raw));
    Ok(texts)
}

fn comment(
    book_id: u64,
    index: usize,
    reader: &ReaderPersona,
    text: String,
    line: Option<&Line<'_>>,
    parent: Option<&BookComment>,
) -> BookComment {
    BookComment {
        id: Uuid::new_v4().to_string(),
        book_id,
        chapter_index: index,
        author_id: Some(reader.id.clone()),
        author_name: reader.name.clone(),
        author_avatar: reader.avatar.clone(),
        reply_to: parent.map(|p| p.id.clone()),
        text,
        quote: line
            .map(|l| l.text.to_owned())
            .or_else(|| parent?.quote.clone()),
        start: line.map(|l| l.start).or_else(|| parent?.start),
        end: line.map(|l| l.end).or_else(|| parent?.end),
        likes: 0,
        is_user: false,
        timestamp: Utc::now().timestamp_millis(),
    }
}

// 优先不重复地分配本章主要读者，再用其余匹配的游荡读者。超长章节耗尽整池后才开始下一轮。
fn reply_assignments(
    roots: &[BookComment],
    main: &[ReaderPersona],
    wanderers: &[ReaderPersona],
    rng: &mut impl Rng,
) -> Vec<(usize, ReaderPersona)> {
    if main.is_empty() {
        return Vec::new();
    }
    let n = roots.len();
    let min = n.div_ceil(2);
    let count = rng.gen_range(min..=(n * 7 / 10).max(min));
    let mut targets = (0..n).collect::<Vec<_>>();
    if main.len() == 1 && wanderers.len() == 1 {
        targets.retain(|&i| {
            roots[i].author_id.as_ref() != Some(&main[0].id) && roots[i].author_name != main[0].name
        });
    }
    targets.shuffle(rng);
    targets.truncate(count);
    let mut guests = wanderers.to_vec();
    guests.retain(|w| !main.iter().any(|m| m.id == w.id || m.name == w.name));
    let mut pool = Vec::new();
    let mut pairs: Vec<(usize, ReaderPersona)> = Vec::new();
    let mut cycle_start = 0;
    for target in targets {
        if pool.is_empty() {
            cycle_start = pairs.len();
            guests.shuffle(rng);
            pool.extend(guests.iter().cloned());
            let mut priority = main.to_vec();
            priority.shuffle(rng);
            pool.extend(priority);
        }
        let parent = &roots[target];
        let allowed = |r: &ReaderPersona| {
            parent.author_id.as_ref() != Some(&r.id) && parent.author_name != r.name
        };
        let mut reader = pool.pop().expect("nonempty reader pool");
        if !allowed(&reader) {
            // 最后一位主要读者碰巧是原评作者时，和此前的任务交换，避免自己回复自己。
            if let Some(other) = pool
                .iter_mut()
                .rev()
                .find(|r| allowed(r) && main.iter().any(|m| m.id == r.id))
            {
                std::mem::swap(&mut reader, other);
            } else if let Some((_, other)) = pairs[cycle_start..]
                .iter_mut()
                .rev()
                .find(|(i, r)| allowed(r) && roots[*i].author_name != reader.name)
            {
                std::mem::swap(&mut reader, other);
            } else if let Some(other) = pool.iter_mut().rev().find(|r| allowed(r)) {
                std::mem::swap(&mut reader, other);
            }
        }
        // 小池中同一作者可能连续被抽中，只剩本人时从已用过的其他读者中补位。
        if !allowed(&reader) {
            let Some(other) = main.iter().find(|p| allowed(p)) else {
                continue;
            };
            reader = other.clone();
        }
        pairs.push((target, reader));
    }
    pairs
}

pub async fn generate_chapter_comments<F: std::future::Future<Output = bool>>(
    client: &LlmClient,
    state: &PersistedState,
    book_id: u64,
    chapter_index: usize,
    enabled: impl Fn() -> F,
    progress: impl Fn(u8),
) -> Result<Vec<BookComment>, String> {
    let book = state
        .shelf_books
        .iter()
        .find(|b| b.id == book_id)
        .ok_or_else(|| format!("未找到书籍 ID={book_id}"))?;
    let chapter = book.chapters.get(chapter_index).ok_or("章节索引超出范围")?;
    let source = lines(chapter);
    if source.is_empty() {
        return Err("章节索引超出范围".into());
    }
    let mut rng = StdRng::from_entropy();
    let mut eligible = matching_readers(book, &state.settings.library.wanderers);
    eligible.shuffle(&mut rng);
    let chosen = &eligible[..rng.gen_range(3..=5).min(eligible.len())];
    let (first, second) = sample_lines(source.len(), &mut rng);

    let mut roots = Vec::new();
    let tasks = second
        .iter()
        .enumerate()
        .map(|(i, n)| json!({"slot":i+1,"line":n}))
        .collect();
    let extra = task(state.settings.instruction("extra"), tasks);
    let mut history = if chosen.is_empty() {
        first_message(state, book, chapter_index, chosen, extra)?
    } else {
        // 短章也让每位入选读者至少出现一次，并保留章评入口。
        let amount = (first.len() + 1).max(chosen.len());
        let tasks = (0..amount)
            .map(|i| json!({"slot":i+1,"line":first.get(i),"reader_id":chosen[i%chosen.len()].id}))
            .collect();
        let initial = task(state.settings.instruction("primary"), tasks);
        let mut history = first_message(state, book, chapter_index, chosen, initial)?;
        if !enabled().await {
            return Ok(Vec::new());
        }
        progress(1);
        let texts = turn(client, &state.settings, &mut history, amount).await?;
        for (i, text) in texts.into_iter().enumerate() {
            roots.push(comment(
                book_id,
                chapter_index,
                &chosen[i % chosen.len()],
                text,
                first.get(i).map(|n| &source[n - 1]),
                None,
            ));
        }
        history.push(("user".into(), extra));
        history
    };

    if !enabled().await {
        return Ok(Vec::new());
    }
    progress(2);
    let more = turn(client, &state.settings, &mut history, second.len()).await?;
    let mut names = book
        .comments
        .iter()
        .map(|c| c.author_name.clone())
        .collect::<HashSet<_>>();
    for (n, text) in second.iter().zip(more) {
        let name = loop {
            let s = random_reader_name(&mut rng);
            if names.insert(s.clone()) {
                break s;
            }
        };
        let reader = ReaderPersona {
            id: name.clone(),
            name,
            avatar: crate::models::Avatar::Seed(rng.gen()),
            personality: String::new(),
            focus: String::new(),
            primary_tags: Vec::new(),
        };
        roots.push(comment(
            book_id,
            chapter_index,
            &reader,
            text,
            Some(&source[n - 1]),
            None,
        ));
    }

    let pairs = reply_assignments(&roots, chosen, &eligible, &mut rng);
    if pairs.is_empty() {
        return Ok(roots);
    }
    let tasks=pairs.iter().enumerate().map(|(i,(k,reader))|{
        let parent=&roots[*k];
        json!({"slot":i+1,"reader":reader_prompt(reader),"parent":{"author":parent.author_name,"text":parent.text,"quote":parent.quote}})
    }).collect();
    history.push((
        "user".into(),
        task(state.settings.instruction("reply"), tasks),
    ));
    if !enabled().await {
        return Ok(Vec::new());
    }
    progress(3);
    let responses = turn(client, &state.settings, &mut history, pairs.len()).await?;
    for ((target, r), text) in pairs.into_iter().zip(responses) {
        let reply = comment(book_id, chapter_index, &r, text, None, Some(&roots[target]));
        roots.push(reply);
    }
    Ok(roots)
}

#[cfg(test)]
mod tests;
