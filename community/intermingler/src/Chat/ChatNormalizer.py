"""Interface for turning raw platform data into the neutral types in ``ChatEvents``."""

from abc import ABC, abstractmethod

from Chat.ChatEvents import ChatMessage, MemberJoined


class ChatNormalizer(ABC):
    """Translates one platform's raw payloads and user lookups into neutral data.

    Each chat platform implements this once. The rest of the application depends only on this
    interface, so supporting a new platform never requires changing business logic or ``app.py``.
    """

    @abstractmethod
    def mentioned_user_ids(self, event: dict) -> list[str]:
        """Extract the IDs of all users mentioned in a raw message payload.

        Mention syntax differs per platform (Slack uses ``<@U123>``), which is why this is abstract.

        @param event: The platform's raw message payload.
        @return: Platform user IDs in order of appearance; an empty list if nobody is mentioned.
        """

    @abstractmethod
    def display_name(self, user_id: str) -> str:
        """Look up the human-readable username for a platform user ID.

        This usually calls the platform's API, so it may be slow and may raise on network failure.

        @param user_id: The platform's ID for the user.
        @return: The user's username/handle as the platform reports it.
        """

    @abstractmethod
    def normalize_message(self, raw: dict) -> ChatMessage:
        """Convert a raw message payload into a ``ChatMessage``.

        @param raw: The platform's raw message payload.
        @return: A neutral ``ChatMessage`` including the parsed mentions.
        @raise KeyError: If a required field (text or channel) is missing from the payload.
        """

    @abstractmethod
    def normalize_member_joined(self, raw: dict) -> MemberJoined:
        """Convert a raw "member joined" payload into a ``MemberJoined``.

        @param raw: The platform's raw join-event payload.
        @return: A neutral ``MemberJoined`` event.
        @raise KeyError: If a required field (user or channel) is missing from the payload.
        """
