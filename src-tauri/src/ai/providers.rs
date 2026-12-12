// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;
use crate::models::MediaConfig;
use reqwest::RequestBuilder;
use serde_json::{json, Value};

fn url(base: &str, path: &str) -> Result<String, String> {
    let base = base.trim().trim_end_matches('/');
    let u = reqwest::Url::parse(base).map_err(|_| "请检查接口地址")?;
    if !matches!(u.scheme(), "https" | "http")
        || u.host_str().is_none()
        || u.query().is_some()
        || u.fragment().is_some()
        || !u.username().is_empty()
        || u.password().is_some()
        || base.contains(['{', '}'])
    {
        return Err("请检查接口地址".into());
    }
    Ok(format!("{base}/{path}"))
}

async fn send(request: RequestBuilder) -> Result<reqwest::Response, String> {
    let reply = request
        .send()
        .await
        .map_err(|e| e.without_url().to_string())?;
    if !reply.status().is_success() {
        return Err(format!("API 返回错误 ({})", reply.status()));
    }
    Ok(reply)
}

pub(super) fn media_config<'a>(
    s: &'a AppSettings,
    kind: &str,
) -> Result<(&'a str, MediaConfig), String> {
    let selected = if kind == "image" {
        &s.media.image
    } else {
        &s.media.tts
    };
    let mut c = s.media.profile(kind).cloned().unwrap_or_default();
    if !selected.is_empty() {
        return Ok((selected, c));
    }
    // 复用已配置的接口时，媒体模型单独选用。
    let r = resolve_role(s, kind)?;
    let role = s.roles.get(kind);
    c.model = role.and_then(|v| v.model.clone()).unwrap_or_default();
    if r.endpoint.kind == ApiProviderKind::VertexAi {
        return Ok(("vertex", c));
    }
    if r.endpoint.kind != ApiProviderKind::OpenAiCompatible {
        return Err("请在模型设置中选择专用服务商".into());
    }
    c.base_url = r.endpoint.base_url;
    c.api_key = r.endpoint.api_key;
    if c.model.trim().is_empty() {
        c.model = if kind == "tts" {
            "gpt-4o-mini-tts"
        } else {
            "gpt-image-2.5-sunburst"
        }
        .into();
    }
    if kind == "tts" && c.voice.is_empty() {
        c.voice = "alloy".into();
    }
    Ok(("openai", c))
}

impl LlmClient {
    pub async fn list_models(&self, ep: &ApiEndpointConfig) -> Result<Vec<String>, String> {
        let request = self
            .http
            .get(url(&ep.base_url, "models")?)
            .timeout(std::time::Duration::from_secs(20));
        let key = ep.api_key.trim();
        let request = match ep.kind {
            ApiProviderKind::Gemini => request.header("x-goog-api-key", key),
            ApiProviderKind::Anthropic => request
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01"),
            _ if key.is_empty() => request,
            _ => request.bearer_auth(key),
        };
        let data: Value = send(request)
            .await?
            .json()
            .await
            .map_err(|_| "模型列表格式有误")?;
        let mut models = data["data"]
            .as_array()
            .or_else(|| data["models"].as_array())
            .ok_or("模型列表格式有误")?
            .iter()
            .filter_map(|v| v["id"].as_str().or_else(|| v["name"].as_str()))
            .map(|id| id.trim_start_matches("models/").to_string())
            .filter(|id| !id.is_empty())
            .collect::<Vec<_>>();
        models.sort();
        models.dedup();
        Ok(models)
    }

    pub(super) async fn anthropic(
        &self,
        r: &ResolvedRole,
        role: &str,
        history: Vec<(String, String)>,
        allowance: u32,
    ) -> Result<String, String> {
        let mut system = vec![];
        let mut messages = vec![];
        for (role, text) in history {
            if role == "system" {
                system.push(text)
            } else {
                messages.push(json!({"role":role,"content":text}))
            }
        }
        if messages.is_empty() {
            messages.push(json!({"role":"user","content":"请开始生成。"}))
        }
        let mut body =
            json!({"model":r.model,"messages":messages,"max_tokens":allowance.max(8192)});
        reasoning::apply(r, &mut body);
        if !system.is_empty() {
            body["system"] = json!(system.join("\n"))
        }
        let endpoint = url(&r.endpoint.base_url, "messages")?;
        let key = r.endpoint.api_key.trim();
        stream::complete(role, r, body, key, |_| {
            self.http
                .post(&endpoint)
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01")
        })
        .await
        .map_err(String::from)
    }

