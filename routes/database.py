from flask import Blueprint, jsonify, request, make_response
import io
import csv

from db import esc, quote_ident, get_db_config, run_sql, run_sql_db


database_bp = Blueprint('database', __name__)


@database_bp.route('/api/tables')
def api_tables():
    sql = """
    SELECT table_schema, table_name FROM information_schema.tables
    WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema')
    ORDER BY table_schema, table_name
    """
    ok, res = run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    tables = [{'schema': row.get('table_schema'), 'table': row.get('table_name')} for row in res['rows']]
    return jsonify({'status': 'ok', 'tables': tables})


@database_bp.route('/api/tree')
def api_tree():
    """Return a hierarchical representation of the connected database."""
    try:
        config = get_db_config()
        if not config:
            return jsonify({'status': 'error', 'error': 'not connected'}), 400

        sql_schemas = """
        SELECT nspname FROM pg_namespace
        WHERE nspname NOT IN ('pg_catalog','information_schema')
        AND nspname NOT LIKE 'pg_toast%'
        ORDER BY nspname
        """
        ok, res = run_sql(sql_schemas)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400

        children = []
        for row in res['rows']:
            schema = row['nspname'] if 'nspname' in row else (row.get('schema') or list(row.values())[0])
            node = {'name': schema, 'type': 'schema', 'children': []}

            sql_tbl = """
            SELECT table_name FROM information_schema.tables
            WHERE table_schema = %s AND table_type='BASE TABLE'
            ORDER BY table_name
            """
            ok_tables, tables_result = run_sql(sql_tbl.replace('%s', "'" + schema.replace("'", "''") + "'"))
            tables = [table['table_name'] for table in tables_result['rows']] if ok_tables else []
            node['children'].append(
                {'name': 'Tables', 'type': 'folder', 'children': [{'name': table, 'type': 'table'} for table in tables]}
            )

            sql_proc = """
            SELECT p.oid, p.proname, p.prokind, pg_get_function_identity_arguments(p.oid) as args
            FROM pg_proc p
            JOIN pg_namespace n ON p.pronamespace = n.oid
            WHERE n.nspname = %s
            ORDER BY p.proname, p.oid
            """
            ok_procs, proc_result = run_sql(sql_proc.replace('%s', "'" + schema.replace("'", "''") + "'"))
            functions = []
            procedures = []
            if ok_procs and isinstance(proc_result, dict):
                for proc in proc_result.get('rows', []):
                    oid = proc.get('oid') or list(proc.values())[0]
                    name = proc.get('proname') or list(proc.values())[1]
                    kind = proc.get('prokind') if 'prokind' in proc else None
                    args = proc.get('args') if 'args' in proc else ''
                    display = f'{name}({args})' if args is not None else name
                    target = {'name': display, 'oid': oid, 'base': name, 'args': args}
                    if kind == 'p':
                        procedures.append(target)
                    else:
                        functions.append(target)
            node['children'].append(
                {
                    'name': 'Functions',
                    'type': 'folder',
                    'children': [
                        {'name': item['name'], 'type': 'function', 'children': [], '_oid': item['oid'], '_base': item['base'], '_args': item['args']}
                        for item in functions
                    ],
                }
            )
            node['children'].append(
                {
                    'name': 'Procedures',
                    'type': 'folder',
                    'children': [
                        {'name': item['name'], 'type': 'procedure', 'children': [], '_oid': item['oid'], '_base': item['base'], '_args': item['args']}
                        for item in procedures
                    ],
                }
            )

            sql_trig = """
            SELECT trigger_name, event_object_table FROM information_schema.triggers
            WHERE trigger_schema = %s
            ORDER BY trigger_name
            """
            ok_triggers, trigger_result = run_sql(sql_trig.replace('%s', "'" + schema.replace("'", "''") + "'"))
            triggers = []
            if ok_triggers:
                for trigger in trigger_result['rows']:
                    triggers.append(trigger.get('trigger_name') or list(trigger.values())[0])
            node['children'].append(
                {'name': 'Triggers', 'type': 'folder', 'children': [{'name': trigger, 'type': 'trigger'} for trigger in triggers]}
            )

            children.append(node)

        tree = {'name': config.get('dbname') or 'database', 'type': 'database', 'children': children}
        return jsonify({'status': 'ok', 'tree': tree})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/server_databases')
