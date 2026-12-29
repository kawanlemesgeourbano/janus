"""Controlled geospatial analysis tools for JanusAI.

Works in two modes:
1. Standalone (always available): reads GeoJSON/CSV natively in pure Python, and
   also GPKG/SHP/FGB/XLSX when geopandas/shapely/pyogrio/pandas are installed.
2. Live QGIS (`janus_qgis_bridge`): queries layers and features directly from an
   open QGIS Desktop session via authenticated loopback.

Security invariants:
- No arbitrary Python execution (`eval`/`exec`/shell).
- Read-only by default; `export_results` requires `permission_profile != 'read_only'`
  and explicit confirmation, and writes only to new files in the isolated export directory.
- Original user files are never overwritten or mutated.
"""

from __future__ import annotations

import csv
import json
import math
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .qgis_client import QgisBridgeClient

ALLOWED_VECTOR_EXTS = frozenset({".geojson", ".json", ".gpkg", ".shp", ".fgb"})
ALLOWED_TABLE_EXTS = frozenset({".csv", ".tsv"})
MAX_FEATURES_RETURNED = 5000
EARTH_RADIUS_M = 6_371_008.8


def _try_import_geopandas() -> tuple[Any, Any]:
    try:
        import geopandas as gpd  # type: ignore[import-not-found]
        import shapely  # type: ignore[import-not-found]

        return gpd, shapely
    except Exception:
        return None, None


def _validate_existing_file(path_str: str, allowed_exts: frozenset[str]) -> Path:
    if not path_str or "\0" in path_str or len(path_str) > 500:
        raise ValueError("Caminho de arquivo inválido.")
    path = Path(path_str).expanduser()
    if path.is_symlink():
        raise ValueError("Links simbólicos não são permitidos por segurança.")
    resolved = path.resolve()
    if not resolved.exists() or not resolved.is_file():
        raise FileNotFoundError(f"Arquivo não encontrado: {resolved}")
    if resolved.suffix.lower() not in allowed_exts:
        raise ValueError(f"Formato não suportado ({resolved.suffix}). Permitidos: {', '.join(sorted(allowed_exts))}")
    return resolved


def _is_geographic_crs(crs_str: str) -> bool:
    u = (crs_str or "").upper()
    return "4326" in u or "4674" in u or "CRS84" in u or "WGS" in u or "SIRGAS 2000" == u.strip()


def _ring_area_planar(ring: list[list[float]]) -> float:
    if len(ring) < 4:
        return 0.0
    total = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = float(ring[i][0]), float(ring[i][1])
        x2, y2 = float(ring[i + 1][0]), float(ring[i + 1][1])
        total += x1 * y2 - x2 * y1
    return abs(total) * 0.5


def _ring_perimeter_planar(ring: list[list[float]]) -> float:
    if len(ring) < 2:
        return 0.0
    total = 0.0
    for i in range(len(ring) - 1):
        dx = float(ring[i + 1][0]) - float(ring[i][0])
        dy = float(ring[i + 1][1]) - float(ring[i][1])
        total += math.hypot(dx, dy)
    return total


def _ring_area_geodesic(ring: list[list[float]]) -> float:
    """Spherical excess approximation in m² for WGS84/SIRGAS2000 lon/lat rings."""
    if len(ring) < 4:
        return 0.0
    total = 0.0
    for i in range(len(ring) - 1):
        lon1, lat1 = math.radians(float(ring[i][0])), math.radians(float(ring[i][1]))
        lon2, lat2 = math.radians(float(ring[i + 1][0])), math.radians(float(ring[i + 1][1]))
        total += (lon2 - lon1) * (2.0 + math.sin(lat1) + math.sin(lat2))
    return abs(total) * (EARTH_RADIUS_M ** 2) * 0.5


