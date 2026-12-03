"""Sunset theme shell shared by the reports and docs sites.

The UiKit Sunset stylesheet (hassanragai.dev/uikit/themes/sunset.css) provides
the --zh-* tokens; the CSS below only lays out the page chrome, mirroring the
ZhEaIsNsAaBn.Essentials reports landing and the SlopThreshold report pages
(pills: pass #1a7f37, fail #cf222e, skip #6e7781, info #1f6feb).
"""
import html

FAVICON = "https://hassanragai.dev/uikit/brand/logo/favicon.ico"
RIBBON = "https://hassanragai.dev/uikit/brand/logo/ribbon-64.png"
SUNSET_CSS = "https://hassanragai.dev/uikit/themes/sunset.css"

REPORTS_HUB = "https://hassanragai.dev/BuildReports/"
DOCS_HUB = "https://hassanragai.dev/Documentations/"


def docs_url(project_name):
    """Documentation URL for a project: the docs hub, or the package site.

    Package docs live under their short name (the id without the
    ZhEaIsNsAaBn. prefix, case kept): ZhEaIsNsAaBn.LayerResponse ->
    /Documentations/LayerResponse/.
    """
    name = str(project_name or "")
    prefix = "ZhEaIsNsAaBn."
    if name.startswith(prefix) and len(name) > len(prefix):
        return DOCS_HUB + name[len(prefix):] + "/"
    return DOCS_HUB


def reports_url(slug):
    """BuildReports URL for a project slug (lowercase, as published)."""
    slug = str(slug or "").strip().lower()
    return REPORTS_HUB + (slug + "/" if slug else "")

PILL_COLORS = {"pass": "#1a7f37", "fail": "#cf222e", "skip": "#6e7781", "info": "#1f6feb"}

