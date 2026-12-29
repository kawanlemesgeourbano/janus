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

from .diagnostics import compact_runtime_metadata
from .qgis_client import QgisBridgeClient

ALLOWED_VECTOR_EXTS = frozenset({".geojson", ".json", ".gpkg", ".shp", ".fgb"})
ALLOWED_TABLE_EXTS = frozenset({".csv", ".tsv"})
MAX_FEATURES_RETURNED = 5000
EARTH_RADIUS_M = 6_371_008.8


def _try_import_geopandas() -> tuple[Any, Any]:
    gpd = None
    shp = None
    try:
        import shapely  # type: ignore[import-not-found]
        import shapely.geometry  # type: ignore[import-not-found]
        import shapely.validation  # type: ignore[import-not-found]

        shp = shapely
    except Exception:
        shp = None
    try:
        import geopandas  # type: ignore[import-not-found]

        gpd = geopandas
    except Exception:
        gpd = None
    return gpd, shp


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


def _is_valid_number(value: Any) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return math.isfinite(float(value))


def _is_valid_position(pos: Any) -> bool:
    return (
        isinstance(pos, (list, tuple))
        and len(pos) >= 2
        and _is_valid_number(pos[0])
        and _is_valid_number(pos[1])
    )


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


def _segments_intersect(
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    p4: tuple[float, float],
) -> bool:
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


def _diagnose_ring(ring: Any, ring_label: str) -> dict[str, str] | None:
    if not isinstance(ring, list) or len(ring) == 0:
        return {
            "error_type": "empty_geometry",
            "reason": f"{ring_label} vazio (sem coordenadas).",
            "component": ring_label,
        }
    for pt_idx, pt in enumerate(ring):
        if not _is_valid_position(pt):
            return {
                "error_type": "invalid_coordinates",
                "reason": f"{ring_label} contém coordenada inválida ou não numérica no ponto #{pt_idx + 1}.",
                "component": ring_label,
            }
    if len(ring) < 3:
        return {
            "error_type": "insufficient_ring_points",
            "reason": (
                f"{ring_label} possui apenas {len(ring)} ponto(s); um anel linear válido requer "
                "no mínimo 4 pontos (3 vértices distintos + fechamento)."
            ),
            "component": ring_label,
        }
    first_xy = (float(ring[0][0]), float(ring[0][1]))
    last_xy = (float(ring[-1][0]), float(ring[-1][1]))
    if first_xy != last_xy:
        return {
            "error_type": "unclosed_ring",
            "reason": f"{ring_label} não está fechado (primeiro ponto difere do último).",
            "component": ring_label,
        }
    if len(ring) < 4:
        return {
            "error_type": "insufficient_ring_points",
            "reason": (
                f"{ring_label} possui apenas {len(ring)} pontos (menos de 3 vértices distintos para formar um polígono)."
            ),
            "component": ring_label,
        }
    distinct_vertices = {(float(p[0]), float(p[1])) for p in ring[:-1]}
    if len(distinct_vertices) < 3:
        return {
            "error_type": "insufficient_ring_points",
            "reason": f"{ring_label} degenerado: possui apenas {len(distinct_vertices)} vértice(s) distinto(s).",
            "component": ring_label,
        }
    if _ring_has_self_intersection(ring):
        return {
            "error_type": "self_intersection",
            "reason": f"Auto-interseção detectada em {ring_label}.",
            "component": ring_label,
        }
    return None


def _diagnose_polygon_rings(rings: Any, prefix: str = "") -> dict[str, str] | None:
    if not isinstance(rings, list) or len(rings) == 0:
        return {
            "error_type": "empty_geometry",
            "reason": f"{prefix}Polígono vazio (sem anéis).".strip(),
            "component": prefix.rstrip(": ") or "Polygon",
        }
    for r_idx, ring in enumerate(rings):
        label = "anel exterior" if r_idx == 0 else f"anel interior #{r_idx}"
        full_label = f"{prefix}{label}" if prefix else label.capitalize()
        err = _diagnose_ring(ring, full_label)
        if err:
            return err
    return None


