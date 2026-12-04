"""Model for a competition participant."""

from pydantic import BaseModel


class User(BaseModel):
    """A participant in the points competition, keyed by ``(platform, user_id)``.

    Maps to a row of the ``user`` table. See ``DATABASE.md`` for the matching constraints and indexes.

    @param platform: Chat platform the user belongs to, for example ``"slack"``. Part of the identity: the
        same ``user_id`` on two platforms is two different users.
    @param user_id: The platform's own ID for the user. Stable; use it (never ``username``) to identify people.
    @param username: Display handle as last seen on the platform. A cached copy that can change; not an identifier.
    @param points: Current point total. Every change is also recorded in the points ledger.
    """

    platform: str
    user_id: str
    username: str = ""
    points: int = 0
