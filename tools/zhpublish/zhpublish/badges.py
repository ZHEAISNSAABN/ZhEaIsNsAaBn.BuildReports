"""Shields-style badge SVGs + endpoint JSON (schemaVersion 1).

Badges can carry two brand marks, both drawn from the Sunset palette
(the UiKit tokens), never external assets — an SVG loaded through
<img> cannot fetch outside resources:

- the brand ribbon (icon="brand"): a small Sunset-gradient ribbon
  swoosh, for first-party badges (e.g. the SlopThreshold rules badge);
- a status glyph: a check for pass, a cross for fail, drawn in the
  message segment so success/failure reads at a glance.
"""
import html
import json
import pathlib

from .theme import PILL_COLORS

BADGE_COLORS = dict(PILL_COLORS)

# Sunset tokens (UiKit themes/sunset.css).
_SUNSET = ("#FBBF24", "#FB923C", "#FB7185")

# The brand ribbon: two overlapping swooshes in the Sunset gradient,
# drawn on a 14x14 grid. Generated from the brand palette so badges
# stay self-contained (no external image fetch inside <img> SVGs).
_BRAND_MARK = (
    '<defs><linearGradient id="zh-sunset" x1="0" y1="0" x2="1" y2="1">'
    f'<stop offset="0" stop-color="{_SUNSET[0]}"/>'
    f'<stop offset="0.52" stop-color="{_SUNSET[1]}"/>'
    f'<stop offset="1" stop-color="{_SUNSET[2]}"/>'
    "</linearGradient></defs>"
    '<path d="M1 10 C4 3, 7 3, 10 6 C11.5 7.5, 13 8, 13 8 L13 11 '
    'C10 11, 8.5 9.5, 7 8 C5.5 6.5, 3 7, 1 13 Z" fill="url(#zh-sunset)"/>'
    '<path d="M1 13 C3 7, 5.5 6.5, 7 8 C8.5 9.5, 10 11, 13 11 L13 13 '
    'C10 13, 8 12, 6.5 10.5 C5 9, 3 10, 1 13 Z" fill="url(#zh-sunset)" opacity="0.55"/>'
)

# Status glyphs on a 10x10 grid, white on the status colour.
_STATUS_GLYPHS = {
    "pass": '<path d="M1.5 5.5 L4 8 L8.5 2" fill="none" stroke="#fff" '
            'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    "fail": '<path d="M2 2 L8 8 M8 2 L2 8" fill="none" stroke="#fff" '
            'stroke-width="1.8" stroke-linecap="round"/>',
}


def badge_svg(label, message, status, icon=None):
    color = BADGE_COLORS.get((status or "info").lower(), BADGE_COLORS["info"])
    label = str(label)
    message = str(message)
    brand = icon == "brand"
    glyph = _STATUS_GLYPHS.get((status or "").lower())
    label_w = 7 * len(label) + 12 + (18 if brand else 0)
    msg_w = 7 * len(message) + 12 + (14 if glyph else 0)
    total = label_w + msg_w
    label_x = label_w // 2 + (9 if brand else 0)
    msg_x = label_w + msg_w // 2 + (7 if glyph else 0)
    brand_svg = f'<g transform="translate(3,3)">{_BRAND_MARK}</g>' if brand else ""
    glyph_svg = (f'<g transform="translate({label_w + 4},5)">{glyph}</g>'
                 if glyph else "")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{total}" height="20" role="img" aria-label="{html.escape(label)}: {html.escape(message)}">
<title>{html.escape(label)}: {html.escape(message)}</title>
<rect width="{label_w}" height="20" fill="#24292f"/>
<rect x="{label_w}" width="{msg_w}" height="20" fill="{color}"/>
{brand_svg}{glyph_svg}<text x="{label_x}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">{html.escape(label)}</text>
<text x="{msg_x}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">{html.escape(message)}</text>
</svg>
"""


def badge_json(label, message, status):
    color = BADGE_COLORS.get((status or "info").lower(), BADGE_COLORS["info"])
    return {"schemaVersion": 1, "label": str(label), "message": str(message), "color": color}


def write_badge(out_dir, slug, label, message, status, icon=None):
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{slug}.svg").write_text(badge_svg(label, message, status, icon=icon), encoding="utf-8")
    (out / f"{slug}.json").write_text(json.dumps(badge_json(label, message, status)), encoding="utf-8")
