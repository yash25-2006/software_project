import os

import pg8000


db_config = None


def get_db_config():
    return db_config


def set_db_config(config):
    global db_config
    db_config = config


def clear_db_config():
    global db_config
    db_config = None


def get_conn():
    config = get_db_config()
    if not config:
        raise RuntimeError('Not connected to any database')
    cfg = {
        'host': config.get('host'),
        'port': int(config.get('port', 5432)),
        'database': config.get('dbname'),
        'user': config.get('user'),
        'password': config.get('password'),
    }
    return pg8000.connect(**{k: v for k, v in cfg.items() if v is not None})


def get_conn_for_db(dbname):
    config = get_db_config()
    if not config:
        raise RuntimeError('Not connected to any database')
    cfg = {
        'host': config.get('host'),
        'port': int(config.get('port', 5432)),
        'database': dbname,
        'user': config.get('user'),
        'password': config.get('password'),
    }
    return pg8000.connect(**{k: v for k, v in cfg.items() if v is not None})


def try_auto_connect_from_env():
    """Try to set db_config from environment variables and test connection."""
    host = os.environ.get('PGHOST')
    port = os.environ.get('PGPORT')
    dbname = os.environ.get('PGDATABASE') or os.environ.get('PGNAME')
    user = os.environ.get('PGUSER')
    password = os.environ.get('PGPASSWORD')
    if not (host or port or dbname or user or password):
        return False

    config = {}
    if host:
        config['host'] = host
    if port:
        try:
            config['port'] = int(port)
        except Exception:
            config['port'] = 5432
    if dbname:
        config['dbname'] = dbname
    if user:
        config['user'] = user
    if password:
        config['password'] = password

    set_db_config(config)
    try:
        conn = get_conn()
        conn.close()
        return True
    except Exception:
        clear_db_config()
        return False


def run_sql_db(sql, dbname):
    try:
        conn = get_conn_for_db(dbname)
        cur = conn.cursor()
        cur.execute(sql)
        if cur.description:
            cols = [d[0] for d in cur.description]
            rows = [dict(zip(cols, r)) for r in cur.fetchall()]
            cur.close()
            conn.close()
            return True, {'columns': cols, 'rows': rows}
        else:
            conn.commit()
            try:
                affected = cur.rowcount
            except Exception:
                affected = None
            cur.close()
            conn.close()
            return True, {'message': f'{affected} rows affected' if affected is not None else 'OK'}
    except Exception as exc:
        return False, str(exc)


def run_sql(sql):
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(sql)
        if cur.description:
            cols = [d[0] for d in cur.description]
            rows = [dict(zip(cols, r)) for r in cur.fetchall()]
            cur.close()
            conn.close()
            return True, {'columns': cols, 'rows': rows}
        else:
            conn.commit()
            try:
                affected = cur.rowcount
            except Exception:
                affected = None
            cur.close()
            conn.close()
            return True, {'message': f'{affected} rows affected' if affected is not None else 'OK'}
    except Exception as exc:
        return False, str(exc)


def esc(val: str) -> str:
    if val is None:
        return ''
    return val.replace("'", "''")


def quote_ident(name: str) -> str:
    """Return a safely double-quoted SQL identifier for use in generated SQL.

    This escapes any internal double-quotes by doubling them. It does not
    attempt to validate identifier semantics beyond rejecting null bytes.
    """
    if name is None:
        raise ValueError('Identifier is required')
    s = str(name)
    # reject obviously dangerous values
    if '\x00' in s:
        raise ValueError('Invalid identifier')
    return '"' + s.replace('"', '""') + '"'