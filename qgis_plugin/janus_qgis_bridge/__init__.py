"""QGIS plugin entrypoint for Janus QGIS Bridge."""

from __future__ import annotations


def classFactory(iface):  # noqa: N802
    from .bridge_plugin import JanusQgisBridgePlugin

    return JanusQgisBridgePlugin(iface)
