"""Model for one entry in the append-only points ledger."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class PointLedger(BaseModel):
    """One audit-trail record explaining a change to a user's points.

    Maps to a row of the ``points-ledger`` table. Entries are only ever inserted, never updated.
    ``(platform, user_id)`` refers to a row in the ``user`` table; see ``DATABASE.md``.

    @param platform: Chat platform of the affected user, for example ``"slack"``.
    @param user_id: The platform's ID of the affected user.
    @param points_updated: Size of the change (the amount added/removed, or the value set for ``"set"``).
    @param action: Kind of change: ``"increment"``, ``"decrement"`` or ``"set"``.
    @param reason: Human-readable explanation of why the points changed.
    @param created_at: When the entry was created. NOTE: the default is evaluated once when this module is
        imported, so entries that do not pass it explicitly all share the process start time.
    """

    platform: str
    user_id: str
    points_updated: int
    action: Literal["increment", "decrement", "set"]
    reason: str
    created_at: datetime = datetime.now()
