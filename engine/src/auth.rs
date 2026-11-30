//! Login for the web interface: one or more local users (argon2 password hashes)
//! and server-side sessions in SQLite, carried in an HttpOnly cookie.
//!
//! On a fresh install there are no users; the web interface then shows a
//! "create administrator" screen (`POST /api/auth/setup`), which only works
//! while no user exists. Scripts can keep using `PILOT_API_TOKEN` as a Bearer token.

use crate::api::AppState;
use crate::db::Db;
use crate::i18n;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::extract::State;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::time::Duration;

pub const COOKIE: &str = "pilot_session";
/// Sessions last 30 days.
pub const SESSION_SECONDS: i64 = 30 * 24 * 3600;
pub const MIN_PASSWORD: usize = 8;

pub fn hash_password(password: &str) -> anyhow::Result<String> {
    let mut salt = [0u8; 16];
    getrandom::getrandom(&mut salt)?;
    let salt = SaltString::encode_b64(&salt).map_err(|e| anyhow::anyhow!(e.to_string()))?;
    Ok(Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .to_string())
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .map(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok())
        .unwrap_or(false)
}

fn new_token() -> String {
    let mut b = [0u8; 32];
    getrandom::getrandom(&mut b).expect("random");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn token_hash(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|x| format!("{x:02x}")).collect()
}

fn cookie_token(h: &HeaderMap) -> Option<String> {
    h.get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|kv| kv.trim().split_once('='))
        .find(|(k, _)| *k == COOKIE)
        .map(|(_, v)| v.to_string())
}

/// The logged-in user for this request, if any.
pub fn current_user(db: &Db, h: &HeaderMap) -> Option<String> {
    let t = cookie_token(h)?;
    db.session_user(&token_hash(&t)).ok().flatten()
}

fn bearer_ok(st: &AppState, h: &HeaderMap) -> bool {
    match &st.token {
        Some(token) => h
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .map(|v| v == token)
            .unwrap_or(false),
        None => false,
    }
}

/// Paths that work without logging in.
fn is_public(path: &str) -> bool {
    !path.starts_with("/api/")
        || matches!(path, "/api/health" | "/api/info" | "/api/auth/state" | "/api/auth/login" | "/api/auth/setup")
        || path.starts_with("/api/i18n/")
}

pub async fn middleware(State(st): State<AppState>, req: axum::extract::Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    if is_public(&path) || bearer_ok(&st, req.headers()) || current_user(&st.db, req.headers()).is_some() {
        return next.run(req).await;
    }
    let l = i18n::pick(req.headers().get("accept-language").and_then(|v| v.to_str().ok()));
    (StatusCode::UNAUTHORIZED, Json(json!({ "error": i18n::t(l, "error.login_required") }))).into_response()
}

fn session_cookie(token: &str, max_age: i64) -> HeaderValue {
    HeaderValue::from_str(&format!("{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}")).unwrap()
}

fn start_session(st: &AppState, user: &str) -> anyhow::Result<HeaderValue> {
    let token = new_token();
    let expires = chrono::Utc::now().timestamp() + SESSION_SECONDS;
    st.db.create_session(&token_hash(&token), user, expires)?;
    Ok(session_cookie(&token, SESSION_SECONDS))
}

fn lang(h: &HeaderMap) -> &'static str {
    i18n::pick(h.get("accept-language").and_then(|v| v.to_str().ok()))
}

fn err(code: StatusCode, l: &str, key: &str) -> Response {
    (code, Json(json!({ "error": i18n::t(l, key) }))).into_response()
}

pub async fn state(State(st): State<AppState>, h: HeaderMap) -> Json<serde_json::Value> {
    let users = st.db.user_count().unwrap_or(0);
    let user = current_user(&st.db, &h);
    Json(json!({ "setup_required": users == 0, "authenticated": user.is_some(), "user": user }))
}

#[derive(Deserialize)]
pub struct Credentials {
    username: String,
    password: String,
}

