// SPDX-License-Identifier: AGPL-3.0-or-later
use super::History;
use crate::models::{WorldBook, WorldEntry};
use std::collections::{BTreeMap, HashMap};

fn triggered(entry: &WorldEntry, context: &str) -> bool {
    let hit = |key: &String| {
        if entry.case_sensitive {
            context.contains(key)
        } else {
            context.contains(&key.to_lowercase())
        }
    };
    entry.keys.iter().any(hit)
        && (entry.secondary.is_empty()
            || match entry.logic {
                1 => !entry.secondary.iter().all(hit),
                2 => !entry.secondary.iter().any(hit),
                3 => entry.secondary.iter().all(hit),
                _ => entry.secondary.iter().any(hit),
            })
}

// 只修改本次请求，避免续写时重复注入或让条目触发自身。
pub(super) fn inject(history: &History, books: &[WorldBook], ids: &[String]) -> History {
    let mut request = history.clone();
    if ids.is_empty() {
        return request;
    }
    let mut contexts = HashMap::new();
    let mut active: Vec<_> = books
        .iter()
        .filter(|book| book.enabled && ids.contains(&book.id))
        .flat_map(|book| &book.entries)
        .filter(|e| {
            e.enabled
                && (e.constant || {
                    let context = contexts
                        .entry((e.scan_depth, e.case_sensitive))
                        .or_insert_with(|| {
                            let mut messages: Vec<_> = history
                                .iter()
                                .rev()
                                .filter(|(r, _)| r != "system")
                                .take(e.scan_depth)
                                .map(|(_, s)| s.as_str())
                                .collect();
                            messages.reverse();
                            let text = messages.join("\n");
                            if e.case_sensitive {
                                text
                            } else {
                                text.to_lowercase()
                            }
                        });
                    triggered(e, context)
                })
        })
        .collect();
    active.sort_by_key(|e| std::cmp::Reverse(e.order));
    let mut before = vec![];
    let mut after = vec![];
    let mut inserts = BTreeMap::<usize, Vec<&str>>::new();
    let top = history
        .iter()
        .position(|(r, _)| r == "user")
        .unwrap_or(history.len());
    let first_chat = history.iter().take_while(|(r, _)| r == "system").count();
    for e in active {
        match e.position {
            0 => before.push(e.content.as_str()),
            2 | 3 => inserts.entry(top).or_default().push(&e.content),
            4 => {
                let index = history.len().saturating_sub(e.depth.max(1)).max(first_chat);
                inserts.entry(index).or_default().push(&e.content);
            }
            _ => after.push(e.content.as_str()),
        }
    }
    for (index, parts) in inserts.into_iter().rev() {
        request.insert(index, ("user".into(), parts.join("\n")));
    }
    if !before.is_empty() || !after.is_empty() {
        if let Some((_, text)) = request.iter_mut().find(|(r, _)| r == "system") {
            let original = std::mem::take(text);
            before.push(&original);
            before.extend(after);
            *text = before.join("\n");
        } else {
            before.extend(after);
            request.insert(0, ("system".into(), before.join("\n")));
        }
    }
    request
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn match_recent_chat_and_order_without_mutating_history() {
        let entry = WorldEntry {
            name: "港口".into(),
            content: "海港".into(),
            enabled: true,
            constant: false,
            keys: vec!["Sea".into()],
            secondary: vec!["风".into()],
            logic: 0,
            case_sensitive: false,
            scan_depth: 1,
            position: 0,
            depth: 1,
            order: 100,
        };
        let books = [WorldBook {
            id: "a".into(),
            name: "海".into(),
            enabled: true,
            entries: vec![
                entry.clone(),
                WorldEntry {
                    content: "常驻".into(),
                    constant: true,
                    order: 200,
                    ..entry.clone()
                },
                WorldEntry {
                    content: "深度".into(),
                    position: 4,
                    ..entry.clone()
                },
                WorldEntry {
                    case_sensitive: true,
                    ..entry.clone()
                },
                WorldEntry {
                    enabled: false,
                    ..entry.clone()
                },
                WorldEntry { logic: 2, ..entry },
            ],
        }];
        let mut history = vec![
            ("system".into(), "Sea 风".into()),
            ("user".into(), "sea 风".into()),
        ];
        let ids = ["a".into()];
        assert_eq!(inject(&history, &books, &[]), history);
        let result = inject(&history, &books, &ids);
        assert_eq!(result[0].1, "常驻\n海港\nSea 风");
        assert_eq!(result[1].1, "深度");
        history.push(("assistant".into(), "无雨".into()));
        assert_eq!(inject(&history, &books, &ids)[0].1, "常驻\nSea 风");
    }
}