def api_server_databases():
    """Return a list of databases on the connected server."""
    try:
        if not get_db_config():
            return jsonify({'status': 'error', 'error': 'not connected'}), 400
        sql = """
        SELECT datname FROM pg_database
        WHERE datistemplate = false
        AND datallowconn = true
        ORDER BY datname
        """
        ok, res = run_sql(sql)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        databases = [row.get('datname') or list(row.values())[0] for row in res['rows']]
        return jsonify({'status': 'ok', 'databases': databases})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/db_tree')
def api_db_tree():
    """Return schemas and objects for a specific database (lazy-loaded per database)."""
    dbname = request.args.get('dbname')
    if not dbname:
        return jsonify({'status': 'error', 'error': 'missing dbname'}), 400
    try:
        sql_schemas = """
        SELECT nspname FROM pg_namespace
        WHERE nspname NOT IN ('pg_catalog','information_schema')
        AND nspname NOT LIKE 'pg_toast%'
        ORDER BY nspname
        """
        ok, res = run_sql_db(sql_schemas, dbname)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400

        schema_nodes = []
        for row in res['rows']:
            schema = row.get('nspname') or list(row.values())[0]
            schema_node = {'name': schema, 'type': 'schema', 'children': []}

            sql_tbl = """
            SELECT table_name FROM information_schema.tables
            WHERE table_schema = %s AND table_type='BASE TABLE'
            ORDER BY table_name
            """
            ok_tables, tables_result = run_sql_db(sql_tbl.replace('%s', "'" + schema.replace("'", "''") + "'"), dbname)
            tables = [table['table_name'] for table in tables_result['rows']] if ok_tables else []
            schema_node['children'].append(
                {'name': 'Tables', 'type': 'folder', 'children': [{'name': table, 'type': 'table', 'children': None} for table in tables]}
            )

            sql_views = """
            SELECT table_name FROM information_schema.views
            WHERE table_schema = %s
            ORDER BY table_name
            """
            ok_views, view_result = run_sql_db(sql_views.replace('%s', "'" + schema.replace("'", "''") + "'"), dbname)
            views = [view['table_name'] for view in view_result['rows']] if ok_views else []
            schema_node['children'].append(
                {'name': 'Views', 'type': 'folder', 'children': [{'name': view, 'type': 'view', 'children': None} for view in views]}
            )

            sql_proc = """
            SELECT p.proname, p.prokind FROM pg_proc p
            JOIN pg_namespace n ON p.pronamespace = n.oid
            WHERE n.nspname = %s
            ORDER BY p.proname
            """
            ok_procs, proc_result = run_sql_db(sql_proc.replace('%s', "'" + schema.replace("'", "''") + "'"), dbname)
            functions = []
            procedures = []
            if ok_procs:
                for proc in proc_result['rows']:
                    name = proc.get('proname') or list(proc.values())[0]
                    kind = proc.get('prokind') if 'prokind' in proc else None
                    if kind == 'p':
                        procedures.append(name)
                    else:
                        functions.append(name)
            schema_node['children'].append(
                {'name': 'Functions', 'type': 'folder', 'children': [{'name': func, 'type': 'function', 'children': []} for func in functions]}
            )
            schema_node['children'].append(
                {'name': 'Procedures', 'type': 'folder', 'children': [{'name': proc, 'type': 'procedure', 'children': []} for proc in procedures]}
            )

            sql_trig = """
            SELECT trigger_name, event_object_table FROM information_schema.triggers
            WHERE trigger_schema = %s
            ORDER BY trigger_name
            """
            ok_triggers, trigger_result = run_sql_db(sql_trig.replace('%s', "'" + schema.replace("'", "''") + "'"), dbname)
            triggers = []
            if ok_triggers:
                for trigger in trigger_result['rows']:
                    triggers.append(trigger.get('trigger_name') or list(trigger.values())[0])
            schema_node['children'].append(
                {'name': 'Triggers', 'type': 'folder', 'children': [{'name': trigger, 'type': 'trigger', 'children': []} for trigger in triggers]}
            )

            schema_nodes.append(schema_node)

        children = [{'name': 'Schemas', 'type': 'folder', 'children': schema_nodes}]

        sql_ext = """
        SELECT extname FROM pg_extension ORDER BY extname
        """
        ok_extensions, extension_result = run_sql_db(sql_ext, dbname)
        extensions = [row.get('extname') or list(row.values())[0] for row in extension_result['rows']] if ok_extensions else []
        children.append(
            {'name': 'Extensions', 'type': 'folder', 'children': [{'name': extension, 'type': 'extension', 'children': []} for extension in extensions]}
        )

        sql_seq = """
        SELECT sequence_schema, sequence_name FROM information_schema.sequences
        ORDER BY sequence_schema, sequence_name
        """
        ok_sequences, sequence_result = run_sql_db(sql_seq, dbname)
        sequence_children = []
        if ok_sequences:
            grouped = {}
            for row in sequence_result['rows']:
                schema = row.get('sequence_schema') or list(row.values())[0]
                name = row.get('sequence_name') if 'sequence_name' in row else list(row.values())[1]
                grouped.setdefault(schema, []).append(name)
            for schema, names in grouped.items():
                sequence_children.append(
                    {'name': schema, 'type': 'folder', 'children': [{'name': name, 'type': 'sequence'} for name in names]}
                )
        children.append({'name': 'Sequences', 'type': 'folder', 'children': sequence_children})

        tree = {'name': dbname, 'type': 'database', 'children': children}
        return jsonify({'status': 'ok', 'tree': tree})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/table_children')
