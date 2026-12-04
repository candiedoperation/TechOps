import os
from unittest.mock import Mock, patch

import pytest
from slack_bolt.request import BoltRequest

os.environ["SLACK_BOT_TOKEN"] = "xoxb-test"
os.environ["SLACK_APP_TOKEN"] = "xapp-test"

from Chat.ChatEvents import ChatMessage, MemberJoined  # noqa: E402
from Chat.ChatPlatform import ChatPlatform  # noqa: E402
from Chat.ChatPlatformFactory import ChatPlatformFactory  # noqa: E402
from Chat.SlackChatPlatform import SlackChatPlatform  # noqa: E402


class FakeAuthTest(dict):
    headers = {"x-oauth-scopes": "chat:write"}


@pytest.fixture
def platform():
    with patch(
        "slack_sdk.web.client.WebClient.auth_test",
        return_value=FakeAuthTest(ok=True, user_id="UBOT", team_id="T1", bot_id="B1", url="https://t.slack.com/"),
    ):
        yield SlackChatPlatform()


def events_api_request(event):
    body = {"type": "event_callback", "team_id": "T1", "api_app_id": "A1", "event": event, "event_id": "Ev1"}
    return BoltRequest(body=body, mode="socket_mode")


def message_event(text, channel="C1", user="U0"):
    return {"type": "message", "text": text, "channel": channel, "user": user, "ts": "1.0", "channel_type": "channel"}


class TestFactory:
    def test_slack_is_created_through_the_chat_platform_interface(self):
        with patch(
            "slack_sdk.web.client.WebClient.auth_test",
            return_value={"ok": True, "user_id": "UBOT", "team_id": "T1", "bot_id": "B1"},
        ):
            created = ChatPlatformFactory.create("Slack")

        assert isinstance(created, ChatPlatform)
        assert isinstance(created, SlackChatPlatform)

    def test_unknown_platform_is_rejected(self):
        with pytest.raises(ValueError, match="Teams"):
            ChatPlatformFactory.create("Teams")


class TestSendMessage:
    def test_posts_text_to_the_channel(self, platform, monkeypatch):
        post = Mock()
        monkeypatch.setattr(platform.app.client, "chat_postMessage", post)

        platform.send_message("C9", "hello")

        post.assert_called_once_with(channel="C9", text="hello")

    def test_client_failures_propagate(self, platform, monkeypatch):
        monkeypatch.setattr(platform.app.client, "chat_postMessage", Mock(side_effect=RuntimeError("slack down")))

        with pytest.raises(RuntimeError, match="slack down"):
            platform.send_message("C9", "hello")


class TestHandlerTranslation:
    def test_message_handler_receives_a_neutral_message(self, platform):
        received = []
        platform.on_message("people")(received.append)

        platform.app.dispatch(events_api_request(message_event("people <@U1> <@U2|bob>")))

        assert received == [
            ChatMessage(text="people <@U1> <@U2|bob>", channel_id="C1", sender_id="U0", mentioned_user_ids=["U1", "U2"])
        ]

    def test_message_handler_ignores_non_matching_text(self, platform):
        received = []
        platform.on_message("people")(received.append)

        platform.app.dispatch(events_api_request(message_event("something else")))

        assert received == []

    def test_decorator_returns_the_original_handler(self, platform):
        def handler(message):
            return message

        assert platform.on_message("people")(handler) is handler
        assert platform.on_member_joined()(handler) is handler
        assert platform.on_error()(handler) is handler

    def test_member_joined_handler_receives_a_neutral_event(self, platform):
        received = []
        platform.on_member_joined()(received.append)

        event = {"type": "member_joined_channel", "user": "U42", "channel": "C7", "channel_type": "C", "team": "T1"}
        platform.app.dispatch(events_api_request(event))

        assert received == [MemberJoined(user_id="U42", channel_id="C7")]

    def test_error_handler_receives_the_error_and_channel(self, platform):
        seen = []

        def boom(message):
            raise RuntimeError("kaput")

        platform.on_message("people")(boom)
        platform.on_error()(lambda error, channel_id: seen.append((str(error), channel_id)))

        platform.app.dispatch(events_api_request(message_event("people", channel="C3")))

        assert seen == [("kaput", "C3")]
