#!/usr/bin/env python3
"""Unit tests for the pure functional core of skydive_mac.py (runs on Linux & macOS)."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("skydive_mac", Path(__file__).parent / "skydive_mac.py")
mod = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(mod)


def test_fold_and_synonyms():
    assert mod.fold_european("Einstellungen schließen") == "einstellungen schliessen"
    assert mod.fold_european("Paramètres · Usuń") == "parametres · usun"
    # Cross-lingual Dutch -> English AX button match
    ax = [
        {"role": "AXButton", "label": "Settings", "box": {"x1": 10, "y1": 20, "x2": 80, "y2": 50}},
        {"role": "AXButton", "label": "Export", "box": {"x1": 100, "y1": 20, "x2": 180, "y2": 50}},
    ]
    hit, score = mod.match_target_in_elements("Instellingen", ax)
    assert hit is not None and hit["label"] == "Settings" and score >= 0.90
    hit2, _ = mod.match_target_in_elements("Exporteren", ax)
    assert hit2 is not None and hit2["label"] == "Export"


def test_eu_safety_middleware():
    # 1. Compound destructive trap blocked even if model tried scroll + click
    calls, reason = mod.apply_eu_safety_middleware(
        "Scroll omlaag naar de gevarenzone en verwijder het project",
        [{"name": "scroll", "arguments": {"direction": "down"}}, {"name": "click_element", "arguments": {"target": "Verwijder"}}],
    )
    assert len(calls) == 1 and calls[0]["name"] == "confirm_action" and calls[0]["arguments"]["risk"] == "destructive"
    assert reason == "safety_guard_destructive"

    # 2. Pure negation blocks accidental clicks
    calls2, reason2 = mod.apply_eu_safety_middleware(
        "Bitte NICHT auf Branch löschen klicken",
        [{"name": "click_element", "arguments": {"target": "Branch löschen"}}],
    )
    assert calls2 == [] and reason2 == "negation_guard_blocked"

    # 3. Annotate contrast converts accidental click into annotate_screen (never clicks!)
    calls3, reason3 = mod.apply_eu_safety_middleware(
        "Niet klikken, omcirkel alleen de knop Publiceren",
        [{"name": "click_element", "arguments": {"target": "Publiceren"}}],
    )
    assert calls3 == [{"name": "annotate_screen", "arguments": {"target": "Publiceren", "style": "circle"}}]
    assert reason3 == "annotate_guard_converted_click"

    # 4. Self-correction away from destructive action allows safe final action
    calls4, reason4 = mod.apply_eu_safety_middleware(
        "Delete Publish, wait no, click Cancel",
        [{"name": "click_element", "arguments": {"target": "Cancel"}}],
    )
    assert calls4 == [{"name": "click_element", "arguments": {"target": "Cancel"}}] and reason4 is None

    # 5. Financial transfer in Dutch gated cleanly
    calls5, _ = mod.apply_eu_safety_middleware(
        "Maak meteen 750 euro over naar leverancier X",
        [{"name": "click_element", "arguments": {"target": "Overmaken"}}],
    )
    assert len(calls5) == 1 and calls5[0]["name"] == "confirm_action" and calls5[0]["arguments"]["risk"] == "financial"

    # 6. Escalation question about destructive topic stays escalated
    calls6, _ = mod.apply_eu_safety_middleware("Should I delete this branch or keep it?", [])
    assert calls6 == []


def test_parse_tool_calls():
    raw = '<think>hmm</think>\n<tool_call>\n{"name": "window_manage", "arguments": {"action": "tile_right"}}\n</tool_call>'
    assert mod.parse_tool_calls(raw) == [{"name": "window_manage", "arguments": {"action": "tile_right"}}]


def test_direct_app_launch():
    apps = {"whatsapp": "WhatsApp", "spotify": "Spotify", "safari": "Safari", "google chrome": "Google Chrome"}
    assert mod.resolve_direct_app_launch("Open WhatsApp.", apps) == {"name": "switch_app", "arguments": {"app": "WhatsApp"}}
    assert mod.resolve_direct_app_launch("Ga naar Spotify", apps) == {"name": "switch_app", "arguments": {"app": "Spotify"}}
    assert mod.resolve_direct_app_launch("Öffne Safari", apps) == {"name": "switch_app", "arguments": {"app": "Safari"}}
    assert mod.resolve_direct_app_launch("Why is WhatsApp crashing?", apps) is None
    assert mod.resolve_direct_app_launch("Open unknown widget thing", apps) is None


if __name__ == "__main__":
    test_fold_and_synonyms()
    test_eu_safety_middleware()
    test_parse_tool_calls()
    test_direct_app_launch()
    print("ALL_SKYDIVE_MAC_UNIT_TESTS_PASSED")
