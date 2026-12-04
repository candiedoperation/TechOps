"""Database access for the append-only ``points-ledger`` table. See ``DATABASE.md`` for constraints and indexes."""

from typing import Literal

from BusinessLogic.models.PointLedgerModel import PointLedger
from Database.DatabaseErrors.DatabaseError import exception_decorator
from Database.SupabaseClient import get_supabase

supabase = get_supabase()


@exception_decorator
def add_entry(
    platform: str,
    user_id: str,
    points_updated: int,
    action: Literal["increment", "decrement", "set"],
    reason: str,
) -> PointLedger:
    """Append one audit record describing a change to a user's points.

    @param platform: Chat platform of the affected user.
    @param user_id: The platform's ID of the affected user.
    @param points_updated: Size of the change (or the value set, for ``"set"``).
    @param action: ``"increment"``, ``"decrement"`` or ``"set"``.
    @param reason: Human-readable explanation of the change.
    @return: The stored ledger entry.
    @raise ForeignKeyViolationException: If a foreign key to ``user`` exists and the user is not in the table.
    @raise DatabaseException: For any other database or network failure.
    """
    entry = PointLedger(platform=platform, user_id=user_id, points_updated=points_updated, action=action, reason=reason)
    response = supabase.table("points-ledger").insert(entry.model_dump()).execute()
    return PointLedger.model_validate(response.data[0], extra="ignore")