CSS = """
:root { color-scheme: dark; --bg: var(--zh-bg); --bg-card: var(--zh-surface); --bg-raised: var(--zh-surface-muted); --fg: var(--zh-text); --muted: var(--zh-muted); --faint: var(--zh-faint); --line: var(--zh-line); --amber: var(--zh-amber); --orange: var(--zh-orange); --rose: var(--zh-rose); --rose-deep: var(--zh-rose-deep); }
* { box-sizing: border-box; }
.visually-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.skip-link { position: fixed; top: 10px; inset-inline-start: 10px; z-index: 100; padding: 10px 16px; border-radius: 8px; background: var(--amber); color: #15121A; font-weight: 700; transform: translateY(-300%); }
.skip-link:focus-visible { transform: none; text-decoration: none; }
h1, h2, h3 { text-wrap: balance; }
p, li { text-wrap: pretty; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 880px; margin: 0 auto; padding: 40px 16px 56px; }
main.wide { max-width: 1180px; }
header.brand { display: flex; align-items: center; gap: 12px; margin-bottom: 24px; flex-wrap: wrap; }
header.brand img { width: 24px; height: 24px; flex: none; border-radius: 6px; }
header.brand a { color: var(--fg); font-weight: 700; text-decoration: none; display: inline-flex; align-items: center; gap: 12px; }
header.brand a:hover { color: var(--amber); }
header.brand span { color: var(--faint); font-size: .9rem; }
nav.cross-nav { margin-inline-start: auto; display: inline-flex; border: 1px solid var(--line); border-radius: 999px; overflow: hidden; }
nav.cross-nav a { padding: 5px 14px; font-weight: 600; font-size: .9rem; color: var(--muted); }
nav.cross-nav a:hover { color: var(--fg); background: var(--bg-raised); }
nav.cross-nav a[aria-current="page"] { color: var(--amber); background: color-mix(in srgb, var(--amber) 16%, transparent); }
.rule { height: 3px; border: 0; border-radius: 2px; margin: 0 0 24px; background: linear-gradient(90deg, var(--amber), var(--orange), var(--rose), var(--rose-deep)); }
h1 { font-size: 1.6rem; margin: 0 0 6px; }
h2 { font-size: 1.25rem; margin: 1.6em 0 .5em; }
h3 { font-size: 1.05rem; margin: 1.3em 0 .4em; }
p.lede, .meta { color: var(--muted); }
.meta { font-size: .9rem; }
.badges img { margin-right: .4rem; vertical-align: middle; }
nav.switcher { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 24px; font-size: .9rem; align-items: center; }
nav.switcher a { color: var(--amber); text-decoration: none; padding: 4px 10px; border: 1px solid var(--line); border-radius: 999px; }
nav.switcher a:hover { border-color: var(--rose); }
nav.switcher span { color: var(--faint); }
ul.cards { list-style: none; padding: 0; margin: 0; display: grid; gap: 12px; }
.card { display: block; padding: 16px 20px; background: var(--bg-card); border: 1px solid var(--line); border-radius: 10px; color: inherit; text-decoration: none; }
a.card:hover, a.card:focus-visible { border-color: var(--rose); }
.card strong { color: var(--amber); }
.card .summary { display: block; color: var(--muted); font-size: .9rem; margin-top: 2px; }
.pill { display: inline-block; padding: .1rem .6rem; border-radius: 999px; font-size: .78rem; font-weight: 700; color: #fff; vertical-align: middle; }
.pill.pass { background: #1a7f37; } .pill.fail { background: #cf222e; } .pill.skip { background: #6e7781; } .pill.info { background: #1f6feb; }
a { color: var(--zh-rose-soft, var(--rose)); }
pre { background: var(--bg-raised); border: 1px solid var(--line); padding: 1rem; overflow: auto; border-radius: .6rem; white-space: pre-wrap; font-size: .84rem; direction: ltr; text-align: left; }
code { background: var(--bg-card); border-radius: .3rem; padding: .05rem .3rem; font-size: .9em; direction: ltr; overflow-wrap: anywhere; }
pre code { background: transparent; padding: 0; }
/* Tables: scroll wrapper + sticky headers keep wide report tables
   legible on small screens without losing header context. */
.table-wrap { overflow: auto; max-inline-size: 100%; margin: 1em 0; border: 1px solid var(--line); border-radius: .6rem; container-type: inline-size; }
.table-wrap table { margin: 0; }
table { border-collapse: separate; border-spacing: 0; }
th, td { border-inline-end: 1px solid var(--line); border-block-end: 1px solid var(--line); padding: .4rem .7rem; text-align: start; }
th:last-child, td:last-child { border-inline-end: 0; }
tbody tr:last-child :is(th, td) { border-block-end: 0; }
th { background: var(--bg-raised); }
thead th { position: sticky; top: 0; z-index: 2; }
tbody th { position: sticky; inset-inline-start: 0; z-index: 1; }
footer { margin-top: 40px; font-size: .85rem; color: var(--muted); }
footer a { color: var(--amber); }
.layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 28px; align-items: start; }
.layout > * { min-width: 0; }
@media (max-width: 820px) { .layout { grid-template-columns: 1fr; } nav.sidebar { position: static; max-height: none; } }
nav.sidebar { background: var(--bg-card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; font-size: .92rem; position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow: auto; }
nav.sidebar ul { list-style: none; padding-inline-start: 14px; margin: 4px 0; }
nav.sidebar > ul { padding-inline-start: 0; }
nav.sidebar a { color: var(--muted); text-decoration: none; }
nav.sidebar a:hover, nav.sidebar a.active { color: var(--rose); }
nav.sidebar .section { color: var(--faint); font-weight: 700; text-transform: uppercase; font-size: .75rem; letter-spacing: .04em; margin-top: 10px; }
.toc { background: var(--bg-raised); border: 1px solid var(--line); border-radius: 10px; padding: 10px 16px; font-size: .9rem; margin-bottom: 20px; }
.toc ul { list-style: none; padding-inline-start: 12px; margin: 4px 0; }
.toc > ul { padding-inline-start: 0; }
.toc a { color: var(--muted); text-decoration: none; }
.toc a:hover { color: var(--rose); }
.admonition { border: 1px solid var(--line); border-inline-start: 4px solid var(--amber); background: var(--bg-card); border-radius: 8px; padding: 10px 16px; margin: 1em 0; }
.admonition .admonition-title { font-weight: 700; color: var(--amber); margin: 0 0 .3em; }
.admonition.warning, .admonition.caution { border-inline-start-color: #cf222e; }
.admonition.warning .admonition-title, .admonition.caution .admonition-title { color: #ff7b72; }
.admonition.tip { border-inline-start-color: #1a7f37; }
.admonition.tip .admonition-title { color: #3ddc84; }
.headerlink { color: var(--faint); text-decoration: none; font-size: .8em; margin-inline-start: .3em; }
input.search { width: 100%; padding: .6rem .8rem; border-radius: 8px; border: 1px solid var(--line); background: var(--bg-card); color: var(--fg); font-size: 1rem; }
/* Prose links carry an underline so they are not identified by colour alone */
article a:not(.headerlink), main > p a, td a, footer a { text-decoration: underline; text-underline-offset: 2px; }
.codehilite { position: relative; }
.codehilite pre { white-space: pre; }
.copy-btn { position: absolute; top: .4rem; inset-inline-end: .4rem; padding: .25rem .6rem; border-radius: 6px; border: 1px solid var(--line); background: var(--bg-card); color: var(--muted); font-size: .78rem; cursor: pointer; }
.copy-btn:hover { color: var(--fg); border-color: var(--rose); }
@media print {
  :root { color-scheme: light; }
  body { background: #fff; color: #111; }
  nav.sidebar, nav.switcher, nav.cross-nav, .toc, .skip-link, .copy-btn, search, .rule { display: none; }
  .layout { grid-template-columns: 1fr; }
  main { max-width: none; padding: 0; }
  a { color: #111; }
  .card, .codehilite, pre, .table-wrap { break-inside: avoid; }
  pre, .codehilite, .card, nav.sidebar { background: #fff; border-color: #ccc; }
  th { background: #eee; }
  .pill { border: 1px solid #111; }
}
"""

