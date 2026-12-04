import os
from unittest.mock import Mock, patch

import pytest

os.environ["SLACK_BOT_TOKEN"] = "xoxb-test"
os.environ["SLACK_APP_TOKEN"] = "xapp-test"

with patch(
    "slack_sdk.web.client.WebClient.auth_test",
    return_value={"ok": True, "user_id": "UBOT", "team_id": "T1", "bot_id": "B1"},
):
    import app as bot
from BusinessLogic.models.UserModel import User
from Chat.ChatEvents import ChatMessage, MemberJoined
from Database.DatabaseErrors.DatabaseError import (
    DatabaseException,
    UserAlreadyExistsException,
    UserNotFoundException,
)

CHANNEL = "C1"


def chat_message(text, mentioned_user_ids=()):
    return ChatMessage(text=text, channel_id=CHANNEL, sender_id="U0", mentioned_user_ids=list(mentioned_user_ids))


@pytest.fixture
def send(monkeypatch):
    sender = Mock()
    monkeypatch.setattr(bot.chat, "send_message", sender)
    return sender


class TestIncrementPointsHandler:
    def test_success_confirms_the_update(self, monkeypatch, send):
        monkeypatch.setattr(
            bot,
            "award_points",
            lambda platform, user_ids, name_for: [User(platform="slack", user_id="U1", username="ada", points=10)],
        )

        bot.increment_points(chat_message("people <@U1>", ["U1"]))

        send.assert_called_once_with(CHANNEL, "points updated for ada")

    def test_passes_parsed_ids_to_award_points(self, monkeypatch, send):
        seen = {}

        def award(platform, user_ids, name_for):
            seen["platform"] = platform
            seen["user_ids"] = user_ids
            seen["name_for"] = name_for
            return []

        monkeypatch.setattr(bot, "award_points", award)

        bot.increment_points(chat_message("people <@U1> <@U2>", ["U1", "U2"]))

        assert seen["platform"] == "slack"
        assert seen["user_ids"] == ["U1", "U2"]
        assert seen["name_for"] == bot.normalizer.display_name
        send.assert_called_once_with(CHANNEL, "points updated for ")

    def test_missing_user_is_reported(self, monkeypatch, send):
        monkeypatch.setattr(bot, "award_points", Mock(side_effect=UserNotFoundException()))

        with pytest.raises(UserNotFoundException):
            bot.increment_points(chat_message("people <@U9>", ["U9"]))

        send.assert_not_called()

    def test_other_database_errors_propagate(self, monkeypatch, send):
        monkeypatch.setattr(
            bot,
            "award_points",
            Mock(side_effect=DatabaseException(code="500", message="Internal server error")),
        )

        with pytest.raises(DatabaseException):
            bot.increment_points(chat_message("people <@U1>", ["U1"]))

        send.assert_not_called()

    def test_send_failures_propagate(self, monkeypatch, send):
        send.side_effect = RuntimeError("chat down")
        monkeypatch.setattr(bot, "award_points", lambda platform, user_ids, name_for: [])

        with pytest.raises(RuntimeError, match="chat down"):
            bot.increment_points(chat_message("people <@U1>", ["U1"]))


class TestAddUserHandler:
    def test_success_lists_added_names(self, monkeypatch, send):
        monkeypatch.setattr(bot.normalizer, "display_name", lambda user_id: {"U1": "ada", "U2": "grace"}[user_id])
        monkeypatch.setattr(
            bot,
            "register_user",
            lambda platform, user_id, username: User(platform="slack", user_id=user_id, username=username),
        )

        bot.add_user(chat_message("add <@U1> <@U2>", ["U1", "U2"]))

        send.assert_called_once_with(CHANNEL, "users ada, grace added to the competition!")

    def test_no_mentions_still_replies(self, monkeypatch, send):
        register = Mock()
        monkeypatch.setattr(bot, "register_user", register)

        bot.add_user(chat_message("add"))

        register.assert_not_called()
        send.assert_called_once_with(CHANNEL, "users  added to the competition!")

    def test_duplicate_user_is_reported(self, monkeypatch, send):
        monkeypatch.setattr(bot.normalizer, "display_name", lambda user_id: "ada")
        monkeypatch.setattr(bot, "register_user", Mock(side_effect=UserAlreadyExistsException()))

        with pytest.raises(UserAlreadyExistsException):
            bot.add_user(chat_message("add <@U1>", ["U1"]))

        send.assert_not_called()

    def test_user_not_found_is_not_caught(self, monkeypatch, send):
        monkeypatch.setattr(bot.normalizer, "display_name", lambda user_id: "ada")
        monkeypatch.setattr(bot, "register_user", Mock(side_effect=UserNotFoundException()))

        with pytest.raises(UserNotFoundException):
            bot.add_user(chat_message("add <@U9>", ["U9"]))

        send.assert_not_called()