def api_table_children():
    dbname = request.args.get('dbname')
    schema = request.args.get('schema')
    table = request.args.get('table')
    if not (dbname and schema and table):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/table)'}), 400
    try:
        sql_cols = """
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_schema = %s AND table_name = %s
        ORDER BY ordinal_position
        """
        ok_columns, columns_result = run_sql_db(sql_cols.replace('%s', "'" + esc(schema) + "'", 1).replace('%s', "'" + esc(table) + "'", 1), dbname)
        columns = []
        if ok_columns:
            for row in columns_result['rows']:
                columns.append(
                    {
                        'name': row.get('column_name') or list(row.values())[0],
                        'type': row.get('data_type'),
                        'nullable': row.get('is_nullable'),
                        'default': row.get('column_default'),
                    }       
                )

        sql_idx = """
        SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname = %s AND tablename = %s
        ORDER BY indexname
        """
        ok_indexes, index_result = run_sql_db(sql_idx.replace('%s', "'" + esc(schema) + "'", 1).replace('%s', "'" + esc(table) + "'", 1), dbname)
        indexes = [
            {'name': row.get('indexname') or list(row.values())[0], 'def': row.get('indexdef') or list(row.values())[1]}
            for row in index_result['rows']
        ] if ok_indexes else []

        sql_cons = """
        SELECT c.conname, pg_get_constraintdef(c.oid) as def
        FROM pg_constraint c
        JOIN pg_class t ON c.conrelid = t.oid
        JOIN pg_namespace n ON t.relnamespace = n.oid
        WHERE n.nspname = %s AND t.relname = %s
        ORDER BY c.conname
        """
        ok_constraints, constraint_result = run_sql_db(sql_cons.replace('%s', "'" + esc(schema) + "'", 1).replace('%s', "'" + esc(table) + "'", 1), dbname)
        constraints = [
            {'name': row.get('conname') or list(row.values())[0], 'def': row.get('def') or list(row.values())[1]}
            for row in constraint_result['rows']
        ] if ok_constraints else []

        sql_rows = f'SELECT * FROM {quote_ident(schema)}.{quote_ident(table)} LIMIT 20'
        ok_rows, rows = run_sql_db(sql_rows, dbname)
        sample = rows if ok_rows else {'error': rows}

        return jsonify(
            {
                'status': 'ok',
                'columns': columns,
                'indexes': indexes,
                'constraints': constraints,
                'sample': sample,
            }
        )
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/table_rows')
def api_table_rows():
    dbname = request.args.get('dbname')
    schema = request.args.get('schema')
    table = request.args.get('table')
    limit = int(request.args.get('limit') or 100)
    if not (dbname and schema and table):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/table)'}), 400
    try:
        sql_rows = f'SELECT * FROM {quote_ident(schema)}.{quote_ident(table)} LIMIT {limit}'
        ok, rows = run_sql_db(sql_rows, dbname)
        if not ok:
            return jsonify({'status': 'error', 'error': rows}), 400
        return jsonify({'status': 'ok', 'rows': rows})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/trigger_def')