# Pygments (.codehilite) token colors in the Sunset palette, mapped from the
# highlight.js section of the Documentations DocFX skin (main.css): keyword
# #ff7b72, title #d2a8ff, attr/number #79c0ff, string #a5d6ff, built-in
# #ffa657, comment #8b949e, name/tag #7ee787.
CODEHILITE_CSS = """
.codehilite { background: var(--zh-surface); border: 1px solid var(--zh-line); border-radius: .6rem; margin: 1em 0; }
.codehilite pre { background: transparent; border: 0; margin: 0; }
.codehilite .k, .codehilite .kc, .codehilite .kd, .codehilite .kn, .codehilite .kp, .codehilite .kr, .codehilite .kt, .codehilite .ow { color: #ff7b72; }
.codehilite .nf, .codehilite .fm, .codehilite .nc, .codehilite .nn, .codehilite .nd { color: #d2a8ff; }
.codehilite .na, .codehilite .mi, .codehilite .mf, .codehilite .mh, .codehilite .mo, .codehilite .il, .codehilite .o, .codehilite .nv, .codehilite .vc, .codehilite .vg, .codehilite .vi, .codehilite .nl { color: #79c0ff; }
.codehilite .s, .codehilite .s1, .codehilite .s2, .codehilite .sb, .codehilite .sc, .codehilite .sd, .codehilite .se, .codehilite .sh, .codehilite .si, .codehilite .sx, .codehilite .sr, .codehilite .ss, .codehilite .sa, .codehilite .dl { color: #a5d6ff; }
.codehilite .nb, .codehilite .bp, .codehilite .no, .codehilite .ne { color: #ffa657; }
.codehilite .c, .codehilite .c1, .codehilite .cm, .codehilite .cs, .codehilite .cp, .codehilite .cpf { color: #8b949e; }
.codehilite .nt, .codehilite .ni { color: #7ee787; }
.codehilite .gh { color: #79c0ff; font-weight: 700; }
.codehilite .gi { color: #aff5b4; background-color: #033a16; }
.codehilite .gd { color: #ffdcd7; background-color: #67060c; }
.codehilite .err { color: #ff7b72; }
.codehilite .ge { font-style: italic; }
.codehilite .gs { font-weight: 700; }
"""


