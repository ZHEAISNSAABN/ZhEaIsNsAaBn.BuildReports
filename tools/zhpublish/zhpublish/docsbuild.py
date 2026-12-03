"""Build a Sunset documentation site from Markdown sources.

Python-Markdown with meta/toc/tables/fenced_code+codehilite/attr_list/
def_list/footnotes/md_in_html/sane_lists. GitHub alerts become admonitions,
relative .md links are rewritten to .html, the sidebar comes from a DocFX
toc.yml subset or the file tree, and search.json + search.html are emitted.
Arabic-heavy pages render RTL (code blocks stay LTR).
"""
import argparse
import html
import json
import pathlib
import posixpath
import re
import shutil
import sys

import markdown

from .theme import REPORTS_HUB, brand_header, not_found_page, page, switcher

ALERT_TYPES = {"NOTE": "note", "TIP": "tip", "IMPORTANT": "important",
               "WARNING": "warning", "CAUTION": "caution"}
ARABIC_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")


def is_rtl(text):
    letters = [c for c in text if c.isalpha()]
    if not letters:
        return False
    arabic = sum(1 for c in letters if ARABIC_RE.match(c))
    return arabic / len(letters) > 0.30


def preprocess_alerts(text):
    """Convert GitHub alerts (> [!NOTE] ...) into admonition divs."""
    lines = text.splitlines()
    out = []
    i = 0
    while i < len(lines):
        m = re.match(r"^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$", lines[i].strip(), re.I)
        if m:
            kind = ALERT_TYPES[m.group(1).upper()]
            title = m.group(1).capitalize()
            inner = []
            i += 1
            while i < len(lines) and lines[i].lstrip().startswith(">"):
                inner.append(re.sub(r"^\s*>\s?", "", lines[i]))
                i += 1
            out.append(f'<div class="admonition {kind}" markdown="1">')
            out.append(f'<p class="admonition-title">{title}</p>')
            out.extend(inner)
            out.append("</div>")
            out.append("")
        else:
            out.append(lines[i])
            i += 1
    return "\n".join(out)


def rewrite_md_link(href):
    """Rewrite a relative .md href to its .html output path (anchors kept)."""
    if not href or href.startswith(("#", "http://", "https://", "mailto:", "//", "/")):
        return href
    path, sep, anchor = href.partition("#")
    path, qsep, query = path.partition("?")
    if not path.lower().endswith(".md"):
        return href
    directory, _, base = path.rpartition("/")
    prefix = f"{directory}/" if directory else ""
    if base.lower() in ("readme.md", "index.md"):
        new_path = f"{prefix}index.html"
    else:
        new_path = f"{prefix}{base[:-3]}.html"
    result = new_path
    if qsep:
        result += "?" + query
    if sep:
        result += "#" + anchor
    return result


def rewrite_links_in_html(html_text):
    def repl(match):
        quote, href = match.group(1), match.group(2)
        return f"href={quote}{rewrite_md_link(href)}{quote}"
    return re.sub(r'href=(["\'])(.*?)\1', repl, html_text)


def parse_frontmatter(text):
    """Split leading --- frontmatter (simple key: value) from the body."""
    meta = {}
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end != -1:
            block = text[3:end]
            body = text[end + 4:].lstrip("\n")
            for line in block.splitlines():
                if ":" in line:
                    key, _, value = line.partition(":")
                    meta[key.strip().lower()] = value.strip().strip("\"'")
            return meta, body
    return meta, text


def first_heading(text):
    for line in text.splitlines():
        m = re.match(r"^#\s+(.+?)\s*#*\s*$", line)
        if m:
            return m.group(1).strip()
    return None


def render_markdown(text):
    md = markdown.Markdown(extensions=[
        "meta", "toc", "tables", "fenced_code", "codehilite", "attr_list",
        "def_list", "footnotes", "md_in_html", "sane_lists",
    ], extension_configs={
        "toc": {"permalink": "#", "anchorlink": False},
        "codehilite": {"guess_lang": False, "css_class": "codehilite"},
    })
    html_text = md.convert(preprocess_alerts(text))
    return enhance_html(rewrite_links_in_html(html_text)), getattr(md, "toc_tokens", [])


