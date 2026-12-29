"""Runtime and geospatial library diagnostics for the JanusAI Python service.

Reports individual versions, GEOS/Shapely health, compatibility warnings (for
example pre-release Python 3.14+/3.15.x where geospatial wheels may be missing
or unstable), and compact runtime metadata attached to tool executions and
audit logs.
"""

from __future__ import annotations

import importlib
import importlib.metadata
import importlib.util
import platform
import sys
from typing import Any

RECOMMENDED_PYTHON = "3.12"
MIN_SUPPORTED_MINOR = 11
MAX_TESTED_MINOR = 13


def _pkg_version(module_name: str, dist_name: str | None = None) -> str | None:
    for candidate in (dist_name or module_name, module_name):
        try:
            return importlib.metadata.version(candidate)
        except importlib.metadata.PackageNotFoundError:
            continue
    try:
        mod = importlib.import_module(module_name)
        ver = getattr(mod, "__version__", None)
        return str(ver) if ver else None
    except Exception:
        return None


def _probe_library(
    key: str,
    module_name: str,
    *,
    dist_name: str | None = None,
    required_for: str,
) -> dict[str, Any]:
    try:
        spec = importlib.util.find_spec(module_name)
    except (ImportError, ModuleNotFoundError, ValueError) as exc:
        return {
            "key": key,
            "module": module_name,
            "installed": False,
            "healthy": False,
            "version": None,
            "detail": f"Indisponível ({exc}). Necessária para {required_for}.",
        }

    if spec is None:
        return {
            "key": key,
            "module": module_name,
            "installed": False,
            "healthy": False,
            "version": None,
            "detail": f"Não instalada. Necessária para {required_for}.",
        }

    try:
        mod = importlib.import_module(module_name)
        version = _pkg_version(module_name, dist_name) or "desconhecida"
        extra: dict[str, Any] = {}
        detail = f"OK (v{version})"

        if key == "shapely":
            geos_ver = getattr(mod, "geos_version_string", None)
            if geos_ver:
                extra["geos_version"] = str(geos_ver)
                detail = f"OK (Shapely {version} / GEOS {geos_ver})"
            # Lightweight functional healthcheck
            from shapely.geometry import Polygon

            poly = Polygon([(0, 0), (1, 0), (1, 1), (0, 1), (0, 0)])
            if not poly.is_valid or poly.area <= 0:
                return {
                    "key": key,
                    "module": module_name,
                    "installed": True,
                    "healthy": False,
                    "version": version,
                    **extra,
                    "detail": "Shapely importou, mas falhou no teste básico de geometria GEOS.",
                }
        elif key == "pyogrio":
            gdal_ver = getattr(mod, "__gdal_version_string__", None)
            if gdal_ver:
                extra["gdal_version"] = str(gdal_ver)
                detail = f"OK (PyOGRIO {version} / GDAL {gdal_ver})"

        return {
            "key": key,
            "module": module_name,
            "installed": True,
            "healthy": True,
            "version": version,
            **extra,
            "detail": detail,
        }
    except Exception as exc:
        return {
            "key": key,
            "module": module_name,
            "installed": True,
            "healthy": False,
            "version": _pkg_version(module_name, dist_name),
            "detail": f"Erro ao importar {module_name}: {exc}",
        }


def collect_environment_diagnostics() -> dict[str, Any]:
    """Return detailed Python and geospatial dependency diagnostics."""
    vi = sys.version_info
    py_version = platform.python_version()
    py_compatible = vi.major == 3 and MIN_SUPPORTED_MINOR <= vi.minor <= MAX_TESTED_MINOR
    warnings: list[str] = []

    if vi.major == 3 and vi.minor > MAX_TESTED_MINOR:
        warnings.append(
            f"Python {py_version} é mais recente que a faixa recomendada (3.11–3.13). "
            f"Bibliotecas nativas (GeoAgent, Shapely/GEOS, GeoPandas, PyOGRIO) podem apresentar "
            f"incompatibilidade ou falta de wheels. Recomendamos configurar Python {RECOMMENDED_PYTHON}."
        )
    elif vi.major < 3 or (vi.major == 3 and vi.minor < MIN_SUPPORTED_MINOR):
        warnings.append(
            f"Python {py_version} está abaixo do mínimo suportado (3.11+). Recomendamos Python {RECOMMENDED_PYTHON}."
        )

    libs = {
        "geoagent": _probe_library(
            "geoagent", "geoagent", dist_name="geoagent", required_for="orquestração GeoAgent"
        ),
        "strands": _probe_library(
            "strands", "strands", dist_name="strands-agents", required_for="runtime de agentes Strands"
        ),
        "google_genai": _probe_library(
            "google_genai", "google.genai", dist_name="google-genai", required_for="provedor Gemini"
        ),
        "shapely": _probe_library(
            "shapely", "shapely", dist_name="shapely", required_for="operações geométricas GEOS e interseções"
        ),
        "geopandas": _probe_library(
            "geopandas", "geopandas", dist_name="geopandas", required_for="leitura vetorial avançada (GPKG/SHP)"
        ),
        "pyogrio": _probe_library(
            "pyogrio", "pyogrio", dist_name="pyogrio", required_for="driver GDAL/OGR para GeoPackage e Shapefile"
        ),
        "pyproj": _probe_library(
            "pyproj", "pyproj", dist_name="pyproj", required_for="sistemas de referência de coordenadas (CRS)"
        ),
        "pandas": _probe_library(
            "pandas", "pandas", dist_name="pandas", required_for="tabelas e atributos cadastrais"
        ),
    }

    for lib in libs.values():
        if lib["installed"] and not lib["healthy"]:
            warnings.append(f"Dependência com falha de carregamento ({lib['key']}): {lib['detail']}")

    geo_ready = all(libs[k]["healthy"] for k in ("shapely", "geopandas", "pyogrio"))
    if not geo_ready:
        missing = [k for k in ("shapely", "geopandas", "pyogrio") if not libs[k]["healthy"]]
        warnings.append(
            f"Bibliotecas geoespaciais incompletas ({', '.join(missing)}). "
            "GeoJSON funciona em modo básico, mas GPKG/SHP e interseções GEOS requerem todas saudáveis."
        )

    return {
        "python": {
            "version": py_version,
            "executable": sys.executable,
            "compatible": py_compatible,
            "recommended": RECOMMENDED_PYTHON,
            "status": "ok" if py_compatible else "warning",
        },
        "libraries": libs,
        "geospatial_healthy": geo_ready,
        "warnings": warnings,
    }


def compact_runtime_metadata() -> dict[str, Any]:
    """Compact runtime snapshot attached to each tool execution and audit entry."""
    diag = collect_environment_diagnostics()
    libs = diag["libraries"]
    return {
        "python_version": diag["python"]["version"],
        "python_compatible": diag["python"]["compatible"],
        "libraries": {
            k: {
                "installed": v["installed"],
                "healthy": v["healthy"],
                "version": v["version"],
                **(
                    {"geos_version": v["geos_version"]}
                    if "geos_version" in v
                    else {}
                ),
                **(
                    {"gdal_version": v["gdal_version"]}
                    if "gdal_version" in v
                    else {}
                ),
            }
            for k, v in libs.items()
        },
    }
