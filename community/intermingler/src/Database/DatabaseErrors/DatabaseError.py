"""Domain exceptions for database failures and the helpers that translate raw errors into them.

Repositories decorate their functions with ``exception_decorator`` so callers only ever see
``DatabaseException`` and its subclasses, never raw Supabase, PostgREST or httpx errors.
"""

import logging
from functools import wraps
from typing import Callable, NoReturn

import httpx
from postgrest.exceptions import APIError

logger = logging.getLogger(__name__)


class DatabaseException(Exception):
    """Base class for every database-related failure raised by the repositories.

    Creating an instance also writes an ERROR log line with the underlying cause, so the details
    are recorded even if the caller only shows a short message to the user.
    """

    def __init__(self, code: str, message: str, error: Exception | None = None, details: str | None = None):
        """Build the exception and log it.

        @param code: HTTP-style status code as a string, for example ``"404"`` or ``"500"``.
        @param message: Short, user-safe description of the failure.
        @param error: The underlying exception that caused this one, if any.
        @param details: Fallback detail text for the log when ``error`` provides none.
        """
        super().__init__(message)
        self.code = code
        self.message = message
        # Prefer the cause's own ``message`` attribute (PostgREST errors have one); fall back to the exception itself.
        cause = getattr(error, "message", None) or error
        # PostgREST errors carry a ``details`` string; use the caller's text only when the cause has none.
        logged_details = getattr(error, "details", None)
        if logged_details is None:
            logged_details = details
        logger.error(
            "Raising %s code=%s message=%s cause_code=%s cause=%s details=%s",
            type(self).__name__,
            code,
            message,
            getattr(error, "code", None),
            cause,
            logged_details,
            exc_info=error,
        )


class UserNotFoundException(DatabaseException):
    """No user (or no row) matched the query. Code ``404``."""

    def __init__(self, error: Exception | None = None):
        """@param error: The underlying exception, usually the ``IndexError`` from reading an empty result."""
        super().__init__(code="404", message="User not found", error=error, details="User not found")


class UserAlreadyExistsException(DatabaseException):
    """A unique constraint rejected the insert, for example a duplicate ``(platform, user_id)``. Code ``409``."""

    def __init__(self, error: Exception | None = None):
        """@param error: The underlying PostgREST error (SQLSTATE 23505)."""
        super().__init__(code="409", message="User already exists", error=error, details="User already exists")


class ForeignKeyViolationException(DatabaseException):
    """A foreign key rejected the change: it points at a missing row or is still referenced. Code ``409``."""

    def __init__(self, error: Exception | None = None):
        """@param error: The underlying PostgREST error (SQLSTATE 23503)."""
        super().__init__(code="409", message="Foreign key violation", error=error, details="Foreign key violation")


def handle_database_error(error: Exception) -> NoReturn:
    """Translate any exception raised during a database call into a ``DatabaseException`` and raise it.

    Mapping, in order:
      * PostgREST SQLSTATE ``23505`` (unique violation) -> ``UserAlreadyExistsException``
      * PostgREST SQLSTATE ``23503`` (foreign key violation) -> ``ForeignKeyViolationException``
      * any other PostgREST error -> ``DatabaseException`` ``500``
      * ``IndexError`` (an empty result was indexed with ``[0]``) -> ``UserNotFoundException``
      * network errors from httpx -> ``DatabaseException`` ``503``
      * anything else -> ``DatabaseException`` ``500``

    @param error: The exception that was caught.
    @raise DatabaseException: Always; the specific subclass depends on ``error``. The original is chained as ``__cause__``.
    """
    if isinstance(error, APIError):
        if error.code == "23505":
            raise UserAlreadyExistsException(error) from error
        if error.code == "23503":
            raise ForeignKeyViolationException(error) from error
        raise DatabaseException(code="500", message="Internal server error", error=error) from error
    if isinstance(error, IndexError):
        raise UserNotFoundException(error) from error
    if isinstance(error, httpx.HTTPError):
        raise DatabaseException(code="503", message="Service unavailable", error=error) from error
    raise DatabaseException(code="500", message="Internal server error", error=error) from error


def exception_decorator(func: Callable):
    """Decorator that makes a repository function raise only ``DatabaseException`` types.

    @param func: The function to protect.
    @return: A wrapper with the same name and docstring as ``func``. It returns ``func``'s result, lets
        ``DatabaseException`` pass through untouched, and converts every other exception with
        ``handle_database_error``.
    """

    # ``@wraps`` copies ``func``'s name and docstring onto the wrapper, which keeps logs and tracebacks readable.
    @wraps(func)
    def wrapper(*args, **kwargs):
        try:
            return func(*args, **kwargs)
        except DatabaseException:
            # Already translated (for example by a nested repository call); do not wrap it twice.
            raise
        except Exception as e:
            handle_database_error(e)

    return wrapper