def pill(status, label=None):
    status = (status or "info").lower()
    if status not in PILL_COLORS:
        status = "info"
    text = label if label is not None else status.upper()
    return f'<span class="pill {status}">{html.escape(str(text))}</span>'


def page(title, body, *, lang="en", direction="ltr", wide=False, extra_head="", description=""):
    main_cls = ' class="wide"' if wide else ""
    meta_desc = (f'\n  <meta name="description" content="{html.escape(description, quote=True)}">'
                 if description else "")
    return f"""<!doctype html>
<html lang="{html.escape(lang)}" dir="{html.escape(direction)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#15121A">{meta_desc}
  <title>{html.escape(title)}</title>
  <link rel="icon" href="{FAVICON}" sizes="48x48">
  <link rel="icon" type="image/png" sizes="32x32" href="https://hassanragai.dev/uikit/brand/logo/ribbon-tile-32.png">
  <link rel="apple-touch-icon" href="https://hassanragai.dev/uikit/brand/logo/ribbon-tile-180.png">
  <link rel="stylesheet" href="{SUNSET_CSS}">
  <style>{CSS}{CODEHILITE_CSS}</style>
{extra_head}</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <main id="content" tabindex="-1"{main_cls}>
{body}
  </main>
  <script>
  // Copy buttons on code blocks (progressive: only with the Clipboard API)
  if (navigator.clipboard && navigator.clipboard.writeText) {{
    document.querySelectorAll('.codehilite').forEach(function (box) {{
      var pre = box.querySelector('pre');
      if (!pre) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'copy-btn';
      btn.textContent = 'Copy';
      btn.addEventListener('click', function () {{
        navigator.clipboard.writeText(pre.innerText).then(function () {{
          btn.textContent = 'Copied';
          setTimeout(function () {{ btn.textContent = 'Copy'; }}, 1600);
        }});
      }});
      box.appendChild(btn);
    }});
  }}
  </script>
</body>
</html>
"""


def brand_header(section):
    """Brand row plus cross-navigation between the two sibling sites."""
    sites = (("BuildReports", "Build reports", REPORTS_HUB),
             ("Documentations", "Documentations", DOCS_HUB))
    links = []
    for key, label, href in sites:
        current = ' aria-current="page"' if key == section else ""
        links.append(f'<a href="{href}"{current}>{label}</a>')
    cross = ('<nav class="cross-nav" aria-label="Sites">' + "".join(links) + "</nav>")
    return f"""    <header class="brand">
      <a href="https://hassanragai.dev/"><img src="{RIBBON}" alt="" width="24" height="24">hassanragai.dev</a>
      <span>/ {html.escape(section)}</span>
      {cross}
    </header>
    <hr class="rule">"""


def switcher(base, current_branch=None, all_label="All versions", all_href=None):
    """Branch switcher links to <base>/dev|uat|prod/ plus an all-versions link."""
    base = base.rstrip("/")
    links = []
    for branch in ("Dev", "UAT", "Prod"):
        links.append(f'<a href="{base}/{branch.lower()}/">{branch}</a>')
    links.append(f'<a href="{html.escape(all_href or (base + "/"))}">{html.escape(all_label)}</a>')
    return ('    <nav class="switcher" aria-label="Branches">\n      <span>Branches:</span>\n      '
            + "\n      ".join(links) + "\n    </nav>")


def not_found_page(section, home_href="./"):
    body = f"""{brand_header(section)}
    <h1>Not found</h1>
    <p class="lede">This page is not part of the published site. <a href="{html.escape(home_href)}">Back to the index</a>.</p>"""
    return page(f"Not found — {section}", body)
