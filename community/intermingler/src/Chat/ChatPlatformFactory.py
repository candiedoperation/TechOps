"""Factory that builds the configured chat platform."""

from Chat.ChatPlatform import ChatPlatform


class ChatPlatformFactory:
    """Single place that knows which concrete ``ChatPlatform`` classes exist.

    Switching platforms is a one-line change at the call site; supporting a new platform means
    adding one branch to ``create``.
    """

    @staticmethod
    def create(chat_platform: str) -> ChatPlatform:
        """Build the adapter for the requested platform.

        @param chat_platform: Platform key. Currently only ``"Slack"`` is supported.
        @return: A ready-to-use ``ChatPlatform`` for that platform.
        @raise ValueError: If the platform key is not supported.
        """
        if chat_platform == "Slack":
            # Imported here so a platform's SDK is only required when that platform is selected.
            from Chat.SlackChatPlatform import SlackChatPlatform

            return SlackChatPlatform()
        raise ValueError(f"Unsupported chat platform: {chat_platform}")
