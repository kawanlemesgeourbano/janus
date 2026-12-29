"""Mandatory regression tests for geometry stability, per-feature isolation,
Python runtime diagnostics, and QGIS bridge plugin packaging.
"""

from __future__ import annotations

import ast
import configparser
import json
import tempfile
import unittest
from pathlib import Path

from janus_ai_service.diagnostics import collect_environment_diagnostics, compact_runtime_metadata
from janus_ai_service.tools import JanusGeoToolchain


def _write_geojson(directory: Path, name: str, features: list[dict], crs: str = "EPSG:31983") -> Path:
    path = directory / name
    payload = {
        "type": "FeatureCollection",
        "crs": {"type": "name", "properties": {"name": crs}},
        "features": features,
    }
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return path


VALID_POLYGON_A = {
    "type": "Feature",
    "properties": {"id": "LOTE_OK_A", "area_registrada": 100.0},
    "geometry": {
        "type": "Polygon",
        "coordinates": [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
    },
}

VALID_POLYGON_B_OVERLAP = {
    "type": "Feature",
    "properties": {"id": "LOTE_OK_B", "area_registrada": 100.0},
    "geometry": {
        "type": "Polygon",
        "coordinates": [[[5, 0], [15, 0], [15, 10], [5, 10], [5, 0]]],
    },
}

VALID_MULTIPOLYGON = {
    "type": "Feature",
    "properties": {"id": "LOTE_MULTI_OK", "area_registrada": 200.0},
    "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
            [[[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]]],
            [[[35, 0], [45, 0], [45, 10], [35, 10], [35, 0]]],
        ],
    },
}

INSUFFICIENT_RING_2PTS = {
    "type": "Feature",
    "properties": {"id": "LOTE_2PTS", "area_registrada": 50.0},
    "geometry": {
        "type": "Polygon",
        "coordinates": [[[0, 0], [10, 0]]],
    },
}

UNCLOSED_RING = {
    "type": "Feature",
    "properties": {"id": "LOTE_NAO_FECHADO", "area_registrada": 100.0},
    "geometry": {
        "type": "Polygon",
        "coordinates": [[[50, 0], [60, 0], [60, 10], [50, 10]]],
    },
}

SELF_INTERSECTING_BOWTIE = {
    "type": "Feature",
    "properties": {"id": "LOTE_BOWTIE", "area_registrada": 100.0},
    "geometry": {
        "type": "Polygon",
        "coordinates": [[[70, 0], [80, 10], [80, 0], [70, 10], [70, 0]]],
    },
}

INVALID_COORDS_NON_NUMERIC = {
    "type": "Feature",
    "properties": {"id": "LOTE_COORD_STR", "area_registrada": 100.0},
    "geometry": {
        "type": "Polygon",
        "coordinates": [[[0, 0], ["abc", 0], [10, 10], [0, 10], [0, 0]]],
    },
}

EMPTY_GEOMETRY = {
    "type": "Feature",
    "properties": {"id": "LOTE_VAZIO", "area_registrada": 100.0},
    "geometry": {"type": "Polygon", "coordinates": []},
}

NULL_GEOMETRY = {
    "type": "Feature",
    "properties": {"id": "LOTE_NULO", "area_registrada": 100.0},
    "geometry": None,
}

BAD_MULTIPOLYGON_COMPONENT = {
    "type": "Feature",
    "properties": {"id": "LOTE_MULTI_RUIM", "area_registrada": 200.0},
    "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
            [[[90, 0], [100, 0], [100, 10], [90, 10], [90, 0]]],
            [[[110, 0], [120, 0]]],
        ],
    },
}


class GeometryStabilityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.tc = JanusGeoToolchain(data_dir=self.root)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_validate_geometries_diagnoses_all_fixture_types_without_mutating_file(self) -> None:
        all_features = [
            VALID_POLYGON_A,
            VALID_MULTIPOLYGON,
            INSUFFICIENT_RING_2PTS,
            UNCLOSED_RING,
            SELF_INTERSECTING_BOWTIE,
            INVALID_COORDS_NON_NUMERIC,
            EMPTY_GEOMETRY,
            NULL_GEOMETRY,
            BAD_MULTIPOLYGON_COMPONENT,
        ]
        fp = _write_geojson(self.root, "all_fixtures.geojson", all_features)
        before_bytes = fp.read_bytes()

        res = self.tc.validate_geometries({"source_path": str(fp)})
        self.assertTrue(res["ok"])
        self.assertEqual(res["total_features"], 9)
        self.assertEqual(res["valid_count"], 2)
        self.assertEqual(res["invalid_count"], 7)
        self.assertTrue(res["is_complete"])

        by_id = {r["id"]: r for r in res["rows"]}
        self.assertEqual(by_id["LOTE_2PTS"]["error_type"], "insufficient_ring_points")
        self.assertEqual(by_id["LOTE_NAO_FECHADO"]["error_type"], "unclosed_ring")
        self.assertEqual(by_id["LOTE_BOWTIE"]["error_type"], "self_intersection")
        self.assertEqual(by_id["LOTE_COORD_STR"]["error_type"], "invalid_coordinates")
        self.assertEqual(by_id["LOTE_VAZIO"]["error_type"], "empty_geometry")
        self.assertEqual(by_id["LOTE_NULO"]["error_type"], "null_geometry")
        self.assertEqual(by_id["LOTE_MULTI_RUIM"]["error_type"], "insufficient_ring_points")
        self.assertIn("MultiPolygon", by_id["LOTE_MULTI_RUIM"]["component"])

        # Original file must never be silently modified
        self.assertEqual(fp.read_bytes(), before_bytes)

    def test_detect_overlaps_and_compare_attributes_continue_when_feature_has_2pt_ring(self) -> None:
        mixed = [VALID_POLYGON_A, VALID_POLYGON_B_OVERLAP, VALID_MULTIPOLYGON, INSUFFICIENT_RING_2PTS, NULL_GEOMETRY]
        fp = _write_geojson(self.root, "mixed_lotes.geojson", mixed)

        ov = self.tc.detect_overlaps({"source_path": str(fp)})
        self.assertTrue(ov["ok"])
        self.assertEqual(ov["total_features"], 5)
        self.assertEqual(ov["processed_count"], 3)
        self.assertEqual(ov["failed_count"], 2)
        self.assertFalse(ov["is_complete"])
        self.assertEqual(ov["audit_status"], "parcial")
        self.assertEqual(ov["overlap_count"], 1)
        self.assertEqual(ov["rows"][0]["feature_a"], "LOTE_OK_A")
        self.assertEqual(ov["rows"][0]["feature_b"], "LOTE_OK_B")
        self.assertAlmostEqual(ov["rows"][0]["overlap_area_m2"], 50.0, delta=0.1)
        err_ids = {e["id"] for e in ov["feature_errors"]}
        self.assertEqual(err_ids, {"LOTE_2PTS", "LOTE_NULO"})

        cmp_res = self.tc.compare_attributes({"source_path": str(fp), "tolerance_pct": 5.0})
        self.assertTrue(cmp_res["ok"])
        self.assertEqual(cmp_res["total_features"], 5)
        self.assertEqual(cmp_res["processed_count"], 3)
        self.assertEqual(cmp_res["failed_count"], 2)
        self.assertFalse(cmp_res["is_complete"])
        self.assertEqual(cmp_res["audit_status"], "parcial")
        self.assertEqual(cmp_res["divergent_count"], 0)

        area_res = self.tc.calculate_area_perimeter({"source_path": str(fp)})
        self.assertEqual(area_res["processed_count"], 3)
        self.assertEqual(area_res["failed_count"], 2)
        self.assertFalse(area_res["is_complete"])
        self.assertAlmostEqual(area_res["total_area_m2"], 400.0, delta=0.1)

        div_res = self.tc.build_divergence_table({"source_path": str(fp)})
        self.assertFalse(div_res["is_complete"])
        self.assertEqual(div_res["audit_status"], "parcial")
        self.assertGreaterEqual(div_res["failed_count"], 2)
        self.assertIn("runtime", div_res)

    def test_clean_file_reports_complete_audit(self) -> None:
        fp = _write_geojson(self.root, "clean.geojson", [VALID_POLYGON_A, VALID_MULTIPOLYGON])
        ov = self.tc.detect_overlaps({"source_path": str(fp)})
        self.assertTrue(ov["is_complete"])
        self.assertEqual(ov["audit_status"], "completa")
        self.assertEqual(ov["failed_count"], 0)
        self.assertEqual(ov["overlap_count"], 0)

    def test_runtime_diagnostics_reports_python_and_libraries(self) -> None:
        diag = collect_environment_diagnostics()
        self.assertIn("python", diag)
        self.assertIn("libraries", diag)
        for key in ("geoagent", "shapely", "geopandas", "pyogrio", "pandas"):
            self.assertIn(key, diag["libraries"])
        meta = compact_runtime_metadata()
        self.assertIn("python_version", meta)
        self.assertIn("libraries", meta)

    def test_qgis_bridge_plugin_files_syntax_and_metadata(self) -> None:
        repo_root = Path(__file__).resolve().parents[3]
        plugin_dir = repo_root / "qgis_plugin" / "janus_qgis_bridge"
        init_py = plugin_dir / "__init__.py"
        bridge_py = plugin_dir / "bridge_plugin.py"
        meta_txt = plugin_dir / "metadata.txt"

        self.assertTrue(init_py.is_file())
        self.assertTrue(bridge_py.is_file())
        self.assertTrue(meta_txt.is_file())

        # Valid Python syntax and classFactory entry point
        init_ast = ast.parse(init_py.read_text(encoding="utf-8"))
        fn_names = [n.name for n in init_ast.body if isinstance(n, ast.FunctionDef)]
        self.assertIn("classFactory", fn_names)
        ast.parse(bridge_py.read_text(encoding="utf-8"))

        # Valid QGIS metadata.txt with experimental=False
        cp = configparser.ConfigParser()
        cp.read(meta_txt, encoding="utf-8")
        self.assertIn("general", cp)
        general = cp["general"]
        for req in ("name", "qgisMinimumVersion", "description", "version", "author", "email"):
            self.assertTrue(general.get(req, "").strip(), f"Campo obrigatório ausente: {req}")
        self.assertEqual(general.get("experimental", "").lower(), "false")


if __name__ == "__main__":
    unittest.main()
