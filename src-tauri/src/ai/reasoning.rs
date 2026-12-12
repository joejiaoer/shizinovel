// SPDX-License-Identifier: AGPL-3.0-or-later
use super::{ApiProviderKind, ReasoningLevel as Level, ResolvedRole};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::LazyLock};

// 配置界面和请求共用一份规则。协议内从上往下选第一条匹配项，最后一条是默认值。
#[derive(Deserialize)]
struct Rules {
    scales: HashMap<String, HashMap<String, Value>>,
    google: Vec<Rule>,
    anthropic: Vec<Rule>,
    open_ai_compatible: Vec<Rule>,
}

#[derive(Deserialize)]
struct Rule {
    #[serde(default)]
    hosts: Vec<String>,
    #[serde(default)]
    models: Vec<String>,
    field: String,
    #[serde(default)]
    scale: String,
    toggle: Option<String>,
}

static RULES: LazyLock<Rules> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../src/data/reasoning.json")).expect("reasoning rules")
});

fn rule(r: &ResolvedRole) -> &'static Rule {
    let rules = match r.endpoint.kind {
        ApiProviderKind::VertexAi | ApiProviderKind::Gemini => &RULES.google,
        ApiProviderKind::Anthropic => &RULES.anthropic,
        ApiProviderKind::OpenAiCompatible => &RULES.open_ai_compatible,
    };
    let url = reqwest::Url::parse(&r.endpoint.base_url).ok();
    let host = url.as_ref().and_then(|u| u.host_str()).unwrap_or_default();
    let model = r.model.to_ascii_lowercase();
    rules
        .iter()
        .find(|r| {
            (r.hosts.is_empty() || r.hosts.iter().any(|h| h == host))
                && (r.models.is_empty() || r.models.iter().any(|m| model.contains(m)))
        })
        .expect("fallback reasoning rule")
}

