# MySQL/MariaDB driver: use mysqlclient if it's installed, otherwise PyMySQL
# (pure Python, so it always installs on shared hosting without compilers).
try:
    import MySQLdb  # noqa: F401
except ImportError:
    try:
        import pymysql

        pymysql.install_as_MySQLdb()
    except ImportError:
        pass