    pub(super) async fn provider_image(
        &self,
        provider: &str,
        c: &MediaConfig,
        prompt: &str,
    ) -> Result<String, String> {
        let o = &c.options;
        let size = o.get("size").and_then(Value::as_str).unwrap_or("");
        let model = &c.model;
        let (path, body) = match provider {
            "aliyun" => (
                "services/aigc/multimodal-generation/generation",
                json!({"model":model,
                "input":{"messages":[{"role":"user","content":[{"text":prompt}]}]},
                "parameters":{"size":size.replace('x',"*"),"n":1,"watermark":o.get("watermark"),"prompt_extend":o.get("enhance")}}),
            ),
            "openrouter" => (
                "images",
                json!({"model":model,"prompt":prompt,"n":1,"aspect_ratio":o.get("ratio")}),
            ),
            "volcengine" => (
                "images/generations",
                json!({"model":model,"prompt":prompt,"size":size,"watermark":o.get("watermark")}),
            ),
            "openai" => {
                let mut v = json!({"model":model,"prompt":prompt,"n":1});
                if !size.is_empty() {
                    v["size"] = json!(size)
                }
                if let Some(q) = o.get("quality") {
                    v["quality"] = q.clone()
                }
                ("images/generations", v)
            }
            _ => return Err("未找到可用的 API 配置".into()),
        };
        let key = c.api_key.trim();
        let req = self.http.post(url(&c.base_url, path)?).bearer_auth(key);
        let data = stream::media(req, "image", model, &body, key).await?;
        let v: Value = serde_json::from_slice(data.as_ref()).map_err(|e| e.to_string())?;
        let item = &v["data"][0];
        if let Some(b64) = item["b64_json"].as_str() {
            let mime = item["media_type"]
                .as_str()
                .filter(|m| m.starts_with("image/"))
                .unwrap_or("image/png");
            return Ok(format!("data:{mime};base64,{b64}"));
        }
        let link = item["url"]
            .as_str()
            .or_else(|| {
                v["output"]["choices"][0]["message"]["content"]
                    .as_array()?
                    .iter()
                    .find_map(|part| part["image"].as_str())
            })
            .ok_or("生图接口未返回图片数据")?;
        let response = send(self.http.get(link)).await?;
        let mime = response
            .headers()
            .get("content-type")
            .and_then(|m| m.to_str().ok())
            .filter(|m| m.starts_with("image/"))
            .unwrap_or("image/png")
            .to_owned();
        let bytes = response.bytes().await.map_err(|e| e.to_string())?;
        Ok(format!("data:{mime};base64,{}", B64.encode(bytes)))
    }

    pub(super) async fn provider_tts(
        &self,
        p: &str,
        c: &MediaConfig,
        text: &str,
    ) -> Result<(String, String), String> {
        let (path, body, codec) = speech_body(p, c, text)?;
        let req = self.http.post(url(&c.base_url, &path)?);
        let key = c.api_key.trim();
        let req = match p {
            "gemini" => req.header("x-goog-api-key", key),
            "elevenlabs" => req.header("xi-api-key", key),
            "mimo" => req.header("api-key", key),
            "fish" => req.bearer_auth(key).header("model", &c.model),
            "qwen" => req.bearer_auth(key).header("X-DashScope-SSE", "enable"),
            "volcengine" => req
                .header("X-Api-Key", key)
                .header("Accept", "text/event-stream")
                .header("X-Api-Request-Id", uuid::Uuid::new_v4().to_string())
                .header("X-Api-Resource-Id", &c.model),
            _ => req.bearer_auth(key),
        };
        let data = stream::media(req, "tts", &c.model, &body, key).await?;
        let (mime, bytes) = audio_bytes(
            p,
            data.as_ref(),
            codec,
            c.options
                .get("sampleRate")
                .and_then(Value::as_u64)
                .unwrap_or(24000) as u32,
        )?;
        Ok((
            mime.into(),
            format!("data:{mime};base64,{}", B64.encode(bytes)),
        ))
    }
}

