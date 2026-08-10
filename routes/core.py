from flask import Blueprint, jsonify, render_template, request

from db import clear_db_config, get_conn, get_db_config, set_db_config


core_bp = Blueprint('core', __name__)


@core_bp.route('/')
def index():
    return render_template('index.html')


@core_bp.route('/login-group-roles')
def login_group_roles():
    return render_template('login-group-roles.html')



@core_bp.route('/connect', methods=['POST'])
@core_bp.route('/api/connect', methods=['POST'])
def connect():
    payload = request.json or {}
    set_db_config(
        {
            'host': payload.get('host') or 'localhost',
            'port': int(payload.get('port') or 5432),
            'dbname': payload.get('dbname') or '',
            'user': payload.get('user') or '',
            'password': payload.get('password') or '',
        }
    )
    try:
        conn = get_conn()
        conn.close()
        return jsonify({'status': 'ok'})
    except Exception as exc:
        clear_db_config()
        return jsonify({'status': 'error', 'error': str(exc)}), 400


@core_bp.route('/api/status')
def api_status():
    """Return whether server is connected and some current config (safe info)."""
    try:
        config = get_db_config()
        if not config:
            return jsonify({'connected': False})
        return jsonify(
            {
                'connected': True,
                'host': config.get('host'),
                'port': config.get('port'),
                'dbname': config.get('dbname'),
                'user': config.get('user'),
            }
        )
    except Exception as exc:
        return jsonify({'connected': False, 'error': str(exc)})


@core_bp.route('/disconnect', methods=['POST'])
@core_bp.route('/api/disconnect', methods=['POST'])
def disconnect():
    try:
        clear_db_config()
        return jsonify({'status': 'ok'})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500