pub async fn setup(State(st): State<AppState>, h: HeaderMap, Json(c): Json<Credentials>) -> Response {
    let l = lang(&h);
    if st.db.user_count().unwrap_or(1) > 0 {
        return err(StatusCode::CONFLICT, l, "error.setup_done");
    }
    let user = c.username.trim();
    if user.is_empty() || user.len() > 64 {
        return err(StatusCode::BAD_REQUEST, l, "error.username");
    }
    if c.password.chars().count() < MIN_PASSWORD {
        return err(StatusCode::BAD_REQUEST, l, "error.password_short");
    }
    let Ok(hash) = hash_password(&c.password) else { return err(StatusCode::INTERNAL_SERVER_ERROR, l, "error.not_found") };
    if st.db.set_user(user, &hash).is_err() {
        return err(StatusCode::INTERNAL_SERVER_ERROR, l, "error.not_found");
    }
    st.db.log("auth.setup", user);
    match start_session(&st, user) {
        Ok(cookie) => ([(header::SET_COOKIE, cookie)], Json(json!({ "ok": true, "user": user }))).into_response(),
        Err(_) => err(StatusCode::INTERNAL_SERVER_ERROR, l, "error.not_found"),
    }
}

pub async fn login(State(st): State<AppState>, h: HeaderMap, Json(c): Json<Credentials>) -> Response {
    let l = lang(&h);
    let user = c.username.trim().to_string();
    let hash = st.db.password_hash(&user).ok().flatten();
    let pw = c.password.clone();
    let ok = tokio::task::spawn_blocking(move || hash.map(|h| verify_password(&pw, &h)).unwrap_or(false))
        .await
        .unwrap_or(false);
    if !ok {
        st.db.log("auth.login_failed", &user);
        // Slow down guessing.
        tokio::time::sleep(Duration::from_millis(800)).await;
        return err(StatusCode::UNAUTHORIZED, l, "error.bad_login");
    }
    st.db.log("auth.login", &user);
    match start_session(&st, &user) {
        Ok(cookie) => ([(header::SET_COOKIE, cookie)], Json(json!({ "ok": true, "user": user }))).into_response(),
        Err(_) => err(StatusCode::INTERNAL_SERVER_ERROR, l, "error.not_found"),
    }
}

pub async fn logout(State(st): State<AppState>, h: HeaderMap) -> Response {
    if let Some(t) = cookie_token(&h) {
        let _ = st.db.delete_session(&token_hash(&t));
    }
    ([(header::SET_COOKIE, session_cookie("", 0))], Json(json!({ "ok": true }))).into_response()
}

#[derive(Deserialize)]
pub struct PasswordChange {
    current: String,
    new: String,
}

pub async fn change_password(State(st): State<AppState>, h: HeaderMap, Json(b): Json<PasswordChange>) -> Response {
    let l = lang(&h);
    let Some(user) = current_user(&st.db, &h) else { return err(StatusCode::UNAUTHORIZED, l, "error.login_required") };
    let hash = st.db.password_hash(&user).ok().flatten().unwrap_or_default();
    if !verify_password(&b.current, &hash) {
        tokio::time::sleep(Duration::from_millis(800)).await;
        return err(StatusCode::FORBIDDEN, l, "error.bad_password");
    }
    if b.new.chars().count() < MIN_PASSWORD {
        return err(StatusCode::BAD_REQUEST, l, "error.password_short");
    }
    let Ok(new_hash) = hash_password(&b.new) else { return err(StatusCode::INTERNAL_SERVER_ERROR, l, "error.not_found") };
    let _ = st.db.set_user(&user, &new_hash);
    if let Some(t) = cookie_token(&h) {
        let _ = st.db.delete_other_sessions(&user, &token_hash(&t));
    }
    st.db.log("auth.password", &user);
    Json(json!({ "ok": true })).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_hash_roundtrip() {
        let h = hash_password("correct horse").unwrap();
        assert!(verify_password("correct horse", &h));
        assert!(!verify_password("wrong", &h));
    }

    #[test]
    fn sessions_expire_and_resolve() {
        let db = Db::memory().unwrap();
        db.set_user("admin", &hash_password("secret123").unwrap()).unwrap();
        let t = token_hash("abc");
        db.create_session(&t, "admin", chrono::Utc::now().timestamp() + 60).unwrap();
        assert_eq!(db.session_user(&t).unwrap().as_deref(), Some("admin"));
        db.create_session(&token_hash("old"), "admin", chrono::Utc::now().timestamp() - 1).unwrap();
        assert_eq!(db.session_user(&token_hash("old")).unwrap(), None);
    }

    #[test]
    fn public_paths() {
        assert!(is_public("/"));
        assert!(is_public("/assets/index.js"));
        assert!(is_public("/api/health"));
        assert!(is_public("/api/i18n/nl"));
        assert!(!is_public("/api/config"));
        assert!(!is_public("/api/ws"));
    }
}
