// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

mod providers;
mod reasoning;
mod stream;
mod vertex;
use crate::models::ReasoningLevel;
use crate::models::{
    ApiEndpointConfig, ApiProviderKind, AppSettings, PromptBlock, RoleAssignment,
    VertexServiceAccount,
};
use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64_URL};
use base64::Engine;
use chrono::Utc;
use pkcs8::DecodePrivateKey;
use reqwest::Client;
use rsa::pkcs1v15::SigningKey;
use rsa::signature::{SignatureEncoding, Signer};
use rsa::RsaPrivateKey;
use serde::Deserialize;
use sha2::Sha256;
use std::collections::HashMap;
use tokio::sync::Mutex;

pub struct LlmClient {
    http: Client,
    vertex: Mutex<vertex::Pool>,
}

impl Default for LlmClient {
    fn default() -> Self {
        Self::new()
    }
}

impl LlmClient {
    pub fn voice_key(settings: &AppSettings) -> String {
        providers::voice_key(settings)
    }

    pub fn new() -> Self {
        Self {
            http: Client::builder()
                .timeout(std::time::Duration::from_secs(300))
                .build()
                .unwrap_or_else(|_| Client::new()),
            vertex: Mutex::default(),
        }
    }

    pub async fn chat_complete(
        &self,
        settings: &AppSettings,
        role_key: &str,
        vars: &HashMap<&str, String>,
        override_user_prompt: Option<&str>,
    ) -> Result<String, String> {
        let resolved = resolve_role(settings, role_key)?;
        let mut messages = render_prompt_messages(&resolved.prompts, vars);
        if let Some(extra) = override_user_prompt {
            if !extra.trim().is_empty() {
                messages.push(("user".to_string(), extra.to_string()));
            }
        }
        self.send_messages(settings, resolved, role_key, messages, 0)
            .await
    }

    pub(crate) async fn author_turn(
        &self,
        settings: &AppSettings,
        history: Vec<(String, String)>,
    ) -> Result<String, String> {
        self.send_messages(
            settings,
            resolve_role(settings, "author")?,
            "author",
            history,
            0,
        )
        .await
    }

    pub(crate) async fn reader_turn(
        &self,
        settings: &AppSettings,
        history: &[(String, String)],
        expected_count: usize,
    ) -> Result<String, String> {
        let resolved = resolve_role(settings, "reader")?;
        let allowance = expected_count.saturating_mul(128).clamp(2048, 16384) as u32;
        self.send_messages(settings, resolved, "reader", history.to_vec(), allowance)
            .await
    }

    async fn send_messages(
        &self,
        settings: &AppSettings,
        resolved: ResolvedRole,
        role_key: &str,
        messages: Vec<(String, String)>,
        allowance: u32,
    ) -> Result<String, String> {
        if messages.is_empty() {
            return Err(format!("模型角色 `{role_key}` 没有有效的提示词内容"));
        }

        match resolved.endpoint.kind {
            ApiProviderKind::Anthropic => {
                self.anthropic(&resolved, role_key, messages, allowance)
                    .await
            }
            ApiProviderKind::OpenAiCompatible => {
                if resolved.endpoint.api_key.trim().is_empty() {
                    return Err(
                        "尚未配置 API Key，请先在设置中填写自定义 API 或导入 Vertex 服务账号 Key。"
                            .to_string(),
                    );
                }
                let url = format!(
                    "{}/chat/completions",
                    resolved.endpoint.base_url.trim_end_matches('/')
                );
                let api_messages: Vec<serde_json::Value> = messages
                    .into_iter()
                    .map(|(role, content)| serde_json::json!({ "role": role, "content": content }))
                    .collect();

                let mut body = serde_json::json!({
                    "model": resolved.model,
                    "messages": api_messages,
                    "temperature": 0.75
                });
                reasoning::apply(&resolved, &mut body);
                // 仅用任务规模确定输出上限，思维等级不改变它。
                if role_key == "reader" && allowance > 0 {
                    body["max_completion_tokens"] = serde_json::json!(allowance.max(8192));
                }

                let key = resolved.endpoint.api_key.trim();
                stream::complete(role_key, &resolved, body, key, |_| {
                    self.http.post(&url).bearer_auth(key)
                })
                .await
                .map_err(String::from)
            }
            ApiProviderKind::VertexAi | ApiProviderKind::Gemini => {
                let mut system_parts = Vec::new();
                let mut contents = Vec::new();
                for (role, content) in messages {
                    if role == "system" {
                        system_parts.push(serde_json::json!({ "text": content }));
                    } else {
                        let mapped_role = if role == "assistant" { "model" } else { "user" };
                        contents.push(serde_json::json!({
                            "role": mapped_role,
                            "parts": [{ "text": content }]
                        }));
                    }
                }
                if contents.is_empty() {
                    contents.push(serde_json::json!({
                        "role": "user",
                        "parts": [{ "text": "请开始生成。" }]
                    }));
                }

                let mut payload = serde_json::json!({
                    "contents": contents,
                    "generationConfig": {
                        "temperature": 0.75
                    }
                });
                if !system_parts.is_empty() {
                    payload["systemInstruction"] = serde_json::json!({ "parts": system_parts });
                }
                reasoning::apply(&resolved, &mut payload);

                let generate = async |base: String, key: &str| {
                    stream::complete(role_key, &resolved, payload.clone(), key, |streaming| {
                        let method = if streaming {
                            "streamGenerateContent?alt=sse"
                        } else {
                            "generateContent"
                        };
                        let req = self.http.post(format!("{base}:{method}"));
                        if resolved.endpoint.kind == ApiProviderKind::Gemini {
                            req.header("x-goog-api-key", key)
                        } else {
                            req.bearer_auth(key)
                        }
                    })
                    .await
                };
                let ep = &resolved.endpoint;
                if ep.kind == ApiProviderKind::Gemini {
                    let model = resolved.model.trim().trim_start_matches("models/");
                    let base = format!("{}/models/{model}", ep.base_url.trim_end_matches('/'));
                    generate(base, ep.api_key.trim())
                        .await
                        .map_err(String::from)
                } else {
                    let generate = &generate;
                    let model = &resolved.model;
                    self.with_vertex(settings, |sa, token| async move {
                        generate(vertex::model_url(sa, model)?, &token).await
                    })
                    .await
                }
            }
        }
    }

