"""Build data/localities.json, data/map.json and data/areas.json from the files in raw/.

Run: .venv/Scripts/python build_data.py
Sources: CBS bycode2025.xlsx, geoBoundaries ISR ADM1 (© OpenStreetMap contributors, ODbL),
Ministry of Transport accid_muni.zip (locality borders, data.gov.il accidents_municipal; download it in a browser),
raw/osm_js.json (unofficial Judea & Samaria borders, OpenStreetMap, ODbL; Overpass query in osm_js.overpassql),
Natural Earth 10m countries / disputed areas / lakes (public domain).
"""
import json
import re
import openpyxl
import shapefile
import shapely
from pyproj import Transformer
from shapely.geometry import shape, mapping, box, Point, MultiPolygon, Polygon, LineString
from shapely.geometry.polygon import orient
from shapely.ops import unary_union, polygonize

BBOX = box(22, 24, 48, 39)          # lon/lat window drawn on the map
SIMPLIFY = 0.002                              # degrees (~200 m); outlines only
itm = Transformer.from_crs(2039, 4326, always_xy=True)
to_itm = Transformer.from_crs(4326, 2039, always_xy=True)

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

    def close_gap(g, width):
        """Grow a neighbour over the thin strip left between its source's border and ours."""
        gap = unary_union([g, land]).buffer(width).buffer(-width)
        return unary_union([g, gap.intersection(g.buffer(2 * width)).intersection(box(33, 29, 37, 34).difference(box(34.91, 29, 35.1, 29.57)))]).difference(land)

    neighbours = []
    for f in load("raw/ne_10m_admin_0_countries.geojson"):
        g = shape(f["geometry"]).buffer(0).intersection(BBOX).difference(land)
        if not g.is_empty and f["properties"]["ADMIN"] != "Israel":
            if g.distance(land) < 0.05:
                g = close_gap(g, 0.03)            # box above keeps the Gulf of Eilat open
            neighbours.append(feat(g, name=f["properties"]["NAME"]))
    gaza = close_gap(disputed["Gaza"].difference(land), 0.025)
    neighbours.append(feat(gaza, name="Gaza"))
    lakes = [feat(shape(f["geometry"]).intersection(BBOX), name=f["properties"]["name"])
             for f in load("raw/ne_10m_lakes.geojson")
             if shape(f["geometry"]).intersects(BBOX)]
    return {"bbox": BBOX.bounds,
            "regions": [feat(regions[k], id=v[0], he=v[1], en=v[2]) for k, v in DISTRICTS.items()],
            "neighbours": neighbours, "lakes": lakes}


