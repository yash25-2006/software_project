from flask import Blueprint, jsonify, request, make_response
import io
import csv
import json

from db import esc, quote_ident, run_sql, run_sql_db


sql_bp = Blueprint('sql', __name__)


@sql_bp.route('/api/drop_procedure', methods=['POST'])
def api_drop_procedure():
    data = request.json or {}
    dbname = data.get('dbname')
    schema = data.get('schema')
    name = data.get('name')
    if not (dbname and schema and name):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/name)'}), 400
    try:
        sql_find = """
        SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args
        FROM pg_proc p
        JOIN pg_namespace n ON p.pronamespace = n.oid
        WHERE n.nspname = %s AND p.proname = %s AND p.prokind = 'p'
        """
        ok, res = run_sql_db(sql_find.replace('%s', "'" + esc(schema) + "'", 1).replace('%s', "'" + esc(name) + "'", 1), dbname)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        outputs = []
        for row in res['rows']:
            args = row.get('args') or ''
            drop_sql = f'DROP PROCEDURE IF EXISTS "{schema}"."{name}"({args}) CASCADE;'
            ok_drop, out = run_sql_db(drop_sql, dbname)
            outputs.append({'sql': drop_sql, 'ok': ok_drop, 'out': out})
        return jsonify({'status': 'ok', 'results': outputs})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@sql_bp.route('/api/create_procedure', methods=['POST'])
def api_create_procedure():
    data = request.json or {}
    dbname = data.get('dbname')
    sql = data.get('sql')
    if not (dbname and sql):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/sql)'}), 400
    ok, out = run_sql_db(sql, dbname)
    if not ok:
        return jsonify({'status': 'error', 'error': out}), 400
    return jsonify({'status': 'ok', 'result': out})


@sql_bp.route('/api/execute', methods=['POST'])
def api_execute():
    data = request.json or {}
    sql = data.get('sql')
    if not sql:
        return jsonify({'status': 'error', 'error': 'no sql provided'}), 400
    ok, res = run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    return jsonify({'status': 'ok', 'result': res})


@sql_bp.route('/api/create_table', methods=['POST'])
def api_create_table():
    return api_execute()


@sql_bp.route('/api/create_function', methods=['POST'])
def api_create_function():
    return api_execute()


@sql_bp.route('/api/create_trigger', methods=['POST'])
def api_create_trigger():
    return api_execute()


@sql_bp.route('/api/drop_table', methods=['POST'])
def api_drop_table():
    data = request.json or {}
    dbname = data.get('dbname')
    schema = data.get('schema')
    name = data.get('name')
    cascade = bool(data.get('cascade'))
    if not (dbname and schema and name):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/name)'}), 400
    try:
        sql = f'DROP TABLE IF EXISTS {quote_ident(schema)}.{quote_ident(name)} ' + ('CASCADE;' if cascade else 'RESTRICT;')
        ok, out = run_sql_db(sql, dbname)
        if not ok:
            return jsonify({'status': 'error', 'error': out}), 400
        return jsonify({'status': 'ok', 'result': out})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@sql_bp.route('/api/query_csv', methods=['POST'])
def api_query_csv():
    data = request.json or {}
    sql = data.get('sql')
    dbname = data.get('dbname')
    if not sql:
        return jsonify({'status': 'error', 'error': 'missing sql'}), 400
    try:
        if dbname:
            ok, rows = run_sql_db(sql, dbname)
        else:
            ok, rows = run_sql(sql)
        if not ok:
            return jsonify({'status': 'error', 'error': rows}), 400
        cols = rows.get('columns') or []
        data_rows = rows.get('rows') or []
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(cols)
        for r in data_rows:
            writer.writerow([r.get(c) for c in cols])
        output = buf.getvalue()
        resp = make_response(output)
        resp.headers['Content-Type'] = 'text/csv; charset=utf-8'
        resp.headers['Content-Disposition'] = 'attachment; filename="query.csv"'
        return resp
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@sql_bp.route('/api/explain', methods=['POST'])
def api_explain():
    """Return EXPLAIN or EXPLAIN ANALYZE plan in JSON format."""
    data = request.json or {}
    sql = (data.get('sql') or '').strip()
    analyze = bool(data.get('analyze', False))
    dbname = (data.get('dbname') or '').strip()
    if not sql:
        return jsonify({'status': 'error', 'error': 'sql required'}), 400
    options = 'ANALYZE, BUFFERS, FORMAT JSON' if analyze else 'FORMAT JSON'
    explain_sql = f'EXPLAIN ({options}) {sql}'
    try:
        ok, res = run_sql_db(explain_sql, dbname) if dbname else run_sql(explain_sql)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        # The first column of the first row contains the JSON plan
        plan_raw = res['rows'][0] if res['rows'] else {}
        first_val = list(plan_raw.values())[0] if plan_raw else None
        # pg8000 may return the JSON as a string or as a Python object
        if isinstance(first_val, str):
            plan = json.loads(first_val)
        else:
            plan = first_val
        return jsonify({'status': 'ok', 'plan': plan, 'analyze': analyze})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@sql_bp.route('/api/export_json', methods=['POST'])