def _diagnose_geometry(
    geom: Any,
    *,
    shapely_mod: Any = None,
    load_error: str | None = None,
) -> dict[str, str] | None:
    """Validate geometry structure first (pure Python) and then GEOS/Shapely if available.

    Never mutates or auto-fixes geometries. Returns None when valid, or a structured
    diagnostic dict `{error_type, reason, component}`.
    """
    if load_error:
        return {
            "error_type": "geometry_decode_error",
            "reason": load_error,
            "component": "leitura",
        }
    if geom is None:
        return {
            "error_type": "null_geometry",
            "reason": "Geometria nula (ausente na feição).",
            "component": "geometry",
        }
    if not isinstance(geom, dict) or not isinstance(geom.get("type"), str):
        return {
            "error_type": "invalid_structure",
            "reason": "Estrutura geométrica inválida (esperado objeto GeoJSON com campo 'type').",
            "component": "geometry",
        }

    gtype = geom["type"]
    if gtype == "GeometryCollection":
        geoms = geom.get("geometries")
        if not isinstance(geoms, list) or len(geoms) == 0:
            return {
                "error_type": "empty_geometry",
                "reason": "GeometryCollection vazia.",
                "component": "GeometryCollection",
            }
        for idx, sub in enumerate(geoms):
            sub_err = _diagnose_geometry(sub, shapely_mod=shapely_mod)
            if sub_err:
                return {
                    "error_type": sub_err["error_type"],
                    "reason": f"Componente #{idx + 1}: {sub_err['reason']}",
                    "component": f"GeometryCollection[{idx + 1}]",
                }
        return None

    coords = geom.get("coordinates")
    if coords is None or (isinstance(coords, list) and len(coords) == 0):
        return {
            "error_type": "empty_geometry",
            "reason": f"Geometria {gtype} vazia (sem coordenadas).",
            "component": gtype,
        }

    if gtype == "Point":
        if not _is_valid_position(coords):
            return {
                "error_type": "invalid_coordinates",
                "reason": "Point contém coordenadas inválidas ou não numéricas.",
                "component": "Point",
            }
    elif gtype == "MultiPoint":
        if not isinstance(coords, list):
            return {
                "error_type": "invalid_structure",
                "reason": "MultiPoint com estrutura de coordenadas inválida.",
                "component": "MultiPoint",
            }
        for idx, pt in enumerate(coords):
            if not _is_valid_position(pt):
                return {
                    "error_type": "invalid_coordinates",
                    "reason": f"MultiPoint contém coordenada inválida no ponto #{idx + 1}.",
                    "component": f"MultiPoint[{idx + 1}]",
                }
    elif gtype == "LineString":
        if not isinstance(coords, list) or len(coords) < 2:
            return {
                "error_type": "invalid_structure",
                "reason": "LineString requer ao menos 2 pontos válidos.",
                "component": "LineString",
            }
        for idx, pt in enumerate(coords):
            if not _is_valid_position(pt):
                return {
                    "error_type": "invalid_coordinates",
                    "reason": f"LineString contém coordenada inválida no ponto #{idx + 1}.",
                    "component": "LineString",
                }
    elif gtype == "MultiLineString":
        if not isinstance(coords, list):
            return {
                "error_type": "invalid_structure",
                "reason": "MultiLineString com estrutura inválida.",
                "component": "MultiLineString",
            }
        for l_idx, line in enumerate(coords):
            if not isinstance(line, list) or len(line) < 2:
                return {
                    "error_type": "invalid_structure",
                    "reason": f"MultiLineString componente #{l_idx + 1} requer ao menos 2 pontos.",
                    "component": f"MultiLineString[{l_idx + 1}]",
                }
            for pt_idx, pt in enumerate(line):
                if not _is_valid_position(pt):
                    return {
                        "error_type": "invalid_coordinates",
                        "reason": f"MultiLineString componente #{l_idx + 1} tem coordenada inválida no ponto #{pt_idx + 1}.",
                        "component": f"MultiLineString[{l_idx + 1}]",
                    }
    elif gtype == "Polygon":
        err = _diagnose_polygon_rings(coords)
        if err:
            return err
    elif gtype == "MultiPolygon":
        if not isinstance(coords, list):
            return {
                "error_type": "multipolygon_component_error",
                "reason": "MultiPolygon com estrutura de coordenadas inválida.",
                "component": "MultiPolygon",
            }
        for p_idx, poly in enumerate(coords):
            err = _diagnose_polygon_rings(poly, prefix=f"MultiPolygon componente #{p_idx + 1}: ")
            if err:
                return {
                    "error_type": err["error_type"],
                    "reason": err["reason"],
                    "component": f"MultiPolygon[{p_idx + 1}]",
                }
    else:
        return {
            "error_type": "invalid_structure",
            "reason": f"Tipo geométrico não suportado: {gtype}",
            "component": str(gtype),
        }

    # Only call GEOS/Shapely AFTER structural validation succeeds so degenerate rings never crash.
    if shapely_mod is not None:
        try:
            shp = shapely_mod.geometry.shape(geom)
            if shp.is_empty:
                return {
                    "error_type": "empty_geometry",
                    "reason": "Geometria vazia segundo GEOS/Shapely.",
                    "component": gtype,
                }
            if not shp.is_valid:
                explanation = shapely_mod.validation.explain_validity(shp)
                low = explanation.lower()
                err_type = "self_intersection" if "self-intersection" in low else "invalid_polygon"
                return {
                    "error_type": err_type,
                    "reason": f"Polígono inválido (GEOS): {explanation}",
                    "component": gtype,
                }
        except Exception as exc:
            return {
                "error_type": "invalid_polygon",
                "reason": f"Erro GEOS/Shapely ao interpretar geometria: {exc}",
                "component": gtype,
            }

    return None


