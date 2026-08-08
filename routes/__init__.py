from .admin import admin_bp
from .connections import connections_bp
from .copilot import copilot_bp
from .servers import servers_bp
from .core import core_bp
from .database import database_bp
from .history import history_bp
from .sql import sql_bp


def register_blueprints(app):
    app.register_blueprint(admin_bp)
    app.register_blueprint(connections_bp)
    app.register_blueprint(core_bp)
    app.register_blueprint(database_bp)
    app.register_blueprint(history_bp)
    app.register_blueprint(sql_bp)
    app.register_blueprint(copilot_bp)
    app.register_blueprint(servers_bp)
