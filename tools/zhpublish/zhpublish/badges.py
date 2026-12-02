"""Shields-style badge SVGs + endpoint JSON (schemaVersion 1)."""
import html
import json
import pathlib

from .theme import PILL_COLORS

BADGE_COLORS = dict(PILL_COLORS)


def badge_svg(label, message, status):
    color = BADGE_COLORS.get((status or "info").lower(), BADGE_COLORS["info"])
    label = str(label)
    message = str(message)
    label_w = 7 * len(label) + 12
    msg_w = 7 * len(message) + 12
    total = label_w + msg_w
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{total}" height="20" role="img" aria-label="{html.escape(label)}: {html.escape(message)}">
<title>{html.escape(label)}: {html.escape(message)}</title>
<rect width="{label_w}" height="20" fill="#24292f"/>
<rect x="{label_w}" width="{msg_w}" height="20" fill="{color}"/>
<text x="{label_w // 2}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">{html.escape(label)}</text>
<text x="{label_w + msg_w // 2}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">{html.escape(message)}</text>
</svg>
"""


def badge_json(label, message, status):
    color = BADGE_COLORS.get((status or "info").lower(), BADGE_COLORS["info"])
    return {"schemaVersion": 1, "label": str(label), "message": str(message), "color": color}


def write_badge(out_dir, slug, label, message, status):
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{slug}.svg").write_text(badge_svg(label, message, status), encoding="utf-8")
    (out / f"{slug}.json").write_text(json.dumps(badge_json(label, message, status)), encoding="utf-8")