def build_areas(locs):
    """Official border of each locality that has one, as GeoJSON features with the CBS code as id."""
    ids, codes, geoms = {l["id"] for l in locs}, [], []
    for sr in shapefile.Reader("raw/accid_muni.zip").iterShapeRecords():
        codes.append(int(sr.record["CITYCODE"]))
        geoms.append(shapely.make_valid(shape(sr.shape.__geo_interface__)))
    parts = {}
    for c, g in zip(codes, shapely.coverage_simplify(geoms, 40)):   # 40 m; shared borders stay shared
        if c in ids:
            parts.setdefault(c, []).append(g)
    official = set(parts)
    parts.update({c: [g] for c, g in osm_areas(locs, official).items()})
    out = []
    # biggest first, so a small place inside a bigger one stays on top and clickable
    for c, gs in sorted(parts.items(), key=lambda x: -sum(g.area for g in x[1])):
        g = shapely.transform(unary_union(gs), lambda x, y: itm.transform(x, y), interleaved=False)
        polys = [orient(p, -1.0) for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon"]
        ring = lambda r: [[round(x, 4), round(y, 4)] for x, y in r.coords]
        out.append({"type": "Feature", "id": c, "properties": {} if c in official else {"osm": 1}, "geometry": {"type": "MultiPolygon", "coordinates":
                    [[ring(p.exterior), *map(ring, p.interiors)] for p in polys]}})
    return out


# CBS name -> OpenStreetMap name, where they differ
OSM_NAMES = {"אספר": ["מיצד"], "גבעות הרואה": ["גבעת הראל"], "חגי": ["בית חגי"], "טנא": ["טנא עומרים"],
             "ענב": ["עינב"], "קדר": ["קידר"], "שער שומרון": ["שערי תקוה", "עץ אפרים"]}


def heb(s):
    """Hebrew letters only, with doubled yod/vav folded, so spelling variants match."""
    return re.sub("[^א-ת]", "", s or "").replace("יי", "י").replace("וו", "ו")


def osm_geom(e):
    def rings(role):
        ways = [LineString([(p["lon"], p["lat"]) for p in m["geometry"]]) for m in e["members"]
                if m["type"] == "way" and len(m.get("geometry") or []) > 1 and (m.get("role") or "outer") == role]
        return unary_union(list(polygonize(unary_union(ways)))) if ways else Polygon()
    if e["type"] == "way":
        pts = [(p["lon"], p["lat"]) for p in e["geometry"]]
        g = Polygon(pts) if len(pts) > 3 and pts[0] == pts[-1] else Polygon()
    else:
        g = rings("outer").difference(rings("inner"))
    return shapely.transform(shapely.make_valid(g), to_itm.transform, interleaved=False)


def osm_areas(locs, have):
    """Unofficial OpenStreetMap shapes for places without an official border (Judea & Samaria).
    Prefers the municipal boundary; otherwise the mapped built-up area."""
    shapes = []
    for e in json.load(open("raw/osm_js.json", encoding="utf-8"))["elements"]:
        t = e["tags"]
        rank = 0 if t.get("boundary") == "administrative" else 1 if t.get("place") or t.get("landuse") or t.get("boundary") == "place" else None
        names = {heb(n) for k in ("name", "name:he", "alt_name", "alt_name:he", "official_name", "official_name:he", "old_name:he") for n in t.get(k, "").split(";")} - {""}
        if rank is not None and names:
            shapes.append((names, rank, e))
    out = {}
    for l in locs:
        if l["region"] != "js" or l["id"] in have:
            continue
        p, picked = Point(*to_itm.transform(l["lon"], l["lat"])), []
        for name in OSM_NAMES.get(l["he"], [l["he"]]):
            c = [(rank, osm_geom(e)) for names, rank, e in shapes if heb(name) in names]
            limit = 3000 if len(OSM_NAMES.get(l["he"], [])) > 1 else 600     # metres from the CBS point
            c = [(rank, g.distance(p) > 100, -g.area, g) for rank, g in c if not g.is_empty and g.distance(p) < limit]
            if c:
                # far municipal scraps lose to a built-up area that is on the point
                picked.append(min(c, key=lambda x: (x[1], x[0], x[2]))[3])
        if picked:
            out[l["id"]] = unary_union(picked).simplify(15)
    return out


if __name__ == "__main__":
    locs = localities()
    assert len(locs) == 1224, len(locs)
    tlv = next(l for l in locs if l["id"] == 5000)       # Tel Aviv-Yafo
    assert abs(tlv["lat"] - 32.08) < 0.05 and abs(tlv["lon"] - 34.78) < 0.05, tlv
    m = build_map(locs)
    json.dump(locs, open("data/localities.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump(m, open("data/map.json", "w", encoding="utf-8"), separators=(",", ":"))
    areas = build_areas(locs)
    assert sum(not a["properties"] for a in areas) == 1057
    print("OpenStreetMap borders:", sum("osm" in a["properties"] for a in areas))
    json.dump(areas, open("data/areas.json", "w", encoding="utf-8"), separators=(",", ":"))
    from collections import Counter
    print(len(locs), Counter(l["kind"] for l in locs))
