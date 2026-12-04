"""Database access for the ``user`` table.

Every function is wrapped by ``exception_decorator``, which converts Supabase/HTTP failures into
``DatabaseException`` subclasses. Every lookup filters on BOTH ``platform`` and ``user_id``; filtering on
``user_id`` alone could touch a different platform's user. See ``DATABASE.md`` for required indexes.
"""

from datetime import datetime

from BusinessLogic.models.UserModel import User
from Database.DatabaseErrors.DatabaseError import exception_decorator
from Database.SupabaseClient import get_supabase

supabase = get_supabase()


@exception_decorator
def get_user(platform: str, user_id: str) -> User:
    """Fetch one user by their platform identity.

    Served by the unique index on ``(platform, user_id)``.

    @param platform: Chat platform of the user, for example ``"slack"``.
    @param user_id: The platform's ID for the user.
    @return: The matching user.
    @raise UserNotFoundException: If no row matches (``response.data`` is empty, so ``[0]`` raises
        ``IndexError``, which the decorator maps to this exception).
    @raise DatabaseException: For any other database or network failure.
    """
    response = supabase.table("user").select("*").eq("platform", platform).eq("user_id", user_id).limit(1).execute()
    # ``extra="ignore"`` drops database-only columns (id, updated_at, ...) that ``User`` does not declare.
    return User.model_validate(response.data[0], extra="ignore")


@exception_decorator
def create_user(user: User) -> User:
    """Insert a new user row.

    @param user: The user to store; ``platform`` and ``user_id`` must not already exist together.
    @return: The stored user as returned by the database.
    @raise UserAlreadyExistsException: If ``(platform, user_id)`` is already taken (unique violation, code 23505).
    @raise DatabaseException: For any other database or network failure.
    """
    response = supabase.table("user").insert(user.model_dump()).execute()
    return User.model_validate(response.data[0], extra="ignore")


@exception_decorator
def update_points(platform: str, user_id: str, points: int) -> User:
    """Set a user's point total and stamp ``updated_at``.

    Served by the unique index on ``(platform, user_id)``.

    @param platform: Chat platform of the user.
    @param user_id: The platform's ID for the user.
    @param points: The NEW total (not a delta).
    @return: The updated user.
    @raise UserNotFoundException: If no row matched, so nothing was updated.
    @raise DatabaseException: For any other database or network failure.
    """
    response = (
        supabase.table("user")
        .update({"points": points, "updated_at": datetime.now()})
        .eq("platform", platform)
        .eq("user_id", user_id)
        .execute()
    )
    return User.model_validate(response.data[0], extra="ignore")


@exception_decorator
def get_top(platform: str, limit: int) -> list[User]:
    """Fetch the highest-scoring users of one platform (its leaderboard).

    Best served by an index on ``(platform, points DESC)``; without it the database sorts every row of the platform.

    @param platform: Chat platform whose leaderboard to build.
    @param limit: Maximum number of users to return.
    @return: Users ordered by points, highest first; an empty list if the platform has no users.
    @raise DatabaseException: For any database or network failure, or if a row cannot be parsed into a ``User``.
    """
    response = supabase.table("user").select("*").eq("platform", platform).order("points", desc=True).limit(limit).execute()
    return [User.model_validate(row, extra="ignore") for row in response.data]


@exception_decorator
def delete_user(platform: str, user_id: str) -> User:
    """Delete a user.

    Fails if ledger entries still reference the user and the foreign key is ``ON DELETE RESTRICT``
    (the recommended setting, which protects the audit trail). See ``DATABASE.md``.

    @param platform: Chat platform of the user.
    @param user_id: The platform's ID for the user.
    @return: The deleted user, as it was before deletion.
    @raise UserNotFoundException: If no row matched.
    @raise ForeignKeyViolationException: If ledger entries still reference the user.
    @raise DatabaseException: For any other database or network failure.
    """
    response = supabase.table("user").delete().eq("platform", platform).eq("user_id", user_id).execute()
    return User.model_validate(response.data[0], extra="ignore")