def api_trigger_def():
    """Return the trigger definition (CREATE TRIGGER + function body)."""
    dbname = request.args.get('dbname')
    schema = request.args.get('schema')
    name = request.args.get('name')
    if not (dbname and schema and name):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/name)'}), 400
    try:
        sql = """
        SELECT
            t.trigger_name,
            t.event_manipulation,
            t.event_object_table,
            t.action_timing,
            t.action_orientation,
            t.action_statement
        FROM information_schema.triggers t
        WHERE t.trigger_schema = %(schema)s AND t.trigger_name = %(name)s
        ORDER BY t.event_manipulation
        """
        ok, res = run_sql_db(
            sql % {'schema': "'" + esc(schema) + "'",
                   'name':   "'" + esc(name) + "'"},
            dbname
        )
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        rows = res.get('rows', [])
        if not rows:
            return jsonify({'status': 'error', 'error': 'Trigger not found'}), 404

        # Build a representative CREATE TRIGGER statement from information_schema rows
        r = rows[0]
        events = ' OR '.join(row.get('event_manipulation', '') for row in rows)
        tbl   = r.get('event_object_table', '')
        timing = r.get('action_timing', 'AFTER')
        orient = r.get('action_orientation', 'ROW')
        stmt   = r.get('action_statement', '')
        ddl = (
            f"CREATE TRIGGER {name}\n"
            f"  {timing} {events}\n"
            f"  ON {schema}.{tbl}\n"
            f"  FOR EACH {orient}\n"
            f"  {stmt};"
        )
        return jsonify({'status': 'ok', 'def': ddl})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/table_rows_csv')