pub(super) fn apply(r: &ResolvedRole, body: &mut Value) {
    if r.reasoning == Level::Auto {
        return;
    }
    let rule = rule(r);
    if rule.field == "omit" {
        return;
    }
    let level = json!(r.reasoning);
    let value = &RULES.scales[&rule.scale][level.as_str().unwrap()];
    let enabled = r.reasoning != Level::Off;
    if let Some(toggle) = &rule.toggle {
        match toggle.as_str() {
            "enable_thinking" => body["enable_thinking"] = json!(enabled),
            "thinking.type" => {
                body["thinking"] = json!({"type": if enabled { "enabled" } else { "disabled" }})
            }
            _ => unreachable!(),
        }
        if !enabled {
            return;
        }
    }
    match rule.field.as_str() {
        "thinkingLevel" | "thinkingBudget" => {
            body["generationConfig"]["thinkingConfig"] = json!({ (rule.field.as_str()): value });
        }
        "thinking_budget" => body["thinking_budget"] = value.clone(),
        "reasoning.effort" => body["reasoning"] = json!({"effort":value}),
        "reasoning_effort" => {
            body["reasoning_effort"] = value.clone();
            if value != "none" && value != "no_think" {
                body.as_object_mut().unwrap().remove("temperature");
            }
        }
        "thinking.type" => {
            let adaptive = r.endpoint.kind == ApiProviderKind::Anthropic && enabled;
            body["thinking"] = if adaptive {
                json!({"type":"adaptive"})
            } else {
                json!({"type":value})
            };
            if enabled && r.model.to_ascii_lowercase().contains("kimi-k2.6") {
                body["thinking"]["keep"] = json!("all");
            }
        }
        "thinking.budget_tokens" if enabled => {
            let budget = value.as_u64().unwrap();
            // 旧版 Claude 的上限包含思考，保留原本留给正文的空间。
            body["max_tokens"] = json!(body["max_tokens"].as_u64().unwrap_or(8192) + budget);
            body["thinking"] = json!({"type":"enabled", "budget_tokens":budget});
        }
        "output_config.effort" if value != "none" => {
            body["thinking"] = json!({"type":"adaptive"});
            body["output_config"] = json!({"effort":value});
        }
        "thinking.budget_tokens" | "output_config.effort" => {
            body["thinking"] = json!({"type":"disabled"});
        }
        _ => unreachable!(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ai::resolve_role, models::AppSettings};

    #[test]
    fn effective_api_controls_all_roles_and_survives_restore() {
        let mut s = AppSettings::default();
        s.endpoints[0].default_model = "gpt-5.2".into();
        let mut ep = s.endpoints[0].clone();
        ep.id = "second".into();
        ep.base_url = "https://openrouter.ai/api/v1".into();
        ep.api_key = "local".into();
        s.endpoints.push(ep);
        s.reasoning_levels.insert("second".into(), Level::XHigh);
        s.reasoning_levels
            .insert("openai-default".into(), Level::Low);
        let mut s: AppSettings = serde_json::from_value(json!(s)).unwrap();
        for k in [
            "default",
            "author",
            "reader",
            "fast",
            "editor",
            "translator",
        ] {
            let r = resolve_role(&s, k).unwrap();
            assert_eq!(r.reasoning, Level::XHigh);
            let mut body = json!({});
            apply(&r, &mut body);
            assert_eq!(body, json!({"reasoning":{"effort":"xhigh"}}));
        }
        s.roles.get_mut("reader").unwrap().api_id = Some("openai-default".into());
        let mut body = json!({});
        apply(&resolve_role(&s, "reader").unwrap(), &mut body);
        assert_eq!(body, json!({"reasoning_effort":"low"}));
        assert_eq!(resolve_role(&s, "image").unwrap().reasoning, Level::Auto);
        assert_eq!(resolve_role(&s, "tts").unwrap().reasoning, Level::Auto);
    }

    fn payload(kind: ApiProviderKind, host: &str, model: &str, level: Level) -> Value {
        let mut r = resolve_role(&AppSettings::default(), "author").unwrap();
        r.endpoint.kind = kind;
        r.endpoint.base_url = format!("https://{host}/v1");
        r.model = model.into();
        r.reasoning = level;
        let mut body = json!({});
        apply(&r, &mut body);
        body
    }

    #[test]
    fn all_rules_cover_the_picker_and_auto_does_not_override_server_defaults() {
        use ApiProviderKind::*;
        for (kind, rules) in [
            (OpenAiCompatible, &RULES.open_ai_compatible),
            (Gemini, &RULES.google),
            (VertexAi, &RULES.google),
            (Anthropic, &RULES.anthropic),
        ] {
            let fallback = rules.last().unwrap();
            assert!(fallback.models.is_empty() && fallback.hosts.is_empty());
            for entry in rules {
                let host = entry
                    .hosts
                    .first()
                    .map(String::as_str)
                    .unwrap_or("example.org");
                let model = entry.models.first().map(String::as_str).unwrap_or("demo");
                for level in [
                    Level::Auto,
                    Level::Off,
                    Level::Low,
                    Level::Medium,
                    Level::High,
                    Level::XHigh,
                    Level::Max,
                ] {
                    let result = payload(kind.clone(), host, model, level);
                    assert_eq!(
                        result == json!({}),
                        entry.field == "omit" || level == Level::Auto,
                        "{host} {model} {level:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn google_budgets_are_distinct_from_levels_and_apply_to_role_model() {
        use ApiProviderKind::*;
        for (model, level, expected) in [
            (
                "gemini-2.5-flash",
                Level::Medium,
                json!({"thinkingBudget":2000}),
            ),
            (
                "gemini-2.5-flash-lite",
                Level::Max,
                json!({"thinkingBudget":24576}),
            ),
            ("gemini-2.5-pro", Level::Off, json!({"thinkingBudget":128})),
            (
                "gemini-3-flash",
                Level::Off,
                json!({"thinkingLevel":"minimal"}),
            ),
            (
                "models/Gemini-3.8-Flash",
                Level::Off,
                json!({"thinkingLevel":"low"}),
            ),
            (
                "gemini-4-argon",
                Level::Max,
                json!({"thinkingLevel":"high"}),
            ),
            (
                "gemini-4-neon",
                Level::Max,
                json!({"thinkingLevel":"xhigh"}),
            ),
        ] {
            for kind in [VertexAi, Gemini] {
                assert_eq!(
                    payload(kind, "example.org", model, level),
                    json!({"generationConfig":{"thinkingConfig":expected}})
                );
            }
        }
        let mut s = AppSettings::default();
        s.endpoints[0].kind = Gemini;
        s.endpoints[0].default_model = "gemini-2.5-flash".into();
        s.endpoints[0].api_key = "demo".into();
        s.reasoning_levels
            .insert(s.endpoints[0].id.clone(), Level::Medium);
        s.roles.get_mut("author").unwrap().model = Some("gemini-4-argon".into());
        let mut body = json!({});
        apply(&resolve_role(&s, "author").unwrap(), &mut body);
        assert_eq!(
            body["generationConfig"]["thinkingConfig"],
            json!({"thinkingLevel":"medium"})
        );
    }

    #[test]
    fn compatible_models_receive_the_correct_fields() {
        use Level::*;
        let send =
            |host, model, level| payload(ApiProviderKind::OpenAiCompatible, host, model, level);
        for (level, budget) in [
            (Low, 1000),
            (Medium, 2000),
            (High, 8000),
            (XHigh, 16000),
            (Max, 32000),
        ] {
            for host in ["api.siliconflow.cn", "dashscope.aliyuncs.com"] {
                assert_eq!(
                    send(host, "Qwen/Qwen3-8B", level),
                    json!({"enable_thinking":true,"thinking_budget":budget})
                );
                assert_eq!(
                    send(host, "Qwen/Qwen3-8B", Off),
                    json!({"enable_thinking":false})
                );
            }
        }
        assert_eq!(
            send(
                "api.siliconflow.cn",
                "Pro/deepseek-ai/DeepSeek-V4-Pro",
                XHigh
            ),
            json!({"enable_thinking":true,"reasoning_effort":"max"})
        );
        assert_eq!(
            send("api.deepseek.com", "deepseek-v4-pro", Medium),
            json!({"thinking":{"type":"enabled"},"reasoning_effort":"high"})
        );
        assert_eq!(
            send("api.moonshot.cn", "kimi-k2.6", High),
            json!({"thinking":{"type":"enabled","keep":"all"}})
        );
        assert_eq!(
            send("api.moonshot.cn", "kimi-k3", Max),
            json!({"reasoning_effort":"max"})
        );
        assert_eq!(
            send("open.bigmodel.cn", "glm-5.3", Off),
            json!({"reasoning_effort":"low"})
        );
        assert_eq!(
            send("open.bigmodel.cn", "glm-5.2", Off),
            json!({"thinking":{"type":"disabled"}})
        );
        assert_eq!(
            send("ark.cn-beijing.volces.com", "doubao-seed-2-0-pro", Medium),
            json!({"reasoning_effort":"medium"})
        );
        assert_eq!(send("api.openai.com", "gpt-4o-mini", High), json!({}));
        assert_eq!(
            send("proxy.example", "custom", Max),
            json!({"reasoning_effort":"max"})
        );
    }

    #[test]
    fn claude_preserves_completion_space_for_legacy_budgets() {
        let send = |model, level| payload(ApiProviderKind::Anthropic, "example.org", model, level);
        assert_eq!(
            send("claude-sonnet-4-5", Level::Low),
            json!({"thinking":{"type":"enabled","budget_tokens":1024},"max_tokens":9216})
        );
        assert_eq!(
            send("claude-sonnet-4-5", Level::Off),
            json!({"thinking":{"type":"disabled"}})
        );
        assert_eq!(
            send("claude-opus-4-7", Level::XHigh),
            json!({"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}})
        );
        assert_eq!(
            send("MiniMax-M4", Level::Off)["output_config"]["effort"],
            "low"
        );
    }
}
