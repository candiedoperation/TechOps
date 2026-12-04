"""Creates the shared Supabase client used by every repository."""

import os

from dotenv import load_dotenv
from supabase import Client, create_client

# Reads variables from a local ``.env`` file into the environment (does nothing if there is no file).
load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY")

# Check if the Supabase environment variables are set
if not SUPABASE_URL or not SUPABASE_KEY:
    raise ValueError("Missing Supabase environment variables")

# Created once at import time and shared, so every repository reuses the same connection settings.
static_supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)


def get_supabase() -> Client:
    """Return the shared Supabase client.

    @return: The module-level ``Client``, created from ``SUPABASE_URL`` and ``SUPABASE_KEY``.
    """
    return static_supabase
