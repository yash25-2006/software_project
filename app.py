import os
import sys

from flask import Flask, jsonify, request

# Load .env if present (production uses real env vars; dev uses .env)
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass  # python-dotenv not installed—rely on real environment variables

# We added run_sql_db here so your new route can pull from the database safely
from db import try_auto_connect_from_env, run_sql_db
from routes import register_blueprints


def _resource_dir() -> str:
    """Return the directory that contains templates/ and static/.
    Differs between normal Python (project root) and a PyInstaller bundle."""
    return getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))


def create_app():
    base = _resource_dir()
    app = Flask(
        __name__,
        template_folder=os.path.join(base, 'templates'),
        static_folder=os.path.join(base, 'static'),
    )
    # In production, set SECRET_KEY via environment variable.
    app.config['SECRET_KEY'] = os.environ.get('SECRET_KEY', 'dev-insecure-change-in-production')

    @app.route('/api/histogram', methods=['GET'])
    def get_histogram():
        try:
            dbname = request.args.get('dbname', 'postgres')
            
            # This SQL specifically finds Foreign Key relationships between your tables
            sql_query = """
            SELECT 
                tc.table_name AS file_name, 
                STRING_AGG(DISTINCT ccu.table_name, ',') AS connections 
            FROM information_schema.table_constraints AS tc 
            JOIN information_schema.constraint_column_usage AS ccu 
              ON ccu.constraint_name = tc.constraint_name 
            WHERE tc.constraint_type = 'FOREIGN KEY' 
              AND tc.table_schema = 'public' 
            GROUP BY tc.table_name;
            """
            
            ok, res = run_sql_db(sql_query, dbname)
            
            if not ok:
                return jsonify({"status": "error", "error": "Could not fetch table relationships"})
                
            return jsonify({"status": "ok", "data": res.get('rows', [])})

        except Exception as e:
            return jsonify({"status": "error", "error": str(e)})
    # ────────────────────────────────────────────────────────────────

    register_blueprints(app)
    try_auto_connect_from_env()
    return app


app = create_app()

if __name__ == '__main__':
    port  = int(os.environ.get('PORT', 5000))
    debug = os.environ.get('FLASK_DEBUG', '1') == '1'
    host  = os.environ.get('HOST', '127.0.0.1')
    app.run(host=host, port=port, debug=debug)