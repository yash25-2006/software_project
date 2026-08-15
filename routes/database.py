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
    """Return complete pgAdmin-style hierarchy of catalogs, schemas, and database objects."""
    dbname = request.args.get('dbname')
    if not dbname:
        return jsonify({'status': 'error', 'error': 'missing dbname'}), 400
    try:
        children = []

        # 1. Catalogs (ANSI & PostgreSQL)
        catalogs_node = {
            'name': 'Catalogs',
            'type': 'folder',
            'children': [
                {'name': 'ANSI', 'type': 'folder', 'children': [{'name': 'information_schema', 'type': 'schema', 'children': []}]},
                {'name': 'PostgreSQL', 'type': 'folder', 'children': [{'name': 'pg_catalog', 'type': 'schema', 'children': []}]},
            ]
        }
        children.append(catalogs_node)

        # 2. Schemas
        sql_schemas = """
        SELECT nspname FROM pg_namespace
        WHERE nspname NOT IN ('pg_catalog','information_schema')
        AND nspname NOT LIKE 'pg_toast%'
        ORDER BY nspname
        """
        ok, res = run_sql_db(sql_schemas, dbname)
        schema_nodes = []
        target_schemas = [row.get('nspname') or list(row.values())[0] for row in res['rows']] if (ok and res.get('rows')) else ['public']

        for schema in target_schemas:
            escaped_schema = "'" + esc(schema) + "'"
            schema_node = {'name': schema, 'type': 'schema', 'children': []}

            # 1. Aggregates
            sql_agg = f"SELECT a.aggfnoid::regprocedure::text AS aggname FROM pg_aggregate a JOIN pg_proc p ON a.aggfnoid = p.oid JOIN pg_namespace n ON p.pronamespace = n.oid WHERE n.nspname = {escaped_schema} ORDER BY aggname"
            ok_agg, res_agg = run_sql_db(sql_agg, dbname)
            aggs = [r['aggname'] for r in res_agg['rows']] if ok_agg and res_agg.get('rows') else []
            schema_node['children'].append({'name': 'Aggregates', 'type': 'folder', 'children': [{'name': a, 'type': 'function'} for a in aggs]})

            # 2. Collations
            sql_coll = f"SELECT c.collname FROM pg_collation c JOIN pg_namespace n ON c.collnamespace = n.oid WHERE n.nspname = {escaped_schema} ORDER BY c.collname"
            ok_coll, res_coll = run_sql_db(sql_coll, dbname)
            colls = [r['collname'] for r in res_coll['rows']] if ok_coll and res_coll.get('rows') else []
            schema_node['children'].append({'name': 'Collations', 'type': 'folder', 'children': [{'name': c, 'type': 'type'} for c in colls]})

            # 3. Domains
            sql_dom = f"SELECT domain_name FROM information_schema.domains WHERE domain_schema = {escaped_schema} ORDER BY domain_name"
            ok_dm, res_dm = run_sql_db(sql_dom, dbname)
            doms = [r['domain_name'] for r in res_dm['rows']] if ok_dm and res_dm.get('rows') else []
            schema_node['children'].append({'name': 'Domains', 'type': 'folder', 'children': [{'name': dm, 'type': 'domain'} for dm in doms]})

            # 4. FTS Configurations
            sql_ftsc = f"SELECT cfgname FROM pg_ts_config c JOIN pg_namespace n ON c.cfgnamespace = n.oid WHERE n.nspname = {escaped_schema} ORDER BY cfgname"
            ok_ftsc, res_ftsc = run_sql_db(sql_ftsc, dbname)
            ftscs = [r['cfgname'] for r in res_ftsc['rows']] if ok_ftsc and res_ftsc.get('rows') else []
            schema_node['children'].append({'name': 'FTS Configurations', 'type': 'folder', 'children': [{'name': fc, 'type': 'type'} for fc in ftscs]})

            # 5. FTS Dictionaries
            sql_ftsd = f"SELECT dictname FROM pg_ts_dict d JOIN pg_namespace n ON d.dictnamespace = n.oid WHERE n.nspname = {escaped_schema} ORDER BY dictname"
            ok_ftsd, res_ftsd = run_sql_db(sql_ftsd, dbname)
            ftsds = [r['dictname'] for r in res_ftsd['rows']] if ok_ftsd and res_ftsd.get('rows') else []
            schema_node['children'].append({'name': 'FTS Dictionaries', 'type': 'folder', 'children': [{'name': fd, 'type': 'type'} for fd in ftsds]})

            # 6. FTS Parsers
            sql_ftsp = f"SELECT prsname FROM pg_ts_parser p JOIN pg_namespace n ON p.prsnamespace = n.oid WHERE n.nspname = {escaped_schema} ORDER BY prsname"
            ok_ftsp, res_ftsp = run_sql_db(sql_ftsp, dbname)
            ftsps = [r['prsname'] for r in res_ftsp['rows']] if ok_ftsp and res_ftsp.get('rows') else []
            schema_node['children'].append({'name': 'FTS Parsers', 'type': 'folder', 'children': [{'name': fp, 'type': 'type'} for fp in ftsps]})

            # 7. FTS Templates
            sql_ftst = f"SELECT tmplname FROM pg_ts_template t JOIN pg_namespace n ON t.tmplnamespace = n.oid WHERE n.nspname = {escaped_schema} ORDER BY tmplname"
            ok_ftst, res_ftst = run_sql_db(sql_ftst, dbname)
            ftsts = [r['tmplname'] for r in res_ftst['rows']] if ok_ftst and res_ftst.get('rows') else []
            schema_node['children'].append({'name': 'FTS Templates', 'type': 'folder', 'children': [{'name': ft, 'type': 'type'} for ft in ftsts]})

            # 8. Foreign Tables
            sql_ft = f"SELECT table_name FROM information_schema.tables WHERE table_schema = {escaped_schema} AND table_type='FOREIGN' ORDER BY table_name"
            ok_ft, res_ft = run_sql_db(sql_ft, dbname)
            ftables = [r['table_name'] for r in res_ft['rows']] if ok_ft and res_ft.get('rows') else []
            schema_node['children'].append({'name': 'Foreign Tables', 'type': 'folder', 'children': [{'name': ft, 'type': 'table'} for ft in ftables]})

            # 9. Functions (excluding aggregates, procedures, and trigger functions)
            sql_func = f"""
            SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args
            FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid
            WHERE n.nspname = {escaped_schema} AND p.prokind NOT IN ('a','p')
            AND pg_get_function_result(p.oid) != 'trigger'
            ORDER BY p.proname, p.oid
            """
            ok_func, res_func = run_sql_db(sql_func, dbname)
            fns = []
            if ok_func and res_func.get('rows'):
                for pr in res_func['rows']:
                    nm = pr.get('proname') or list(pr.values())[0]
                    oid = pr.get('oid')
                    args = pr.get('args') or ''
                    disp = f"{nm}({args})"
                    fns.append({'name': disp, 'type': 'function', '_oid': oid, '_base': nm, '_args': args, '_schema': schema})
            schema_node['children'].append({'name': 'Functions', 'type': 'folder', 'children': fns})

            # 10. Materialized Views
            sql_mv = f"SELECT matviewname FROM pg_matviews WHERE schemaname = {escaped_schema} ORDER BY matviewname"
            ok_mv, res_mv = run_sql_db(sql_mv, dbname)
            mviews = [r['matviewname'] for r in res_mv['rows']] if ok_mv and res_mv.get('rows') else []
            schema_node['children'].append({'name': 'Materialized Views', 'type': 'folder', 'children': [{'name': mv, 'type': 'view', 'children': None} for mv in mviews]})

            # 11. Operators
            sql_opr = f"SELECT o.oprname || '(' || pg_catalog.format_type(o.oprleft, NULL) || ',' || pg_catalog.format_type(o.oprright, NULL) || ')' AS oprdisp FROM pg_operator o JOIN pg_namespace n ON o.oprnamespace = n.oid WHERE n.nspname = {escaped_schema} ORDER BY oprdisp"
            ok_opr, res_opr = run_sql_db(sql_opr, dbname)
            oprs = [r['oprdisp'] for r in res_opr['rows']] if ok_opr and res_opr.get('rows') else []
            schema_node['children'].append({'name': 'Operators', 'type': 'folder', 'children': [{'name': op, 'type': 'function'} for op in oprs]})

            # 12. Procedures
            sql_proc = f"SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid WHERE n.nspname = {escaped_schema} AND p.prokind = 'p' ORDER BY p.proname, p.oid"
            ok_p, res_p = run_sql_db(sql_proc, dbname)
            procs = []
            if ok_p and res_p.get('rows'):
                for pr in res_p['rows']:
                    nm = pr.get('proname') or list(pr.values())[0]
                    oid = pr.get('oid')
                    args = pr.get('args') or ''
                    disp = f"{nm}({args})"
                    procs.append({'name': disp, 'type': 'procedure', '_oid': oid, '_base': nm, '_args': args, '_schema': schema})
            schema_node['children'].append({'name': 'Procedures', 'type': 'folder', 'children': procs})

            # 13. Sequences
            sql_seq = f"SELECT sequence_name FROM information_schema.sequences WHERE sequence_schema = {escaped_schema} ORDER BY sequence_name"
            ok_seq, res_seq = run_sql_db(sql_seq, dbname)
            seqs = [r['sequence_name'] for r in res_seq['rows']] if ok_seq and res_seq.get('rows') else []
            schema_node['children'].append({'name': 'Sequences', 'type': 'folder', 'children': [{'name': s, 'type': 'sequence'} for s in seqs]})

            # 14. Tables
            sql_tbl = f"SELECT table_name FROM information_schema.tables WHERE table_schema = {escaped_schema} AND table_type='BASE TABLE' ORDER BY table_name"
            ok_t, res_t = run_sql_db(sql_tbl, dbname)
            tables = [r['table_name'] for r in res_t['rows']] if ok_t and res_t.get('rows') else []
            schema_node['children'].append({'name': 'Tables', 'type': 'folder', 'children': [{'name': t, 'type': 'table', 'children': None} for t in tables]})

            # 15. Trigger Functions
            sql_trigfn = f"SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid WHERE n.nspname = {escaped_schema} AND pg_get_function_result(p.oid) = 'trigger' ORDER BY p.proname, p.oid"
            ok_tf, res_tf = run_sql_db(sql_trigfn, dbname)
            trigfns = []
            if ok_tf and res_tf.get('rows'):
                for pr in res_tf['rows']:
                    nm = pr.get('proname') or list(pr.values())[0]
                    oid = pr.get('oid')
                    args = pr.get('args') or ''
                    disp = f"{nm}({args})"
                    trigfns.append({'name': disp, 'type': 'function', '_oid': oid, '_base': nm, '_args': args, '_schema': schema})
            schema_node['children'].append({'name': 'Trigger Functions', 'type': 'folder', 'children': trigfns})

            # 16. Types
            sql_type = f"SELECT typname FROM pg_type t JOIN pg_namespace n ON t.typnamespace = n.oid WHERE n.nspname = {escaped_schema} AND typtype IN ('e','c','r') ORDER BY typname"
            ok_tp, res_tp = run_sql_db(sql_type, dbname)
            types = [r['typname'] for r in res_tp['rows']] if ok_tp and res_tp.get('rows') else []
            schema_node['children'].append({'name': 'Types', 'type': 'folder', 'children': [{'name': tp, 'type': 'type'} for tp in types]})

            # 17. Views
            sql_v = f"SELECT table_name FROM information_schema.views WHERE table_schema = {escaped_schema} ORDER BY table_name"
            ok_v, res_v = run_sql_db(sql_v, dbname)
            views = [r['table_name'] for r in res_v['rows']] if ok_v and res_v.get('rows') else []
            schema_node['children'].append({'name': 'Views', 'type': 'folder', 'children': [{'name': v, 'type': 'view', 'children': None} for v in views]})

            schema_nodes.append(schema_node)

        children.append({'name': 'Schemas', 'type': 'folder', 'children': schema_nodes})

        # 3. Extensions
        sql_ext = """
        SELECT e.oid, e.extname, e.extversion, n.nspname AS schema_name, e.extrelocatable, obj_description(e.oid, 'pg_extension') AS description
        FROM pg_extension e
        LEFT JOIN pg_namespace n ON n.oid = e.extnamespace
        ORDER BY e.extname
        """
        ok_e, res_e = run_sql_db(sql_ext, dbname)
        exts = []
        if ok_e and res_e.get('rows'):
            for r in res_e['rows']:
                exts.append({'name': r.get('extname'), 'type': 'extension', '_oid': r.get('oid'), '_version': r.get('extversion'), '_schema': r.get('schema_name')})
        children.append({'name': 'Extensions', 'type': 'folder', 'children': exts})

        # 4. Foreign Data Wrappers
        sql_fdw = """
        SELECT fdw.oid, fdw.fdwname, fdw.fdwhandler::regproc::text AS handler, fdw.fdwvalidator::regproc::text AS validator, fdw.fdwoptions, pg_get_userbyid(fdw.fdwowner) AS owner, obj_description(fdw.oid, 'pg_foreign_data_wrapper') AS description
        FROM pg_foreign_data_wrapper fdw
        ORDER BY fdw.fdwname
        """
        ok_fdw, res_fdw = run_sql_db(sql_fdw, dbname)
        fdws = []
        if ok_fdw and res_fdw.get('rows'):
            for r in res_fdw['rows']:
                fdws.append({'name': r.get('fdwname'), 'type': 'fdw', '_oid': r.get('oid'), '_handler': r.get('handler'), '_validator': r.get('validator')})
        children.append({'name': 'Foreign Data Wrappers', 'type': 'folder', 'children': fdws})

        # 5. Foreign Servers
        sql_srv = "SELECT srvname FROM pg_foreign_server ORDER BY srvname"
        ok_srv, res_srv = run_sql_db(sql_srv, dbname)
        srvs = [r['srvname'] for r in res_srv['rows']] if ok_srv and res_srv.get('rows') else []
        if srvs:
            children.append({'name': 'Foreign Servers', 'type': 'folder', 'children': [{'name': srv, 'type': 'foreign_server'} for srv in srvs]})

        # 6. Languages
        sql_lang = """
        SELECT l.oid, l.lanname, l.lanpl, l.lanispl, l.lanpltrusted, l.laninline::regproc::text AS inline_handler, l.lanvalidator::regproc::text AS validator, l.lanowner, pg_get_userbyid(l.lanowner) AS owner, obj_description(l.oid, 'pg_language') AS description
        FROM pg_language l
        ORDER BY l.lanname
        """
        ok_lang, res_lang = run_sql_db(sql_lang, dbname)
        langs = []
        if ok_lang and res_lang.get('rows'):
            for r in res_lang['rows']:
                langs.append({'name': r.get('lanname'), 'type': 'language', '_oid': r.get('oid'), '_trusted': r.get('lanpltrusted')})
        children.append({'name': 'Languages', 'type': 'folder', 'children': langs})

        # 7. Publications
        sql_pub = "SELECT pubname FROM pg_publication ORDER BY pubname"
        ok_pub, res_pub = run_sql_db(sql_pub, dbname)
        pubs = [r['pubname'] for r in res_pub['rows']] if ok_pub and res_pub.get('rows') else []
        if pubs:
            children.append({'name': 'Publications', 'type': 'folder', 'children': [{'name': pub, 'type': 'publication'} for pub in pubs]})

        # 8. Subscriptions
        sql_sub = "SELECT subname FROM pg_subscription ORDER BY subname"
        ok_sub, res_sub = run_sql_db(sql_sub, dbname)
        subs = [r['subname'] for r in res_sub['rows']] if ok_sub and res_sub.get('rows') else []
        if subs:
            children.append({'name': 'Subscriptions', 'type': 'folder', 'children': [{'name': sub, 'type': 'subscription'} for sub in subs]})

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
        escaped_schema = "'" + esc(schema) + "'"
        escaped_table = "'" + esc(table) + "'"

        # Columns
        sql_cols = f"""
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_schema = {escaped_schema} AND table_name = {escaped_table}
        ORDER BY ordinal_position
        """
        ok_columns, columns_result = run_sql_db(sql_cols, dbname)
        columns = [
            {
                'name': r.get('column_name') or list(r.values())[0],
                'type': r.get('data_type'),
                'nullable': r.get('is_nullable'),
                'default': r.get('column_default'),
            }
            for r in (columns_result.get('rows') if ok_columns else [])
        ]

        # Indexes
        sql_idx = f"""
        SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname = {escaped_schema} AND tablename = {escaped_table}
        ORDER BY indexname
        """
        ok_indexes, index_result = run_sql_db(sql_idx, dbname)
        indexes = [
            {'name': r.get('indexname') or list(r.values())[0], 'def': r.get('indexdef') or list(r.values())[1]}
            for r in (index_result.get('rows') if ok_indexes else [])
        ]

        # Constraints
        sql_cons = f"""
        SELECT c.conname, pg_get_constraintdef(c.oid) as def
        FROM pg_constraint c
        JOIN pg_class t ON c.conrelid = t.oid
        JOIN pg_namespace n ON t.relnamespace = n.oid
        WHERE n.nspname = {escaped_schema} AND t.relname = {escaped_table}
        ORDER BY c.conname
        """
        ok_constraints, constraint_result = run_sql_db(sql_cons, dbname)
        constraints = [
            {'name': r.get('conname') or list(r.values())[0], 'def': r.get('def') or list(r.values())[1]}
            for r in (constraint_result.get('rows') if ok_constraints else [])
        ]

        # Rules
        sql_rules = f"""
        SELECT r.rulename, pg_get_ruledef(r.oid) as def
        FROM pg_rewrite r
        JOIN pg_class c ON r.ev_class = c.oid
        JOIN pg_namespace n ON c.relnamespace = n.oid
        WHERE n.nspname = {escaped_schema} AND c.relname = {escaped_table} AND r.rulename != '_RETURN'
        ORDER BY r.rulename
        """
        ok_rules, rules_result = run_sql_db(sql_rules, dbname)
        rules = [
            {'name': r.get('rulename') or list(r.values())[0], 'def': r.get('def') or list(r.values())[1]}
            for r in (rules_result.get('rows') if ok_rules else [])
        ]

        # Triggers
        sql_trigs = f"""
        SELECT DISTINCT trigger_name
        FROM information_schema.triggers
        WHERE event_object_schema = {escaped_schema} AND event_object_table = {escaped_table}
        ORDER BY trigger_name
        """
        ok_trigs, trigs_result = run_sql_db(sql_trigs, dbname)
        triggers = [
            {'name': r.get('trigger_name') or list(r.values())[0]}
            for r in (trigs_result.get('rows') if ok_trigs else [])
        ]

        # Policies
        sql_pols = f"""
        SELECT p.polname
        FROM pg_policy p
        JOIN pg_class c ON p.polrelid = c.oid
        JOIN pg_namespace n ON c.relnamespace = n.oid
        WHERE n.nspname = {escaped_schema} AND c.relname = {escaped_table}
        ORDER BY p.polname
        """
        ok_pols, pols_result = run_sql_db(sql_pols, dbname)
        policies = [
            {'name': r.get('polname') or list(r.values())[0]}
            for r in (pols_result.get('rows') if ok_pols else [])
        ]

        sql_rows = f'SELECT * FROM {quote_ident(schema)}.{quote_ident(table)} LIMIT 20'
        ok_rows, rows = run_sql_db(sql_rows, dbname)
        sample = rows if ok_rows else {'error': rows}

        return jsonify(
            {
                'status': 'ok',
                'columns': columns,
                'indexes': indexes,
                'constraints': constraints,
                'rules': rules,
                'triggers': triggers,
                'policies': policies,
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
    limit = int(request.args.get('limit') or 500)
    if not (dbname and schema and table):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/schema/table)'}), 400
    try:
        sql_rows = f'SELECT * FROM {quote_ident(schema)}.{quote_ident(table)} LIMIT {limit}'
        ok, res = run_sql_db(sql_rows, dbname)
        if not ok:
            return jsonify({'status': 'error', 'error': res}), 400
        cols = res.get('columns', []) if isinstance(res, dict) else []
        rows = res.get('rows', []) if isinstance(res, dict) else (res if isinstance(res, list) else [])
        return jsonify({'status': 'ok', 'columns': cols, 'rows': rows})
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


# ─── Extension Definition ──────────────────────────────────────────
@database_bp.route('/api/extension_def')
def api_extension_def():
    dbname = request.args.get('dbname')
    name = request.args.get('name')
    if not (dbname and name):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/name)'}), 400
    try:
        sql = f"""
        SELECT e.extname, e.extversion, n.nspname AS schema_name
        FROM pg_extension e
        LEFT JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = '{esc(name)}'
        """
        ok, res = run_sql_db(sql, dbname)
        if ok and res.get('rows'):
            r = res['rows'][0]
            extname = r.get('extname') or name
            extver = r.get('extversion')
            schema = r.get('schema_name')
            ddl = f'CREATE EXTENSION IF NOT EXISTS "{extname}"'
            if schema:
                ddl += f' WITH SCHEMA "{schema}"'
            if extver:
                ddl += f" VERSION '{extver}'"
            ddl += ';\n'
        else:
            ddl = f'CREATE EXTENSION IF NOT EXISTS "{name}";\n'
        return jsonify({'status': 'ok', 'definition': ddl})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