def api_export_json():
    """Export query results as a JSON file download."""
    data = request.json or {}
    sql = (data.get('sql') or '').strip()
    dbname = (data.get('dbname') or '').strip()
    if not sql:
        return jsonify({'status': 'error', 'error': 'sql required'}), 400
    try:
        ok, res = run_sql_db(sql, dbname) if dbname else run_sql(sql)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        output = json.dumps(res.get('rows', []), indent=2, default=str)
        resp = make_response(output)
        resp.headers['Content-Type'] = 'application/json; charset=utf-8'
        resp.headers['Content-Disposition'] = 'attachment; filename="query_result.json"'
        return resp
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@sql_bp.route('/api/export_sql_inserts', methods=['POST'])
def api_export_sql_inserts():
    """Export query results as SQL INSERT statements."""
    data = request.json or {}
    sql = (data.get('sql') or '').strip()
    dbname = (data.get('dbname') or '').strip()
    table_name = (data.get('table_name') or 'exported_table').strip()
    if not sql:
        return jsonify({'status': 'error', 'error': 'sql required'}), 400
    try:
        ok, res = run_sql_db(sql, dbname) if dbname else run_sql(sql)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        cols = res.get('columns', [])
        rows = res.get('rows', [])
        lines = [
            '-- Generated by pgAdmin Lite',
            f'-- Table: {table_name}  Rows: {len(rows)}',
            '',
        ]
        col_list = ', '.join(f'"{c}"' for c in cols)
        for row in rows:
            vals = []
            for col in cols:
                v = row.get(col)
                if v is None:
                    vals.append('NULL')
                elif isinstance(v, bool):
                    vals.append('TRUE' if v else 'FALSE')
                elif isinstance(v, (int, float)):
                    vals.append(str(v))
                else:
                    vals.append("'" + str(v).replace("'", "''") + "'")
            val_list = ', '.join(vals)
            lines.append(f'INSERT INTO {table_name} ({col_list}) VALUES ({val_list});')
        output = '\n'.join(lines)
        resp = make_response(output)
        resp.headers['Content-Type'] = 'text/plain; charset=utf-8'
        resp.headers['Content-Disposition'] = 'attachment; filename="export_inserts.sql"'
        return resp
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@sql_bp.route('/api/format_sql', methods=['POST'])
def api_format_sql():
    """Basic SQL keyword uppercasing formatter (server-side fallback)."""
    data = request.json or {}
    sql = (data.get('sql') or '').strip()
    if not sql:
        return jsonify({'status': 'error', 'error': 'sql required'}), 400
    # Minimal formatter – uppercase reserved words
    keywords = [
        'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'EXISTS',
        'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE',
        'TABLE', 'INDEX', 'VIEW', 'FUNCTION', 'PROCEDURE', 'TRIGGER',
        'DROP', 'ALTER', 'ADD', 'COLUMN', 'PRIMARY', 'KEY', 'FOREIGN',
        'REFERENCES', 'UNIQUE', 'DEFAULT', 'NULL', 'NOT NULL', 'AS',
        'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL', 'CROSS',
        'ON', 'GROUP', 'BY', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET',
        'UNION', 'ALL', 'DISTINCT', 'CASE', 'WHEN', 'THEN', 'ELSE',
        'END', 'CAST', 'COALESCE', 'NULLIF', 'RETURNS', 'LANGUAGE',
        'DECLARE', 'BEGIN', 'COMMIT', 'ROLLBACK', 'TRANSACTION',
        'CONSTRAINT', 'WITH', 'RECURSIVE', 'RETURNING', 'USING',
    ]
    import re
    result = sql
    for kw in keywords:
        result = re.sub(
            r'(?<!\w)' + re.escape(kw) + r'(?!\w)',
            kw,
            result,
            flags=re.IGNORECASE,
        )
    return jsonify({'status': 'ok', 'sql': result})