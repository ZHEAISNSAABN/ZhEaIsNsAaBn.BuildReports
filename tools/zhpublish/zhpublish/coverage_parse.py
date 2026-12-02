"""Parse a coverage percent from coverage.py JSON, Cobertura XML or OpenCover XML."""
import json
import pathlib
import xml.etree.ElementTree as ET


def parse_coverage_percent(path):
    """Return the coverage percent (0-100) from a coverage file, or None.

    Supported shapes:
      - coverage.py JSON: {"totals": {"percent_covered": 87.5, ...}}
      - Cobertura XML: <coverage line-rate="0.875" ...>
      - OpenCover XML: <CoverageSession><Summary sequenceCoverage="87.5" .../></CoverageSession>
    """
    p = pathlib.Path(path)
    if not p.exists():
        return None
    text = p.read_text(encoding="utf-8", errors="replace").strip()
    if not text:
        return None
    if text.startswith("{"):
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            return None
        totals = data.get("totals") or {}
        value = totals.get("percent_covered")
        if value is None:
            value = data.get("percent_covered")
        return float(value) if value is not None else None
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        return None
    # Cobertura: root <coverage line-rate="0.87">
    line_rate = root.attrib.get("line-rate")
    if line_rate is not None:
        try:
            return float(line_rate) * 100.0
        except ValueError:
            return None
    # OpenCover: <Summary sequenceCoverage="87.5" ...> anywhere in the tree.
    for elem in root.iter():
        value = elem.attrib.get("sequenceCoverage")
        if value is not None:
            try:
                return float(value)
            except ValueError:
                return None
    return None