def enhance_html(html_text):
    """Responsive/accessible post-processing of rendered Markdown.

    Tables get a keyboard-scrollable wrapper (sticky headers come from
    the theme CSS) and scoped header cells; images load lazily.
    """
    html_text = re.sub(r"<thead>(.*?)</thead>",
                       lambda m: "<thead>" + m.group(1).replace("<th>", '<th scope="col">') + "</thead>",
                       html_text, flags=re.S)
    html_text = html_text.replace(
        "<table>",
        '<div class="table-wrap" tabindex="0" role="region" aria-label="Data table"><table>')
    html_text = html_text.replace("</table>", "</table></div>")
    html_text = re.sub(r'<img(?![^>]*\bloading=)([^>]*?)>',
                       r'<img loading="lazy" decoding="async"\1>', html_text)
    return html_text


def strip_tags(html_text):
    text = re.sub(r"<[^>]+>", " ", html_text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def _normalize_heading(text):
    return re.sub(r"\s+", " ", str(text)).strip().strip("#").strip().lower()


def _title_key(text):
    """Comparison key for page-vs-site titles: ignore case, spacing, and
    punctuation so "ZhEaIsNsAaBn SlopThreshold" matches the site title
    "ZhEaIsNsAaBn.SlopThreshold" and the suffix is not repeated."""
    return re.sub(r"[^0-9a-z]+", "", str(text).lower())


def drop_duplicate_h1(html_text, tokens, page_title):
    """Remove the body's first H1 when it repeats the rendered page title.

    The page shell already renders <h1>{title}</h1>; a Markdown file whose
    own H1 is the same text (the common case, since the title is taken from
    it) would show the heading twice and list it in "In this article".
    Returns (html, tokens) with the H1 removed and its TOC children promoted.
    """
    if not tokens or tokens[0].get("level") != 1:
        return html_text, tokens
    if _normalize_heading(tokens[0].get("name", "")) != _normalize_heading(page_title):
        return html_text, tokens
    html_text = re.sub(r"<h1[^>]*>.*?</h1>\s*", "", html_text, count=1, flags=re.S)
    promoted = list(tokens[0].get("children") or []) + list(tokens[1:])
    return html_text, promoted


def page_description(html_text, fallback=""):
    """Meta description from the first substantial paragraph (<=160 chars)."""
    for match in re.finditer(r"<p[^>]*>(.*?)</p>", html_text, re.S):
        text = strip_tags(match.group(1))
        if len(text) >= 40:
            if len(text) > 160:
                text = text[:157].rsplit(" ", 1)[0] + "…"
            return text
    return fallback


def toc_html(tokens):
    items = []

    def walk(nodes, level):
        for node in nodes:
            if level <= 3:
                items.append(
                    f'<li><a href="#{html.escape(node["id"])}">{html.escape(node["name"])}</a>')
                children = node.get("children") or []
                if children:
                    items.append("<ul>")
                    walk(children, level + 1)
                    items.append("</ul>")
                items.append("</li>")

    walk(tokens, 1)
    if not items:
        return ""
    return '<nav class="toc" aria-label="On this page"><strong>In this article</strong><ul>' + "".join(items) + "</ul></nav>"


def parse_toc_yml(text):
    """Parse the DocFX toc.yml subset: - name/href with nested items:."""
    entries = []
    stack = [(-1, entries)]
    current = None
    for raw in text.splitlines():
        if not raw.strip() or raw.strip().startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip())
        stripped = raw.strip()
        if stripped.startswith("- "):
            stripped = stripped[2:]
            while stack and stack[-1][0] >= indent:
                stack.pop()
            current = {}
            stack[-1][1].append(current)
            stack.append((indent, current.setdefault("items", [])))
            if not stripped:
                continue
        m = re.match(r"^(name|href):\s*(.+)$", stripped)
        if m and current is not None:
            current[m.group(1)] = m.group(2).strip().strip("\"'")
        elif stripped == "items:" and current is not None:
            current.setdefault("items", [])
    def clean(nodes):
        result = []
        for node in nodes:
            if "name" not in node and "href" not in node:
                continue
            result.append({"name": node.get("name", node.get("href", "")),
                           "href": node.get("href", ""),
                           "items": clean(node.get("items", []))})
        return result
    return clean(entries)


def _nav_entry_sort_key(entry):
    order = entry.get("order")
    return (0 if entry.get("is_index") else 1,
            order if isinstance(order, (int, float)) else 9999,
            entry.get("title", "").lower())