def _ring_perimeter_geodesic(ring: list[list[float]]) -> float:
    """Haversine perimeter in meters for lon/lat rings."""
    if len(ring) < 2:
        return 0.0
    total = 0.0
    for i in range(len(ring) - 1):
        lon1, lat1 = math.radians(float(ring[i][0])), math.radians(float(ring[i][1]))
        lon2, lat2 = math.radians(float(ring[i + 1][0])), math.radians(float(ring[i + 1][1]))
        dlat = lat2 - lat1
        dlon = lon2 - lon1
        a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
        total += 2.0 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(max(0.0, a))))
    return total


def _geom_area_perimeter(geom: dict[str, Any] | None, geographic: bool) -> tuple[float, float]:
    if not isinstance(geom, dict):
        return 0.0, 0.0
    gtype = geom.get("type")
    coords = geom.get("coordinates") or []
    area_fn = _ring_area_geodesic if geographic else _ring_area_planar
    perim_fn = _ring_perimeter_geodesic if geographic else _ring_perimeter_planar

    if gtype == "Polygon" and coords:
        area = area_fn(coords[0]) - sum(area_fn(hole) for hole in coords[1:])
        perim = sum(perim_fn(r) for r in coords)
        return max(0.0, area), perim
    if gtype == "MultiPolygon":
        total_area = 0.0
        total_perim = 0.0
        for poly in coords:
            if poly:
                total_area += max(0.0, area_fn(poly[0]) - sum(area_fn(hole) for hole in poly[1:]))
                total_perim += sum(perim_fn(r) for r in poly)
        return total_area, total_perim
    if gtype == "LineString":
        return 0.0, perim_fn(coords)
    if gtype == "MultiLineString":
        return 0.0, sum(perim_fn(line) for line in coords)
    return 0.0, 0.0


def _segments_intersect(p1: tuple[float, float], p2: tuple[float, float], p3: tuple[float, float], p4: tuple[float, float]) -> bool:
    def _orient(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]) -> float:
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    o1 = _orient(p1, p2, p3)
    o2 = _orient(p1, p2, p4)
    o3 = _orient(p3, p4, p1)
    o4 = _orient(p3, p4, p2)
    return (o1 * o2 < 0) and (o3 * o4 < 0)


def _ring_has_self_intersection(ring: list[list[float]]) -> bool:
    n = len(ring) - 1
    if n < 4:
        return False
    segs = [((float(ring[i][0]), float(ring[i][1])), (float(ring[i + 1][0]), float(ring[i + 1][1]))) for i in range(n)]
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if _segments_intersect(segs[i][0], segs[i][1], segs[j][0], segs[j][1]):
                return True
    return False


def _validate_geojson_geometry(geom: dict[str, Any] | None) -> str | None:
    """Return None if valid, or a Portuguese diagnostic reason if invalid."""
    if geom is None:
        return "Geometria nula"
    if not isinstance(geom, dict) or not geom.get("type"):
        return "Estrutura geométrica inválida"
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if not coords:
        return "Geometria vazia"
    if gtype == "Polygon":
        for idx, ring in enumerate(coords):
            if not isinstance(ring, list) or len(ring) < 4:
                return f"Anel {idx} com menos de 4 vértices"
            if ring[0] != ring[-1]:
                return f"Anel {idx} não está fechado"
            if _ring_has_self_intersection(ring):
                return f"Auto-interseção detectada no anel {idx}"
    elif gtype == "MultiPolygon":
        for p_idx, poly in enumerate(coords):
            err = _validate_geojson_geometry({"type": "Polygon", "coordinates": poly})
            if err:
                return f"Polígono {p_idx}: {err}"
    return None


def _bbox_of_geom(geom: dict[str, Any] | None) -> tuple[float, float, float, float] | None:
    if not isinstance(geom, dict):
        return None
    xs: list[float] = []
    ys: list[float] = []

    def _walk(node: Any) -> None:
        if isinstance(node, list) and node:
            if isinstance(node[0], (int, float)) and len(node) >= 2:
                xs.append(float(node[0]))
                ys.append(float(node[1]))
            else:
                for child in node:
                    _walk(child)

    _walk(geom.get("coordinates"))
    if not xs:
        return None
    return (min(xs), min(ys), max(xs), max(ys))