def api_table_rows_csv():
    dbname = request.args.get('dbname')
    schema = request.args.get('schema')
    table = request.args.get('table')
    limit = int(request.args.get('limit') or 100)
    if not (dbname and schema and table):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/table)'}), 400
    try:
        sql = f'SELECT * FROM {quote_ident(schema)}.{quote_ident(table)} LIMIT {limit}'
        ok, rows = run_sql_db(sql, dbname)
        if not ok:
            return jsonify({'status': 'error', 'error': rows}), 400
        cols = rows.get('columns') or []
        data = rows.get('rows') or []
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(cols)
        for r in data:
            writer.writerow([r.get(c) for c in cols])
        output = buf.getvalue()
        resp = make_response(output)
        resp.headers['Content-Type'] = 'text/csv; charset=utf-8'
        resp.headers['Content-Disposition'] = f'attachment; filename="{table}.csv"'
        return resp
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/table_def')
def api_table_def():
    dbname = request.args.get('dbname')
    schema = request.args.get('schema')
    table = request.args.get('table')
    if not (dbname and schema and table):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/table)'}), 400
    try:
        sql_cols = """
        SELECT column_name, data_type, is_nullable, column_default, ordinal_position
        FROM information_schema.columns
        WHERE table_schema = %s AND table_name = %s
        ORDER BY ordinal_position
        """
        ok_columns, columns_result = run_sql_db(sql_cols.replace('%s', "'" + esc(schema) + "'", 1).replace('%s', "'" + esc(table) + "'", 1), dbname)
        if not ok_columns:
            return jsonify({'status': 'error', 'error': columns_result}), 400

        parts = []
        for row in columns_result['rows']:
            column = row.get('column_name')
            data_type = row.get('data_type')
            nullable = row.get('is_nullable')
            default = row.get('column_default')
            segment = f'{quote_ident(column)} {data_type}'
            if default:
                segment += f' DEFAULT {default}'
            if nullable == 'NO':
                segment += ' NOT NULL'
            parts.append(segment)

        create_stmt = f'CREATE TABLE {quote_ident(schema)}.{quote_ident(table)} (\n  ' + ',\n  '.join(parts) + '\n);\n'

        sql_cons = """
        SELECT c.conname, pg_get_constraintdef(c.oid) as def
        FROM pg_constraint c
        JOIN pg_class t ON c.conrelid = t.oid
        JOIN pg_namespace n ON t.relnamespace = n.oid
        WHERE n.nspname = %s AND t.relname = %s
        ORDER BY c.conname
        """
        ok_constraints, constraint_result = run_sql_db(sql_cons.replace('%s', "'" + esc(schema) + "'", 1).replace('%s', "'" + esc(table) + "'", 1), dbname)
        constraints_text = ''
        if ok_constraints and constraint_result['rows']:
            for row in constraint_result['rows']:
                constraints_text += '-- constraint: ' + (row.get('conname') or '') + '\n'
                constraints_text += (row.get('def') or '') + '\n\n'

        sql_idx = """
        SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname = %s AND tablename = %s
        ORDER BY indexname
        """
        ok_indexes, index_result = run_sql_db(sql_idx.replace('%s', "'" + esc(schema) + "'", 1).replace('%s', "'" + esc(table) + "'", 1), dbname)
        index_text = ''
        if ok_indexes and index_result['rows']:
            for row in index_result['rows']:
                index_text += (row.get('indexdef') or '') + '\n'

        ddl = create_stmt + '\n' + constraints_text + index_text
        return jsonify({'status': 'ok', 'ddl': ddl})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/function_def')
def api_function_def():
    dbname = request.args.get('dbname')
    schema = request.args.get('schema')
    function_name = request.args.get('function')
    oid = request.args.get('oid')
    if not (dbname and schema and (function_name or oid)):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/function|oid)'}), 400
    try:
        if oid:
            sql = """
            SELECT pg_get_functiondef(p.oid) as def
            FROM pg_proc p
            JOIN pg_namespace n ON p.pronamespace = n.oid
            WHERE p.oid = %s AND n.nspname = %s
            """
            ok, res = run_sql_db(sql.replace('%s', str(int(oid)), 1).replace('%s', "'" + esc(schema) + "'", 1), dbname)
        else:
            sql = """
            SELECT pg_get_functiondef(p.oid) as def
            FROM pg_proc p
            JOIN pg_namespace n ON p.pronamespace = n.oid
            WHERE p.proname = %s AND n.nspname = %s
            ORDER BY p.oid
            """
            ok, res = run_sql_db(sql.replace('%s', "'" + esc(function_name) + "'", 1).replace('%s', "'" + esc(schema) + "'", 1), dbname)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        if res['rows']:
            definitions = [row.get('def') for row in res['rows']]
            return jsonify({'status': 'ok', 'definition': '\n\n'.join(definitions)})
        return jsonify({'status': 'ok', 'definition': ''})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


