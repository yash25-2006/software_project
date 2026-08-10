"""Server-level administration endpoints: stats, roles, active queries, table sizes."""
from flask import Blueprint, jsonify, request

from db import get_db_config, run_sql, run_sql_db

admin_bp = Blueprint('admin', __name__)


def _require_connection():
    if not get_db_config():
        return jsonify({'status': 'error', 'error': 'Not connected to any database'}), 400
    return None


@admin_bp.route('/api/server_stats')
def api_server_stats():
    err = _require_connection()
    if err:
        return err
    sql = """
    SELECT
        current_database()                                               AS current_db,
        pg_size_pretty(pg_database_size(current_database()))             AS db_size,
        pg_database_size(current_database())                             AS db_size_bytes,
        (SELECT count(*) FROM pg_stat_activity
         WHERE pid != pg_backend_pid())                                  AS total_connections,
        (SELECT count(*) FROM pg_stat_activity
         WHERE state='active' AND pid != pg_backend_pid())               AS active_queries,
        (SELECT count(*) FROM pg_stat_user_tables)                       AS total_tables,
        (SELECT count(*) FROM pg_stat_user_indexes)                      AS total_indexes,
        version()                                                        AS pg_version,
        pg_postmaster_start_time()::text                                 AS uptime_since
    """
    ok, res = run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    return jsonify({'status': 'ok', 'stats': res['rows'][0] if res['rows'] else {}})


@admin_bp.route('/api/roles')
def api_roles():
    err = _require_connection()
    if err:
        return err
    sql = """
    SELECT
        rolname                                                        AS rolname,
        rolname                                                        AS name,
        CASE WHEN rolcanlogin THEN 'Login Role' ELSE 'Group Role' END AS type,
        rolcanlogin                                                    AS rolcanlogin,
        rolcanlogin                                                    AS "canLogin",
        rolsuper                                                       AS rolsuper,
        rolsuper                                                       AS superuser,
        rolinherit                                                     AS rolinherit,
        rolcreaterole                                                  AS rolcreaterole,
        rolcreaterole                                                  AS "createRole",
        rolcreatedb                                                    AS rolcreatedb,
        rolcreatedb                                                    AS "createDb",
        rolreplication                                                 AS rolreplication,
        rolreplication                                                 AS replication,
        rolbypassrls                                                   AS rolbypassrls,
        rolbypassrls                                                   AS "bypassRls",
        rolconnlimit                                                   AS "connLimit",
        COALESCE(rolvaliduntil::text, 'infinity')                      AS "validUntil",
        COALESCE(pg_catalog.shobj_description(oid, 'pg_authid'), '')   AS description
    FROM pg_catalog.pg_roles
    ORDER BY rolname
    """
    ok, res = run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    return jsonify({'status': 'ok', 'roles': res['rows']})



@admin_bp.route('/api/active_queries')
def api_active_queries():
    err = _require_connection()
    if err:
        return err
    sql = """
    SELECT
        pid,
        usename,
        application_name,
        client_addr::text            AS client_addr,
        state,
        query_start::text            AS query_start,
        state_change::text           AS state_change,
        wait_event_type,
        wait_event,
        left(query, 300)             AS query
    FROM pg_stat_activity
    WHERE pid != pg_backend_pid()
    ORDER BY query_start DESC NULLS LAST
    """
    ok, res = run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    return jsonify({'status': 'ok', 'queries': res['rows']})


@admin_bp.route('/api/table_sizes')
def api_table_sizes():
    err = _require_connection()
    if err:
        return err
    dbname = request.args.get('dbname', '').strip()
    sql = """
    SELECT
        schemaname                                                        AS schema,
        relname                                                           AS table,
        pg_size_pretty(pg_total_relation_size(relid))                     AS total_size,
        pg_size_pretty(pg_relation_size(relid))                           AS table_size,
        pg_size_pretty(pg_total_relation_size(relid)
                       - pg_relation_size(relid))                         AS index_size,
        n_live_tup                                                        AS row_estimate,
        last_vacuum::text,
        last_analyze::text
    FROM pg_stat_user_tables
    ORDER BY pg_total_relation_size(relid) DESC
    LIMIT 100
    """
    ok, res = run_sql_db(sql, dbname) if dbname else run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    return jsonify({'status': 'ok', 'tables': res['rows']})


@admin_bp.route('/api/terminate_query', methods=['POST'])
def api_terminate_query():
    """Send pg_terminate_backend to a specific PID."""
    err = _require_connection()
    if err:
        return err
    pid = (request.json or {}).get('pid')
    if not pid:
        return jsonify({'status': 'error', 'error': 'pid required'}), 400
    sql = f'SELECT pg_terminate_backend({int(pid)}) AS terminated'
    ok, res = run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    terminated = res['rows'][0].get('terminated', False) if res['rows'] else False
    return jsonify({'status': 'ok', 'terminated': terminated})