def _clip_polygon_sutherland_hodgman(subject: list[tuple[float, float]], clip: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Compute intersection polygon for convex/simple polygons in pure Python fallback."""

    def _inside(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float], sign: float) -> bool:
        return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) * sign >= -1e-12

    def _intersect(p1: tuple[float, float], p2: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> tuple[float, float]:
        dc = (a[0] - b[0], a[1] - b[1])
        dp = (p1[0] - p2[0], p1[1] - p2[1])
        n1 = a[0] * b[1] - a[1] * b[0]
        n2 = p1[0] * p2[1] - p1[1] * p2[0]
        denom = dc[0] * dp[1] - dc[1] * dp[0]
        if abs(denom) < 1e-15:
            return p2
        return ((n1 * dp[0] - n2 * dc[0]) / denom, (n1 * dp[1] - n2 * dc[1]) / denom)

    # Determine clip orientation (CCW = +1, CW = -1)
    signed = sum(clip[i][0] * clip[(i + 1) % len(clip)][1] - clip[(i + 1) % len(clip)][0] * clip[i][1] for i in range(len(clip)))
    sign = 1.0 if signed >= 0 else -1.0

    output = list(subject)
    for i in range(len(clip)):
        a = clip[i]
        b = clip[(i + 1) % len(clip)]
        inp = output
        output = []
        if not inp:
            break
        s = inp[-1]
        for e in inp:
            if _inside(e, a, b, sign):
                if not _inside(s, a, b, sign):
                    output.append(_intersect(s, e, a, b))
                output.append(e)
            elif _inside(s, a, b, sign):
                output.append(_intersect(s, e, a, b))
            s = e
    return output


def _extract_outer_ring(geom: dict[str, Any] | None) -> list[tuple[float, float]] | None:
    if not isinstance(geom, dict):
        return None
    gtype = geom.get("type")
    coords = geom.get("coordinates") or []
    ring = None
    if gtype == "Polygon" and coords and len(coords[0]) >= 4:
        ring = coords[0][:-1]
    elif gtype == "MultiPolygon" and coords and coords[0] and len(coords[0][0]) >= 4:
        ring = coords[0][0][:-1]
    if not ring:
        return None
    return [(float(p[0]), float(p[1])) for p in ring]


def _feature_id(feature: dict[str, Any], idx: int, id_field: str | None = None) -> str:
    props = feature.get("properties") or {}
    if id_field and id_field in props and props[id_field] is not None:
        return str(props[id_field])
    for candidate in ("id", "lote", "codigo", "inscricao", "fid", "ID", "LOTE", "CODIGO"):
        if candidate in props and props[candidate] is not None:
            return str(props[candidate])
    if feature.get("id") is not None:
        return str(feature["id"])
    return str(idx + 1)


def _load_vector_dataset(
    *,
    source_path: str | None = None,
    layer_name: str | None = None,
    qgis_client: QgisBridgeClient | None = None,
) -> dict[str, Any]:
    """Load vector features into a normalized dict: {source, layer, crs, features, engine}."""
    if source_path:
        path = _validate_existing_file(source_path, ALLOWED_VECTOR_EXTS)
        ext = path.suffix.lower()
        if ext in (".geojson", ".json"):
            raw = json.loads(path.read_text(encoding="utf-8"))
            if raw.get("type") != "FeatureCollection" or not isinstance(raw.get("features"), list):
                raise ValueError("Arquivo GeoJSON deve ser uma FeatureCollection válida.")
            crs = "EPSG:4326"
            if isinstance(raw.get("crs"), dict):
                crs = str(raw["crs"].get("properties", {}).get("name", "EPSG:4326"))
            return {
                "source": str(path),
                "layer": layer_name or path.stem,
                "crs": crs,
                "features": raw["features"][:MAX_FEATURES_RETURNED],
                "engine": "standalone-geojson",
            }
        gpd, _ = _try_import_geopandas()
        if gpd is None:
            raise RuntimeError(
                f"Leitura de arquivos {ext} requer GeoPandas/PyOGRIO instalados no venv isolado do JanusAI."
            )
        gdf = gpd.read_file(path, layer=layer_name) if layer_name else gpd.read_file(path)
        crs = str(gdf.crs) if gdf.crs is not None else "Desconhecido"
        fc = json.loads(gdf.head(MAX_FEATURES_RETURNED).to_json())
        return {
            "source": str(path),
            "layer": layer_name or path.stem,
            "crs": crs,
            "features": fc.get("features", []),
            "engine": "standalone-geopandas",
        }

    if layer_name and qgis_client is not None:
        fc = qgis_client.get_layer_geojson(layer_name, limit=MAX_FEATURES_RETURNED)
        return {
            "source": f"qgis://{layer_name}",
            "layer": layer_name,
            "crs": str(fc.get("crs", "EPSG:4326")),
            "features": list(fc.get("features", [])),
            "engine": "qgis_bridge",
        }

    raise ValueError("Informe `source_path` (arquivo vetorial) ou `layer_name` (camada do QGIS conectado).")


class JanusGeoToolchain:
    """Executes the 9 controlled geospatial tools with validation and safety gates."""

    def __init__(self, *, data_dir: Path | None = None, qgis_client: QgisBridgeClient | None = None) -> None:
        self.data_dir = data_dir or Path(os.environ.get("JANUS_AI_DATA_DIR", Path.cwd()))
        self.qgis = qgis_client or QgisBridgeClient()
        self.loaded_sources: list[str] = []

    def _exports_dir(self) -> Path:
        out = self.data_dir / "exports"
        out.mkdir(parents=True, exist_ok=True)
        return out

    def register_source(self, source_path: str) -> dict[str, Any]:
        resolved = _validate_existing_file(source_path, ALLOWED_VECTOR_EXTS | ALLOWED_TABLE_EXTS)
        s = str(resolved)
        if s not in self.loaded_sources:
            self.loaded_sources.append(s)
        return {"ok": True, "source": s, "loaded_sources": list(self.loaded_sources)}

    def execute(
        self,
        *,
        tool_name: str,
        args: dict[str, Any],
        permission_profile: str = "read_only",
        confirmed: bool = False,
    ) -> dict[str, Any]:
        dispatch = {
            "list_sources_and_layers": self.list_sources_and_layers,
            "inspect_layer_properties": self.inspect_layer_properties,
            "count_features": self.count_features,
            "calculate_area_perimeter": self.calculate_area_perimeter,
            "validate_geometries": self.validate_geometries,
            "detect_overlaps": self.detect_overlaps,
            "compare_attributes": self.compare_attributes,
            "build_divergence_table": self.build_divergence_table,
            "export_results": self.export_results,
        }
        fn = dispatch.get(tool_name)
        if fn is None:
            raise ValueError(f"Ferramenta desconhecida ou não permitida: {tool_name}")

        if tool_name == "export_results":
            if permission_profile == "read_only":
                raise PermissionError(
                    "Exportação bloqueada no perfil 'Somente leitura'. Altere o perfil para 'Exportação segura' e confirme a operação."
                )
            if not confirmed:
                raise PermissionError("Exportação exige confirmação explícita do usuário antes de gravar o arquivo.")

        return fn(args)

    def list_sources_and_layers(self, args: dict[str, Any]) -> dict[str, Any]:
        qgis_info = self.qgis.status()
        qgis_layers: list[dict[str, Any]] = []
        if qgis_info.get("connected"):
            try:
                qgis_layers = self.qgis.list_layers()
            except ConnectionError:
                qgis_layers = []

        file_sources = list(self.loaded_sources)
        extra = args.get("source_path")
        if isinstance(extra, str) and extra.strip():
            resolved = str(_validate_existing_file(extra.strip(), ALLOWED_VECTOR_EXTS | ALLOWED_TABLE_EXTS))
            if resolved not in file_sources:
                file_sources.append(resolved)

        return {
            "ok": True,
            "tool": "list_sources_and_layers",
            "qgis": qgis_info,
            "qgis_layers": qgis_layers,
            "local_sources": file_sources,
        }

    def inspect_layer_properties(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = _load_vector_dataset(
            source_path=args.get("source_path"),
            layer_name=args.get("layer_name"),
            qgis_client=self.qgis,
        )
        features = ds["features"]
        geom_types = sorted({(f.get("geometry") or {}).get("type", "Null") for f in features})
        field_types: dict[str, str] = {}
        minx = miny = float("inf")
        maxx = maxy = float("-inf")
        for f in features:
            for k, v in (f.get("properties") or {}).items():
                if k not in field_types and v is not None:
                    field_types[k] = type(v).__name__
            bb = _bbox_of_geom(f.get("geometry"))
            if bb:
                minx, miny = min(minx, bb[0]), min(miny, bb[1])
                maxx, maxy = max(maxx, bb[2]), max(maxy, bb[3])
        bbox = [round(minx, 6), round(miny, 6), round(maxx, 6), round(maxy, 6)] if minx != float("inf") else None
        return {
            "ok": True,
            "tool": "inspect_layer_properties",
            "source": ds["source"],
            "layer": ds["layer"],
            "engine": ds["engine"],
            "crs": ds["crs"],
            "feature_count": len(features),
            "geometry_types": geom_types,
            "fields": field_types,
            "bbox": bbox,
        }

    def count_features(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = _load_vector_dataset(
            source_path=args.get("source_path"),
            layer_name=args.get("layer_name"),
            qgis_client=self.qgis,
        )
        group_by = args.get("group_by")
        breakdown: dict[str, int] = {}
        if isinstance(group_by, str) and group_by.strip():
            key = group_by.strip()
            for f in ds["features"]:
                val = str((f.get("properties") or {}).get(key, "(vazio)"))
                breakdown[val] = breakdown.get(val, 0) + 1
        return {
            "ok": True,
            "tool": "count_features",
            "layer": ds["layer"],
            "engine": ds["engine"],
            "total_features": len(ds["features"]),
            "breakdown": breakdown,
        }

    def calculate_area_perimeter(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = _load_vector_dataset(
            source_path=args.get("source_path"),
            layer_name=args.get("layer_name"),
            qgis_client=self.qgis,
        )
        id_field = args.get("id_field")
        geographic = _is_geographic_crs(ds["crs"])
        rows: list[dict[str, Any]] = []
        total_area = 0.0
        for idx, feat in enumerate(ds["features"]):
            fid = _feature_id(feat, idx, id_field)
            area_m2, perim_m = _geom_area_perimeter(feat.get("geometry"), geographic)
            total_area += area_m2
            rows.append(
                {
                    "id": fid,
                    "area_m2": round(area_m2, 2),
                    "area_ha": round(area_m2 / 10_000.0, 6),
                    "perimeter_m": round(perim_m, 2),
                }
            )
        return {
            "ok": True,
            "tool": "calculate_area_perimeter",
            "layer": ds["layer"],
            "crs": ds["crs"],
            "method": "geodesic_sphere" if geographic else "planar_crs",
            "feature_count": len(rows),
            "total_area_m2": round(total_area, 2),
            "rows": rows,
        }

    def validate_geometries(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = _load_vector_dataset(
            source_path=args.get("source_path"),
            layer_name=args.get("layer_name"),
            qgis_client=self.qgis,
        )
        id_field = args.get("id_field")
        _, shapely = _try_import_geopandas()
        invalid_rows: list[dict[str, Any]] = []
        for idx, feat in enumerate(ds["features"]):
            fid = _feature_id(feat, idx, id_field)
            geom = feat.get("geometry")
            reason: str | None = None
            if shapely is not None and geom is not None:
                try:
                    shp = shapely.geometry.shape(geom)
                    if shp.is_empty:
                        reason = "Geometria vazia"
                    elif not shp.is_valid:
                        reason = shapely.validation.explain_validity(shp)
                except Exception as exc:
                    reason = f"Erro geométrico: {exc}"
            else:
                reason = _validate_geojson_geometry(geom)
            if reason:
                invalid_rows.append({"id": fid, "reason": reason})
        return {
            "ok": True,
            "tool": "validate_geometries",
            "layer": ds["layer"],
            "total_checked": len(ds["features"]),
            "invalid_count": len(invalid_rows),
            "valid_count": len(ds["features"]) - len(invalid_rows),
            "rows": invalid_rows,
        }

    def detect_overlaps(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = _load_vector_dataset(
            source_path=args.get("source_path"),
            layer_name=args.get("layer_name"),
            qgis_client=self.qgis,
        )
        id_field = args.get("id_field")
        min_area = float(args.get("min_overlap_m2", 0.01))
        geographic = _is_geographic_crs(ds["crs"])
        _, shapely = _try_import_geopandas()

        features = ds["features"]
        bboxes = [_bbox_of_geom(f.get("geometry")) for f in features]
        overlaps: list[dict[str, Any]] = []

        for i in range(len(features)):
            bi = bboxes[i]
            if bi is None:
                continue
            for j in range(i + 1, len(features)):
                bj = bboxes[j]
                if bj is None:
                    continue
                if bi[2] <= bj[0] or bj[2] <= bi[0] or bi[3] <= bj[1] or bj[3] <= bi[1]:
                    continue

                inter_area = 0.0
                if shapely is not None:
                    try:
                        si = shapely.geometry.shape(features[i]["geometry"])
                        sj = shapely.geometry.shape(features[j]["geometry"])
                        if si.is_valid and sj.is_valid and si.intersects(sj):
                            inter = si.intersection(sj)
                            if not inter.is_empty:
                                inter_geom = shapely.geometry.mapping(inter)
                                inter_area, _ = _geom_area_perimeter(inter_geom, geographic)
                    except Exception:
                        continue
                else:
                    ri = _extract_outer_ring(features[i].get("geometry"))
                    rj = _extract_outer_ring(features[j].get("geometry"))
                    if ri and rj:
                        clipped = _clip_polygon_sutherland_hodgman(ri, rj)
                        if len(clipped) >= 3:
                            closed = [[p[0], p[1]] for p in clipped] + [[clipped[0][0], clipped[0][1]]]
                            inter_area = _ring_area_geodesic(closed) if geographic else _ring_area_planar(closed)

                if inter_area >= min_area:
                    overlaps.append(
                        {
                            "feature_a": _feature_id(features[i], i, id_field),
                            "feature_b": _feature_id(features[j], j, id_field),
                            "overlap_area_m2": round(inter_area, 2),
                        }
                    )

        return {
            "ok": True,
            "tool": "detect_overlaps",
            "layer": ds["layer"],
            "total_checked": len(features),
            "overlap_count": len(overlaps),
            "rows": overlaps,
        }

    def compare_attributes(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = _load_vector_dataset(
            source_path=args.get("source_path"),
            layer_name=args.get("layer_name"),
            qgis_client=self.qgis,
        )
        id_field = str(args.get("id_field") or "id")
        area_field = str(args.get("area_field") or "area_registrada")
        tolerance_pct = float(args.get("tolerance_pct", 5.0))
        table_path = args.get("table_path")

        external_areas: dict[str, float] = {}
        if isinstance(table_path, str) and table_path.strip():
            csv_file = _validate_existing_file(table_path.strip(), ALLOWED_TABLE_EXTS)
            with csv_file.open("r", encoding="utf-8-sig", newline="") as fh:
                reader = csv.DictReader(fh)
                for row in reader:
                    key = str(row.get(id_field, "")).strip()
                    val = row.get(area_field)
                    if key and val not in (None, ""):
                        try:
                            external_areas[key] = float(str(val).replace(",", "."))
                        except ValueError:
                            continue

        geographic = _is_geographic_crs(ds["crs"])
        rows: list[dict[str, Any]] = []
        divergent_count = 0

        for idx, feat in enumerate(ds["features"]):
            fid = _feature_id(feat, idx, id_field)
            props = feat.get("properties") or {}
            calc_area, _ = _geom_area_perimeter(feat.get("geometry"), geographic)
            raw_reg = external_areas.get(fid, props.get(area_field))
            reg_area: float | None = None
            if raw_reg not in (None, ""):
                try:
                    reg_area = float(str(raw_reg).replace(",", "."))
                except ValueError:
                    reg_area = None

            if reg_area is None:
                rows.append(
                    {
                        "id": fid,
                        "registered_area_m2": None,
                        "calculated_area_m2": round(calc_area, 2),
                        "diff_m2": None,
                        "diff_pct": None,
                        "divergent": True,
                        "status": "Área registrada ausente",
                    }
                )
                divergent_count += 1
                continue

            diff_m2 = calc_area - reg_area
            diff_pct = (abs(diff_m2) / reg_area * 100.0) if reg_area > 0 else 100.0
            is_div = diff_pct > tolerance_pct
            if is_div:
                divergent_count += 1
            rows.append(
                {
                    "id": fid,
                    "registered_area_m2": round(reg_area, 2),
                    "calculated_area_m2": round(calc_area, 2),
                    "diff_m2": round(diff_m2, 2),
                    "diff_pct": round(diff_pct, 2),
                    "divergent": is_div,
                    "status": f"Divergência > {tolerance_pct:.1f}%" if is_div else "Conforme",
                }
            )

        return {
            "ok": True,
            "tool": "compare_attributes",
            "layer": ds["layer"],
            "tolerance_pct": tolerance_pct,
            "total_checked": len(rows),
            "divergent_count": divergent_count,
            "rows": rows,
        }

    def build_divergence_table(self, args: dict[str, Any]) -> dict[str, Any]:
        geom_res = self.validate_geometries(args)
        overlap_res = self.detect_overlaps(args)
        attr_res = self.compare_attributes(args)

        records: list[dict[str, Any]] = []
        for item in geom_res["rows"]:
            records.append(
                {
                    "id": item["id"],
                    "category": "Geometria inválida",
                    "severity": "alta",
                    "original_value": "Válida esperada",
                    "calculated_value": item["reason"],
                    "detail": item["reason"],
                }
            )
        for item in overlap_res["rows"]:
            records.append(
                {
                    "id": f"{item['feature_a']} ↔ {item['feature_b']}",
                    "category": "Sobreposição espacial",
                    "severity": "alta",
                    "original_value": "0.00 m²",
                    "calculated_value": f"{item['overlap_area_m2']:.2f} m²",
                    "detail": f"Sobreposição entre {item['feature_a']} e {item['feature_b']}.",
                }
            )
        for item in attr_res["rows"]:
            if item["divergent"]:
                records.append(
                    {
                        "id": item["id"],
                        "category": "Divergência de área",
                        "severity": "media",
                        "original_value": f"{item['registered_area_m2']} m²" if item["registered_area_m2"] is not None else "Ausente",
                        "calculated_value": f"{item['calculated_area_m2']:.2f} m²",
                        "detail": f"{item['status']} (dif: {item['diff_m2']} m² / {item['diff_pct']}%)",
                    }
                )

        return {
            "ok": True,
            "tool": "build_divergence_table",
            "layer": geom_res["layer"],
            "summary": {
                "invalid_geometries": geom_res["invalid_count"],
                "overlaps": overlap_res["overlap_count"],
                "area_divergences": attr_res["divergent_count"],
                "total_divergences": len(records),
            },
            "rows": records,
        }

    def preview_layer(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = _load_vector_dataset(
            source_path=args.get("source_path"),
            layer_name=args.get("layer_name"),
            qgis_client=self.qgis,
        )
        limit = max(1, min(500, int(args.get("limit", 300))))
        id_field = args.get("id_field")
        features_out: list[dict[str, Any]] = []
        minx = miny = float("inf")
        maxx = maxy = float("-inf")
        for idx, feat in enumerate(ds["features"][:limit]):
            geom = feat.get("geometry")
            bb = _bbox_of_geom(geom)
            if bb:
                minx, miny = min(minx, bb[0]), min(miny, bb[1])
                maxx, maxy = max(maxx, bb[2]), max(maxy, bb[3])
            features_out.append(
                {
                    "id": _feature_id(feat, idx, id_field),
                    "properties": feat.get("properties") or {},
                    "geometry": geom,
                }
            )
        bbox = [minx, miny, maxx, maxy] if minx != float("inf") else None
        return {
            "ok": True,
            "layer": ds["layer"],
            "source": ds["source"],
            "crs": ds["crs"],
            "engine": ds["engine"],
            "total_features": len(ds["features"]),
            "returned_features": len(features_out),
            "bbox": bbox,
            "features": features_out,
        }

    def export_results(self, args: dict[str, Any]) -> dict[str, Any]:
        fmt = str(args.get("format", "csv")).strip().lower()
        if fmt not in ("csv", "geojson", "json", "md", "gpkg"):
            raise ValueError("Formato de exportação inválido. Use csv, geojson, json, md ou gpkg.")
        raw_name = str(args.get("filename", "janus_ai_resultado")).strip()
        safe_stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", raw_name).strip("_")[:60] or "janus_ai_resultado"
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        out_path = self._exports_dir() / f"{safe_stem}_{stamp}.{fmt}"
        rows = args.get("rows")
        if not isinstance(rows, list):
            raise ValueError("Nenhum registro fornecido em `rows` para exportação.")

        if fmt == "gpkg":
            gpd, _ = _try_import_geopandas()
            if gpd is None:
                raise RuntimeError("Exportação para GeoPackage (.gpkg) requer GeoPandas/PyOGRIO instalados no venv isolado.")
            source_path = args.get("source_path")
            if not isinstance(source_path, str) or not source_path.strip():
                raise ValueError("Informe `source_path` para exportar resultado espacial em GeoPackage (.gpkg).")
            src = _validate_existing_file(source_path.strip(), ALLOWED_VECTOR_EXTS)
            gdf = gpd.read_file(src)
            gdf.to_file(out_path, driver="GPKG")
            return {
                "ok": True,
                "tool": "export_results",
                "format": fmt,
                "output_path": str(out_path),
                "row_count": len(gdf),
            }

        if fmt == "csv":
            fieldnames: list[str] = []
            for r in rows:
                if isinstance(r, dict):
                    for k in r.keys():
                        if k not in fieldnames:
                            fieldnames.append(k)
            with out_path.open("w", encoding="utf-8", newline="") as fh:
                writer = csv.DictWriter(fh, fieldnames=fieldnames or ["valor"])
                writer.writeheader()
                for r in rows:
                    writer.writerow(r if isinstance(r, dict) else {"valor": r})
        elif fmt == "md":
            headers = list(rows[0].keys()) if rows and isinstance(rows[0], dict) else ["Resultado"]
            lines = [
                f"# Relatório JanusAI — {safe_stem}",
                "",
                f"Gerado em (UTC): {stamp}",
                f"Total de registros: {len(rows)}",
                "",
                "| " + " | ".join(headers) + " |",
                "| " + " | ".join("---" for _ in headers) + " |",
            ]
            for r in rows:
                if isinstance(r, dict):
                    lines.append("| " + " | ".join(str(r.get(h, "")) for h in headers) + " |")
            out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        elif fmt == "geojson":
            features = [
                {
                    "type": "Feature",
                    "properties": r if isinstance(r, dict) else {"valor": r},
                    "geometry": r.get("geometry") if isinstance(r, dict) and isinstance(r.get("geometry"), dict) else None,
                }
                for r in rows
            ]
            out_path.write_text(
                json.dumps({"type": "FeatureCollection", "exported_at": stamp, "features": features}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        else:
            out_path.write_text(json.dumps({"exported_at": stamp, "rows": rows}, ensure_ascii=False, indent=2), encoding="utf-8")

        return {
            "ok": True,
            "tool": "export_results",
            "format": fmt,
            "output_path": str(out_path),
            "row_count": len(rows),
        }
