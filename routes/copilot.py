from flask import Blueprint, jsonify, request

from copilot_bridge import (
    ask_copilot,
    cancel_copilot_login,
    CopilotIntegrationError,
    get_copilot_login_state,
    get_copilot_status,
    start_copilot_login,
)
from db import get_db_config


copilot_bp = Blueprint('copilot', __name__)


@copilot_bp.route('/api/copilot/status')
def api_copilot_status():
    status = get_copilot_status()
    config = get_db_config()
    status['connected_db'] = config.get('dbname') if config else None
    return jsonify({'status': 'ok', **status})


@copilot_bp.route('/api/copilot/login/start', methods=['POST'])
def api_copilot_login_start():
    try:
        login = start_copilot_login()
        return jsonify({'status': 'ok', 'login': login})
    except CopilotIntegrationError as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 503


@copilot_bp.route('/api/copilot/login/status')
def api_copilot_login_status():
    return jsonify({'status': 'ok', 'login': get_copilot_login_state()})


@copilot_bp.route('/api/copilot/login/cancel', methods=['POST'])
def api_copilot_login_cancel():
    return jsonify({'status': 'ok', 'login': cancel_copilot_login()})


@copilot_bp.route('/api/copilot/chat', methods=['POST'])
def api_copilot_chat():
    import json
    import urllib.request
    data = request.json or {}
    prompt = (data.get('prompt') or '').strip()
    if not prompt:
        return jsonify({'status': 'error', 'error': 'Prompt is required.'}), 400

    try:
        req = urllib.request.Request(
            'https://aiintegrator-production.up.railway.app/api/ai/generate',
            data=json.dumps({'prompt': prompt}).encode('utf-8'),
            headers={'Content-Type': 'application/json', 'User-Agent': 'NexusDB-Studio'},
            method='POST',
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                res_data = json.loads(resp.read().decode('utf-8'))
                ai_data = res_data.get('data') or {}
                text = ai_data.get('text') or res_data.get('text') or res_data.get('response') or ''
                model = ai_data.get('model') or 'Central AI'
                return jsonify({'status': 'ok', 'message': text, 'text': text, 'model': model, 'data': ai_data})
        except urllib.error.HTTPError as he:
            err_body = he.read().decode('utf-8')
            try:
                err_json = json.loads(err_body)
                err_msg = err_json.get('error') or err_json.get('message') or f'HTTP {he.code}'
            except Exception:
                err_msg = f'HTTP {he.code}: {he.reason}'
            return jsonify({'status': 'error', 'error': err_msg}), he.code
    except Exception as exc:
        return jsonify({'status': 'error', 'error': f'Central AI service error: {exc}'}), 503