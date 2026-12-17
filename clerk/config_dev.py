"""Refresh or compare the public snapshot of Clerk's development configuration."""

import argparse
import json
import subprocess
from pathlib import Path


def main() -> int:
    """Pull and normalize the config before writing it or checking for drift."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("pull", "diff"))
    action = parser.parse_args().action
    config_file = Path(__file__).resolve().with_name("config.dev.json")

    result = subprocess.run(
        ["clerk", "config", "pull", "--instance", "dev"],
        cwd=config_file.parent.parent,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        text=True,
        check=True,
        timeout=60,
    )
    config = json.loads(result.stdout)
    apple = config["connection_oauth_apple"]
    apple.pop("client_secret", None)
    apple.pop("apple_email_source", None)
    normalized = json.dumps(config, indent=2, sort_keys=True) + "\n"

    if action == "pull":
        config_file.write_text(normalized, encoding="utf-8")
        return 0

    return subprocess.run(
        ["diff", "-", str(config_file)],
        input=normalized,
        text=True,
        check=False,
    ).returncode


if __name__ == "__main__":
    raise SystemExit(main())
