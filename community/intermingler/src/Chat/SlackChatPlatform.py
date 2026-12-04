"""Slack implementation of ``ChatPlatform`` built on Bolt for Python."""

import os

from slack_bolt import App
from slack_bolt.adapter.socket_mode import SocketModeHandler

from Chat.ChatNormalizer import ChatNormalizer
from Chat.ChatPlatform import ChatPlatform, ErrorHandler, MemberJoinedHandler, MessageHandler
from Chat.SlackChatNormalizer import SlackChatNormalizer
from listeners import register_listeners


class SlackChatPlatform(ChatPlatform):
    """Adapts Slack (via Bolt and Socket Mode) to the neutral ``ChatPlatform`` interface.

    Handlers registered through this class receive neutral events (``ChatMessage``,
    ``MemberJoined``) instead of Bolt's raw payloads and callbacks. Every Slack-specific detail
    (Bolt, tokens, event names, ``chat.postMessage``) is contained in this class.
    """

    def __init__(self) -> None:
        """Create the Bolt app, the Slack normalizer and register the Workflow Builder listeners.

        Bolt verifies the bot token with Slack's ``auth.test`` when ``App`` is created, so this
        needs network access and a valid ``SLACK_BOT_TOKEN`` environment variable.

        @raise slack_bolt.error.BoltError: If the token is missing or invalid.
        """
        self._app = App(token=os.environ.get("SLACK_BOT_TOKEN"))
        self._normalizer = SlackChatNormalizer()
        # Workflow Builder steps and button actions are Slack-only features, so this adapter owns them.
        register_listeners(self._app)

    @property
    def app(self) -> App:
        """The underlying Bolt app. Slack-specific; not part of the ``ChatPlatform`` interface.

        @return: The ``slack_bolt.App`` instance.
        """
        return self._app

    @property
    def platform_name(self) -> str:
        """Identifier stored in the ``platform`` database column for Slack users.

        @return: ``"slack"``.
        """
        return "slack"

    @property
    def normalizer(self) -> ChatNormalizer:
        """The normalizer that understands Slack payloads.

        @return: A ``SlackChatNormalizer``.
        """
        return self._normalizer

    def on_message(self, pattern: str):
        """Register a handler for Slack messages matching a pattern.

        @param pattern: Pattern passed to Bolt's ``message`` listener (Bolt treats strings as regular
            expressions matched against the message text).
        @return: A decorator that registers the handler and returns it unchanged.
        """

        def decorator(handler: MessageHandler) -> MessageHandler:
            """Register ``handler`` and hand it back so the original function stays callable.

            @param handler: Function taking one ``ChatMessage``.
            @return: The same ``handler``.
            """

            def listener(message):
                """Bolt-facing wrapper that converts Slack's payload before calling ``handler``.

                Bolt injects arguments by parameter name, so the parameter must be called ``message``.

                @param message: Raw Slack message payload injected by Bolt.
                """
                handler(self._normalizer.normalize_message(message))

            # ``app.message(pattern)`` returns a decorator; calling it registers ``listener`` with Bolt.
            self._app.message(pattern)(listener)
            return handler

        return decorator

    def on_member_joined(self):
        """Register a handler for Slack's ``member_joined_channel`` event.

        @return: A decorator that registers the handler and returns it unchanged.
        """

        def decorator(handler: MemberJoinedHandler) -> MemberJoinedHandler:
            """Register ``handler`` and hand it back so the original function stays callable.

            @param handler: Function taking one ``MemberJoined``.
            @return: The same ``handler``.
            """

            def listener(event):
                """Bolt-facing wrapper that converts the Slack event before calling ``handler``.

                The parameter must be called ``event`` so Bolt injects the event payload.

                @param event: Raw ``member_joined_channel`` event payload injected by Bolt.
                """
                handler(self._normalizer.normalize_member_joined(event))

            self._app.event("member_joined_channel")(listener)
            return handler

        return decorator

    def on_error(self):
        """Register Bolt's global error handler.

        @return: A decorator that registers the handler and returns it unchanged.
        """

        def decorator(handler: ErrorHandler) -> ErrorHandler:
            """Register ``handler`` and hand it back so the original function stays callable.

            @param handler: Function taking the exception and the channel ID (or ``None``).
            @return: The same ``handler``.
            """

            def listener(error, context):
                """Bolt-facing wrapper that extracts the channel before calling ``handler``.

                Bolt injects ``error`` (the raised exception) and ``context`` (request context) by name.

                @param error: The exception raised by a listener.
                @param context: Bolt request context; ``channel_id`` is ``None`` when the event had no channel.
                """
                handler(error, context.channel_id)

            self._app.error(listener)
            return handler

        return decorator

    def send_message(self, channel_id: str, text: str) -> None:
        """Post a message with Slack's ``chat.postMessage`` method.

        @param channel_id: Slack channel (or DM) ID to post to.
        @param text: The message body.
        @raise slack_sdk.errors.SlackApiError: If Slack rejects the request (for example the bot is
            not in the channel).
        """
        self._app.client.chat_postMessage(channel=channel_id, text=text)

    def start(self) -> None:
        """Open the Socket Mode connection and process events until the process stops.

        Socket Mode uses ``SLACK_APP_TOKEN`` (an app-level ``xapp-`` token) so no public HTTP endpoint is needed.
        This call blocks.
        """
        SocketModeHandler(self._app, os.environ.get("SLACK_APP_TOKEN")).start()
