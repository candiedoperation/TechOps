"""Slack implementation of ``ChatNormalizer``."""

import os
import re

import requests

from Chat.ChatEvents import ChatMessage, MemberJoined
from Chat.ChatNormalizer import ChatNormalizer

# Matches a Slack user mention such as ``<@U123>`` or ``<@U123|ada>`` and captures only the ID.
# ``[^|>]+`` stops at ``|`` (the optional label separator) or ``>`` (the end of the mention).
USER_MENTION = re.compile(r"<@([^|>]+)")


class SlackChatNormalizer(ChatNormalizer):
    """Translates Slack payloads and Slack API lookups into neutral chat data."""

    def mentioned_user_ids(self, event: dict) -> list[str]:
        """Find every ``<@USERID>`` mention in a Slack message.

        @param event: Slack message payload; must contain a ``"text"`` key.
        @return: Slack user IDs in order of appearance; an empty list if there are none.
        @raise KeyError: If the payload has no ``"text"`` key.
        @raise TypeError: If ``event`` is ``None``.
        """
        return USER_MENTION.findall(event["text"])

    def display_name(self, user_id: str) -> str:
        """Fetch a user's Slack username through the ``users.info`` Web API method.

        @param user_id: Slack user ID, for example ``"U123"``.
        @return: The user's Slack ``name`` (handle).
        @raise KeyError: If Slack reports the user does not exist (the response has no ``"user"`` key).
        @raise requests.ConnectionError: If Slack cannot be reached.
        @raise requests.JSONDecodeError: If Slack returns a non-JSON body.
        """
        response = requests.get(
            f"https://slack.com/api/users.info?user={user_id}",
            # The bot token authorizes the call; read at call time so tests and rotations take effect.
            headers={"Authorization": f"Bearer {os.environ.get('SLACK_BOT_TOKEN')}"},
        )
        return response.json()["user"]["name"]

    def normalize_message(self, raw: dict) -> ChatMessage:
        """Convert a Slack message payload into a ``ChatMessage``.

        @param raw: Slack message payload with ``text``, ``channel`` and optionally ``user``.
        @return: The neutral message, including parsed mentions.
        @raise KeyError: If ``text`` or ``channel`` is missing.
        """
        return ChatMessage(
            text=raw["text"],
            channel_id=raw["channel"],
            # ``.get`` because some Slack messages (bot posts, certain subtypes) have no ``user``.
            sender_id=raw.get("user"),
            mentioned_user_ids=self.mentioned_user_ids(raw),
        )

    def normalize_member_joined(self, raw: dict) -> MemberJoined:
        """Convert a Slack ``member_joined_channel`` event into a ``MemberJoined``.

        @param raw: Slack event payload with ``user`` and ``channel``.
        @return: The neutral join event.
        @raise KeyError: If ``user`` or ``channel`` is missing.
        """
        return MemberJoined(user_id=raw["user"], channel_id=raw["channel"])
