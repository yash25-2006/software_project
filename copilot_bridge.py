from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


DEFAULT_MODEL = os.environ.get('COPILOT_MODEL', 'gpt-4o')
RESPONSE_TIMEOUT_SECONDS = int(os.environ.get('COPILOT_TIMEOUT_SECONDS', '60'))
SQL_BLOCK_RE = re.compile(r"```(?:sql|postgresql)?\s*(.*?)```", re.IGNORECASE | re.DOTALL)

# GitHub OAuth app for Copilot (public client ID used by open-source integrations)
_GH_CLIENT_ID = 'Iv1.b507a08c87ecfe98'
_GH_SCOPE = 'read:user'
_GH_DEVICE_URL = 'https://github.com/login/device/code'
_GH_TOKEN_URL = 'https://github.com/login/oauth/access_token'
_COPILOT_TOKEN_URL = 'https://api.github.com/copilot_internal/v2/token'
_COPILOT_COMPLETIONS_URL = 'https://api.githubcopilot.com/chat/completions'
_TOKEN_CACHE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.copilot_token_cache.json')
try:
    from appdata import get_data_dir as _get_data_dir
    _TOKEN_CACHE_FILE = os.path.join(_get_data_dir(), '.copilot_token_cache.json')
except ImportError:
    pass

_LOGIN_LOCK = threading.Lock()
_LOGIN_THREAD: threading.Thread | None = None
_LOGIN_STATE: dict[str, Any] = {
    'state': 'idle',
    'message': 'Click GitHub Login to start device approval.',
    'verification_url': None,
    'user_code': None,
    'output': [],
    'updated_at': None,
}
_GITHUB_TOKEN: str | None = None
_COPILOT_TOKEN_CACHE: dict[str, Any] = {}


class CopilotIntegrationError(RuntimeError):
    pass


def _now_timestamp() -> float:
    return time.time()


# ---------------------------------------------------------------------------
# HTTP helpers (built-in urllib only — no external packages)
# ---------------------------------------------------------------------------

def _http_post(url: str, data: dict, headers: dict | None = None) -> dict:
    """POST form-encoded data, return parsed JSON."""
    payload = urllib.parse.urlencode(data).encode()
    req = urllib.request.Request(url, data=payload, method='POST')
    req.add_header('Accept', 'application/json')
    if headers:
        for k, v in headers.items():
            req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        body = exc.read().decode()
        raise CopilotIntegrationError(f'HTTP {exc.code}: {body}') from exc
    except urllib.error.URLError as exc:
        raise CopilotIntegrationError(f'Network error: {exc.reason}') from exc


def _http_get(url: str, headers: dict | None = None) -> dict:
    """GET request, return parsed JSON."""
    req = urllib.request.Request(url)
    req.add_header('Accept', 'application/json')
    if headers:
        for k, v in headers.items():
            req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        body = exc.read().decode()
        raise CopilotIntegrationError(f'HTTP {exc.code}: {body}') from exc
    except urllib.error.URLError as exc:
        raise CopilotIntegrationError(f'Network error: {exc.reason}') from exc


# ---------------------------------------------------------------------------
# Token management
# ---------------------------------------------------------------------------

def _load_token_cache() -> dict:
    try:
        with open(_TOKEN_CACHE_FILE, 'r') as f:
            return json.load(f)
    except Exception:
        return {}


def _save_token_cache(cache: dict) -> None:
    try:
        with open(_TOKEN_CACHE_FILE, 'w') as f:
            json.dump(cache, f)
        if os.name != 'nt':
            os.chmod(_TOKEN_CACHE_FILE, 0o600)
    except Exception:
        pass


def _get_github_token() -> str | None:
    global _GITHUB_TOKEN
    if _GITHUB_TOKEN:
        return _GITHUB_TOKEN
    token = _load_token_cache().get('github_token')
    if token:
        _GITHUB_TOKEN = token
    return _GITHUB_TOKEN


def _set_github_token(token: str) -> None:
    global _GITHUB_TOKEN
    _GITHUB_TOKEN = token
    cache = _load_token_cache()
    cache['github_token'] = token
    _save_token_cache(cache)


