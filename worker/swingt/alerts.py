"""Telegram alerts. Falls back to stdout when no token is configured."""
import os
import json
import urllib.request


def send(text: str, cfg: dict) -> None:
    a = cfg["alerts"]
    token, chat = os.getenv(a["telegram_bot_token_env"]), os.getenv(a["telegram_chat_id_env"])
    if not (token and chat):
        print(text)
        return
    body = json.dumps({"chat_id": chat, "text": text, "parse_mode": "Markdown"}).encode()
    req = urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage", data=body,
                                 headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=10)
    except Exception as e:  # alerts must never crash the run
        print(f"[alert failed: {e}]\n{text}")
