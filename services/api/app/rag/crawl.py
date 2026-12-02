"""Small same-site crawler with SSRF protection (the public sandbox accepts arbitrary URLs)."""

import asyncio
import ipaddress
import socket
from urllib.parse import urldefrag, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

USER_AGENT = "GroundworkBot/1.0 (+portfolio demo crawler)"
MAX_BYTES = 2_000_000


class BlockedURLError(ValueError):
    pass


def _is_public_host(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
                or ip.is_multicast or ip.is_unspecified):
            return False
    return True


async def assert_public_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise BlockedURLError("Only public http(s) URLs are allowed.")
    if not await asyncio.to_thread(_is_public_host, parsed.hostname):
        raise BlockedURLError("This URL points to a private or unreachable address.")
    return url


async def fetch_html(client: httpx.AsyncClient, url: str) -> str | None:
    """Fetch one page, re-validating every redirect hop against the SSRF check."""
    for _ in range(5):
        await assert_public_url(url)
        async with client.stream("GET", url, follow_redirects=False) as r:
            if r.is_redirect and "location" in r.headers:
                url = urljoin(url, r.headers["location"])
                continue
            if r.status_code != 200 or "text/html" not in r.headers.get("content-type", ""):
                return None
            body = b""
            async for part in r.aiter_bytes():
                body += part
                if len(body) > MAX_BYTES:
                    break
            return body.decode(r.encoding or "utf-8", errors="ignore")
    return None


async def crawl(start_url: str, max_pages: int) -> list[tuple[str, str]]:
    """Breadth-first crawl of pages under the start URL's host and path. Returns [(url, html)]."""
    start_url = urldefrag(start_url)[0]
    await assert_public_url(start_url)
    root = urlparse(start_url)
    base_path = root.path.rsplit("/", 1)[0] + "/" if not root.path.endswith("/") else root.path
    seen, queue, pages = {start_url}, [start_url], []

    async with httpx.AsyncClient(timeout=15, headers={"User-Agent": USER_AGENT}) as client:
        while queue and len(pages) < max_pages:
            url = queue.pop(0)
            try:
                html = await fetch_html(client, url)
            except (httpx.HTTPError, BlockedURLError):
                continue
            if not html:
                continue
            pages.append((url, html))
            for a in BeautifulSoup(html, "html.parser").find_all("a", href=True):
                link = urldefrag(urljoin(url, a["href"]))[0]
                p = urlparse(link)
                if (p.scheme in {"http", "https"} and p.hostname == root.hostname
                        and p.path.startswith(base_path) and link not in seen
                        and not p.path.lower().endswith((".pdf", ".png", ".jpg", ".jpeg", ".gif", ".zip", ".svg"))):
                    seen.add(link)
                    queue.append(link)
    return pages
