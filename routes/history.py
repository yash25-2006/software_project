"""Query history – stored in memory for the lifetime of the server process.

A production deployment could swap this for a SQLite or PostgreSQL-backed
store; the HTTP interface stays the same.
"""
from datetime import datetime, timezone
from flask import Blueprint, jsonify, request

history_bp = Blueprint('history', __name__)

_history: list[dict] = []
_MAX = 500


@history_bp.route('/api/history', methods=['GET'])
def api_get_history():
    limit = min(int(request.args.get('limit', 100)), _MAX)
    entries = list(reversed(_history[-limit:]))
    return jsonify({'status': 'ok', 'history': entries, 'total': len(_history)})


@history_bp.route('/api/history', methods=['POST'])
def api_add_history():
    data = request.json or {}
    sql = (data.get('sql') or '').strip()
    if not sql:
        return jsonify({'status': 'error', 'error': 'sql required'}), 400
    entry = {
        'id': len(_history) + 1,
        'sql': sql,
        'timestamp': data.get('timestamp') or datetime.now(timezone.utc).isoformat(),
        'duration_ms': data.get('duration_ms'),
        'row_count': data.get('row_count'),
        'status': data.get('status', 'ok'),
        'dbname': data.get('dbname', ''),
        'error': data.get('error'),
    }
    _history.append(entry)
    while len(_history) > _MAX:
        _history.pop(0)
    return jsonify({'status': 'ok', 'id': entry['id']})


@history_bp.route('/api/history', methods=['DELETE'])
def api_clear_history():
    _history.clear()
    return jsonify({'status': 'ok'})


@history_bp.route('/api/history/<int:entry_id>', methods=['DELETE'])
def api_delete_history_entry(entry_id: int):
    global _history
    _history = [e for e in _history if e.get('id') != entry_id]
    return jsonify({'status': 'ok'})