@database_bp.route('/api/procedure_def')
def api_procedure_def():
    dbname = request.args.get('dbname')
    schema = request.args.get('schema')
    name = request.args.get('name')
    if not (dbname and schema and name):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/name)'}), 400
    try:
        sql = """
        SELECT p.oid, pg_get_functiondef(p.oid) as def
        FROM pg_proc p
        JOIN pg_namespace n ON p.pronamespace = n.oid
        WHERE p.proname = %s AND n.nspname = %s AND p.prokind = 'p'
        ORDER BY p.oid
        """
        ok, res = run_sql_db(sql.replace('%s', "'" + esc(name) + "'", 1).replace('%s', "'" + esc(schema) + "'", 1), dbname)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        definitions = [row.get('def') for row in res['rows']]
        return jsonify({'status': 'ok', 'definitions': definitions})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500

# ─── Create Database ───────────────────────────────────────────
@database_bp.route('/api/create_database', methods=['POST'])
def api_create_database():
    data   = request.json or {}
    dbname = data.get('dbname', '').strip()
    owner  = data.get('owner',  '').strip()
    if not dbname:
        return jsonify({'status': 'error', 'error': 'dbname is required'}), 400
    import pg8000
    from db import get_db_config, _build_conn_args
    cfg = get_db_config()
    if not cfg:
        return jsonify({'status': 'error', 'error': 'not connected to a server'}), 400
    try:
        conn = pg8000.connect(**_build_conn_args(cfg))
        conn.autocommit = True
        cur = conn.cursor()
        safe = dbname.replace('"', '""')
        if owner:
            safe_o = owner.replace('"', '""')
            cur.execute(f'CREATE DATABASE "{safe}" OWNER "{safe_o}"')
        else:
            cur.execute(f'CREATE DATABASE "{safe}"')
        cur.close()
        conn.close()
        return jsonify({'status': 'ok'})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 400


# ─── Drop Database ─────────────────────────────────────────────
@database_bp.route('/api/drop_database', methods=['POST'])
def api_drop_database():
    data   = request.json or {}
    dbname = data.get('dbname', '').strip()
    if not dbname:
        return jsonify({'status': 'error', 'error': 'dbname is required'}), 400
    import pg8000
    from db import get_db_config, _build_conn_args
    cfg = get_db_config()
    if not cfg:
        return jsonify({'status': 'error', 'error': 'not connected to a server'}), 400
    try:
        conn = pg8000.connect(**_build_conn_args(cfg))
        conn.autocommit = True
        cur = conn.cursor()
        safe = dbname.replace('"', '""')
        cur.execute(f'DROP DATABASE "{safe}"')
        cur.close()
        conn.close()
        return jsonify({'status': 'ok'})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 400


# ─── Login/Group Roles ─────────────────────────────────────────
@database_bp.route('/api/roles')
def api_roles():
    from db import get_db_config, run_sql
    cfg = get_db_config()
    if not cfg:
        return jsonify({'status': 'error', 'error': 'not connected'}), 400
    sql = "SELECT rolname AS name, rolcanlogin AS \"canLogin\" FROM pg_roles ORDER BY rolname"
    ok, res = run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    return jsonify({'status': 'ok', 'roles': res.get('rows', [])})


# ─── Tablespaces ───────────────────────────────────────────────
@database_bp.route('/api/tablespaces')
def api_tablespaces():
    from db import get_db_config, run_sql
    cfg = get_db_config()
    if not cfg:
        return jsonify({'status': 'error', 'error': 'not connected'}), 400
    sql = "SELECT spcname AS name FROM pg_tablespace ORDER BY spcname"
    ok, res = run_sql(sql)
    if not ok:
        return jsonify({'status': 'error', 'error': res}), 400
    return jsonify({'status': 'ok', 'tablespaces': res.get('rows', [])})
