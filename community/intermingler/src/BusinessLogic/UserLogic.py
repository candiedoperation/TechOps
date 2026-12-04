"""Business rules for the points competition. Platform-agnostic: it never imports a chat SDK."""

from typing import Callable

from BusinessLogic.models.UserModel import User
from Database.DatabaseErrors.DatabaseError import UserNotFoundException
from Repository import LedgerRepo, UserRepo

POINTS_PER_MENTION = 10


def register_user(platform: str, user_id: str, username: str) -> User:
    """Add a user to the competition with zero points and open their ledger.

    Writes two rows (user, then ledger entry) in separate requests, so a failure between them leaves a user
    without an opening ledger entry.

    @param platform: Chat platform the user belongs to.
    @param user_id: The platform's ID for the user.
    @param username: The user's current display handle.
    @return: The newly stored user.
    @raise UserAlreadyExistsException: If this ``(platform, user_id)`` is already registered.
    @raise DatabaseException: For any other database failure.
    """
    user = UserRepo.create_user(User(platform=platform, user_id=user_id, username=username, points=0))
    LedgerRepo.add_entry(platform, user_id, 0, "set", "User added to the database")
    return user


def award_points(platform: str, user_ids: list[str], display_name: Callable[[str], str]) -> list[User]:
    """Give ``POINTS_PER_MENTION`` points to each user, registering unknown users first.

    Users are processed one at a time, so if one fails, users earlier in the list have already been paid.

    @param platform: Chat platform the users belong to.
    @param user_ids: Platform IDs of the users to reward.
    @param display_name: Function mapping a platform user ID to a username; only called for users who are
        not registered yet.
    @return: The updated users, in the same order as ``user_ids``.
    @raise DatabaseException: If any database operation fails.
    """
    awarded = []
    for user_id in user_ids:
        try:
            user = UserRepo.get_user(platform, user_id)
        except UserNotFoundException:
            # First time we have seen this person: create them (with a zero-point ledger entry) before awarding.
            user = register_user(platform, user_id, display_name(user_id))
        user.points += POINTS_PER_MENTION
        user = UserRepo.update_points(platform, user.user_id, user.points)
        LedgerRepo.add_entry(platform, user.user_id, POINTS_PER_MENTION, "increment", "User participated in intermingling")
        awarded.append(user)
    return awarded


def top_users(platform: str, limit: int = 5) -> list[User]:
    """Return the leaderboard for one platform.

    @param platform: Chat platform whose leaderboard to build.
    @param limit: How many users to include; defaults to 5.
    @return: Users ordered by points, highest first.
    @raise DatabaseException: If the query fails.
    """
    return UserRepo.get_top(platform, limit)