def _clear_github_token() -> None:
    """Revoke the cached GitHub token and reset login state."""
    global _GITHUB_TOKEN
    _GITHUB_TOKEN = None
    _COPILOT_TOKEN_CACHE.clear()
    cache = _load_token_cache()
    cache.pop('github_token', None)
    _save_token_cache(cache)
    with _LOGIN_LOCK:
        _set_login_state(
            state='login_required',
            message='GitHub login required. Click "GitHub Login" to connect.',
            verification_url=None,
            user_code=None,
        )


# Headers for api.github.com (token exchange)
_GH_API_HEADERS = {
    'Editor-Version': 'pgadmin-lite/1.0',
    'Editor-Plugin-Version': 'pgadmin-lite/1.0',
    'User-Agent': 'pgadmin-lite/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
}

# Headers for api.githubcopilot.com (completions) — no X-GitHub-Api-Version here
_COMPLETIONS_HEADERS = {
    'Editor-Version': 'pgadmin-lite/1.0',
    'Editor-Plugin-Version': 'pgadmin-lite/1.0',
    'User-Agent': 'pgadmin-lite/1.0',
}


def _get_copilot_token() -> str:
    """Return a valid short-lived Copilot API bearer token, refreshing if needed."""
    global _GITHUB_TOKEN
    github_token = _get_github_token()
    if not github_token:
        raise CopilotIntegrationError('Not authenticated. Please log in with GitHub.')

    now = time.time()
    cached = _COPILOT_TOKEN_CACHE.get('token')
    expires = _COPILOT_TOKEN_CACHE.get('expires_at', 0)
    if cached and now < expires - 60:
        return cached

    headers = {**_GH_API_HEADERS, 'Authorization': f'token {github_token}'}
    try:
        result = _http_get(_COPILOT_TOKEN_URL, headers=headers)
    except CopilotIntegrationError as exc:
        msg = str(exc)
        if 'HTTP 401' in msg:
            # Token is genuinely invalid or expired — clear it and force re-login
            _clear_github_token()
            raise CopilotIntegrationError(
                'GitHub token expired. Please log in again.'
            ) from exc
        if 'HTTP 403' in msg:
            # Account authenticated but Copilot subscription not active
            raise CopilotIntegrationError(
                'GitHub Copilot is not available for this account. '
                'Ensure you have an active Copilot subscription at '
                'github.com/settings/copilot'
            ) from exc
        raise CopilotIntegrationError(f'Failed to get Copilot token: {exc}') from exc

    token = result.get('token')
    if not token:
        raise CopilotIntegrationError(
            'GitHub Copilot returned no token. '
            'Is your account subscribed to Copilot?'
        )

    _COPILOT_TOKEN_CACHE['token'] = token
    _COPILOT_TOKEN_CACHE['expires_at'] = result.get('expires_at', now + 1800)
    return token


# ---------------------------------------------------------------------------
# Login state helpers
# ---------------------------------------------------------------------------

def _snapshot_login_state() -> dict[str, Any]:
    return {
        'state': _LOGIN_STATE.get('state'),
        'message': _LOGIN_STATE.get('message'),
        'verification_url': _LOGIN_STATE.get('verification_url'),
        'user_code': _LOGIN_STATE.get('user_code'),
        'output': list(_LOGIN_STATE.get('output', [])),
        'updated_at': _LOGIN_STATE.get('updated_at'),
        'running': _LOGIN_THREAD is not None and _LOGIN_THREAD.is_alive(),
    }


def get_copilot_login_state() -> dict[str, Any]:
    with _LOGIN_LOCK:
        return _snapshot_login_state()


def _set_login_state(**updates: Any) -> None:
    _LOGIN_STATE.update(updates)
    _LOGIN_STATE['updated_at'] = _now_timestamp()


# ---------------------------------------------------------------------------
# Status
# ---------------------------------------------------------------------------