# ─── FDW Definition ───────────────────────────────────────────────
@database_bp.route('/api/fdw_def')
def api_fdw_def():
    dbname = request.args.get('dbname')
    name = request.args.get('name')
    if not (dbname and name):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/name)'}), 400
    try:
        sql = f"""
        SELECT fdw.fdwname, fdw.fdwhandler::regproc::text AS handler, fdw.fdwvalidator::regproc::text AS validator, fdw.fdwoptions
        FROM pg_foreign_data_wrapper fdw
        WHERE fdw.fdwname = '{esc(name)}'
        """
        ok, res = run_sql_db(sql, dbname)
        if ok and res.get('rows'):
            r = res['rows'][0]
            fdwname = r.get('fdwname') or name
            handler = r.get('handler')
            validator = r.get('validator')
            options = r.get('fdwoptions')
            ddl = f'CREATE FOREIGN DATA WRAPPER "{fdwname}"'
            if handler and handler != '-' and handler != '0':
                ddl += f' HANDLER {handler}'
            if validator and validator != '-' and validator != '0':
                ddl += f' VALIDATOR {validator}'
            if options:
                ddl += f" OPTIONS ({', '.join(options)})"
            ddl += ';\n'
        else:
            ddl = f'CREATE FOREIGN DATA WRAPPER "{name}";\n'
        return jsonify({'status': 'ok', 'definition': ddl})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500


# ─── Language Definition ──────────────────────────────────────────
@database_bp.route('/api/language_def')
def api_language_def():
    dbname = request.args.get('dbname')
    name = request.args.get('name')
    if not (dbname and name):
        return jsonify({'status': 'error', 'error': 'missing parameters (dbname/name)'}), 400
    try:
        sql = f"""
        SELECT l.lanname, l.lanpltrusted
        FROM pg_language l
        WHERE l.lanname = '{esc(name)}'
        """
        ok, res = run_sql_db(sql, dbname)
        if ok and res.get('rows'):
            r = res['rows'][0]
            lanname = r.get('lanname') or name
            trusted = r.get('lanpltrusted')
            trust_str = ' TRUSTED' if trusted else ''
            ddl = f'CREATE{trust_str} PROCEDURAL LANGUAGE "{lanname}";\n'
        else:
            ddl = f'CREATE PROCEDURAL LANGUAGE "{name}";\n'
        return jsonify({'status': 'ok', 'definition': ddl})
    except Exception as exc:
        return jsonify({'status': 'error', 'error': str(exc)}), 500
