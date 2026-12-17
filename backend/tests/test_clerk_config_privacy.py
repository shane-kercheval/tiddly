"""Guard the public Clerk development config against private values."""

import json
from pathlib import Path

import pytest


def test__public_clerk_config__excludes_private_fields_and_secret_markers() -> None:
    config_file = Path(__file__).resolve().parents[2] / "clerk/config.dev.json"
    values = [json.loads(config_file.read_text(encoding="utf-8"))]

    # This snapshot is public, and secret markers could overwrite stored credentials in a patch.
    while values:
        value = values.pop()
        if isinstance(value, dict):
            if "apple_email_source" in value:
                pytest.fail("Public Clerk config contains an Apple relay source field")
            values.extend(value.values())
        elif isinstance(value, list):
            values.extend(value)
        elif isinstance(value, str):
            if value == "REDACTED":
                pytest.fail("Public Clerk config contains a redacted secret marker")
            if "accounts.dev" in value:
                pytest.fail("Public Clerk config contains a development Clerk domain")