def get_copilot_status() -> dict[str, Any]:
    github_token = _get_github_token()
    if not github_token:
        with _LOGIN_LOCK:
            if _LOGIN_STATE.get('state') not in ('pending', 'authenticated'):
                _set_login_state(
                    state='login_required',
                    message='GitHub login required. Click "GitHub Login" to connect.',
                    verification_url=None,
                    user_code=None,
                )
        return {
            'available': False,
            'authenticated': False,
            'login': get_copilot_login_state(),
            'model': DEFAULT_MODEL,
            'reason': 'Not authenticated. Please log in with GitHub.',
        }

    try:
        _get_copilot_token()
    except CopilotIntegrationError as exc:
        return {
            'available': False,
            'authenticated': bool(_get_github_token()),  # token may survive a 403
            'login': get_copilot_login_state(),
            'model': DEFAULT_MODEL,
            'reason': str(exc),
        }

    with _LOGIN_LOCK:
        _set_login_state(
            state='authenticated',
            message='GitHub login approved. Copilot is ready.',
            verification_url=None,
            user_code=None,
        )
    return {
        'available': True,
        'authenticated': True,
        'login': get_copilot_login_state(),
        'model': DEFAULT_MODEL,
        'reason': None,
    }


def logout_copilot() -> dict[str, Any]:
    """Clear all stored credentials and reset to logged-out state."""
    _clear_github_token()
    return get_copilot_login_state()


# ---------------------------------------------------------------------------
# Device flow login
# ---------------------------------------------------------------------------

def _device_login_thread() -> None:
    """Run GitHub device flow OAuth in a background thread."""
    try:
        resp = _http_post(
            _GH_DEVICE_URL,
            data={'client_id': _GH_CLIENT_ID, 'scope': _GH_SCOPE},
        )

        device_code = resp.get('device_code')
        user_code = resp.get('user_code')
        verification_uri = resp.get('verification_uri', 'https://github.com/login/device')
        interval = int(resp.get('interval', 5))
        expires_in = int(resp.get('expires_in', 900))

        if not device_code or not user_code:
            with _LOGIN_LOCK:
                _set_login_state(
                    state='error',
                    message='Failed to start GitHub device flow. Please try again.',
                )
            return

        with _LOGIN_LOCK:
            _set_login_state(
                state='pending',
                message='Open the URL below and enter the code, then approve access on GitHub.',
                verification_url=verification_uri,
                user_code=user_code,
            )

        deadline = time.time() + expires_in
        while time.time() < deadline:
            time.sleep(interval)

            with _LOGIN_LOCK:
                if _LOGIN_STATE.get('state') == 'cancelled':
                    return

            try:
                token_resp = _http_post(
                    _GH_TOKEN_URL,
                    data={
                        'client_id': _GH_CLIENT_ID,
                        'device_code': device_code,
                        'grant_type': 'urn:ietf:params:oauth:grant-type:device_code',
                    },
                )
            except CopilotIntegrationError:
                continue

            error = token_resp.get('error')
            if error == 'authorization_pending':
                continue
            elif error == 'slow_down':
                interval += 5
                continue
            elif error == 'expired_token':
                with _LOGIN_LOCK:
                    _set_login_state(
                        state='error',
                        message='Device code expired. Please try logging in again.',
                    )
                return
            elif error:
                with _LOGIN_LOCK:
                    _set_login_state(
                        state='error',
                        message=f'GitHub login error: {error}',
                    )
                return

            access_token = token_resp.get('access_token')
            if access_token:
                _set_github_token(access_token)
                with _LOGIN_LOCK:
                    _set_login_state(
                        state='authenticated',
                        message='GitHub login approved. Copilot is ready.',
                        verification_url=None,
                        user_code=None,
                    )
                return

        with _LOGIN_LOCK:
            _set_login_state(state='error', message='Login timed out. Please try again.')

    except CopilotIntegrationError as exc:
        with _LOGIN_LOCK:
            _set_login_state(state='error', message=str(exc))
    except Exception as exc:
        with _LOGIN_LOCK:
            _set_login_state(state='error', message=f'Unexpected login error: {exc}')


def start_copilot_login() -> dict[str, Any]:
    global _LOGIN_THREAD

    with _LOGIN_LOCK:
        if _LOGIN_THREAD is not None and _LOGIN_THREAD.is_alive():
            return _snapshot_login_state()

        _set_login_state(
            state='starting',
            message='Starting GitHub Copilot login...',
            verification_url=None,
            user_code=None,
            output=[],
        )
        _LOGIN_THREAD = threading.Thread(target=_device_login_thread, daemon=True)
        _LOGIN_THREAD.start()

    # Wait briefly for user_code to appear
    deadline = time.time() + 5
    while time.time() < deadline:
        with _LOGIN_LOCK:
            snapshot = _snapshot_login_state()
        if snapshot.get('user_code') or snapshot.get('state') in {'authenticated', 'error'}:
            return snapshot
        time.sleep(0.1)

    with _LOGIN_LOCK:
        return _snapshot_login_state()


