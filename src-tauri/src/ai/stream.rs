// SPDX-License-Identifier: AGPL-3.0-or-later
use super::{ApiProviderKind, ResolvedRole};
use crate::generations::{report, tracing, Progress};
use reqwest::{RequestBuilder, Response};
use serde_json::Value;

#[cfg(test)]
mod tests;

// 只发送模型请求体。认证头、带参数的 URL、OAuth 换票都不进入任务记录。
fn redact(s: &str, secret: &str) -> String {
    if secret.is_empty() {
        s.to_owned()
    } else {
        s.replace(secret, "[REDACTED]")
    }
}

fn request(role: &str, model: &str, body: &Value, secret: &str) {
    if tracing() {
        report(Progress::Request {
            role: role.into(),
            model: model.into(),
            body: redact(&body.to_string(), secret),
        });
    }
}

fn response(status: u16, raw: &str, text: &str, secret: &str) {
    if tracing() {
        report(Progress::Response {
            status,
            raw: redact(raw, secret),
            text: redact(text, secret),
            media_bytes: None,
        });
    }
}

// 只依据 HTTP 状态或结构化错误码触发重试，不匹配报文中的普通数字。
#[derive(Debug)]
pub(super) struct ApiError {
    pub message: String,
    pub rate_limited: bool,
}

impl ApiError {
    pub fn status(code: u16, message: String) -> Self {
        Self {
            message,
            rate_limited: code == 429,
        }
    }
}

impl From<String> for ApiError {
    fn from(message: String) -> Self {
        Self::status(0, message)
    }
}

impl From<&str> for ApiError {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}

impl From<ApiError> for String {
    fn from(error: ApiError) -> Self {
        error.message
    }
}

fn network(e: reqwest::Error) -> String {
    e.without_url().to_string()
}

// 媒体接口的短文本响应也可用于排错。二进制文件和大型编码数据不复制到记录。
pub(super) async fn media(
    req: RequestBuilder,
    role: &str,
    model: &str,
    body: &Value,
    secret: &str,
) -> Result<impl AsRef<[u8]>, ApiError> {
    request(role, model, body, secret);
    let reply = req.json(body).send().await.map_err(network)?;
    let status = reply.status();
    let data = reply.bytes().await.map_err(network)?;
    if !status.is_success() {
        response(status.as_u16(), &String::from_utf8_lossy(&data), "", secret);
        return Err(ApiError::status(
            status.as_u16(),
            format!("API 返回错误 ({status})"),
        ));
    }
    let preview = (data.len() <= 64 * 1024)
        .then(|| std::str::from_utf8(&data).ok())
        .flatten()
        .filter(|s| {
            let s = s.trim_start();
            s.starts_with(['{', '[']) || s.starts_with("data:") || s.starts_with("event:")
        });
    if let Some(raw) = preview {
        response(status.as_u16(), raw, "", secret);
    } else {
        report(Progress::Response {
            status: status.as_u16(),
            raw: String::new(),
            text: String::new(),
            media_bytes: Some(data.len()),
        });
    }
    Ok(data)
}

pub(super) async fn complete(
    role: &str,
    r: &ResolvedRole,
    body: Value,
    secret: &str,
    build: impl Fn(bool) -> RequestBuilder,
) -> Result<String, ApiError> {
    let google = matches!(
        r.endpoint.kind,
        ApiProviderKind::VertexAi | ApiProviderKind::Gemini
    );
    let mut streaming = tracing();
    loop {
        let mut payload = body.clone();
        if streaming && !google {
            payload["stream"] = Value::Bool(true);
        }
        request(role, &r.model, &payload, secret);
        let reply = build(streaming)
            .json(&payload)
            .send()
            .await
            .map_err(network)?;
        let status = reply.status();
        if status.is_success() {
            return read(reply, &r.endpoint.kind, role, secret).await;
        }
        let error = redact(&reply.text().await.unwrap_or_default(), secret);
        response(status.as_u16(), &error, "", secret);
        // 仅在服务明确拒绝流式参数或路由时退回普通请求。Vertex 的账号切换由外层处理。
        let mentions_stream = error
            .to_ascii_lowercase()
            .split(|ch: char| !ch.is_ascii_alphanumeric())
            .any(|word| matches!(word, "stream" | "streaming" | "streamgeneratecontent"));
        if streaming
            && ((google && matches!(status.as_u16(), 404 | 405))
                || (matches!(status.as_u16(), 400 | 422 | 501)
                    && (mentions_stream || error.contains("流式"))))
        {
            streaming = false;
            continue;
        }
        return Err(ApiError::status(
            status.as_u16(),
            format!("API 返回错误 ({status}): {error}"),
        ));
    }
}

