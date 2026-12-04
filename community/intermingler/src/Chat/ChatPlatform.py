"""Interface that every chat platform adapter (Slack, Google Chat, ...) must implement."""

from abc import ABC, abstractmethod
from typing import Callable

from Chat.ChatEvents import ChatMessage, MemberJoined
from Chat.ChatNormalizer import ChatNormalizer

MessageHandler = Callable[[ChatMessage], None]
MemberJoinedHandler = Callable[[MemberJoined], None]
# Receives the exception and the channel the failing event came from (``None`` if it could not be determined).
ErrorHandler = Callable[[Exception, str | None], None]


class ChatPlatform(ABC):
    """The full set of capabilities the application needs from a chat platform.

    ``app.py`` is written only against this interface. To add a platform, implement this class and
    a ``ChatNormalizer``, then register it in ``ChatPlatformFactory``.
    """

    @property
    @abstractmethod
    def platform_name(self) -> str:
        """Stable identifier for this platform, stored in the ``platform`` database column.

        @return: A lowercase name such as ``"slack"``. Changing it orphans existing database rows.
        """

    @property
    @abstractmethod
    def normalizer(self) -> ChatNormalizer:
        """The normalizer paired with this platform.

        @return: The ``ChatNormalizer`` used for display-name lookups and payload translation.
        """

    @abstractmethod
    def on_message(self, pattern: str) -> Callable[[MessageHandler], MessageHandler]:
        """Register a handler for incoming messages that match a pattern.

        Intended to be used as a decorator: ``@chat.on_message("leaderboard")``.

        @param pattern: Text pattern a message must match for the handler to run.
        @return: A decorator that registers the handler and returns it unchanged, so the decorated
            function can still be called directly (for example in tests).
        """

    @abstractmethod
    def on_member_joined(self) -> Callable[[MemberJoinedHandler], MemberJoinedHandler]:
        """Register a handler that runs when a user joins a channel/space.

        @return: A decorator that registers the handler and returns it unchanged.
        """

    @abstractmethod
    def on_error(self) -> Callable[[ErrorHandler], ErrorHandler]:
        """Register the handler that runs when any other handler raises.

        @return: A decorator that registers the handler and returns it unchanged.
        """

    @abstractmethod
    def send_message(self, channel_id: str, text: str) -> None:
        """Post a text message to a channel/space.

        @param channel_id: Platform ID of the destination channel/space.
        @param text: The message body.
        @raise Exception: Platform-specific delivery failures propagate to the caller.
        """

    @abstractmethod
    def start(self) -> None:
        """Connect to the platform and begin processing events.

        Blocks the calling thread until the process is stopped.
        """