def _validate_geojson_geometry(geom: dict[str, Any] | None) -> str | None:
    """Backward-compatible wrapper returning None if valid or a Portuguese reason."""
    diag = _diagnose_geometry(geom, shapely_mod=None)
    return diag["reason"] if diag else None


def _bbox_of_geom(geom: dict[str, Any] | None) -> tuple[float, float, float, float] | None:
    if not isinstance(geom, dict):
        return None
    xs: list[float] = []
    ys: list[float] = []

    def _walk(node: Any) -> None:
        if isinstance(node, list) and node:
            if _is_valid_position(node):
                xs.append(float(node[0]))
                ys.append(float(node[1]))
            else:
                for child in node:
                    _walk(child)

    _walk(geom.get("coordinates"))
    if not xs:
        return None
    return (min(xs), min(ys), max(xs), max(ys))


def _clip_polygon_sutherland_hodgman(
    subject: list[tuple[float, float]],
    clip: list[tuple[float, float]],
) -> list[tuple[float, float]]:
    """Compute intersection polygon for convex/simple polygons in pure Python fallback."""

    def _inside(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float], sign: float) -> bool:
        return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) * sign >= -1e-12

    def _intersect(
        p1: tuple[float, float],
        p2: tuple[float, float],
        a: tuple[float, float],
        b: tuple[float, float],
    ) -> tuple[float, float]:
        dc = (a[0] - b[0], a[1] - b[1])
        dp = (p1[0] - p2[0], p1[1] - p2[1])
        n1 = a[0] * b[1] - a[1] * b[0]
        n2 = p1[0] * p2[1] - p1[1] * p2[0]
        denom = dc[0] * dp[1] - dc[1] * dp[0]
        if abs(denom) < 1e-15:
            return p2
        return ((n1 * dp[0] - n2 * dc[0]) / denom, (n1 * dp[1] - n2 * dc[1]) / denom)

    signed = sum(
        clip[i][0] * clip[(i + 1) % len(clip)][1] - clip[(i + 1) % len(clip)][0] * clip[i][1]
        for i in range(len(clip))
    )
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


def _extract_outer_rings(geom: dict[str, Any] | None) -> list[list[tuple[float, float]]]:
    if not isinstance(geom, dict):
        return []
    gtype = geom.get("type")
    coords = geom.get("coordinates") or []
    rings: list[list[tuple[float, float]]] = []
    if gtype == "Polygon" and coords and len(coords[0]) >= 4:
        rings.append([(float(p[0]), float(p[1])) for p in coords[0][:-1]])
    elif gtype == "MultiPolygon":
        for poly in coords:
            if poly and len(poly[0]) >= 4:
                rings.append([(float(p[0]), float(p[1])) for p in poly[0][:-1]])
    return rings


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


