//! 接口调用（HTTP / REST）执行器。
//!
//! 设计约束（见 docs/接口调用功能调研报告（可复现版）.md）：
//! - 请求一律在 Rust 侧发出，前端不直接 fetch，避免 WebView 的 CORS / 证书限制；
//! - 不依赖任何云端账号，环境变量与历史都存在本机 SQLite；
//! - 只做「发出去、看清结果」，不实现浏览器自动化。

use std::collections::HashMap;
use std::time::{Duration, Instant};

use crate::commands::AppState;
use crate::storage::{ApiCollectionRecord, ApiEnvironmentRecord, ApiHistoryRecord, ApiRequestRecord};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

/// 请求里的一条键值（参数 / 请求头）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiKv {
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub value: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// 敏感值：前端只做遮挡显示，落库时仍按明文保存在本地库
    #[serde(default)]
    pub secret: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ApiAuth {
    /// none | bearer | basic | apikey
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub value: String,
    /// header | query
    #[serde(default)]
    pub location: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiAssertion {
    /// status | body | duration
    #[serde(default)]
    pub source: String,
    /// eq | ne | contains | lt | gt | exists
    #[serde(default)]
    pub op: String,
    #[serde(default)]
    pub value: String,
    #[serde(default)]
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiAssertionResult {
    pub label: String,
    pub passed: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiSendInput {
    #[serde(default)]
    pub request_id: Option<String>,
    #[serde(default)]
    pub name: String,
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub params: Vec<ApiKv>,
    #[serde(default)]
    pub headers: Vec<ApiKv>,
    #[serde(default)]
    pub body_type: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub auth: ApiAuth,
    #[serde(default)]
    pub assertions: Vec<ApiAssertion>,
    /// 环境变量（前端已按「环境 + 集合 + 请求」合并后的结果传入）
    #[serde(default)]
    pub variables: HashMap<String, String>,
    #[serde(default = "default_timeout")]
    pub timeout_ms: u64,
    #[serde(default = "default_true")]
    pub verify_tls: bool,
    #[serde(default = "default_true")]
    pub follow_redirects: bool,
    #[serde(default)]
    pub proxy: String,
    /// 是否写入历史（集合批量运行时可以关掉）
    #[serde(default = "default_true")]
    pub record_history: bool,
}

fn default_timeout() -> u64 {
    30_000
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiHeaderPair {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiSendResult {
    pub history_id: Option<String>,
    pub status: Option<u16>,
    pub status_text: String,
    pub headers: Vec<ApiHeaderPair>,
    pub body: String,
    pub size: i64,
    pub duration_ms: i64,
    /// 实际发出的 URL（变量已替换）
    pub resolved_url: String,
    pub request_method: String,
    pub resolved_headers: Vec<ApiHeaderPair>,
    pub error: Option<String>,
    pub truncated: bool,
    pub assertions: Vec<ApiAssertionResult>,
}

/// 替换 `{{name}}`；未定义的变量保持原样，方便用户看出漏了哪个。
fn resolve_vars(raw: &str, vars: &HashMap<String, String>) -> String {
    if !raw.contains("{{") {
        return raw.to_string();
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        match after.find("}}") {
            Some(end) => {
                let name = after[..end].trim();
                match vars.get(name) {
                    Some(value) => out.push_str(value),
                    None => {
                        out.push_str("{{");
                        out.push_str(name);
                        out.push_str("}}");
                    }
                }
                rest = &after[end + 2..];
            }
            None => {
                out.push_str("{{");
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn urlencode(raw: &str) -> String {
    let mut out = String::new();
    for byte in raw.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{:02X}", byte)),
        }
    }
    out
}

/// 极简 JSON 路径取值：支持 `data.items[0].id` 与 `data.0.id` 两种写法。
fn json_path<'a>(root: &'a serde_json::Value, path: &str) -> Option<&'a serde_json::Value> {
    if path.trim().is_empty() {
        return Some(root);
    }
    let mut current = root;
    for raw in path.trim_start_matches("$.").split('.') {
        if raw.is_empty() {
            continue;
        }
        let mut segment = raw;
        while let Some(open) = segment.find('[') {
            let name = &segment[..open];
            if !name.is_empty() {
                current = step(current, name)?;
            }
            let close = segment.find(']')?;
            let index: usize = segment[open + 1..close].parse().ok()?;
            current = current.get(index)?;
            segment = &segment[close + 1..];
        }
        if !segment.is_empty() {
            current = step(current, segment)?;
        }
    }
    Some(current)
}

/// 单步取值：纯数字优先当数组下标（`data.0`），否则按对象键取。
fn step<'a>(value: &'a serde_json::Value, key: &str) -> Option<&'a serde_json::Value> {
    if let Ok(index) = key.parse::<usize>() {
        if value.is_array() {
            return value.get(index);
        }
    }
    value.get(key)
}

fn value_to_string(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

fn evaluate_assertions(
    assertions: &[ApiAssertion],
    status: Option<u16>,
    body: &str,
    duration_ms: i64,
) -> Vec<ApiAssertionResult> {
    let parsed = serde_json::from_str::<serde_json::Value>(body).ok();
    assertions
        .iter()
        .filter(|item| !item.source.is_empty())
        .map(|item| {
            match item.source.as_str() {
                "status" => {
                    let actual = status.map(|code| code.to_string()).unwrap_or_default();
                    let expected = item.value.trim();
                    let passed = match item.op.as_str() {
                        "ne" => actual != expected,
                        "contains" => actual.contains(expected),
                        _ => actual == expected,
                    };
                    ApiAssertionResult {
                        label: format!("状态码 {} {}", item.op, expected),
                        passed,
                        detail: format!("实际 {}", if actual.is_empty() { "无" } else { &actual }),
                    }
                }
                "duration" => {
                    let limit: i64 = item.value.trim().parse().unwrap_or(0);
                    let passed = match item.op.as_str() {
                        "gt" => duration_ms > limit,
                        _ => duration_ms < limit,
                    };
                    ApiAssertionResult {
                        label: format!("耗时 {} {} ms", item.op, limit),
                        passed,
                        detail: format!("实际 {} ms", duration_ms),
                    }
                }
                _ => {
                    let node = match (&parsed, item.path.trim()) {
                        (Some(value), path) => json_path(value, path),
                        _ => None,
                    };
                    let actual = node.map(value_to_string);
                    let passed = match item.op.as_str() {
                        "exists" => actual.is_some(),
                        "ne" => actual.as_deref() != Some(item.value.as_str()),
                        "contains" => actual
                            .as_deref()
                            .map(|text| text.contains(item.value.as_str()))
                            .unwrap_or(false),
                        _ => actual.as_deref() == Some(item.value.as_str()),
                    };
                    ApiAssertionResult {
                        label: format!(
                            "{} {} {}",
                            if item.path.is_empty() { "响应体" } else { &item.path },
                            item.op,
                            item.value
                        ),
                        passed,
                        detail: match actual {
                            Some(text) if text.len() > 60 => format!("实际 {}…", &text[..60]),
                            Some(text) => format!("实际 {}", text),
                            None => "实际 未找到".to_string(),
                        },
                    }
                }
            }
        })
        .collect()
}

/// 组装最终 URL：替换变量、追加已启用的查询参数、把 apikey(in=query) 也拼进去。
fn build_url(input: &ApiSendInput, auth: &ApiAuth) -> String {
    let mut base = resolve_vars(input.url.trim(), &input.variables);
    // 允许省掉协议：`127.0.0.1:8080/v1` 这类写法按 http 处理，避免报「相对地址」错误
    if !base.is_empty()
        && !base.starts_with("http://")
        && !base.starts_with("https://")
        && !base.starts_with("{{")
        && !base.contains("://")
    {
        base = format!("http://{}", base.trim_start_matches("//"));
    }
    let (base, existing_query) = match base.split_once('?') {
        Some((head, tail)) => (head.to_string(), tail.to_string()),
        None => (base, String::new()),
    };
    let mut query = existing_query;
    for item in &input.params {
        if !item.enabled || item.key.trim().is_empty() {
            continue;
        }
        if !query.is_empty() {
            query.push('&');
        }
        query.push_str(&urlencode(&resolve_vars(item.key.trim(), &input.variables)));
        query.push('=');
        query.push_str(&urlencode(&resolve_vars(&item.value, &input.variables)));
    }
    if auth.kind == "apikey" && auth.location == "query" && !auth.key.trim().is_empty() {
        if !query.is_empty() {
            query.push('&');
        }
        query.push_str(&urlencode(auth.key.trim()));
        query.push('=');
        query.push_str(&urlencode(&resolve_vars(&auth.value, &input.variables)));
    }
    if query.is_empty() {
        base
    } else {
        format!("{}?{}", base, query)
    }
}

fn build_headers(input: &ApiSendInput, auth: &ApiAuth) -> Vec<(String, String)> {
    let mut headers: Vec<(String, String)> = input
        .headers
        .iter()
        .filter(|item| item.enabled && !item.key.trim().is_empty())
        .map(|item| {
            (
                item.key.trim().to_string(),
                resolve_vars(&item.value, &input.variables),
            )
        })
        .collect();
    match auth.kind.as_str() {
        "bearer" if !auth.token.trim().is_empty() => headers.push((
            "Authorization".to_string(),
            format!("Bearer {}", resolve_vars(auth.token.trim(), &input.variables)),
        )),
        "basic" => {
            use base64::Engine;
            let pair = format!(
                "{}:{}",
                resolve_vars(&auth.username, &input.variables),
                resolve_vars(&auth.password, &input.variables)
            );
            let encoded = base64::engine::general_purpose::STANDARD.encode(pair.as_bytes());
            headers.push(("Authorization".to_string(), format!("Basic {}", encoded)));
        }
        "apikey" if auth.location != "query" && !auth.key.trim().is_empty() => headers.push((
            auth.key.trim().to_string(),
            resolve_vars(&auth.value, &input.variables),
        )),
        _ => {}
    }
    headers
}

#[tauri::command]
pub async fn api_send_request(
    state: State<'_, AppState>,
    input: ApiSendInput,
) -> Result<ApiSendResult, String> {
    let method = reqwest::Method::from_bytes(input.method.trim().to_uppercase().as_bytes())
        .map_err(|_| format!("不支持的请求方法：{}", input.method))?;
    let url = build_url(&input, &input.auth);
    if url.trim().is_empty() {
        return Err("请求地址不能为空".to_string());
    }
    let headers = build_headers(&input, &input.auth);

    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_millis(input.timeout_ms.max(1_000)))
        .danger_accept_invalid_certs(!input.verify_tls)
        .user_agent(format!("PortNest/{}", env!("CARGO_PKG_VERSION")));
    if !input.follow_redirects {
        builder = builder.redirect(reqwest::redirect::Policy::none());
    }
    if !input.proxy.trim().is_empty() {
        let proxy = reqwest::Proxy::all(input.proxy.trim())
            .map_err(|error| format!("代理地址无效：{}", error))?;
        builder = builder.proxy(proxy);
    }
    let client = builder.build().map_err(|error| error.to_string())?;

    let mut request = client.request(method.clone(), &url);
    for (key, value) in &headers {
        request = request.header(key.as_str(), value.as_str());
    }
    let body_type = if input.body_type.is_empty() {
        "none"
    } else {
        input.body_type.as_str()
    };
    if body_type != "none" && method != reqwest::Method::GET && method != reqwest::Method::HEAD {
        let resolved = resolve_vars(&input.body, &input.variables);
        let has_content_type = headers
            .iter()
            .any(|(key, _)| key.eq_ignore_ascii_case("content-type"));
        if body_type == "json" && !has_content_type {
            request = request.header("content-type", "application/json; charset=utf-8");
        }
        if body_type == "form" && !has_content_type {
            request = request.header("content-type", "application/x-www-form-urlencoded");
        }
        request = request.body(resolved);
    }

    let started = Instant::now();
    let response = request.send().await;
    let duration_ms = started.elapsed().as_millis() as i64;

    let (result, history_status, history_body, history_headers, history_error) = match response {
        Ok(response) => {
            let status = response.status();
            let status_text = status.canonical_reason().unwrap_or("").to_string();
            let mut pairs = Vec::new();
            for (key, value) in response.headers().iter() {
                pairs.push(ApiHeaderPair {
                    key: key.as_str().to_string(),
                    value: value.to_str().unwrap_or("").to_string(),
                });
            }
            // gzip / br / deflate 由 reqwest 自动解码（Cargo.toml 里开了对应 feature），
            // 这里的 bytes 已是解压后的正文，size 也是解压后的大小。
            let bytes = response.bytes().await.unwrap_or_default();
            let size = bytes.len() as i64;
            const MAX_BODY: usize = 4 * 1024 * 1024;
            let truncated = bytes.len() > MAX_BODY;
            let slice = if truncated { &bytes[..MAX_BODY] } else { &bytes[..] };
            let body = String::from_utf8_lossy(slice).to_string();
            let assertions =
                evaluate_assertions(&input.assertions, Some(status.as_u16()), &body, duration_ms);
            let result = ApiSendResult {
                history_id: None,
                status: Some(status.as_u16()),
                status_text,
                headers: pairs.clone(),
                body: body.clone(),
                size,
                duration_ms,
                resolved_url: url.clone(),
                request_method: method.as_str().to_string(),
                resolved_headers: headers
                    .iter()
                    .map(|(key, value)| ApiHeaderPair {
                        key: key.clone(),
                        value: value.clone(),
                    })
                    .collect(),
                error: None,
                truncated,
                assertions,
            };
            let header_json = serde_json::to_string(&pairs).unwrap_or_else(|_| "[]".to_string());
            (result, Some(status.as_u16() as i64), body, header_json, None::<String>)
        }
        Err(error) => {
            let message = if error.is_timeout() {
                format!("请求超时（{} ms）", input.timeout_ms)
            } else if error.is_connect() {
                format!("无法连接目标服务：{}", error)
            } else {
                error.to_string()
            };
            let result = ApiSendResult {
                history_id: None,
                status: None,
                status_text: String::new(),
                headers: Vec::new(),
                body: String::new(),
                size: 0,
                duration_ms,
                resolved_url: url.clone(),
                request_method: method.as_str().to_string(),
                resolved_headers: headers
                    .iter()
                    .map(|(key, value)| ApiHeaderPair {
                        key: key.clone(),
                        value: value.clone(),
                    })
                    .collect(),
                error: Some(message.clone()),
                truncated: false,
                assertions: Vec::new(),
            };
            (result, None, String::new(), "[]".to_string(), Some(message))
        }
    };

    let mut result = result;
    if input.record_history {
        let history = ApiHistoryRecord {
            id: Uuid::new_v4().to_string(),
            request_id: input.request_id.clone(),
            name: if input.name.trim().is_empty() {
                url.clone()
            } else {
                input.name.trim().to_string()
            },
            method: method.as_str().to_string(),
            url: url.clone(),
            status: history_status,
            duration_ms,
            size: result.size,
            response_headers: history_headers,
            response_body: if history_body.len() > 512 * 1024 {
                history_body[..512 * 1024].to_string()
            } else {
                history_body
            },
            error: history_error,
            created_at: chrono::Utc::now().timestamp(),
        };
        if state.db.add_api_history(&history).is_ok() {
            result.history_id = Some(history.id);
        }
    }
    Ok(result)
}

// ---------- 集合 / 请求 ----------

#[derive(Debug, Deserialize)]
pub struct ApiCollectionInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub sort_order: Option<i64>,
}

#[tauri::command]
pub fn api_save_collection(
    state: State<'_, AppState>,
    input: ApiCollectionInput,
) -> Result<ApiCollectionRecord, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("集合名称不能为空".to_string());
    }
    let now = chrono::Utc::now().timestamp();
    let record = ApiCollectionRecord {
        id: input.id.unwrap_or_else(|| Uuid::new_v4().to_string()),
        name,
        parent_id: input.parent_id,
        sort_order: input.sort_order.unwrap_or_else(|| now),
        created_at: now,
        updated_at: now,
    };
    state
        .db
        .save_api_collection(&record)
        .map_err(|error| error.to_string())?;
    Ok(record)
}

