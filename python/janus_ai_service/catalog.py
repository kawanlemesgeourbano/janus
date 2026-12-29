"""Controlled tool catalog metadata for JanusAI.

Each tool declares explicit category, permission level, confirmation requirement,
and real implementation status so the UI never advertises fictitious capabilities.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


@dataclass(frozen=True)
class ToolDescriptor:
    name: str
    title: str
    category: str
    description: str
    permission_level: str  # "read_only" | "export_safe" | "write_guarded"
    requires_confirmation: bool
    implemented: bool
    engines: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["engines"] = list(self.engines)
        return data


CONTROLLED_TOOL_CATALOG: tuple[ToolDescriptor, ...] = (
    ToolDescriptor(
        name="list_sources_and_layers",
        title="Listar projetos e camadas",
        category="qgis",
        description="Lista camadas disponíveis no projeto QGIS conectado ou em arquivos vetoriais carregados.",
        permission_level="read_only",
        requires_confirmation=False,
        implemented=True,
        engines=("qgis_bridge", "standalone"),
    ),
    ToolDescriptor(
        name="inspect_layer_properties",
        title="Propriedades da camada",
        category="qgis",
        description="Consulta CRS, tipo geométrico, extensão espacial e esquema de atributos da camada.",
        permission_level="read_only",
        requires_confirmation=False,
        implemented=True,
        engines=("qgis_bridge", "standalone"),
    ),
    ToolDescriptor(
        name="count_features",
        title="Contar feições",
        category="cadastre",
        description="Retorna contagem total de feições e distribuição opcional por atributo.",
        permission_level="read_only",
        requires_confirmation=False,
        implemented=True,
        engines=("qgis_bridge", "standalone"),
    ),
    ToolDescriptor(
        name="calculate_area_perimeter",
        title="Calcular áreas e perímetros",
        category="area",
        description="Calcula área (m²/ha) e perímetro (m) com projeção métrica ou cálculo geodésico.",
        permission_level="read_only",
        requires_confirmation=False,
        implemented=True,
        engines=("standalone", "qgis_bridge"),
    ),
    ToolDescriptor(
        name="validate_geometries",
        title="Verificar geometrias inválidas",
        category="geometry",
        description="Identifica auto-interseções, anéis abertos e geometrias nulas ou vazias com diagnóstico.",
        permission_level="read_only",
        requires_confirmation=False,
        implemented=True,
        engines=("standalone", "qgis_bridge"),
    ),
    ToolDescriptor(
        name="detect_overlaps",
        title="Detectar sobreposições",
        category="spatial",
        description="Localiza pares de feições sobrepostas e calcula a área de interseção entre elas.",
        permission_level="read_only",
        requires_confirmation=False,
        implemented=True,
        engines=("standalone",),
    ),
    ToolDescriptor(
        name="compare_attributes",
        title="Comparar atributos e documentos",
        category="ocr",
        description="Cruza áreas e atributos da camada com planilhas CSV/XLSX ou valores extraídos de documentos.",
        permission_level="read_only",
        requires_confirmation=False,
        implemented=True,
        engines=("standalone",),
    ),
    ToolDescriptor(
        name="build_divergence_table",
        title="Gerar tabela de divergências",
        category="reports",
        description="Consolida inconsistências cadastrais e tolerâncias em tabela estruturada para auditoria.",
        permission_level="read_only",
        requires_confirmation=False,
        implemented=True,
        engines=("standalone",),
    ),
    ToolDescriptor(
        name="export_results",
        title="Exportar resultados",
        category="conversion",
        description="Exporta resultados para GeoPackage, GeoJSON, CSV ou relatório em novo arquivo (nunca sobrescreve originais).",
        permission_level="export_safe",
        requires_confirmation=True,
        implemented=True,
        engines=("standalone",),
    ),
)


def list_tool_descriptors() -> list[dict[str, Any]]:
    return [tool.to_dict() for tool in CONTROLLED_TOOL_CATALOG]
