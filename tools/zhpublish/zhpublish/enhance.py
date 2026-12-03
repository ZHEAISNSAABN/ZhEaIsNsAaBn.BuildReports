"""Post-process DocFX output for modern-web-guidance compliance.

DocFX's default template predates several platform features, and the shared
ZhEaIsNsAaBn template only overrides the head partial and styles. This pass
fixes what a partial cannot reach, on the generated HTML:

- <html lang="en"> when DocFX omits it
- duplicated <title> segments ("X | X" -> "X")
- a meta description from the first substantial paragraph when missing
- modern viewport + color-scheme/theme-color on older builds, and removal
  of the legacy X-UA-Compatible meta
- a skip link targeting the article, which gains tabindex + role="main"
- tables wrapped in a keyboard-scrollable .table-wrap with scope="col"
  header cells (wide API tables otherwise stretch mobile pages)
- legacy Bootstrap scrollspy attributes removed (main.css highlights the
  current affix entry with CSS scroll-target-group instead)
- a "Build reports" cross-navigation link in the navbar

Standard library only, so the build-docs action can run it in DocFX mode
without installing zhpublish's Markdown dependencies. Idempotent: files
carrying the marker comment are left untouched.
"""
import argparse
import html
import pathlib
import re
import sys

from .theme import REPORTS_HUB

MARKER = "<!-- zhpublish-enhanced -->"
SKIP_LINK = '<a class="skip-link" href="#_content">Skip to content</a>'


def _strip_tags(fragment):
    text = re.sub(r"<[^>]+>", " ", fragment)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def _dedup_title(title):
    parts = [part.strip() for part in title.split("|")]
    seen = []
    for part in parts:
        if part and part not in seen:
            seen.append(part)
    title = " | ".join(seen) if seen else title.strip()
    # zhpublish composes "<page> — <site>"; when both halves are the same
    # string (the hub landing), collapse the repeat. The halves themselves
    # may contain the separator, so compare segment halves, not one split.
    for sep in (" — ", " - "):
        segments = title.split(sep)
        if len(segments) >= 2 and len(segments) % 2 == 0:
            half = len(segments) // 2
            if segments[:half] == segments[half:]:
                return sep.join(segments[:half])
    return title


def _first_paragraph_text(html_text):
    article = re.search(r'id="_content".*?(?=<footer|</article>)', html_text, re.S)
    region = article.group(0) if article else html_text
    for match in re.finditer(r"<p[^>]*>(.*?)</p>", region, re.S):
        text = _strip_tags(match.group(1))
        if len(text) >= 40:
            if len(text) > 160:
                text = text[:157].rsplit(" ", 1)[0] + "…"
            return text
    return ""


def _scope_header_cells(table_html):
    def scope_row(match):
        row = match.group(0)
        return re.sub(r"<th(?![^>]*\bscope=)", '<th scope="col"', row)
    table_html = re.sub(r"<thead>.*?</thead>", scope_row, table_html, flags=re.S)
    if "<thead>" not in table_html:
        table_html = re.sub(r"<tr[^>]*>.*?</tr>", scope_row, table_html, count=1, flags=re.S)
    return table_html


def _wrap_tables(html_text):
    def wrap(match):
        table = _scope_header_cells(match.group(0))
        return ('<div class="table-wrap" tabindex="0" role="region" '
                f'aria-label="Data table">{table}</div>')
    return re.sub(r"<table\b.*?</table>", wrap, html_text, flags=re.S)