#[tauri::command]
pub fn api_list_collections(
    state: State<'_, AppState>,
) -> Result<Vec<ApiCollectionRecord>, String> {
    state.db.list_api_collections().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn api_delete_collection(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .db
        .delete_api_collection(&id)
        .map_err(|e| e.to_string())
}

#[derive(Debug, Deserialize)]
pub struct ApiRequestInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub collection_id: Option<String>,
    pub name: String,
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub params: Vec<ApiKv>,
    #[serde(default)]
    pub headers: Vec<ApiKv>,
    #[serde(default)]
    pub body_type: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub auth: ApiAuth,
    #[serde(default)]
    pub assertions: Vec<ApiAssertion>,
    #[serde(default)]
    pub sort_order: Option<i64>,
}

#[tauri::command]
pub fn api_save_request(
    state: State<'_, AppState>,
    input: ApiRequestInput,
) -> Result<ApiRequestRecord, String> {
    let now = chrono::Utc::now().timestamp();
    let record = ApiRequestRecord {
        id: input.id.unwrap_or_else(|| Uuid::new_v4().to_string()),
        collection_id: input.collection_id,
        name: if input.name.trim().is_empty() {
            "未命名请求".to_string()
        } else {
            input.name.trim().to_string()
        },
        method: input.method.trim().to_uppercase(),
        url: input.url,
        params: serde_json::to_string(&input.params).map_err(|e| e.to_string())?,
        headers: serde_json::to_string(&input.headers).map_err(|e| e.to_string())?,
        body_type: if input.body_type.is_empty() {
            "none".to_string()
        } else {
            input.body_type
        },
        body: input.body,
        auth: serde_json::to_string(&input.auth).map_err(|e| e.to_string())?,
        assertions: serde_json::to_string(&input.assertions).map_err(|e| e.to_string())?,
        sort_order: input.sort_order.unwrap_or_else(|| now),
        created_at: now,
        updated_at: now,
    };
    state
        .db
        .save_api_request(&record)
        .map_err(|error| error.to_string())?;
    Ok(record)
}

