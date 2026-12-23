"""Build data/localities.json and data/map.json from the files in raw/.

Run: .venv/Scripts/python build_data.py
Sources: CBS bycode2025.xlsx, geoBoundaries ISR ADM1 (© OpenStreetMap contributors, ODbL),
Natural Earth 10m countries / disputed areas / lakes (public domain).
"""
import json
import re
import openpyxl
from pyproj import Transformer
from shapely.geometry import shape, mapping, box, Point, MultiPolygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

BBOX = box(22, 24, 48, 39)          # lon/lat window drawn on the map
SIMPLIFY = 0.002                              # degrees (~200 m); outlines only
itm = Transformer.from_crs(2039, 4326, always_xy=True)

# district code -> (id, Hebrew, English)
DISTRICTS = {1: ("jer", "ירושלים", "Jerusalem"), 2: ("north", "הצפון", "North"),
             3: ("haifa", "חיפה", "Haifa"), 4: ("center", "המרכז", "Center"),
             5: ("ta", "תל אביב", "Tel Aviv"), 6: ("south", "הדרום", "South"),
             7: ("js", "יהודה ושומרון", "Judea & Samaria")}
GB_NAMES = {"Jerusalem District": 1, "Northern District": 2, "Haifa": 3,
            "Central District": 4, "Tel Aviv": 5, "Southern District": 6}


def kind(pop, auth, code):
    if pop >= 100_000: return "big"
    if auth == 1: return "city"          # עירייה
    if auth == 2: return "town"          # מועצה מקומית
    if code in (330, 193): return "kibbutz"
    if code in (310, 320, 191, 192): return "moshav"
    if code == 370: return "community"
    return "village"


def localities():
    ws = openpyxl.load_workbook("raw/bycode2025.xlsx", read_only=True).active
    out = []
    for r in list(ws.iter_rows(values_only=True))[1:]:
        code = r[18]
        if not code or not 120 <= code <= 450:   # CBS "localities"; skips tribes, places, job centres
            continue
        c = str(r[20]).zfill(12)
        lon, lat = itm.transform(int(c[:6]), int(c[6:]))
        en = (r[25] or (r[2] or "").title()).strip()
        en = re.sub(r"(?<=\S)\(", " (", en)               # "Gat(Qibbuz)" -> "Gat (Qibbuz)"
        he = re.sub(r" -(?=\S)", "-", r[0].strip())       # "תל אביב -יפו" -> "תל אביב-יפו"
        if he == "צוחר": en = "Tzohar"                   # CBS spells it Zohar, same as another moshav
        out.append({"id": r[1], "he": he, "en": en, "lon": round(lon, 5), "lat": round(lat, 5),
                    "pop": r[12], "region": DISTRICTS[r[3]][0], "kind": kind(r[12], r[29], code)})
    return out


def feat(geom, **props):
    g = geom.simplify(SIMPLIFY, preserve_topology=True)
    polys = [p for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon"]
    # d3-geo needs clockwise outer rings, otherwise it fills the whole globe
    return {"type": "Feature", "properties": props,
            "geometry": mapping(MultiPolygon([orient(p, -1.0) for p in polys]))}


def load(f):
    return json.load(open(f, encoding="utf-8"))["features"]


def build_map(locs):
    regions = {}
    for f in load("raw/geoBoundaries-ISR-ADM1.geojson"):
        regions[GB_NAMES[f["properties"]["shapeName"]]] = shape(f["geometry"]).buffer(0)
    disputed = {f["properties"]["NAME"]: shape(f["geometry"]).buffer(0)
                for f in load("raw/ne_10m_admin_0_disputed_areas.geojson")}
    # geoBoundaries ADM1 leaves the Golan out; CBS counts it in the North district.
    regions[2] = unary_union([regions[2], disputed["Golan Heights"], disputed["Shebaa Farms"]])
    israel = unary_union(list(regions.values()))
    # The two sources' borders don't match exactly: close the slivers between them.
    wb = disputed["West Bank"]
    closed = unary_union([israel, wb]).buffer(0.04).buffer(-0.04)
    regions[7] = unary_union([wb, closed.intersection(wb.buffer(0.08))]).difference(israel)

    # Fix shapes so every dot sits inside its own district: steal a small disc from the neighbour.
    by_code = {v[0]: k for k, v in DISTRICTS.items()}
    moved = 0
    for l in locs:
        p, rc = Point(l["lon"], l["lat"]), by_code[l["region"]]
        if not regions[rc].contains(p):
            disc = p.buffer(0.01)
            for k in regions:
                regions[k] = regions[k].difference(disc)
            regions[rc] = regions[rc].union(disc)
            moved += 1
    print(f"dots outside their district shape, patched: {moved}")

    land = unary_union(list(regions.values()))
    neighbours = []
    for f in load("raw/ne_10m_admin_0_countries.geojson"):
        g = shape(f["geometry"]).buffer(0).intersection(BBOX).difference(land)
        if not g.is_empty and f["properties"]["ADMIN"] != "Israel":
            neighbours.append(feat(g, name=f["properties"]["NAME"]))
    gaza = disputed["Gaza"].difference(land)
    neighbours.append(feat(gaza, name="Gaza"))
    lakes = [feat(shape(f["geometry"]).intersection(BBOX), name=f["properties"]["name"])
             for f in load("raw/ne_10m_lakes.geojson")
             if shape(f["geometry"]).intersects(BBOX)]
    return {"bbox": BBOX.bounds,
            "regions": [feat(regions[k], id=v[0], he=v[1], en=v[2]) for k, v in DISTRICTS.items()],
            "neighbours": neighbours, "lakes": lakes}


if __name__ == "__main__":
    locs = localities()
    assert len(locs) == 1224, len(locs)
    tlv = next(l for l in locs if l["id"] == 5000)       # Tel Aviv-Yafo
    assert abs(tlv["lat"] - 32.08) < 0.05 and abs(tlv["lon"] - 34.78) < 0.05, tlv
    m = build_map(locs)
    json.dump(locs, open("data/localities.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump(m, open("data/map.json", "w", encoding="utf-8"), separators=(",", ":"))
    from collections import Counter
    print(len(locs), Counter(l["kind"] for l in locs))