def _safe_prop_value(val: Any) -> Any:
    if val is None or isinstance(val, (str, int, float, bool)):
        if isinstance(val, float) and not math.isfinite(val):
            return None
        return val
    if hasattr(val, "item"):
        try:
            return _safe_prop_value(val.item())
        except Exception:
            pass
    return str(val)


def _mapping_to_plain_geojson(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {k: _mapping_to_plain_geojson(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_mapping_to_plain_geojson(x) for x in obj]
    return obj


def _load_vector_per_feature_fallback(
    path: Path,
    layer_name: str | None,
    shapely_mod: Any,
) -> dict[str, Any]:
    """Tolerant per-feature reader via pyogrio.raw so one corrupt WKB/LinearRing never crashes the whole file."""
    import pyogrio.raw  # type: ignore[import-not-found]

    kwargs: dict[str, Any] = {"max_features": MAX_FEATURES_RETURNED}
    if layer_name:
        kwargs["layer"] = layer_name
    meta, fids, wkb_arr, field_arrays = pyogrio.raw.read(str(path), **kwargs)
    field_names = list(meta.get("fields") or [])
    crs = str(meta.get("crs") or "Desconhecido")
    count = len(wkb_arr) if wkb_arr is not None else (len(fids) if fids is not None else 0)
    features: list[dict[str, Any]] = []

    for i in range(count):
        props: dict[str, Any] = {}
        for col_idx, name in enumerate(field_names):
            try:
                props[str(name)] = _safe_prop_value(field_arrays[col_idx][i])
            except Exception:
                props[str(name)] = None
        fid = _safe_prop_value(fids[i]) if fids is not None else i + 1
        geom_dict: dict[str, Any] | None = None
        load_err: str | None = None
        raw_wkb = wkb_arr[i] if wkb_arr is not None else None
        if raw_wkb is None:
            geom_dict = None
        elif shapely_mod is not None:
            try:
                shp_geom = shapely_mod.from_wkb(bytes(raw_wkb))
                geom_dict = _mapping_to_plain_geojson(shapely_mod.geometry.mapping(shp_geom)) if shp_geom is not None else None
            except Exception as exc:
                load_err = f"Falha ao decodificar geometria (WKB/GEOS): {exc}"
        else:
            load_err = "Shapely indisponível para decodificar geometria binária WKB."

        feat: dict[str, Any] = {"type": "Feature", "id": fid, "properties": props, "geometry": geom_dict}
        if load_err:
            feat["_load_error"] = load_err
        features.append(feat)

    return {
        "source": str(path),
        "layer": layer_name or path.stem,
        "crs": crs,
        "features": features,
        "engine": "standalone-pyogrio-tolerant",
    }


def _load_vector_dataset(
    *,
    source_path: str | None = None,
    layer_name: str | None = None,
    qgis_client: QgisBridgeClient | None = None,
) -> dict[str, Any]:
    """Load vector features into a normalized dict: {source, layer, crs, features, engine}.

    Isolates malformed geometries per feature so a single invalid LinearRing
    never aborts loading the entire dataset.
    """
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

        gpd, shapely_mod = _try_import_geopandas()
        if gpd is None:
            raise RuntimeError(
                f"Leitura de arquivos {ext} requer GeoPandas/PyOGRIO instalados no venv isolado do JanusAI."
            )

        try:
            gdf = gpd.read_file(path, layer=layer_name) if layer_name else gpd.read_file(path)
            crs = str(gdf.crs) if gdf.crs is not None else "Desconhecido"
            geom_col = gdf.geometry.name if hasattr(gdf, "geometry") else "geometry"
            prop_cols = [c for c in gdf.columns if c != geom_col]
            features: list[dict[str, Any]] = []
            for idx, row in gdf.head(MAX_FEATURES_RETURNED).iterrows():
                props = {str(c): _safe_prop_value(row[c]) for c in prop_cols}
                raw_geom = row[geom_col] if geom_col in row else None
                geom_dict: dict[str, Any] | None = None
                load_err: str | None = None
                if raw_geom is not None:
                    try:
                        if shapely_mod is not None:
                            geom_dict = _mapping_to_plain_geojson(shapely_mod.geometry.mapping(raw_geom))
                        elif hasattr(raw_geom, "__geo_interface__"):
                            geom_dict = _mapping_to_plain_geojson(raw_geom.__geo_interface__)
                    except Exception as exc:
                        load_err = f"Falha ao converter geometria da feição: {exc}"
                feat: dict[str, Any] = {
                    "type": "Feature",
                    "id": _safe_prop_value(idx),
                    "properties": props,
                    "geometry": geom_dict,
                }
                if load_err:
                    feat["_load_error"] = load_err
                features.append(feat)
            return {
                "source": str(path),
                "layer": layer_name or path.stem,
                "crs": crs,
                "features": features,
                "engine": "standalone-geopandas",
            }
        except Exception as bulk_exc:
            # Fallback: read raw WKB per feature via pyogrio so a single corrupt LinearRing
            # does not abort reading the rest of the dataset.
            try:
                return _load_vector_per_feature_fallback(path, layer_name, shapely_mod)
            except Exception:
                raise RuntimeError(
                    f"Falha ao ler arquivo vetorial {path.name} ({bulk_exc}). "
                    "Verifique integridade do arquivo e compatibilidade de PyOGRIO/GEOS."
                ) from bulk_exc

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
        _, shapely_mod = _try_import_geopandas()
        rows: list[dict[str, Any]] = []
        feature_errors: list[dict[str, Any]] = []
        total_area = 0.0

        for idx, feat in enumerate(ds["features"]):
            fid = _feature_id(feat, idx, id_field)
            try:
                diag = _diagnose_geometry(
                    feat.get("geometry"),
                    shapely_mod=shapely_mod,
                    load_error=feat.get("_load_error"),
                )
                if diag is not None:
                    feature_errors.append(
                        {
                            "id": fid,
                            "error_type": diag["error_type"],
                            "message": diag["reason"],
                            "component": diag["component"],
                        }
                    )
                    continue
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
            except Exception as exc:
                feature_errors.append(
                    {
                        "id": fid,
                        "error_type": "processing_error",
                        "message": f"Erro ao calcular área/perímetro: {exc}",
                        "component": "calculate_area_perimeter",
                    }
                )

        total_features = len(ds["features"])
        failed_count = len(feature_errors)
        is_complete = failed_count == 0
        return {
            "ok": True,
            "tool": "calculate_area_perimeter",
            "layer": ds["layer"],
            "crs": ds["crs"],
            "method": "geodesic_sphere" if geographic else "planar_crs",
            "total_features": total_features,
            "feature_count": len(rows),
            "processed_count": len(rows),
            "failed_count": failed_count,
            "is_complete": is_complete,
            "audit_status": "completa" if is_complete else "parcial",
            "feature_errors": feature_errors,
            "total_area_m2": round(total_area, 2),
            "rows": rows,
            "runtime": compact_runtime_metadata(),
        }

    def validate_geometries(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = _load_vector_dataset(
            source_path=args.get("source_path"),
            layer_name=args.get("layer_name"),
            qgis_client=self.qgis,
        )
        id_field = args.get("id_field")
        _, shapely_mod = _try_import_geopandas()
        invalid_rows: list[dict[str, Any]] = []
        feature_errors: list[dict[str, Any]] = []
        processed_count = 0

        for idx, feat in enumerate(ds["features"]):
            fid = _feature_id(feat, idx, id_field)
            try:
                diag = _diagnose_geometry(
                    feat.get("geometry"),
                    shapely_mod=shapely_mod,
                    load_error=feat.get("_load_error"),
                )
                processed_count += 1
                if diag is not None:
                    invalid_rows.append(
                        {
                            "id": fid,
                            "error_type": diag["error_type"],
                            "component": diag["component"],
                            "reason": diag["reason"],
                        }
                    )
            except Exception as exc:
                feature_errors.append(
                    {
                        "id": fid,
                        "error_type": "validation_exception",
                        "message": f"Erro inesperado ao validar feição: {exc}",
                        "component": "validate_geometries",
                    }
                )

        total_features = len(ds["features"])
        failed_count = len(feature_errors)
        is_complete = failed_count == 0
        return {
            "ok": True,
            "tool": "validate_geometries",
            "layer": ds["layer"],
            "total_features": total_features,
            "total_checked": processed_count,
            "processed_count": processed_count,
            "failed_count": failed_count,
            "is_complete": is_complete,
            "audit_status": "completa" if is_complete else "parcial",
            "invalid_count": len(invalid_rows),
            "valid_count": max(0, processed_count - len(invalid_rows)),
            "feature_errors": feature_errors,
            "rows": invalid_rows,
            "runtime": compact_runtime_metadata(),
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
        _, shapely_mod = _try_import_geopandas()

        features = ds["features"]
        feature_errors: list[dict[str, Any]] = []
        valid_entries: list[dict[str, Any]] = []

        # Pre-validate every feature in isolation BEFORE any GEOS/Shapely intersection call.
        for idx, feat in enumerate(features):
            fid = _feature_id(feat, idx, id_field)
            geom = feat.get("geometry")
            try:
                diag = _diagnose_geometry(
                    geom,
                    shapely_mod=shapely_mod,
                    load_error=feat.get("_load_error"),
                )
                if diag is not None:
                    feature_errors.append(
                        {
                            "id": fid,
                            "error_type": diag["error_type"],
                            "message": diag["reason"],
                            "component": diag["component"],
                        }
                    )
                    continue
                bbox = _bbox_of_geom(geom)
                if bbox is None:
                    feature_errors.append(
                        {
                            "id": fid,
                            "error_type": "empty_geometry",
                            "message": "Não foi possível calcular extensão espacial (bbox) da geometria.",
                            "component": "bbox",
                        }
                    )
                    continue
                shp_obj = None
                if shapely_mod is not None:
                    shp_obj = shapely_mod.geometry.shape(geom)
                valid_entries.append({"id": fid, "geom": geom, "bbox": bbox, "shapely": shp_obj})
            except Exception as exc:
                feature_errors.append(
                    {
                        "id": fid,
                        "error_type": "geometry_error",
                        "message": f"Erro ao preparar feição para sobreposição: {exc}",
                        "component": "detect_overlaps",
                    }
                )

        overlaps: list[dict[str, Any]] = []
        for i in range(len(valid_entries)):
            ei = valid_entries[i]
            bi = ei["bbox"]
            for j in range(i + 1, len(valid_entries)):
                ej = valid_entries[j]
                bj = ej["bbox"]
                if bi[2] <= bj[0] or bj[2] <= bi[0] or bi[3] <= bj[1] or bj[3] <= bi[1]:
                    continue

                inter_area = 0.0
                try:
                    if shapely_mod is not None and ei["shapely"] is not None and ej["shapely"] is not None:
                        si = ei["shapely"]
                        sj = ej["shapely"]
                        if si.intersects(sj):
                            inter = si.intersection(sj)
                            if not inter.is_empty:
                                inter_geom = _mapping_to_plain_geojson(shapely_mod.geometry.mapping(inter))
                                inter_area, _ = _geom_area_perimeter(inter_geom, geographic)
                    else:
                        rings_i = _extract_outer_rings(ei["geom"])
                        rings_j = _extract_outer_rings(ej["geom"])
                        for ri in rings_i:
                            for rj in rings_j:
                                clipped = _clip_polygon_sutherland_hodgman(ri, rj)
                                if len(clipped) >= 3:
                                    closed = [[p[0], p[1]] for p in clipped] + [[clipped[0][0], clipped[0][1]]]
                                    inter_area += (
                                        _ring_area_geodesic(closed) if geographic else _ring_area_planar(closed)
                                    )
                except Exception as exc:
                    feature_errors.append(
                        {
                            "id": f"{ei['id']} ↔ {ej['id']}",
                            "error_type": "intersection_error",
                            "message": f"Falha ao calcular interseção entre {ei['id']} e {ej['id']}: {exc}",
                            "component": "intersection",
                        }
                    )
                    continue

                if inter_area >= min_area:
                    overlaps.append(
                        {
                            "feature_a": ei["id"],
                            "feature_b": ej["id"],
                            "overlap_area_m2": round(inter_area, 2),
                        }
                    )

        total_features = len(features)
        failed_count = len(feature_errors)
        is_complete = failed_count == 0
        return {
            "ok": True,
            "tool": "detect_overlaps",
            "layer": ds["layer"],
            "total_features": total_features,
            "total_checked": len(valid_entries),
            "processed_count": len(valid_entries),
            "failed_count": failed_count,
            "is_complete": is_complete,
            "audit_status": "completa" if is_complete else "parcial",
            "feature_errors": feature_errors,
            "overlap_count": len(overlaps),
            "rows": overlaps,
            "runtime": compact_runtime_metadata(),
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
        _, shapely_mod = _try_import_geopandas()
        rows: list[dict[str, Any]] = []
        feature_errors: list[dict[str, Any]] = []
        divergent_count = 0

        for idx, feat in enumerate(ds["features"]):
            fid = _feature_id(feat, idx, id_field)
            props = feat.get("properties") or {}
            try:
                diag = _diagnose_geometry(
                    feat.get("geometry"),
                    shapely_mod=shapely_mod,
                    load_error=feat.get("_load_error"),
                )
                if diag is not None:
                    feature_errors.append(
                        {
                            "id": fid,
                            "error_type": diag["error_type"],
                            "message": diag["reason"],
                            "component": diag["component"],
                        }
                    )
                    continue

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
            except Exception as exc:
                feature_errors.append(
                    {
                        "id": fid,
                        "error_type": "comparison_error",
                        "message": f"Erro ao comparar atributos da feição: {exc}",
                        "component": "compare_attributes",
                    }
                )

        total_features = len(ds["features"])
        failed_count = len(feature_errors)
        is_complete = failed_count == 0
        return {
            "ok": True,
            "tool": "compare_attributes",
            "layer": ds["layer"],
            "tolerance_pct": tolerance_pct,
            "total_features": total_features,
            "total_checked": len(rows),
            "processed_count": len(rows),
            "failed_count": failed_count,
            "is_complete": is_complete,
            "audit_status": "completa" if is_complete else "parcial",
            "feature_errors": feature_errors,
            "divergent_count": divergent_count,
            "rows": rows,
            "runtime": compact_runtime_metadata(),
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
                    "original_value": item.get("error_type", "Válida esperada"),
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

        # Deduplicate per-feature errors across sub-tools so the user sees exact causes
        seen_err: set[tuple[str, str]] = set()
        merged_errors: list[dict[str, Any]] = []
        for source_tool, sub_res in (
            ("validate_geometries", geom_res),
            ("detect_overlaps", overlap_res),
            ("compare_attributes", attr_res),
        ):
            for err in sub_res.get("feature_errors", []):
                key = (str(err.get("id")), str(err.get("error_type")))
                if key not in seen_err:
                    seen_err.add(key)
                    merged_errors.append({**err, "tool": source_tool})

        is_complete = bool(geom_res["is_complete"] and overlap_res["is_complete"] and attr_res["is_complete"])
        total_features = int(geom_res.get("total_features", 0))
        failed_count = len(merged_errors)
        return {
            "ok": True,
            "tool": "build_divergence_table",
            "layer": geom_res["layer"],
            "total_features": total_features,
            "processed_count": attr_res.get("processed_count", 0),
            "failed_count": failed_count,
            "is_complete": is_complete,
            "audit_status": "completa" if is_complete else "parcial",
            "feature_errors": merged_errors,
            "summary": {
                "invalid_geometries": geom_res["invalid_count"],
                "overlaps": overlap_res["overlap_count"],
                "area_divergences": attr_res["divergent_count"],
                "failed_features": failed_count,
                "total_divergences": len(records),
                "audit_status": "completa" if is_complete else "parcial",
            },
            "rows": records,
            "runtime": compact_runtime_metadata(),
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
