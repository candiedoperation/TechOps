"""Slack Workflow Builder listeners (custom steps and button actions). Slack-only; loaded by ``SlackChatPlatform``."""

from slack_bolt import App

from .actions import handle_sample_click
from .functions import handle_behavior_options, handle_sample_step_event


def register_listeners(app: App):
    """Attach the custom-step and button handlers to a Bolt app.

    The names must match the function callback IDs and action IDs declared in ``manifest.json``.

    @param app: The Bolt app to register the listeners on.
    """
    # ``auto_acknowledge=False`` because ``handle_behavior_options`` acknowledges the request itself.
    app.function("behavior_options", auto_acknowledge=False)(handle_behavior_options)
    app.function("sample_step")(handle_sample_step_event)
    app.action("sample_click")(handle_sample_click)
