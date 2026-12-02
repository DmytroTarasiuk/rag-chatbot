"""Create (or refresh) the public demo workspace from demo-data/quillmate.

Usage:  python -m scripts.seed_demo [--data ../../demo-data/quillmate]
The demo bot key is fixed ('demo-quillmate') so the website can embed it.
"""

import argparse
import asyncio
import json
import os
import secrets
from pathlib import Path

from app.db import close_pool, open_pool, pool
from app.rag.ingest import checksum, create_document, index_sections
from app.rag.parsing import parse_file

DEMO_BOT_KEY = "demo-quillmate"
DEMO_SETTINGS = {
    "greeting": "Hi! I'm Quillmate's support assistant. Ask me about plans, invoices, payments or your account.",
    "color": "#0f766e",
    "suggestions": [
        "How much does the Pro plan cost?",
        "Can I get a refund if I cancel?",
        "How do I accept card payments?",
        "Do you integrate with Xero?",
    ],
}


async def main(data_dir: Path) -> None:
    await open_pool()
    admin_token = os.environ.get("DEMO_ADMIN_TOKEN") or f"adm_{secrets.token_urlsafe(24)}"
    async with pool().connection() as conn:
        await conn.execute("DELETE FROM workspaces WHERE bot_key = %s", (DEMO_BOT_KEY,))
        cur = await conn.execute(
            """INSERT INTO workspaces (name, bot_key, admin_token, is_sandbox, settings)
               VALUES ('Quillmate', %s, %s, false, %s) RETURNING id::text""",
            (DEMO_BOT_KEY, admin_token, json.dumps(DEMO_SETTINGS)),
        )
        ws_id = (await cur.fetchone())["id"]

    total = 0
    for path in sorted(data_dir.glob("*.md")):
        data = path.read_bytes()
        title = path.stem.replace("-", " ").title()
        doc_id = await create_document(ws_id, title, "file", None, checksum(data))
        n = await index_sections(ws_id, doc_id, title, parse_file(path.name, data))
        total += n
        print(f"  {path.name}: {n} chunks")
    print(f"Demo workspace {ws_id} ready: {total} chunks")
    if not os.environ.get("DEMO_ADMIN_TOKEN"):
        print(f"Admin token (store it, shown once): {admin_token}")
    await close_pool()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", default=str(Path(__file__).resolve().parents[1] / "demo-data" / "quillmate"))
    args = parser.parse_args()
    asyncio.run(main(Path(args.data)))
