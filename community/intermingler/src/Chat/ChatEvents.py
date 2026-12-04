"""Platform-neutral event types.

These dataclasses are the only shapes that cross the boundary between a chat platform adapter
(Slack, Google Chat, ...) and the application code. Adapters translate their raw payloads into
these types, so handlers in ``app.py`` never see platform-specific dictionaries.
"""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class ChatMessage:
    """A message received from a chat platform, already normalized.

    Instances are immutable (``frozen=True``) so a handler cannot accidentally change an event
    that other handlers for the same message may also read.

    @param text: The full raw text of the message.
    @param channel_id: Platform ID of the channel/space the message was posted in. Replies go here.
    @param sender_id: Platform ID of the author, or ``None`` for messages with no human author
        (for example bot messages).
    @param mentioned_user_ids: Platform IDs of every user mentioned in ``text``, in order of appearance.
    """

    text: str
    channel_id: str
    sender_id: str | None = None
    # ``default_factory`` gives every instance its own list; a plain ``[]`` default would be shared.
    mentioned_user_ids: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class MemberJoined:
    """Notification that a user joined a channel/space, already normalized.

    @param user_id: Platform ID of the user who joined.
    @param channel_id: Platform ID of the channel/space that was joined. Announcements go here.
    """

    user_id: str
    channel_id: str
