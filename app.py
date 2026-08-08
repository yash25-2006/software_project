import os
import sys

from flask import Flask

# Load .env if present (production uses real env vars; dev uses .env)
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass  # python-dotenv not installed—rely on real environment variables

from db import try_auto_connect_from_env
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
    register_blueprints(app)
    try_auto_connect_from_env()
    return app


app = create_app()

if __name__ == '__main__':
    port  = int(os.environ.get('PORT', 5000))
    debug = os.environ.get('FLASK_DEBUG', '1') == '1'
    host  = os.environ.get('HOST', '127.0.0.1')
    app.run(host=host, port=port, debug=debug)