    pub async fn generate_image(
        &self,
        settings: &AppSettings,
        vars: &HashMap<&str, String>,
    ) -> Result<String, String> {
        let (provider, config) = providers::media_config(settings, "image")?;
        let blocks = settings
            .roles
            .get("image")
            .map(|r| r.prompts.as_slice())
            .unwrap_or_default();
        let mut prompt = render_prompt_messages(blocks, vars)
            .into_iter()
            .map(|(_, c)| c)
            .collect::<Vec<_>>()
            .join("\n");
        if prompt.trim().is_empty() {
            prompt = render_template("《{{title}}》 · {{genre}}", vars);
        } else if !blocks
            .iter()
            .any(|b| b.enabled && b.content.contains("{{title}}"))
        {
            prompt.push_str(&render_template("\n《{{title}}》 · {{genre}}", vars));
        }
        match provider {
            "vertex" => {
                let config = &config;
                let prompt = &prompt;
                self.with_vertex(settings, |sa, token| async move {
                    let model = if config.model.trim().is_empty() {
                        "imagen-3.0-generate-002"
                    } else {
                        config.model.trim()
                    };
                    let url = format!("{}:predict", vertex::model_url(sa, model)?);
                    let body = serde_json::json!({
                        "instances": [{ "prompt": prompt }],
                        "parameters": { "sampleCount": 1, "aspectRatio": "3:4" }
                    });
                    let data = stream::media(
                        self.http.post(&url).bearer_auth(&token),
                        "image",
                        model,
                        &body,
                        &token,
                    )
                    .await?;
                    let v: serde_json::Value =
                        serde_json::from_slice(data.as_ref()).map_err(|e| e.to_string())?;
                    let b64 = v["predictions"][0]["bytesBase64Encoded"]
                        .as_str()
                        .ok_or_else(|| "Vertex 生图响应缺少 bytesBase64Encoded".to_string())?;
                    Ok(format!("data:image/png;base64,{b64}"))
                })
                .await
            }
            _ => self.provider_image(provider, &config, &prompt).await,
        }
    }

    pub async fn synthesize_tts(
        &self,
        settings: &AppSettings,
        text: &str,
    ) -> Result<(String, String), String> {
        let (provider, config) = providers::media_config(settings, "tts")?;
        match provider {
            "vertex" => {
                let mut voice = serde_json::json!({"languageCode": settings.language.code()});
                if !config.voice.is_empty() {
                    voice["name"] = config.voice.into();
                }
                let body = serde_json::json!({
                    "input": { "text": text },
                    "voice": voice,
                    "audioConfig": { "audioEncoding": "MP3" }
                });
                let body = &body;
                self.with_vertex(settings, |_, token| async move {
                    let data = stream::media(
                        self.http
                            .post("https://texttospeech.googleapis.com/v1/text:synthesize")
                            .bearer_auth(&token),
                        "tts",
                        "Google TTS",
                        body,
                        &token,
                    )
                    .await?;
                    let v: serde_json::Value =
                        serde_json::from_slice(data.as_ref()).map_err(|e| e.to_string())?;
                    let b64 = v["audioContent"]
                        .as_str()
                        .ok_or_else(|| "Google TTS 响应缺少 audioContent".to_string())?;
                    Ok((
                        "audio/mpeg".to_string(),
                        format!("data:audio/mpeg;base64,{b64}"),
                    ))
                })
                .await
            }
            _ => self.provider_tts(provider, &config, text).await,
        }
    }
}