#[tauri::command]
pub fn api_list_requests(state: State<'_, AppState>) -> Result<Vec<ApiRequestRecord>, String> {
    state.db.list_api_requests().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn api_delete_request(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_api_request(&id).map_err(|e| e.to_string())
}

// ---------- 环境 ----------

#[derive(Debug, Deserialize)]
pub struct ApiEnvironmentInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub variables: Vec<ApiKv>,
    #[serde(default)]
    pub active: bool,
}

#[tauri::command]
pub fn api_save_environment(
    state: State<'_, AppState>,
    input: ApiEnvironmentInput,
) -> Result<ApiEnvironmentRecord, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("环境名称不能为空".to_string());
    }
    let now = chrono::Utc::now().timestamp();
    let record = ApiEnvironmentRecord {
        id: input.id.unwrap_or_else(|| Uuid::new_v4().to_string()),
        name,
        variables: serde_json::to_string(&input.variables).map_err(|e| e.to_string())?,
        active: input.active,
        created_at: now,
        updated_at: now,
    };
    state
        .db
        .save_api_environment(&record)
        .map_err(|error| error.to_string())?;
    Ok(record)
}

#[tauri::command]
pub fn api_list_environments(
    state: State<'_, AppState>,
) -> Result<Vec<ApiEnvironmentRecord>, String> {
    state.db.list_api_environments().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn api_delete_environment(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .db
        .delete_api_environment(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn api_activate_environment(
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<(), String> {
    let environments = state
        .db
        .list_api_environments()
        .map_err(|e| e.to_string())?;
    for mut environment in environments {
        let should_be_active = id.as_deref() == Some(environment.id.as_str());
        if environment.active != should_be_active {
            environment.active = should_be_active;
            state
                .db
                .save_api_environment(&environment)
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// ---------- 历史 ----------

#[tauri::command]
pub fn api_list_history(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<ApiHistoryRecord>, String> {
    state
        .db
        .list_api_history(limit.unwrap_or(100).clamp(1, 500))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn api_clear_history(state: State<'_, AppState>) -> Result<(), String> {
    state.db.clear_api_history().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect()
    }

    #[test]
    fn resolves_known_variables_and_keeps_unknown() {
        let table = vars(&[("baseUrl", "http://127.0.0.1:8080"), ("page", "2")]);
        assert_eq!(
            resolve_vars("{{baseUrl}}/v1/users?page={{ page }}", &table),
            "http://127.0.0.1:8080/v1/users?page=2"
        );
        assert_eq!(
            resolve_vars("{{baseUrl}}/{{missing}}", &table),
            "http://127.0.0.1:8080/{{missing}}"
        );
        assert_eq!(resolve_vars("no vars", &table), "no vars");
    }

    #[test]
    fn walks_json_paths_with_indexes() {
        let body: serde_json::Value =
            serde_json::from_str(r#"{"data":[{"id":7,"tags":["a"]}],"ok":true}"#).unwrap();
        assert_eq!(json_path(&body, "data.0.id").map(value_to_string), Some("7".to_string()));
        assert_eq!(json_path(&body, "data[0].tags[0]").map(value_to_string), Some("a".to_string()));
        assert_eq!(json_path(&body, "ok").map(value_to_string), Some("true".to_string()));
        assert!(json_path(&body, "data.3.id").is_none());
    }

    #[test]
    fn evaluates_assertions_against_status_body_and_duration() {
        let assertions = vec![
            ApiAssertion { source: "status".into(), op: "eq".into(), value: "200".into(), path: "".into() },
            ApiAssertion { source: "body".into(), op: "eq".into(), value: "lin".into(), path: "user.name".into() },
            ApiAssertion { source: "body".into(), op: "exists".into(), value: "".into(), path: "user.id".into() },
            ApiAssertion { source: "duration".into(), op: "lt".into(), value: "500".into(), path: "".into() },
            ApiAssertion { source: "status".into(), op: "eq".into(), value: "404".into(), path: "".into() },
        ];
        let results = evaluate_assertions(&assertions, Some(200), r#"{"user":{"name":"lin","id":3}}"#, 86);
        assert_eq!(results.len(), 5);
        assert!(results[0].passed);
        assert!(results[1].passed);
        assert!(results[2].passed);
        assert!(results[3].passed);
        assert!(!results[4].passed, "状态码不等于 404 时应失败");
    }

    #[test]
    fn builds_url_with_enabled_params_and_api_key() {
        let input = ApiSendInput {
            request_id: None,
            name: String::new(),
            method: "GET".into(),
            url: "{{baseUrl}}/v1/users?x=1".into(),
            params: vec![
                ApiKv { key: "page".into(), value: "2".into(), enabled: true, secret: false },
                ApiKv { key: "skip".into(), value: "me".into(), enabled: false, secret: false },
                ApiKv { key: "q".into(), value: "林 晚".into(), enabled: true, secret: false },
            ],
            headers: vec![],
            body_type: "none".into(),
            body: String::new(),
            auth: ApiAuth {
                kind: "apikey".into(),
                key: "api_key".into(),
                value: "k1".into(),
                location: "query".into(),
                ..Default::default()
            },
            assertions: vec![],
            variables: vars(&[("baseUrl", "https://example.com")]),
            timeout_ms: 30000,
            verify_tls: true,
            follow_redirects: true,
            proxy: String::new(),
            record_history: true,
        };
        let url = build_url(&input, &input.auth);
        assert_eq!(
            url,
            "https://example.com/v1/users?x=1&page=2&q=%E6%9E%97%20%E6%99%9A&api_key=k1"
        );
    }

    #[test]
    fn adds_bearer_and_basic_headers() {
        let mut input = ApiSendInput {
            request_id: None,
            name: String::new(),
            method: "GET".into(),
            url: "https://example.com".into(),
            params: vec![],
            headers: vec![ApiKv { key: "Accept".into(), value: "application/json".into(), enabled: true, secret: false }],
            body_type: "none".into(),
            body: String::new(),
            auth: ApiAuth { kind: "bearer".into(), token: "{{token}}".into(), ..Default::default() },
            assertions: vec![],
            variables: vars(&[("token", "abc")]),
            timeout_ms: 30000,
            verify_tls: true,
            follow_redirects: true,
            proxy: String::new(),
            record_history: true,
        };
        let headers = build_headers(&input, &input.auth);
        assert!(headers.iter().any(|(key, value)| key == "Authorization" && value == "Bearer abc"));

        input.auth = ApiAuth {
            kind: "basic".into(),
            username: "u".into(),
            password: "p".into(),
            ..Default::default()
        };
        let headers = build_headers(&input, &input.auth);
        use base64::Engine;
        let expected = base64::engine::general_purpose::STANDARD.encode(b"u:p");
        assert!(headers.iter().any(|(key, value)| key == "Authorization" && value == &format!("Basic {}", expected)));
    }

    /// 默认请求头声明了 `Accept-Encoding: gzip, deflate, br`，这里用真实 socket 起一个
    /// 返回 gzip 的极简服务，确认 reqwest 仍会自动解码（而不是把压缩字节当正文）。
    #[tokio::test]
    async fn decodes_gzip_response_when_accept_encoding_is_sent() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        const GZIP_BODY: &[u8] = &[
            0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0xff, 0xab, 0x56, 0xca, 0xcf,
            0x56, 0xb2, 0x2a, 0x29, 0x2a, 0x4d, 0xd5, 0x51, 0xca, 0x2d, 0x4e, 0x57, 0xb2, 0x52,
            0x4a, 0xaf, 0xca, 0x2c, 0x50, 0x48, 0x49, 0x4d, 0xce, 0x4f, 0x49, 0x4d, 0x51, 0xaa,
            0x05, 0x00, 0x06, 0xdc, 0xd5, 0x23, 0x20, 0x00, 0x00, 0x00,
        ];
        const PLAIN_BODY: &str = "{\"ok\":true,\"msg\":\"gzip decoded\"}";

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind local server");
        let addr = listener.local_addr().expect("local addr");
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                .ok();
            // 读到请求头结束即可，避免 read 阻塞
            let mut buffer = [0u8; 1024];
            let mut seen = Vec::new();
            while !seen.windows(4).any(|window| window == b"\r\n\r\n") {
                match stream.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(read) => seen.extend_from_slice(&buffer[..read]),
                    Err(_) => break,
                }
            }
            let mut response = Vec::new();
            response.extend_from_slice(b"HTTP/1.1 200 OK\r\n");
            response.extend_from_slice(b"Content-Type: application/json\r\n");
            response.extend_from_slice(b"Content-Encoding: gzip\r\n");
            response.extend_from_slice(format!("Content-Length: {}\r\n", GZIP_BODY.len()).as_bytes());
            response.extend_from_slice(b"Connection: close\r\n\r\n");
            response.extend_from_slice(GZIP_BODY);
            let _ = stream.write_all(&response);
            let _ = stream.flush();
        });

        let client = reqwest::Client::builder()
            .user_agent("PortNest/test")
            .build()
            .expect("client");
        let response = client
            .get(format!("http://{}/probe", addr))
            .header("accept-encoding", "gzip, deflate, br")
            .send()
            .await
            .expect("send");
        let status = response.status().as_u16();
        let body = response.text().await.expect("body");
        server.join().ok();

        assert_eq!(status, 200);
        assert_eq!(body, PLAIN_BODY, "声明了 Accept-Encoding 后仍应拿到解码后的正文");
    }
}
