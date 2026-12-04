"""Handlers for the Workflow Builder custom steps defined in ``manifest.json``."""

import logging

from slack_bolt import Ack, Complete, Fail, Say

button_behaviors = [
    "signal the step has completed",
    "summon a dramatic kazoo solo",
    "release a random pun bomb",
    "unleash a parade of emoji",
    "spawn a random dad joke",
    "trigger a confetti explosion",
]


def handle_behavior_options(ack: Ack, complete: Complete):
    """Supply the dropdown choices for the step's ``button_behavior`` input.

    @param ack: Acknowledges the request to Slack. Called in ``finally`` so Slack is always answered.
    @param complete: Returns the options to Workflow Builder.
    """
    try:
        complete(
            outputs={
                "options": [
                    {
                        "text": {"text": behavior, "type": "plain_text"},
                        # The option value is the index into ``button_behaviors``; the step handler reads it back.
                        "value": str(index),
                    }
                    for index, behavior in enumerate(button_behaviors)
                ]
            }
        )
    finally:
        ack()


def handle_sample_step_event(inputs: dict, say: Say, fail: Fail, logger: logging.Logger):
    """Run the sample step: DM the user a message with a button.

    The step finishes later, in ``handle_sample_click``, when the button is pressed.

    @param inputs: Step inputs; ``user_id`` is who to message and ``button_behavior`` is the chosen option index (as text).
    @param say: Posts a message; passing ``channel=<user id>`` sends a direct message.
    @param fail: Marks the step as failed with an error message.
    @param logger: Logger for recording unexpected errors.
    """
    user_id = inputs["user_id"]
    button_behavior = inputs["button_behavior"]

    try:
        text = f"Click this button to {button_behaviors[int(button_behavior)]}"
        say(
            channel=user_id,  # sending a DM to this user
            text=text,
            blocks=[
                {
                    "type": "section",
                    "text": {"type": "plain_text", "text": text},
                    "accessory": {
                        "type": "button",
                        "text": {"type": "plain_text", "text": "Click me!"},
                        "action_id": "sample_click",
                    },
                }
            ],
        )
    except Exception as e:
        logger.exception(e)
        fail(f"Failed to complete the step: {e}")
