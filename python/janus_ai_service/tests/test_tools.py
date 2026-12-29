"""Tests for the 9 controlled JanusAI geospatial tools using synthetic fixtures."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

SERVICE_ROOT = Path(__file__).resolve().parents[2]
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from janus_ai_service.tools import JanusGeoToolchain  # noqa: E402


class TestJanusGeoToolchain(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.geojson_path = self.root / "lotes_utm.geojson"
        self.csv_path = self.root / "cadastro.csv"

        # Projected CRS (EPSG:31983 - SIRGAS 2000 / UTM 23S) synthetic lots:
        # L01: 10x10 = 100 m², perimeter 40 m
        # L02: 10x10 = 100 m², overlaps L01 on [8..10] x [0..10] -> 20 m² overlap!
        # L03: bowtie self-intersection (invalid geometry)
        fc = {
            "type": "FeatureCollection",
            "crs": {"type": "name", "properties": {"name": "EPSG:31983"}},
            "features": [
                {
                    "type": "Feature",
                    "properties": {"id": "L01", "quadra": "Q1", "area_registrada": 100.0},
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
                    },
                },
                {
                    "type": "Feature",
                    "properties": {"id": "L02", "quadra": "Q1", "area_registrada": 80.0},
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[8, 0], [18, 0], [18, 10], [8, 10], [8, 0]]],
                    },
                },
                {
                    "type": "Feature",
                    "properties": {"id": "L03", "quadra": "Q2", "area_registrada": 50.0},
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[30, 0], [40, 10], [40, 0], [30, 10], [30, 0]]],
                    },
                },
            ],
        }
        self.geojson_path.write_text(json.dumps(fc), encoding="utf-8")
        self.csv_path.write_text("id,area_registrada\nL01,100.0\nL02,80.0\nL03,50.0\n", encoding="utf-8")
        self.tc = JanusGeoToolchain(data_dir=self.root / "plugin_data")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_inspect_count_area_geometry_overlap_compare_and_divergences(self) -> None:
        src = str(self.geojson_path)

        listed = self.tc.execute(tool_name="list_sources_and_layers", args={"source_path": src})
        self.assertTrue(listed["ok"])
        self.assertIn(str(self.geojson_path.resolve()), listed["local_sources"])

        props = self.tc.execute(tool_name="inspect_layer_properties", args={"source_path": src})
        self.assertEqual(props["crs"], "EPSG:31983")
        self.assertEqual(props["feature_count"], 3)
        self.assertEqual(props["geometry_types"], ["Polygon"])

        counts = self.tc.execute(tool_name="count_features", args={"source_path": src, "group_by": "quadra"})
        self.assertEqual(counts["total_features"], 3)
        self.assertEqual(counts["breakdown"], {"Q1": 2, "Q2": 1})

        areas = self.tc.execute(tool_name="calculate_area_perimeter", args={"source_path": src})
        by_id = {r["id"]: r for r in areas["rows"]}
        self.assertAlmostEqual(by_id["L01"]["area_m2"], 100.0, places=2)
        self.assertAlmostEqual(by_id["L01"]["perimeter_m"], 40.0, places=2)
        self.assertAlmostEqual(by_id["L02"]["area_m2"], 100.0, places=2)

        geom = self.tc.execute(tool_name="validate_geometries", args={"source_path": src})
        self.assertEqual(geom["invalid_count"], 1)
        self.assertEqual(geom["rows"][0]["id"], "L03")

        overlaps = self.tc.execute(tool_name="detect_overlaps", args={"source_path": src})
        self.assertEqual(overlaps["overlap_count"], 1)
        self.assertEqual(overlaps["rows"][0]["feature_a"], "L01")
        self.assertEqual(overlaps["rows"][0]["feature_b"], "L02")
        self.assertAlmostEqual(overlaps["rows"][0]["overlap_area_m2"], 20.0, places=2)

        cmp_res = self.tc.execute(
            tool_name="compare_attributes",
            args={"source_path": src, "table_path": str(self.csv_path), "tolerance_pct": 5.0},
        )
        cmp_by_id = {r["id"]: r for r in cmp_res["rows"]}
        self.assertFalse(cmp_by_id["L01"]["divergent"])
        self.assertTrue(cmp_by_id["L02"]["divergent"])  # 100 vs 80 -> 25% diff

        div = self.tc.execute(
            tool_name="build_divergence_table",
            args={"source_path": src, "table_path": str(self.csv_path), "tolerance_pct": 5.0},
        )
        self.assertEqual(div["summary"]["invalid_geometries"], 1)
        self.assertEqual(div["summary"]["overlaps"], 1)
        self.assertGreaterEqual(div["summary"]["area_divergences"], 1)
        self.assertGreaterEqual(len(div["rows"]), 3)

    def test_export_enforces_permission_profile_and_explicit_confirmation(self) -> None:
        rows = [{"id": "L02", "category": "Divergência de área", "diff_pct": 25.0}]

        with self.assertRaises(PermissionError):
            self.tc.execute(
                tool_name="export_results",
                args={"format": "csv", "rows": rows},
                permission_profile="read_only",
                confirmed=True,
            )

        with self.assertRaises(PermissionError):
            self.tc.execute(
                tool_name="export_results",
                args={"format": "csv", "rows": rows},
                permission_profile="export_safe",
                confirmed=False,
            )

        out = self.tc.execute(
            tool_name="export_results",
            args={"format": "csv", "filename": "relatorio_lotes", "rows": rows},
            permission_profile="export_safe",
            confirmed=True,
        )
        self.assertTrue(out["ok"])
        out_file = Path(out["output_path"])
        self.assertTrue(out_file.exists())
        self.assertIn("L02", out_file.read_text(encoding="utf-8"))

        md_out = self.tc.execute(
            tool_name="export_results",
            args={"format": "md", "filename": "relatorio_lotes", "rows": rows},
            permission_profile="export_safe",
            confirmed=True,
        )
        self.assertTrue(Path(md_out["output_path"]).read_text(encoding="utf-8").startswith("# Relatório JanusAI"))

        gj_out = self.tc.execute(
            tool_name="export_results",
            args={"format": "geojson", "filename": "relatorio_lotes", "rows": rows},
            permission_profile="export_safe",
            confirmed=True,
        )
        gj_data = json.loads(Path(gj_out["output_path"]).read_text(encoding="utf-8"))
        self.assertEqual(gj_data["type"], "FeatureCollection")

    def test_preview_layer_and_sanitized_audit_logger(self) -> None:
        from janus_ai_service.audit import AuditLogger

        preview = self.tc.preview_layer({"source_path": str(self.geojson_path)})
        self.assertTrue(preview["ok"])
        self.assertEqual(preview["returned_features"], 3)
        self.assertEqual(preview["bbox"], [0.0, 0.0, 40.0, 10.0])

        logger = AuditLogger(self.root / "plugin_data")
        logger.record(
            kind="agent_chat",
            name="gemini:gemini-2.5-flash",
            ok=True,
            summary="Teste auditável",
            details={"api_key": "secret-should-be-redacted", "token": "tok-123", "runId": "r1"},
        )
        entries = logger.read_recent(10)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["details"]["api_key"], "[REDACTED]")
        self.assertEqual(entries[0]["details"]["token"], "[REDACTED]")
        self.assertEqual(entries[0]["details"]["runId"], "r1")


if __name__ == "__main__":
    unittest.main()