pub struct ResolvedRole {
    pub endpoint: ApiEndpointConfig,
    pub model: String,
    pub reasoning: ReasoningLevel,
    pub prompts: Vec<PromptBlock>,
}

pub fn resolve_role(settings: &AppSettings, role_key: &str) -> Result<ResolvedRole, String> {
    let default_assign = settings
        .roles
        .get("default")
        .cloned()
        .unwrap_or_else(RoleAssignment::default);
    let assign = settings
        .roles
        .get(role_key)
        .cloned()
        .unwrap_or_else(|| default_assign.clone());

    let api_id = assign
        .api_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            default_assign
                .api_id
                .as_deref()
                .filter(|s| !s.trim().is_empty())
        });

    let vertex = || ApiEndpointConfig {
        id: "__vertex__".to_string(),
        name: "Vertex AI".to_string(),
        kind: ApiProviderKind::VertexAi,
        base_url: String::new(),
        api_key: String::new(),
        default_model: match settings.vertex_model.trim() {
            "" => "gemini-2.5-flash".into(), // 保留旧存档的默认模型
            model => model.into(),
        },
    };
    let endpoint = if api_id == Some("__vertex__") {
        if settings.vertex_accounts.is_empty() {
            return Err("选择了 Vertex AI，但尚未导入服务账号 Key".into());
        }
        vertex()
    } else if let Some(id) = api_id {
        settings
            .endpoints
            .iter()
            .find(|e| e.id == id)
            .cloned()
            .or_else(|| settings.endpoints.first().cloned())
            .ok_or_else(|| "未找到可用的 API 配置".to_string())?
    } else if let Some(ep) = settings
        .endpoints
        .iter()
        .find(|e| !e.api_key.trim().is_empty())
    {
        ep.clone()
    } else if !settings.vertex_accounts.is_empty() {
        vertex()
    } else if let Some(ep) = settings.endpoints.first() {
        ep.clone()
    } else {
        return Err("请先在设置中配置自定义 API 或导入 Vertex 服务账号 Key".to_string());
    };

    let model = assign
        .model
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            default_assign.model.as_deref().filter(|s| {
                !s.trim().is_empty()
                    && assign
                        .api_id
                        .as_deref()
                        .unwrap_or_default()
                        .trim()
                        .is_empty()
            })
        })
        .unwrap_or(&endpoint.default_model)
        .to_string();

    let reasoning = if matches!(role_key, "image" | "tts") {
        ReasoningLevel::Auto
    } else {
        settings
            .reasoning_levels
            .get(&endpoint.id)
            .copied()
            .unwrap_or_default()
    };
    let prompts = if assign.prompts.is_empty() && !matches!(role_key, "tts" | "image") {
        default_assign.prompts
    } else {
        assign.prompts
    };

    Ok(ResolvedRole {
        endpoint,
        model,
        reasoning,
        prompts,
    })
}

pub fn render_template(template: &str, vars: &HashMap<&str, String>) -> String {
    // Only expand the template. Literal placeholders in the supplied text must survive.
    let mut text = String::new();
    let mut rest = template;
    while let Some((prefix, tail)) = rest.split_once("{{") {
        text.push_str(prefix);
        if let Some((key, suffix)) = tail.split_once("}}") {
            if let Some(value) = vars.get(key) {
                text.push_str(value);
                rest = suffix;
                continue;
            }
        }
        text.push_str("{{");
        rest = tail;
    }
    text.push_str(rest);
    text
}

pub fn render_prompt_messages(
    blocks: &[PromptBlock],
    vars: &HashMap<&str, String>,
) -> Vec<(String, String)> {
    blocks
        .iter()
        .filter(|b| b.enabled && !b.content.trim().is_empty())
        .map(|b| {
            let text = render_template(&b.content, vars);
            (b.role.clone(), text)
        })
        .collect()
}

pub fn parse_vertex_service_account(raw_json: &str) -> Result<VertexServiceAccount, String> {
    let mut sa: VertexServiceAccount =
        serde_json::from_str(raw_json.trim().trim_start_matches('\u{feff}'))
            .map_err(|e| format!("Vertex Key JSON 格式无效: {e}"))?;
    if sa.project_id.trim().is_empty()
        || sa.client_email.trim().is_empty()
        || sa.private_key.trim().is_empty()
    {
        return Err("Vertex Key 缺少 project_id、client_email 或 private_key 字段".to_string());
    }
    RsaPrivateKey::from_pkcs8_pem(sa.private_key.trim())
        .map_err(|e| format!("private_key 不是有效的 PKCS#8 PEM 私钥: {e}"))?;
    sa.project_id = sa.project_id.trim().to_owned();
    sa.client_email = sa.client_email.trim().to_owned();
    if sa.location.trim().is_empty() {
        sa.location = "global".into();
    }
    Ok(sa)
}