def cancel_copilot_login() -> dict[str, Any]:
    with _LOGIN_LOCK:
        _set_login_state(
            state='cancelled',
            message='GitHub login cancelled.',
            verification_url=None,
            user_code=None,
        )
        return _snapshot_login_state()


# ---------------------------------------------------------------------------
# Chat / completions
# ---------------------------------------------------------------------------

def _build_prompt(mode: str, prompt: str, current_sql: str | None, db_context: dict[str, Any] | None) -> str:
    instructions = {
        'ask': (
            'You are GitHub Copilot embedded inside pgadmin-lite. '
            'Help with PostgreSQL queries, schema design, debugging, and safe SQL usage. '
            'Keep answers concise and actionable. '
            'When you suggest executable SQL, include it in one fenced sql code block.'
        ),
        'generate_sql': (
            'You are generating PostgreSQL SQL for pgadmin-lite. '
            'Return a short explanation and then exactly one fenced sql code block that the user can run. '
            'Do not claim you executed anything.'
        ),
        'explain_sql': (
            'You are reviewing PostgreSQL SQL from pgadmin-lite. '
            'Explain what the query does, call out correctness or performance risks, '
            'and provide a rewritten query only if it materially improves the current SQL. '
            'If you provide a rewrite, include it in one fenced sql code block.'
        ),
    }
    selected_mode = mode if mode in instructions else 'ask'

    lines = [instructions[selected_mode]]

    if db_context:
        lines.append('Database context:')
        lines.append(
            f"- host={db_context.get('host') or 'unknown'}"
            f", database={db_context.get('dbname') or 'unknown'}"
            f", user={db_context.get('user') or 'unknown'}"
        )

    if current_sql:
        lines.append('Current SQL in the editor:')
        lines.append('```sql')
        lines.append(current_sql.strip())
        lines.append('```')

    if prompt:
        lines.append('User request:')
        lines.append(prompt.strip())

    return '\n\n'.join(line for line in lines if line)


def _extract_sql(content: str) -> str | None:
    match = SQL_BLOCK_RE.search(content or '')
    if not match:
        return None
    sql = match.group(1).strip()
    return sql or None


def ask_copilot(
    *,
    prompt: str,
    mode: str = 'ask',
    current_sql: str | None = None,
    db_context: dict[str, Any] | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    selected_model = model or DEFAULT_MODEL
    copilot_token = _get_copilot_token()

    system_prompt = _build_prompt(mode, prompt, current_sql, db_context)
    payload = json.dumps({
        'model': selected_model,
        'messages': [
            {'role': 'system', 'content': system_prompt},
            {'role': 'user', 'content': prompt},
        ],
        'max_tokens': 4096,
        'temperature': 0.1,
    }).encode()

    req = urllib.request.Request(_COPILOT_COMPLETIONS_URL, data=payload, method='POST')
    req.add_header('Authorization', f'Bearer {copilot_token}')
    req.add_header('Content-Type', 'application/json')
    req.add_header('Accept', 'application/json')
    for k, v in _COMPLETIONS_HEADERS.items():
        req.add_header(k, v)

    try:
        with urllib.request.urlopen(req, timeout=RESPONSE_TIMEOUT_SECONDS) as resp:
            result = json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        body = exc.read().decode()
        if exc.code in (401, 403):
            _COPILOT_TOKEN_CACHE.clear()
            raise CopilotIntegrationError('Copilot authentication expired. Please log in again.') from exc
        raise CopilotIntegrationError(f'Copilot API error {exc.code}: {body}') from exc
    except urllib.error.URLError as exc:
        raise CopilotIntegrationError(f'Network error: {exc.reason}') from exc

    choices = result.get('choices', [])
    if not choices:
        raise CopilotIntegrationError('Copilot returned no response.')

    content = choices[0].get('message', {}).get('content', '').strip()
    if not content:
        raise CopilotIntegrationError('Copilot returned an empty response.')

    return {
        'message': content,
        'model': result.get('model', selected_model),
        'mode': mode,
        'sql': _extract_sql(content),
    }



