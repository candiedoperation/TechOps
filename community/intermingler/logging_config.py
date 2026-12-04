"""Logging setup: a rotating debug file plus an INFO console stream."""

from logging.config import dictConfig
from pathlib import Path

LOG_DIR = Path(__file__).resolve().parent / "logs"
BOT_LOG = LOG_DIR / "bot.log"


def configure_logging() -> None:
    """Configure the root logger and per-package log levels. Call once at startup.

    Writes everything at DEBUG and above to ``logs/bot.log`` (rotated at about 1 MB, five backups kept) and
    INFO and above to the console. Application packages log at DEBUG; noisy third-party libraries are kept
    at INFO or WARNING so they do not drown out the bot's own messages.

    @raise OSError: If the ``logs`` directory cannot be created or the log file cannot be opened.
    """
    LOG_DIR.mkdir(exist_ok=True)
    dictConfig(
        {
            "version": 1,
            # Keep loggers created before this call (for example by imported libraries) working.
            "disable_existing_loggers": False,
            "formatters": {
                "bot": {
                    "format": "%(asctime)s %(levelname)s [%(name)s] %(message)s",
                    "datefmt": "%Y-%m-%d %H:%M:%S",
                }
            },
            "handlers": {
                "bot_file": {
                    "class": "logging.handlers.RotatingFileHandler",
                    "formatter": "bot",
                    "filename": str(BOT_LOG),
                    "maxBytes": 1_000_000,
                    "backupCount": 5,
                    "encoding": "utf-8",
                    "level": "DEBUG",
                },
                "console": {
                    "class": "logging.StreamHandler",
                    "formatter": "bot",
                    "level": "INFO",
                },
            },
            "root": {
                "level": "INFO",
                "handlers": ["bot_file", "console"],
            },
            "loggers": {
                "Database": {"level": "DEBUG"},
                "BusinessLogic": {"level": "DEBUG"},
                "listeners": {"level": "DEBUG"},
                "slack_bolt": {"level": "INFO"},
                "slack_sdk": {"level": "INFO"},
                "httpx": {"level": "INFO"},
                "httpcore": {"level": "WARNING"},
                "hpack": {"level": "WARNING"},
                "urllib3": {"level": "WARNING"},
            },
        }
    )
