"""Bot entrypoint: wires the chat commands to the business logic.

This module is platform-agnostic. It talks only to the ``ChatPlatform`` interface, so changing the chat
platform means changing the key passed to ``ChatPlatformFactory.create`` below.
"""

from BusinessLogic.UserLogic import award_points, register_user, top_users
from Chat.ChatEvents import ChatMessage, MemberJoined
from Chat.ChatPlatformFactory import ChatPlatformFactory
from Database.DatabaseErrors.DatabaseError import DatabaseException, UserAlreadyExistsException, UserNotFoundException
from logging_config import configure_logging

configure_logging()

chat = ChatPlatformFactory.create("Slack")
normalizer = chat.normalizer


@chat.on_message("people")
def increment_points(message: ChatMessage):
    """Award points to everyone mentioned in a "people" message and confirm in the channel.

    @param message: The incoming message; ``mentioned_user_ids`` lists who to reward.
    @raise DatabaseException: If awarding fails; the error handler reports it to the channel.
    """
    awarded = award_points(chat.platform_name, message.mentioned_user_ids, normalizer.display_name)
    names = ", ".join(user.username for user in awarded)
    chat.send_message(message.channel_id, f"points updated for {names}")


@chat.on_message("add")
def add_user(message: ChatMessage):
    """Register everyone mentioned in an "add" message and confirm in the channel.

    @param message: The incoming message; ``mentioned_user_ids`` lists who to register.
    @raise UserAlreadyExistsException: If any mentioned user is already registered.
    """
    # Look up each mentioned user's current username from the platform, then register them.
    added = [
        register_user(chat.platform_name, user_id, normalizer.display_name(user_id))
        for user_id in message.mentioned_user_ids
    ]
    names = ", ".join(user.username for user in added)
    chat.send_message(message.channel_id, f"users {names} added to the competition!")


@chat.on_member_joined()
def member_joined_channel(event: MemberJoined):
    """Register a user who just joined a channel and welcome them.

    @param event: The join event.
    @raise UserAlreadyExistsException: If the user is already registered (for example they re-joined).
    """
    user = register_user(chat.platform_name, event.user_id, normalizer.display_name(event.user_id))
    chat.send_message(event.channel_id, f"user {user.username} joined the competition!")


@chat.on_message("leaderboard")
def leaderboard(message: ChatMessage):
    """Post this platform's top users, one ``@name: points`` line each.

    @param message: The incoming message; only its channel is used, to know where to reply.
    """
    lines = [f"@{user.username}: {user.points}" for user in top_users(chat.platform_name)]
    chat.send_message(message.channel_id, "\n".join(lines))


@chat.on_error()
def error_handler(error: Exception, channel_id: str | None):
    """Report a failed handler to the channel in plain language.

    Known database errors get a specific message; anything else is reported as unknown.

    @param error: The exception raised by another handler.
    @param channel_id: Where to post the report, or ``None`` if the failing event had no channel.
    """
    # Order matters: the specific subclasses must be checked before their parent ``DatabaseException``.
    if isinstance(error, UserAlreadyExistsException):
        text = f"User already exists: {error.code}"
    elif isinstance(error, UserNotFoundException):
        text = f"User not found: {error.code}"
    elif isinstance(error, DatabaseException):
        text = f"Internal server error: {error.code}"
    else:
        text = f"Unknown error: {error}"
    chat.send_message(channel_id, text)


if __name__ == "__main__":
    chat.start()