class TestMemberJoinedHandler:
    def test_success_adds_the_joining_user(self, monkeypatch, send):
        monkeypatch.setattr(bot.normalizer, "display_name", lambda user_id: "ada")
        register = Mock(return_value=User(platform="slack", user_id="U42", username="ada"))
        monkeypatch.setattr(bot, "register_user", register)

        bot.member_joined_channel(MemberJoined(user_id="U42", channel_id=CHANNEL))

        register.assert_called_once_with("slack", "U42", "ada")
        send.assert_called_once_with(CHANNEL, "user ada joined the competition!")

    def test_duplicate_join_is_reported(self, monkeypatch, send):
        monkeypatch.setattr(bot.normalizer, "display_name", lambda user_id: "ada")
        monkeypatch.setattr(bot, "register_user", Mock(side_effect=UserAlreadyExistsException()))

        with pytest.raises(UserAlreadyExistsException):
            bot.member_joined_channel(MemberJoined(user_id="U42", channel_id=CHANNEL))

        send.assert_not_called()


class TestLeaderboardHandler:
    def test_formats_ranked_users(self, monkeypatch, send):
        monkeypatch.setattr(
            bot,
            "top_users",
            lambda platform: [
                User(platform="slack", user_id="U1", username="ada", points=30),
                User(platform="slack", user_id="U2", username="grace", points=10),
            ],
        )

        bot.leaderboard(chat_message("leaderboard"))

        send.assert_called_once_with(CHANNEL, "@ada: 30\n@grace: 10")

    def test_empty_leaderboard_replies_with_an_empty_message(self, monkeypatch, send):
        monkeypatch.setattr(bot, "top_users", lambda platform: [])

        bot.leaderboard(chat_message("leaderboard"))

        send.assert_called_once_with(CHANNEL, "")

    def test_blank_display_name_is_still_rendered(self, monkeypatch, send):
        monkeypatch.setattr(bot, "top_users", lambda platform: [User(platform="slack", user_id="U1", username="", points=0)])

        bot.leaderboard(chat_message("leaderboard"))

        send.assert_called_once_with(CHANNEL, "@: 0")

    def test_database_failure_is_reported(self, monkeypatch, send):
        monkeypatch.setattr(
            bot,
            "top_users",
            Mock(side_effect=DatabaseException(code="500", message="Internal server error")),
        )

        with pytest.raises(DatabaseException):
            bot.leaderboard(chat_message("leaderboard"))

        send.assert_not_called()

    def test_unexpected_errors_propagate(self, monkeypatch, send):
        monkeypatch.setattr(bot, "top_users", Mock(side_effect=RuntimeError("query failed")))

        with pytest.raises(RuntimeError, match="query failed"):
            bot.leaderboard(chat_message("leaderboard"))

        send.assert_not_called()


class TestPlatformScoping:
    def test_leaderboard_asks_for_the_current_platform(self, monkeypatch, send):
        top = Mock(return_value=[])
        monkeypatch.setattr(bot, "top_users", top)

        bot.leaderboard(chat_message("leaderboard"))

        top.assert_called_once_with(bot.chat.platform_name)
        assert bot.chat.platform_name == "slack"

    def test_add_user_registers_under_the_current_platform(self, monkeypatch, send):
        monkeypatch.setattr(bot.normalizer, "display_name", lambda user_id: "ada")
        register = Mock(return_value=User(platform="slack", user_id="U1", username="ada"))
        monkeypatch.setattr(bot, "register_user", register)

        bot.add_user(chat_message("add <@U1>", ["U1"]))

        register.assert_called_once_with("slack", "U1", "ada")


class TestErrorHandler:
    @pytest.mark.parametrize(
        ("error", "expected"),
        [
            (UserAlreadyExistsException(), "User already exists: "),
            (UserNotFoundException(), "User not found: "),
            (DatabaseException(code="500", message="boom"), "Internal server error: 500"),
            (RuntimeError("kaput"), "Unknown error: kaput"),
        ],
    )
    def test_error_is_reported_to_the_channel(self, send, error, expected):
        bot.error_handler(error, CHANNEL)

        assert send.call_count == 1
        channel, text = send.call_args.args
        assert channel == CHANNEL
        assert text.startswith(expected)
