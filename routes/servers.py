"""
Saved servers profiles – REST endpoints.

GET    /api/servers          list all saved servers
POST   /api/servers          create / update a server profile
DELETE /api/servers/<id>     remove a server profile
"""

import json
import os
import uuid

from flask import Blueprint, jsonify, request

servers_bp = Blueprint('servers', __name__)

_SERVERS_FILE = os.path.join(os.path.dirname(__file__), '..', 'servers.json')


def _load() -> list:
    try:
        with open(_SERVERS_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def _save(servers: list) -> None:
    with open(_SERVERS_FILE, 'w', encoding='utf-8') as f:
        json.dump(servers, f, indent=2)


@servers_bp.route('/api/servers')
def api_servers_list():
    """Return all saved server profiles."""
    try:
        servers = _load()
        sanitized = []
        for s in servers:
            copy = dict(s)
            copy.pop('password', None)
            sanitized.append(copy)
        return jsonify({'status': 'ok', 'servers': sanitized})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@servers_bp.route('/api/servers', methods=['POST'])
def api_servers_save():
    """Create or update a saved server profile."""
    data = request.json or {}
    if not data.get('host'):
        return jsonify({'status': 'error', 'error': 'host is required'}), 400

    servers = _load()
    sid = data.get('id')
    password = data.pop('password', None)
    if sid:
        for i, s in enumerate(servers):
            if s.get('id') == sid:
                servers[i] = data
                break
        else:
            servers.append(data)
    else:
        data['id'] = str(uuid.uuid4())
        servers.append(data)

    _save(servers)
    return jsonify({'status': 'ok', 'id': data['id']})


@servers_bp.route('/api/servers/<server_id>', methods=['DELETE'])
def api_servers_delete(server_id):
    """Delete a saved server profile by id."""
    servers = _load()
    new_servers = [s for s in servers if s.get('id') != server_id]
    if len(new_servers) == len(servers):
        return jsonify({'status': 'error', 'error': 'not found'}), 404
    _save(new_servers)
    return jsonify({'status': 'ok'})