def build_tree_nav(pages, guides_prefix):
    """pages: list of dicts {rel_html, title, order, is_index}. Returns nav nodes."""
    root = {"children": {}, "page": None}
    for pg in pages:
        parts = pg["rel_html"].split("/")
        node = root
        for part in parts[:-1]:
            node = node["children"].setdefault(part, {"children": {}, "page": None})
        node["children"].setdefault(parts[-1], {"children": {}, "page": None})["page"] = pg

    def to_nodes(node, prefix=""):
        nodes = []
        entries = []
        for name, child in node["children"].items():
            if child["page"] is not None and not child["children"]:
                entries.append(child["page"])
            else:
                dir_page = child["children"].get("index.html", {}).get("page") if child["children"] else None
                entries.append({"title": (dir_page or {}).get("title") or name.replace("-", " ").title(),
                                "rel_html": (dir_page or {}).get("rel_html", ""),
                                "order": (dir_page or {}).get("order"),
                                "is_index": False,
                                "children": to_nodes(child, prefix + name + "/"),
                                "_dir": True})
        entries.sort(key=_nav_entry_sort_key)
        for entry in entries:
            nodes.append({"name": entry["title"], "href": entry["rel_html"],
                          "items": entry.get("children", [])})
        return nodes

    nodes = to_nodes(root)
    prefix = (guides_prefix or "").strip("/")
    if prefix:
        guide_nodes = [n for n in nodes if n["href"].startswith(prefix + "/") or n["href"] == prefix + "/index.html"]
        if guide_nodes:
            rest = [n for n in nodes if n not in guide_nodes]
            nodes = rest + [{"name": "Guides", "href": "", "items": guide_nodes, "section": True}]
    return nodes


def render_nav(nodes, current_rel, root_prefix):
    def render(items):
        parts = []
        for node in items:
            href = node.get("href") or ""
            if node.get("section"):
                parts.append(f'<li class="section">{html.escape(node["name"])}</li>')
            elif href:
                if href.startswith(("http://", "https://")):
                    full = href
                else:
                    full = root_prefix + href
                active = ' class="active" aria-current="page"' if href == current_rel else ""
                parts.append(f'<li><a href="{html.escape(full)}"{active}>{html.escape(node["name"])}</a>')
            else:
                parts.append(f'<li><span>{html.escape(node["name"])}</span>')
            if node.get("items"):
                parts.append("<ul>" + render(node["items"]) + "</ul>")
            parts.append("</li>")
        return "".join(parts)
    return f'<nav class="sidebar" aria-label="Documentation"><ul>{render(nodes)}</ul></nav>'