fn speech_body<'a>(
    p: &str,
    c: &'a MediaConfig,
    text: &str,
) -> Result<(String, Value, &'a str), String> {
    let model = &c.model;
    let voice = &c.voice;
    let o = &c.options;
    let format = o.get("format").and_then(Value::as_str).unwrap_or("mp3");
    let (path, body, codec) = match p {
        "openai" | "groq" => {
            let ext = if p == "groq" { "wav" } else { "mp3" };
            (
                "audio/speech".into(),
                json!({"model":model,"input":text,"voice":voice,"response_format":ext}),
                ext,
            )
        }
        "gemini" => (
            format!("models/{model}:generateContent"),
            json!({"contents":[{"parts":[{"text":text}]}],
            "generationConfig":{"responseModalities":["AUDIO"],"speechConfig":{"voiceConfig":{"prebuiltVoiceConfig":{"voiceName":voice}}}}}),
            "pcm",
        ),
        "minimax" => (
            "t2a_v2".into(),
            json!({"text":text,"model":model,"stream":false,"output_format":"hex",
            "voice_setting":{"voice_id":voice,"speed":o.get("speed")}}),
            "mp3",
        ),
        "qwen" => (
            "services/audio/tts/SpeechSynthesizer".into(),
            json!({"model":model,"input":{"text":text,"voice":voice,"format":format,"sample_rate":o.get("sampleRate")}}),
            format,
        ),
        "xai" => (
            "tts".into(),
            json!({"text":text,"voice_id":voice,"language":o.get("language")}),
            "mp3",
        ),
        "mimo" => (
            "chat/completions".into(),
            json!({"model":model,"messages":[{"role":"assistant","content":text}],"audio":{"format":"pcm16","voice":voice},"stream":true}),
            "pcm",
        ),
        "elevenlabs" => (
            format!("v1/text-to-speech/{voice}?output_format=mp3_44100_128"),
            json!({"text":text,"model_id":model,"voice_settings":{"stability":o.get("stability"),"similarity_boost":o.get("similarityBoost")}}),
            "mp3",
        ),
        "step" => (
            "v1/audio/speech".into(),
            json!({"model":model,"input":text,"voice":voice,"responseFormat":format,"speed":o.get("speed"),"volume":o.get("volume"),"sampleRate":o.get("sampleRate"),"instruction":o.get("instruction")}),
            format,
        ),
        "fish" => {
            let mut v = json!({"text":text,"format":format,"temperature":o.get("temperature"),"top_p":o.get("topP"),
                "prosody":{"speed":o.get("speed")},"chunk_length":o.get("chunkLength"),"normalize":o.get("normalize"),"latency":o.get("latency")});
            if !voice.is_empty() {
                v["reference_id"] = json!(voice)
            }
            ("v1/tts".into(), v, format)
        }
        "volcengine" => (
            "api/v3/tts/unidirectional/sse".into(),
            json!({"user":{"uid":"shizinovel"},"req_params":{"text":text,"speaker":voice,"audio_params":{"format":"mp3","speech_rate":o.get("speechRate")}}}),
            "mp3",
        ),
        "deepseek" => (
            "v1/tools/tts".into(),
            json!({"text":text,"voice_id":voice,"format":"pcm"}),
            "pcm",
        ),
        _ => return Err("未找到可用的 API 配置".into()),
    };
    Ok((path, body, codec))
}

fn audio_bytes(
    p: &str,
    data: &[u8],
    codec: &str,
    rate: u32,
) -> Result<(&'static str, Vec<u8>), String> {
    let err = "TTS 接口未返回有效音频";
    let mut bytes = vec![];
    match p {
        "gemini" | "minimax" => {
            let v: Value = serde_json::from_slice(data).map_err(|_| err)?;
            if p == "gemini" {
                bytes = B64
                    .decode(
                        v["candidates"][0]["content"]["parts"][0]["inlineData"]["data"]
                            .as_str()
                            .ok_or(err)?,
                    )
                    .map_err(|_| err)?;
            } else {
                let hex = v["data"]["audio"].as_str().ok_or(err)?;
                if !hex.is_ascii() || hex.len() % 2 != 0 {
                    return Err(err.into());
                }
                for i in (0..hex.len()).step_by(2) {
                    bytes.push(u8::from_str_radix(&hex[i..i + 2], 16).map_err(|_| err)?)
                }
            }
        }
        "mimo" | "volcengine" | "qwen" => {
            for line in std::str::from_utf8(data).map_err(|_| err)?.lines() {
                let Some(line) = line.strip_prefix("data:") else {
                    continue;
                };
                if line.trim() == "[DONE]" {
                    continue;
                }
                let v: Value = serde_json::from_str(line.trim()).map_err(|_| err)?;
                let part = match p {
                    "mimo" => &v["choices"][0]["delta"]["audio"]["data"],
                    "qwen" => &v["output"]["audio"]["data"],
                    _ => &v["data"],
                };
                if let Some(audio) = part.as_str() {
                    bytes.extend(B64.decode(audio).map_err(|_| err)?)
                }
            }
        }
        _ => bytes.extend_from_slice(data),
    }
    if bytes.is_empty() {
        return Err(err.into());
    }
    if codec == "pcm" || (codec == "wav" && !bytes.starts_with(b"RIFF")) {
        let len = bytes.len() as u32;
        let mut wav = b"RIFF".to_vec();
        wav.extend((36 + len).to_le_bytes());
        wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
        wav.extend(rate.to_le_bytes());
        wav.extend(rate.saturating_mul(2).to_le_bytes());
        wav.extend(b"\x02\0\x10\0data");
        wav.extend(len.to_le_bytes());
        wav.extend(bytes);
        return Ok(("audio/wav", wav));
    }
    Ok((
        if codec == "wav" {
            "audio/wav"
        } else if codec == "ogg" {
            "audio/ogg"
        } else {
            "audio/mpeg"
        },
        bytes,
    ))
}

pub(super) fn voice_key(settings: &AppSettings) -> String {
    use sha2::Digest;
    let Ok((provider, mut config)) = media_config(settings, "tts") else {
        return String::new();
    };
    config.api_key.clear();
    let options = std::mem::take(&mut config.options)
        .into_iter()
        .collect::<std::collections::BTreeMap<_, _>>();
    let value = json!([provider, config, options]);
    format!("{:x}", Sha256::digest(value.to_string()))
}

#[cfg(test)]
mod tests;
