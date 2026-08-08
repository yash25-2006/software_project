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
    data = request.json or {}
    mode = (data.get('mode') or 'ask').strip() or 'ask'
    prompt = (data.get('prompt') or '').strip()
    current_sql = (data.get('current_sql') or '').strip()
    model = (data.get('model') or '').strip() or None

    if mode == 'explain_sql' and not current_sql:
        return jsonify({'status': 'error', 'error': 'No SQL found in the editor to explain.'}), 400
    if mode != 'explain_sql' and not prompt:
        return jsonify({'status': 'error', 'error': 'Prompt is required.'}), 400

    config = get_db_config()

    try:
        result = ask_copilot(
            prompt=prompt,
            mode=mode,
            current_sql=current_sql,
            model=model,
            db_context=(
                {
                    'host': config.get('host'),
                    'dbname': config.get('dbname'),
                    'user': config.get('user'),
                }
                if config
                else None
            ),
        )
        return jsonify({'status': 'ok', **result})
    except CopilotIntegrationError as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 503