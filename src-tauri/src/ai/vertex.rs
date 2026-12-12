// SPDX-License-Identifier: AGPL-3.0-or-later
use super::stream::ApiError;
use super::*;
use crate::generations::{report, Progress};
use sha2::Digest;
use std::time::Duration;

async fn wait(seconds: u32, pvp: bool) {
    report(Progress::VertexWait { seconds, pvp });
    tokio::time::sleep(Duration::from_secs(seconds.into())).await;
    report(Progress::VertexWait { seconds: 0, pvp });
}

#[cfg(test)]
mod tests;

type CredentialId = [u8; 32];

#[derive(Debug, Clone)]
struct CachedToken {
    access_token: String,
    expires_at: i64,
}

#[derive(Default)]
pub(super) struct Pool {
    tokens: HashMap<CredentialId, CachedToken>,
    preferred: Option<CredentialId>,
}

// 同一邮箱更新私钥后也要重新换票，缓存中不保留私钥原文。
fn credential_id(sa: &VertexServiceAccount) -> CredentialId {
    let mut hash = Sha256::new();
    for field in [
        &sa.project_id,
        &sa.client_email,
        &sa.token_uri,
        &sa.private_key,
    ] {
        hash.update(field.len().to_be_bytes());
        hash.update(field.as_bytes());
    }
    hash.finalize().into()
}

pub(super) fn model_url(sa: &VertexServiceAccount, model: &str) -> Result<String, String> {
    let region = sa.location.trim().to_ascii_lowercase();
    let (host, location) = match region.as_str() {
        "" | "global" => ("aiplatform.googleapis.com".to_string(), "global"),
        value
            if value
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-') =>
        {
            (format!("{value}-aiplatform.googleapis.com"), value)
        }
        _ => return Err("Vertex 区域无效".into()),
    };
    let mut url = reqwest::Url::parse(&format!("https://{host}/v1/projects"))
        .map_err(|_| "Vertex 区域无效")?;
    url.path_segments_mut().expect("https URL").extend([
        sa.project_id.trim(),
        "locations",
        location,
        "publishers",
        "google",
        "models",
        model.trim().trim_start_matches("models/"),
    ]);
    Ok(url.into())
}

impl LlmClient {
    // 固定本次任务的起点，避免并发请求改变一轮内的顺序。等待期间不持锁。
    pub(super) async fn with_vertex<
        'a,
        T,
        F: std::future::Future<Output = Result<T, ApiError>> + Send,
    >(
        &self,
        settings: &'a AppSettings,
        send: impl Fn(&'a VertexServiceAccount, String) -> F,
    ) -> Result<T, String> {
        let retry = &settings.vertex_retry;
        let mut accounts = settings.vertex_accounts.as_slice();
        if accounts.is_empty() {
            return Err("尚未导入 Vertex 服务账号 Key".into());
        }
        if !retry.rotate {
            accounts = &accounts[..1];
        }
        let ids: Vec<_> = accounts.iter().map(credential_id).collect();
        let preferred = self.vertex.lock().await.preferred;
        let start = ids
            .iter()
            .position(|id| Some(*id) == preferred)
            .unwrap_or(0);
        loop {
            let mut limited = false;
            let mut last_error = String::new();
            for offset in 0..accounts.len() {
                if offset != 0 {
                    wait(3, false).await;
                }
                let index = (start + offset) % accounts.len();
                let sa = &accounts[index];
                let id = ids[index];
                let result = match self.get_vertex_access_token(sa, id).await {
                    Ok(token) => send(sa, token).await,
                    Err(error) => Err(error),
                };
                match result {
                    Ok(value) => {
                        self.vertex.lock().await.preferred = Some(id);
                        return Ok(value);
                    }
                    Err(error) => {
                        limited |= error.rate_limited;
                        if !error.rate_limited {
                            self.vertex.lock().await.tokens.remove(&id);
                        }
                        last_error = error.message;
                    }
                }
            }
            if !retry.pvp || !limited {
                return Err(if accounts.len() == 1 {
                    last_error
                } else {
                    format!("Vertex 所有账号均失败: {} · {last_error}", accounts.len())
                });
            }
            // 一轮中出现过 429 才等待。下一轮直接从起点开始，不叠加切换间隔。
            wait(retry.wait_seconds.max(1), true).await;
        }
    }

    async fn get_vertex_access_token(
        &self,
        sa: &VertexServiceAccount,
        id: CredentialId,
    ) -> Result<String, ApiError> {
        let now = Utc::now().timestamp();
        {
            let mut pool = self.vertex.lock().await;
            pool.tokens.retain(|_, token| token.expires_at > now + 60);
            if let Some(cached) = pool.tokens.get(&id) {
                return Ok(cached.access_token.clone());
            }
        }

        let assertion = build_vertex_jwt_assertion(sa, now)?;
        let token_uri = if sa.token_uri.trim().is_empty() {
            "https://oauth2.googleapis.com/token"
        } else {
            sa.token_uri.trim()
        };

        #[derive(Deserialize)]
        struct TokenResp {
            access_token: String,
            expires_in: Option<i64>,
        }

        let resp = self
            .http
            .post(token_uri)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
                ("assertion", assertion.as_str()),
            ])
            .send()
            .await
            .map_err(|e| format!("请求 Vertex OAuth2 Token 失败: {e}"))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(ApiError::status(
                status.as_u16(),
                format!("Vertex OAuth2 返回错误 ({status}): {body}"),
            ));
        }

        let parsed: TokenResp = resp
            .json()
            .await
            .map_err(|e| format!("解析 Vertex Token 响应失败: {e}"))?;
        let ttl = parsed.expires_in.unwrap_or(3600);
        self.vertex.lock().await.tokens.insert(
            id,
            CachedToken {
                access_token: parsed.access_token.clone(),
                expires_at: now + ttl,
            },
        );
        Ok(parsed.access_token)
    }
}