pub fn build_vertex_jwt_assertion(
    sa: &VertexServiceAccount,
    now_sec: i64,
) -> Result<String, String> {
    let header = serde_json::json!({
        "alg": "RS256",
        "typ": "JWT"
    });
    let aud = if sa.token_uri.trim().is_empty() {
        "https://oauth2.googleapis.com/token"
    } else {
        sa.token_uri.trim()
    };
    let claims = serde_json::json!({
        "iss": sa.client_email,
        "scope": "https://www.googleapis.com/auth/cloud-platform",
        "aud": aud,
        "iat": now_sec,
        "exp": now_sec + 3600
    });

    let header_b64 = B64_URL.encode(header.to_string().as_bytes());
    let claims_b64 = B64_URL.encode(claims.to_string().as_bytes());
    let signing_input = format!("{header_b64}.{claims_b64}");

    let private_key = RsaPrivateKey::from_pkcs8_pem(sa.private_key.trim())
        .map_err(|e| format!("解析 Vertex 私钥失败: {e}"))?;
    let signing_key = SigningKey::<Sha256>::new(private_key);
    let signature = signing_key.sign(signing_input.as_bytes());
    let sig_b64 = B64_URL.encode(signature.to_bytes());
    Ok(format!("{signing_input}.{sig_b64}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::default_role_assignments;
    use pkcs8::EncodePrivateKey;

    #[test]
    fn test_render_prompt_messages_substitution_and_enabled() {
        let blocks = vec![
            PromptBlock {
                name: String::new(),
                role: "system".to_string(),
                content: "偏好：{{preferences}}，雷区：{{taboos}}".to_string(),
                enabled: true,
            },
            PromptBlock {
                name: String::new(),
                role: "user".to_string(),
                content: "已禁用的提示".to_string(),
                enabled: false,
            },
        ];
        let mut vars = HashMap::new();
        vars.insert("preferences", "甜宠".to_string());
        vars.insert("taboos", "虐主".to_string());
        let rendered = render_prompt_messages(&blocks, &vars);
        assert_eq!(rendered.len(), 1);
        assert_eq!(rendered[0].1, "偏好：甜宠，雷区：虐主");
    }

    #[test]
    fn substitution_does_not_rewrite_the_source_text() {
        let blocks = vec![PromptBlock {
            name: String::new(),
            role: "user".into(),
            content: "{{language_code}} {{language}} {{chapter_text}} {{other}}".into(),
            enabled: true,
        }];
        let vars = HashMap::from([
            ("language", "法语".into()),
            ("language_code", "fr-FR".into()),
            ("chapter_text", "{{language}}".into()),
        ]);
        assert_eq!(
            render_prompt_messages(&blocks, &vars)[0].1,
            "fr-FR 法语 {{language}} {{other}}"
        );
    }

    #[test]
    fn test_resolve_role_falls_back_to_default() {
        let mut settings = AppSettings::default();
        settings.endpoints[0].api_key = "sk-test".to_string();
        settings.roles = default_role_assignments();
        settings.roles.get_mut("default").unwrap().model = Some("gpt-4.1-mini".to_string());

        let resolved = resolve_role(&settings, "fast").expect("resolve fast");
        assert_eq!(resolved.model, "gpt-4.1-mini");
        assert_eq!(resolved.endpoint.api_key, "sk-test");
        assert_eq!(resolved.reasoning, ReasoningLevel::Auto);
    }

    #[test]
    fn test_vertex_sa_parse_and_jwt_sign() {
        // 生成临时测试 RSA 私钥（仅用于单元测试，不含真实凭据）
        let mut rng = rand_core_compat();
        let priv_key = RsaPrivateKey::new(&mut rng, 2048).expect("gen rsa");
        let pem = priv_key
            .to_pkcs8_pem(pkcs8::LineEnding::LF)
            .expect("to pem")
            .to_string();

        let json = serde_json::json!({
            "project_id": "demo-proj",
            "client_email": "bot@demo-proj.iam.gserviceaccount.com",
            "private_key": pem,
            "token_uri": "https://oauth2.googleapis.com/token"
        })
        .to_string();

        let sa = parse_vertex_service_account(&json).expect("parse vertex sa");
        let jwt = build_vertex_jwt_assertion(&sa, 1700000000).expect("build jwt");
        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
    }

    fn rand_core_compat() -> rsa::rand_core::OsRng {
        rsa::rand_core::OsRng
    }
}
