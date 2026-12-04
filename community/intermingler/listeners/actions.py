"""Handlers for Slack interactive components (button clicks)."""

import logging

from slack_bolt import Ack, BoltContext, Complete, Fail
from slack_sdk import WebClient


def handle_sample_click(
    ack: Ack, body: dict, context: BoltContext, client: WebClient, complete: Complete, fail: Fail, logger: logging.Logger
):
    """Finish the workflow step when the user clicks the sample button, then disable the button.

    Bolt injects every argument by name.

    @param ack: Acknowledges the interaction to Slack; must be called within three seconds.
    @param body: The full interaction payload; ``body["message"]["ts"]`` identifies the clicked message.
    @param context: Request context; ``actor_user_id`` is the user who clicked.
    @param client: Slack Web API client used to update the original message.
    @param complete: Signals to Workflow Builder that the step succeeded, with its output values.
    @param fail: Signals to Workflow Builder that the step failed, with an error message.
    @param logger: Logger for recording unexpected errors.
    """
    ack()
    try:
        # Signal that the step completed successfully
        complete(outputs={"user_id": context.actor_user_id})

        # Since the button no longer works, we should remove it
        client.chat_update(
            channel=context.channel_id,
            ts=body["message"]["ts"],
            text="Step completed successfully!",
        )
    except Exception as e:
        logger.exception(e)
        fail(f"Failed to complete the step: {e}")
