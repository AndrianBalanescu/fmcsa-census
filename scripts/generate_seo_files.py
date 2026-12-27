#!/usr/bin/env python3
"""Generate robots.txt and sitemap.xml for the deployed base URL.

Usage: generate_seo_files.py <base_url> <output_dir>
"""
import os
import sys
import re
from pathlib import Path
from datetime import datetime, timezone

# Keep in sync with web/nuxt.config.ts prerender.routes.
PAGES = [
    ("/", "weekly"),
    ("/faq/", "monthly"),
    ("/privacy/", "monthly"),
    ("/report/", "monthly"),
    ("/license/", "monthly"),
    ("/status/", "daily"),
    ("/stats/", "daily"),
]

# Prerendered HTML that the page itself marks noindex. Keep it off the sitemap.
SITEMAP_SKIP = {"/404.html/", "/teststats/"}

# These destinations replace the retired client-side navigation pages.
REDIRECTS = {
    "/about/": "/faq/",
    "/practice/": "/faq/",
    "/sources/": "/status/",
    "/verify/": "/settings/",
}

NUXT_CONFIG = Path(__file__).resolve().parent.parent / "web" / "nuxt.config.ts"


def prerendered_top_level_routes() -> set[str] | None:
    try:
        text = NUXT_CONFIG.read_text(encoding="utf-8")
    except OSError:
        return None
    block = re.search(r"prerender:\s*\{.*?routes:\s*\[(.*?)\]", text, re.DOTALL)
    if not block:
        return None
    routes = set()
    for raw in re.findall(r"['\"]([^'\"]+)['\"]", block.group(1)):
        if raw == "/" or raw.count("/") == 1:
            routes.add(raw.rstrip("/") + "/")
    return routes


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    base = sys.argv[1].strip().rstrip("/")
    out_dir = sys.argv[2]
    if not base.startswith("http"):
        print("error: base_url must be an absolute http(s) URL")
        sys.exit(2)

    expected = prerendered_top_level_routes()
    if expected is not None:
        ours = {path for path, _ in PAGES}
        missing = sorted(expected - ours - SITEMAP_SKIP)
        if missing:
            print(
                "error: nuxt.config.ts prerenders these routes but the sitemap does not list them: "
                + ", ".join(missing),
                file=sys.stderr,
            )
            sys.exit(1)

    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "_redirects"), "w", encoding="utf-8") as f:
        for source, destination in REDIRECTS.items():
            f.write(f"{source} {destination} 301\n")
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    urls = []
    for path, freq in PAGES:
        urls.append(
            "  <url>\n"
            f"    <loc>{base}{path}</loc>\n"
            f"    <lastmod>{today}</lastmod>\n"
            f"    <changefreq>{freq}</changefreq>\n"
            "  </url>"
        )
    sitemap = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(urls)
        + "\n</urlset>\n"
    )
    with open(os.path.join(out_dir, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write(sitemap)
    with open(os.path.join(out_dir, "robots.txt"), "w", encoding="utf-8") as f:
        skip = "".join(f"Disallow: {path}\n" for path in sorted(SITEMAP_SKIP))
        f.write(f"User-agent: *\nAllow: /\n{skip}\nSitemap: {base}/sitemap.xml\n")
    print(f"SEO files written to {out_dir}: {len(PAGES)} URLs under {base}")


if __name__ == "__main__":
    main()