async fn read(
    mut reply: Response,
    kind: &ApiProviderKind,
    role: &str,
    secret: &str,
) -> Result<String, ApiError> {
    let status = reply.status().as_u16();
    let mut pending = Vec::new();
    let mut decoder = Decoder::default();
    let mut sse = false;
    loop {
        let bytes = match reply.chunk().await {
            Ok(Some(bytes)) => bytes,
            Ok(None) => break,
            Err(e) => {
                if !pending.is_empty() {
                    response(status, &String::from_utf8_lossy(&pending), "", secret);
                }
                return Err(network(e).into());
            }
        };
        pending.extend_from_slice(&bytes);
        // 有的兼容接口忽略 stream 并返回 JSON，另一些代理会改写 Content-Type。
        if !sse {
            let Some(first) = pending.iter().find(|b| !b.is_ascii_whitespace()) else {
                continue;
            };
            if matches!(first, b'{' | b'[') {
                continue;
            }
            sse = true;
        }
        // 等完整行后再解码，网络分块可能切开一个汉字或 CRLF。
        if let Some(last) = pending.iter().rposition(|&b| b == b'\n') {
            let raw = String::from_utf8_lossy(&pending[..=last]);
            decoder.feed(&raw, kind, role, status, secret, false)?;
            pending.drain(..=last);
            if decoder.done {
                break;
            }
        }
    }
    let tail = String::from_utf8_lossy(&pending);
    decoder.feed(&tail, kind, role, status, secret, true)?;
    if sse && !decoder.done && !decoder.finished {
        return Err("流式响应意外中断".into());
    }
    if decoder.output.is_empty() {
        return Err("模型未返回文本".into());
    }
    Ok(decoder.output)
}

#[derive(Default)]
struct Decoder {
    data: String,
    output: String,
    finished: bool,
    done: bool,
}

impl Decoder {
    fn feed(
        &mut self,
        raw: &str,
        kind: &ApiProviderKind,
        role: &str,
        status: u16,
        secret: &str,
        eof: bool,
    ) -> Result<(), ApiError> {
        let start = self.output.len();
        let result = self.parse(raw, kind, role, eof);
        let delta = &self.output[start..];
        if !raw.is_empty() || !delta.is_empty() {
            response(status, raw, delta, secret);
        }
        result.map_err(|error| ApiError {
            message: redact(&error.message, secret),
            ..error
        })
    }

    fn parse(
        &mut self,
        raw: &str,
        kind: &ApiProviderKind,
        role: &str,
        eof: bool,
    ) -> Result<(), ApiError> {
        if eof && raw.trim_start().starts_with(['{', '[']) {
            return self.event(raw, kind, role);
        }
        for line in raw.lines().chain(eof.then_some("")) {
            let line = line.trim_start_matches('\u{feff}');
            if line.is_empty() {
                if !self.data.is_empty() {
                    let data = std::mem::take(&mut self.data);
                    self.event(data.trim(), kind, role)?;
                }
            } else if let Some(data) = line.strip_prefix("data:") {
                self.data.push_str(data.trim_start());
                self.data.push('\n');
            }
        }
        Ok(())
    }

    fn event(&mut self, data: &str, kind: &ApiProviderKind, role: &str) -> Result<(), ApiError> {
        if data == "[DONE]" {
            self.done = true;
            return Ok(());
        }
        if data.is_empty() {
            return Ok(());
        }
        let v: Value = serde_json::from_str(data).map_err(|e| format!("解析 API 响应失败: {e}"))?;
        if let Some(items) = v.as_array() {
            for item in items {
                self.value(item, kind, role)?;
            }
            return Ok(());
        }
        self.value(&v, kind, role)
    }

    fn value(&mut self, v: &Value, kind: &ApiProviderKind, role: &str) -> Result<(), ApiError> {
        if !v["error"].is_null() || v["type"] == "error" {
            let code = &v["error"]["code"];
            return Err(ApiError {
                message: format!("API 返回错误: {}", v["error"]),
                rate_limited: code == 429 || code == "429",
            });
        }
        let check_length = matches!(role, "author" | "editor" | "reader");
        match kind {
            ApiProviderKind::OpenAiCompatible => {
                let choice = &v["choices"][0];
                if let Some(s) = choice["delta"]["content"]
                    .as_str()
                    .or_else(|| choice["message"]["content"].as_str())
                {
                    self.output.push_str(s);
                }
                self.finished |= choice["finish_reason"].is_string();
                if check_length && choice["finish_reason"] == "length" {
                    return Err("模型输出被截断".into());
                }
            }
            ApiProviderKind::Gemini | ApiProviderKind::VertexAi => {
                let candidate = &v["candidates"][0];
                if let Some(parts) = candidate["content"]["parts"].as_array() {
                    for part in parts {
                        if part["thought"] != true {
                            if let Some(s) = part["text"].as_str() {
                                self.output.push_str(s);
                            }
                        }
                    }
                }
                self.finished |= candidate["finishReason"].is_string();
                if check_length && candidate["finishReason"] == "MAX_TOKENS" {
                    return Err("模型输出被截断".into());
                }
            }
            ApiProviderKind::Anthropic => {
                if let Some(blocks) = v["content"].as_array() {
                    for block in blocks {
                        if let Some(s) = block["text"].as_str() {
                            self.output.push_str(s);
                        }
                    }
                }
                if let Some(s) = v["delta"]["text"]
                    .as_str()
                    .or_else(|| v["content_block"]["text"].as_str())
                {
                    self.output.push_str(s);
                }
                self.done |= v["type"] == "message_stop";
                self.finished |= v["delta"]["stop_reason"].is_string();
                if v["stop_reason"] == "max_tokens" || v["delta"]["stop_reason"] == "max_tokens" {
                    return Err("模型输出被截断".into());
                }
            }
        }
        Ok(())
    }
}