def build_docs(*, src_dir, out_dir, title, branch, commit, toc_path=None,
               clean=True, guides_prefix="guides/",
               switcher_base="https://hassanragai.dev/Documentations",
               reports_url=REPORTS_HUB):
    src = pathlib.Path(src_dir)
    out = pathlib.Path(out_dir)
    if clean and out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)

    md_files = sorted(p for p in src.rglob("*.md") if ".git" not in p.parts)
    # index.md wins over README.md in the same directory.
    dirs_with_index = {p.parent for p in md_files if p.name.lower() == "index.md"}
    pages = []
    for md_path in md_files:
        rel = md_path.relative_to(src).as_posix()
        directory, _, base = rel.rpartition("/")
        prefix = f"{directory}/" if directory else ""
        if base.lower() == "index.md" or (base.lower() == "readme.md" and md_path.parent not in dirs_with_index):
            rel_html = f"{prefix}index.html"
            is_index = True
        elif base.lower() == "readme.md":
            rel_html = f"{prefix}readme.html"
            is_index = False
        else:
            rel_html = f"{prefix}{base[:-3]}.html"
            is_index = False
        text = md_path.read_text(encoding="utf-8", errors="replace")
        meta, body_text = parse_frontmatter(text)
        order = None
        try:
            order = float(meta["order"]) if "order" in meta else None
        except ValueError:
            order = None
        page_title = meta.get("title") or first_heading(body_text) or base[:-3].replace("-", " ").title()
        pages.append({"src": md_path, "rel": rel, "rel_html": rel_html, "title": page_title,
                      "order": order, "is_index": is_index, "text": body_text})

    # Navigation: toc.yml when given (or src/toc.yml), else the file tree.
    toc_file = pathlib.Path(toc_path) if toc_path else (src / "toc.yml")
    if toc_file.exists():
        nav_nodes = parse_toc_yml(toc_file.read_text(encoding="utf-8", errors="replace"))

        def fix_hrefs(nodes):
            for node in nodes:
                if node.get("href"):
                    node["href"] = rewrite_md_link(node["href"])
                fix_hrefs(node.get("items", []))
        fix_hrefs(nav_nodes)
    else:
        nav_nodes = build_tree_nav(pages, guides_prefix)

    search_entries = []
    for pg in pages:
        html_body, tokens = render_markdown(pg["text"])
        html_body, tokens = drop_duplicate_h1(html_body, tokens, pg["title"])
        headings = []

        def collect(nodes):
            for node in nodes:
                headings.append(node["name"])
                collect(node.get("children") or [])
        collect(tokens)
        depth = pg["rel_html"].count("/")
        root_prefix = "../" * depth
        rtl = is_rtl(strip_tags(html_body))
        nav = render_nav(nav_nodes, pg["rel_html"], root_prefix)
        body = f"""{brand_header("Documentations")}
{switcher(switcher_base, all_label="All documentations", all_href="https://hassanragai.dev/Documentations/")}
    <div class="layout">
      {nav}
      <article>
        <h1>{html.escape(pg["title"])}</h1>
        {toc_html(tokens)}
{html_body}
      </article>
    </div>
    <footer>{html.escape(title)} · branch {html.escape(branch)} · commit {html.escape(commit[:10])} · <a href="{root_prefix}search.html">Search</a> · <a href="{html.escape(reports_url)}">Build reports</a></footer>"""
        dest = out / pg["rel_html"]
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(page(pg["title"] if _title_key(pg["title"]) == _title_key(title)
                             else f"{pg['title']} — {title}", body,
                             lang="ar" if rtl else "en",
                             direction="rtl" if rtl else "ltr", wide=True,
                             description=page_description(
                                 html_body, f"{pg['title']} — {title} documentation.")),
                        encoding="utf-8")
        search_entries.append({"title": pg["title"], "url": pg["rel_html"],
                               "headings": headings,
                               "text": strip_tags(html_body)[:20000]})

    # Copy non-Markdown assets, preserving structure.
    toc_resolved = toc_file.resolve() if toc_file.exists() else None
    for path in sorted(src.rglob("*")):
        if path.is_dir() or ".git" in path.parts or path.suffix.lower() == ".md":
            continue
        if toc_resolved is not None and path.resolve() == toc_resolved:
            continue
        if any(part.startswith(".") for part in path.relative_to(src).parts):
            continue
        dest = out / path.relative_to(src)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, dest)

    (out / "search.json").write_text(json.dumps(search_entries, ensure_ascii=False), encoding="utf-8")
    search_body = f"""{brand_header("Documentations")}
    <h1>Search — {html.escape(title)}</h1>
    <search><p><label class="visually-hidden" for="q">Search the documentation</label><input class="search" id="q" type="search" placeholder="Search the documentation" autocomplete="off" autofocus></p></search>
    <ul class="cards" id="results"></ul>
    <script>
    var entries = [];
    function esc(s) {{ return String(s).replace(/[&<>"']/g, function (c) {{ return {{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}}[c]; }}); }}
    fetch('search.json').then(function(r) {{ return r.json(); }}).then(function(data) {{ entries = data; render(''); }});
    function render(q) {{
      q = q.trim().toLowerCase();
      var hits = entries.filter(function(e) {{
        return !q || (e.title + ' ' + e.headings.join(' ') + ' ' + e.text).toLowerCase().indexOf(q) !== -1;
      }});
      document.getElementById('results').innerHTML = hits.map(function(e) {{
        return '<li><a class="card" href="' + esc(e.url) + '"><strong>' + esc(e.title) + '</strong><span class="summary">' + esc(e.headings.join(' · ')) + '</span></a></li>';
      }}).join('') || '<li><div class="card">No matches.</div></li>';
    }}
    document.getElementById('q').addEventListener('input', function(ev) {{ render(ev.target.value); }});
    </script>
    <footer>{html.escape(title)} · branch {html.escape(branch)} · commit {html.escape(commit[:10])}</footer>"""
    (out / "search.html").write_text(page(f"Search — {title}", search_body), encoding="utf-8")
    (out / "404.html").write_text(not_found_page("Documentations"), encoding="utf-8")
    print(f"site-dir={out}")
    print(f"pages={len(pages)}")
    return {"site-dir": str(out), "pages": len(pages)}


def add_arguments(parser):
    parser.add_argument("--src", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--title", required=True)
    parser.add_argument("--branch", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--toc", default=None)
    parser.add_argument("--clean", default="true")
    parser.add_argument("--guides-prefix", default="guides/")
    parser.add_argument("--switcher-base", default="https://hassanragai.dev/Documentations")
    parser.add_argument("--reports-url", default=REPORTS_HUB)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="zhpublish docs")
    add_arguments(parser)
    args = parser.parse_args(argv)
    build_docs(src_dir=args.src, out_dir=args.out, title=args.title, branch=args.branch,
               commit=args.commit, toc_path=args.toc,
               clean=str(args.clean).lower() != "false",
               guides_prefix=args.guides_prefix, switcher_base=args.switcher_base,
               reports_url=args.reports_url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
