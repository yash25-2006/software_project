"""
Saved connection profiles – REST endpoints.

GET    /api/connections          list all saved profiles
POST   /api/connections          create / update a profile
DELETE /api/connections/<id>     remove a profile
"""

import json
import os
import uuid

from flask import Blueprint, jsonify, request
try:
    import keyring
except Exception:
    keyring = None

connections_bp = Blueprint('connections', __name__)

_CONNECTIONS_FILE = os.path.join(os.path.dirname(__file__), '..', 'connections.json')


def _load() -> list:
    try:
        with open(_CONNECTIONS_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def _save(conns: list) -> None:
    with open(_CONNECTIONS_FILE, 'w', encoding='utf-8') as f:
        json.dump(conns, f, indent=2)


@connections_bp.route('/api/connections')
def api_connections_list():
    """Return all saved connection profiles."""
    try:
        conns = _load()
        # Do not return passwords; those are stored securely in keyring when available
        sanitized = []
        for c in conns:
            copy = dict(c)
            copy.pop('password', None)
            sanitized.append(copy)
        return jsonify({'status': 'ok', 'connections': sanitized})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@connections_bp.route('/api/connections', methods=['POST'])
def api_connections_save():
    """Create or update a saved connection profile."""
    data = request.json or {}
    if not data.get('host'):
        return jsonify({'status': 'error', 'error': 'host is required'}), 400

    conns = _load()
    conn_id = data.get('id')
    # If password provided, store it securely and remove from saved JSON
    password = data.pop('password', None)
    if conn_id:
        for i, c in enumerate(conns):
            if c.get('id') == conn_id:
                conns[i] = data
                break
        else:
            conns.append(data)
    else:
        data['id'] = str(uuid.uuid4())
        conns.append(data)

    _save(conns)

    if password and keyring:
        try:
            key = f'pgadmin-lite:connection:{data["id"]}'
            keyring.set_password('pgadmin-lite', key, password)
        except Exception:
            pass

    return jsonify({'status': 'ok', 'id': data['id']})


@connections_bp.route('/api/connections/<conn_id>', methods=['DELETE'])
def api_connections_delete(conn_id):
    """Delete a saved connection profile by id."""
    conns = _load()
    new_conns = [c for c in conns if c.get('id') != conn_id]
    if len(new_conns) == len(conns):
        return jsonify({'status': 'error', 'error': 'not found'}), 404
    _save(new_conns)
    # remove password from keyring if present
    if keyring:
        try:
            key = f'pgadmin-lite:connection:{conn_id}'
            keyring.delete_password('pgadmin-lite', key)
        except Exception:
            pass
    return jsonify({'status': 'ok'})


def get_saved_connection(conn_id: str) -> dict | None:
    conns = _load()
    for c in conns:
        if c.get('id') == conn_id:
            # attach password from keyring if available
            pwd = None
            if keyring:
                try:
                    key = f'pgadmin-lite:connection:{conn_id}'
                    pwd = keyring.get_password('pgadmin-lite', key)
                except Exception:
                    pwd = None
            c2 = dict(c)
            if pwd:
                c2['password'] = pwd
            return c2
    return None