def enhance_html_text(html_text, reports_url=REPORTS_HUB):
    """Apply every fix to one DocFX page. Pure and idempotent."""
    if MARKER in html_text or "<body" not in html_text:
        return html_text

    # <html lang>
    html_text = re.sub(r"<html(?![^>]*\blang=)", '<html lang="en"', html_text, count=1)

    # Legacy head cruft + modern viewport/theme metas (older builds).
    html_text = re.sub(r'\s*<meta http-equiv="X-UA-Compatible"[^>]*>', "", html_text)
    html_text = html_text.replace('content="width=device-width"',
                                  'content="width=device-width, initial-scale=1, viewport-fit=cover"')
    if 'name="theme-color"' not in html_text:
        html_text = re.sub(r'(<meta name="viewport"[^>]*>)',
                           r'\1\n    <meta name="color-scheme" content="dark">'
                           r'\n    <meta name="theme-color" content="#15121A">',
                           html_text, count=1)

    # Title de-duplication (<title> and the matching meta).
    html_text = re.sub(r"<title>(.*?)</title>",
                       lambda m: f"<title>{_dedup_title(m.group(1))}</title>",
                       html_text, count=1, flags=re.S)
    html_text = re.sub(r'(<meta name="title" content=")([^"]*)(")',
                       lambda m: m.group(1) + _dedup_title(m.group(2)) + m.group(3),
                       html_text, count=1)

    # Meta description when DocFX emitted none.
    if 'name="description"' not in html_text:
        description = _first_paragraph_text(html_text)
        if description:
            meta = f'\n    <meta name="description" content="{html.escape(description, quote=True)}">'
            html_text = re.sub(r"(</title>)", r"\1" + meta, html_text, count=1)

    # Legacy Bootstrap scrollspy off; CSS scroll-target-group takes over.
    html_text = re.sub(r'\s+data-(?:spy|target|offset)="[^"]*"', "", html_text)

    # Skip link + main landmark on the article.
    html_text = re.sub(r'(<article\b[^>]*\bid="_content")',
                       r'\1 tabindex="-1" role="main"', html_text, count=1)
    html_text = re.sub(r"(<body[^>]*>)", r"\1\n" + MARKER + "\n" + SKIP_LINK,
                       html_text, count=1)

    # Cross-navigation to the sibling BuildReports site. A plain link after
    # the search form: DocFX's JS builds the level-1 navbar list itself and
    # skips that build when a <ul> already leads #navbar, so injecting a
    # navbar-nav list here silently deletes Overview / API Reference / ...
    cross = (f'<a class="zh-cross-nav" '
             f'href="{html.escape(reports_url, quote=True)}">Build reports</a>')
    html_text, injected = re.subn(
        r'(<form class="navbar-form navbar-right"[^>]*>.*?</form>)',
        r"\1" + cross, html_text, count=1, flags=re.S)
    if not injected:
        html_text = re.sub(r'(<div class="collapse navbar-collapse" id="navbar">)',
                           r"\1" + cross, html_text, count=1)

    # Responsive, scoped tables.
    html_text = _wrap_tables(html_text)
    return html_text


def _style_toc_fragment(path, root):
    """Give a toc.html fragment stylesheet links so a direct visit renders
    styled instead of as a bare white list. The fragment is normally injected
    into pages that already load these stylesheets, where the extra links are
    harmless duplicates. Relative paths are computed from the fragment's
    location so they resolve when the fragment is the page."""
    text = path.read_text(encoding="utf-8", errors="replace")
    if MARKER in text:
        return False
    depth = len(path.relative_to(root).parts) - 1
    prefix = "../" * depth
    links = (
        f'<link rel="stylesheet" href="{prefix}styles/docfx.vendor.min.css">'
        f'<link rel="stylesheet" href="{prefix}styles/docfx.css">'
        f'<link rel="stylesheet" href="{prefix}styles/main.css">'
        '<link rel="stylesheet" href="https://hassanragai.dev/uikit/themes/sunset.css">')
    path.write_text(MARKER + "\n" + links + "\n" + text, encoding="utf-8")
    return True


def enhance_site(site_dir, reports_url=REPORTS_HUB):
    """Enhance every full HTML page under site_dir. Returns the change count."""
    root = pathlib.Path(site_dir)
    changed = 0
    for path in sorted(root.rglob("*.html")):
        if path.name == "toc.html":
            if _style_toc_fragment(path, root):
                changed += 1
            continue  # sidebar fragment, not a page
        original = path.read_text(encoding="utf-8", errors="replace")
        enhanced = enhance_html_text(original, reports_url=reports_url)
        if enhanced != original:
            path.write_text(enhanced, encoding="utf-8")
            changed += 1
    print(f"enhanced={changed}")
    return changed


def add_arguments(parser):
    parser.add_argument("--dir", required=True, help="DocFX output directory")
    parser.add_argument("--reports-url", default=REPORTS_HUB,
                        help="BuildReports URL for the navbar cross-link")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="zhpublish enhance")
    add_arguments(parser)
    args = parser.parse_args(argv)
    enhance_site(args.dir, reports_url=args.reports_url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
