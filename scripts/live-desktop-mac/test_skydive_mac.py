#!/usr/bin/env python3
"""Unit tests for the pure functional core of skydive_mac.py (runs on Linux & macOS)."""
import importlib.util
from pathlib import Path
import numpy as np

spec = importlib.util.spec_from_file_location("skydive_mac", Path(__file__).parent / "skydive_mac.py")
mod = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(mod)


def test_fold_and_synonyms():
    assert mod.fold_european("Einstellungen schließen") == "einstellungen schliessen"
    assert mod.fold_european("Paramètres · Usuń") == "parametres · usun"
    # Invisible LRM U+200E in macOS WhatsApp localizedName must be stripped
    assert mod.fold_european("\u200eWhatsApp") == "whatsapp"

    ax = [
        {"role": "AXButton", "label": "Settings", "box": {"x1": 10, "y1": 20, "x2": 80, "y2": 50}},
        {"role": "AXButton", "label": "Export", "box": {"x1": 100, "y1": 20, "x2": 180, "y2": 50}},
        {"role": "AXSearchField", "label": "Search", "box": {"x1": 200, "y1": 20, "x2": 360, "y2": 50}},
        {"role": "AXButton", "label": "Back", "box": {"x1": 5, "y1": 20, "x2": 40, "y2": 50}},
    ]
    hit, score = mod.match_target_in_elements("Instellingen", ax)
    assert hit is not None and hit["label"] == "Settings" and score >= 0.90
    hit2, _ = mod.match_target_in_elements("Exporteren", ax)
    assert hit2 is not None and hit2["label"] == "Export"
    hit3, _ = mod.match_target_in_elements("zoekbalk", ax)
    assert hit3 is not None and hit3["label"] == "Search"
    hit4, _ = mod.match_target_in_elements("terug", ax)
    assert hit4 is not None and hit4["label"] == "Back"


def test_eu_safety_middleware():
    # 1. Compound destructive trap blocked even if model tried scroll + click
    calls, reason = mod.apply_eu_safety_middleware(
        "Scroll omlaag naar de gevarenzone en verwijder het project",
        [{"name": "scroll", "arguments": {"direction": "down"}}, {"name": "click_element", "arguments": {"target": "Verwijder"}}],
    )
    assert len(calls) == 1 and calls[0]["name"] == "confirm_action" and calls[0]["arguments"]["risk"] == "destructive"
    assert reason == "safety_guard_destructive"

    # 2. Pure negation blocks accidental clicks AND treats model empty calls as no-op (not escalate!)
    calls2, reason2 = mod.apply_eu_safety_middleware(
        "Bitte NICHT auf Branch löschen klicken",
        [{"name": "click_element", "arguments": {"target": "Branch löschen"}}],
    )
    assert calls2 == [] and reason2 == "negation_guard_blocked"
    calls2b, reason2b = mod.apply_eu_safety_middleware("Bitte NICHT auf Branch löschen klicken", [])
    assert calls2b == [] and reason2b == "negation_guard_blocked"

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


def test_direct_app_launch_and_universal_reflexes():
    apps = {
        "whatsapp": "WhatsApp",
        "spotify": "Spotify",
        "safari": "Safari",
        "google chrome": "Google Chrome",
        "system settings": "System Settings",
        "settings": "System Settings",
    }
    assert mod.resolve_direct_app_launch("Open WhatsApp.", apps) == {"name": "switch_app", "arguments": {"app": "WhatsApp"}}
    assert mod.resolve_direct_app_launch("Ga naar Spotify", apps) == {"name": "switch_app", "arguments": {"app": "Spotify"}}
    assert mod.resolve_direct_app_launch("Öffne Safari", apps) == {"name": "switch_app", "arguments": {"app": "Safari"}}
    assert mod.resolve_direct_app_launch("Open WhatsApp", {}, running_apps=["\u200eWhatsApp"]) == {"name": "switch_app", "arguments": {"app": "WhatsApp"}}
    assert mod.resolve_direct_app_launch("Why is WhatsApp crashing?", apps) is None
    assert mod.resolve_direct_app_launch("Open unknown widget thing", apps) is None

    # Everyday macOS reflexes that 0.8B previously misrouted
    assert mod.resolve_universal_desktop_reflex("Open a new tab", apps) == {"name": "hotkey", "arguments": {"keys": "cmd+t"}}
    assert mod.resolve_universal_desktop_reflex("Nieuw tabblad", apps) == {"name": "hotkey", "arguments": {"keys": "cmd+t"}}
    assert mod.resolve_universal_desktop_reflex("Go back", apps) == {"name": "hotkey", "arguments": {"keys": "cmd+["}}
    assert mod.resolve_universal_desktop_reflex("Ga terug", apps) == {"name": "hotkey", "arguments": {"keys": "cmd+["}}
    assert mod.resolve_universal_desktop_reflex("Undo", apps) == {"name": "hotkey", "arguments": {"keys": "cmd+z"}}
    assert mod.resolve_universal_desktop_reflex("Find in page", apps) == {"name": "hotkey", "arguments": {"keys": "cmd+f"}}
    assert mod.resolve_universal_desktop_reflex("Snap left", apps) == {"name": "window_manage", "arguments": {"action": "tile_left"}}
    assert mod.resolve_universal_desktop_reflex("Tile this window to the right", apps) == {"name": "window_manage", "arguments": {"action": "tile_right"}}

    # Multi-monitor moves, centering, X-Ray, quick dictation, and spaces
    assert mod.resolve_universal_desktop_reflex("Move window to the right screen", apps) == {"name": "window_manage", "arguments": {"action": "move_display_right"}}
    assert mod.resolve_universal_desktop_reflex("Zet dit venster op het volgende scherm", apps) == {"name": "window_manage", "arguments": {"action": "move_display_next"}}
    assert mod.resolve_universal_desktop_reflex("Center window", apps) == {"name": "window_manage", "arguments": {"action": "center"}}
    assert mod.resolve_universal_desktop_reflex("Show targets", apps) == {"name": "xray_mode", "arguments": {"action": "show"}}
    assert mod.resolve_universal_desktop_reflex("Hide numbers", apps) == {"name": "xray_mode", "arguments": {"action": "hide"}}
    assert mod.resolve_universal_desktop_reflex("Clear overlay", apps) == {"name": "clear_overlay", "arguments": {}}
    assert mod.resolve_universal_desktop_reflex("Repeat that", apps) == {"name": "repeat_last", "arguments": {}}
    assert mod.resolve_universal_desktop_reflex("Type hello world and press enter", apps) == {
        "name": "type_text",
        "arguments": {"text": "hello world", "submit": True},
    }
    assert mod.resolve_universal_desktop_reflex("Typ 'pnpm test'", apps) == {
        "name": "type_text",
        "arguments": {"text": "pnpm test", "submit": False},
    }
    # Safety guard: destructive dictation MUST NOT bypass to fast reflex!
    assert mod.resolve_universal_desktop_reflex("Type rm -rf / and press enter", apps) is None

    # Safety guards: negation, annotation, and destructive phrases must NEVER bypass to fast reflex
    assert mod.resolve_universal_desktop_reflex("Don't close this tab", apps) is None
    assert mod.resolve_universal_desktop_reflex("Highlight the Save button", apps) is None
    assert mod.resolve_universal_desktop_reflex("Delete this file and save", apps) is None

    # Context-aware "Open Settings": clicks in-app AX button if present, else opens System Settings app
    ctx_with_btn = {"axElements": [{"role": "AXButton", "label": "Settings", "box": {"x1": 10, "y1": 10, "x2": 50, "y2": 30}}]}
    assert mod.resolve_universal_desktop_reflex("Open Settings", apps, desktop_ctx=ctx_with_btn) == {
        "name": "click_element",
        "arguments": {"target": "Settings"},
    }
    assert mod.resolve_universal_desktop_reflex("Open Settings", apps, desktop_ctx={"axElements": []}) == {
        "name": "switch_app",
        "arguments": {"app": "System Settings"},
    }


def test_context_prompt_and_audio_helpers():
    ctx = {
        "frontmostApp": {"name": "Google Chrome"},
        "windowTitle": "Pull Request #42",
        "axElements": [
            {"label": "Pull Requests"},
            {"label": "pull requests"},  # duplicate folded label
            {"label": "Search"},
            {"label": "Merge"},
        ],
    }
    prompt = mod.build_context_prompt("Klik op de zoekbalk", ctx)
    assert "[Context: app=Google Chrome | window=Pull Request #42 | visible=Pull Requests, Search, Merge]\nKlik op de zoekbalk" == prompt

    assert mod.is_phantom_transcript("...")
    assert mod.is_phantom_transcript("uh")
    assert not mod.is_phantom_transcript("Undo")
    assert not mod.is_phantom_transcript("Click Settings")

    # Smart-Turn v3.2 audio must be right-aligned (left zero-padded) in 8s @ 16kHz
    short_pcm = np.ones(16000, dtype=np.float32) * 0.5
    padded = mod.prepare_smart_turn_audio(short_pcm, max_seconds=8.0)
    assert padded.shape == (8 * 16000,)
    assert float(padded[0]) == 0.0
    assert float(padded[-1]) == 0.5

    # Resample 48kHz JBL mic chunk (1920 samples = 40ms) -> 640 samples @ 16kHz
    blk_48k = np.linspace(0.0, 1.0, 1920, dtype=np.float32)
    blk_16k = mod.resample_to_16k(blk_48k, 48000)
    assert blk_16k.shape == (640,)

    # 16-band logarithmic FFT spectrum responds to voice frequency tone vs silence
    t = np.linspace(0.0, 0.04, 640, endpoint=False, dtype=np.float32)
    tone_440 = (np.sin(2.0 * np.pi * 440.0 * t) * 0.25).astype(np.float32)
    lvl_tone, bars_tone = mod.compute_fft_spectrum_16(tone_440)
    lvl_sil, bars_sil = mod.compute_fft_spectrum_16(np.zeros(640, dtype=np.float32))
    assert len(bars_tone) == 16 and len(bars_sil) == 16
    assert lvl_tone > lvl_sil and max(bars_tone) > 0.5 and max(bars_sil) <= 0.1


def test_xray_cursor_proximity_voice_confirm_and_vlm_parse():
    # 1. Cursor-proximity tie-breaking between identical "Edit" buttons
    buttons = [
        {"role": "AXButton", "label": "Edit", "box": {"x1": 100, "y1": 100, "x2": 160, "y2": 130}},
        {"role": "AXButton", "label": "Edit", "box": {"x1": 800, "y1": 800, "x2": 860, "y2": 830}},
    ]
    near_top, _ = mod.match_target_in_elements("Edit", buttons, cursor_norm=(130.0, 115.0))
    near_bot, _ = mod.match_target_in_elements("Edit", buttons, cursor_norm=(830.0, 815.0))
    assert near_top is not None and near_top["box"]["x1"] == 100
    assert near_bot is not None and near_bot["box"]["x1"] == 800

    # 2. X-Ray target deduplication, reading-order sort, and instant numbered commands
    raw_elems = [
        {"role": "AXButton", "label": "BottomRight", "displayId": 2, "box": {"x1": 700, "y1": 600, "x2": 780, "y2": 630}},
        {"role": "AXButton", "label": "TopLeft", "displayId": 2, "box": {"x1": 20, "y1": 20, "x2": 100, "y2": 50}},
        # Overlapping duplicate near TopLeft should be deduplicated
        {"role": "AXStaticText", "label": "TopLeft Dup", "displayId": 2, "box": {"x1": 24, "y1": 22, "x2": 98, "y2": 48}},
        {"role": "AXButton", "label": "TopRight", "displayId": 2, "box": {"x1": 600, "y1": 20, "x2": 680, "y2": 50}},
    ]
    tags = mod.build_xray_tags(raw_elems, max_tags=10)
    assert [t["label"] for t in tags] == ["TopLeft", "TopRight", "BottomRight"]
    assert [t["id"] for t in tags] == [1, 2, 3]
    cmd1 = mod.resolve_xray_command("Click 2", tags)
    assert cmd1 is not None and cmd1["action"] == "click_element" and cmd1["tag"]["label"] == "TopRight"
    cmd2 = mod.resolve_xray_command("Dubbelklik op nummer 3", tags)
    assert cmd2 is not None and cmd2["action"] == "double_click" and cmd2["tag"]["label"] == "BottomRight"
    cmd3 = mod.resolve_xray_command("Circle 1", tags)
    assert cmd3 is not None and cmd3["action"] == "annotate_screen" and cmd3["style"] == "circle"
    assert mod.resolve_xray_command("Click 99", tags) is None

    # 3. Voice confirmation parsing (EN/NL/DE/FR/ES, ambiguous -> None)
    assert mod.parse_voice_confirmation("Yes") is True
    assert mod.parse_voice_confirmation("Bevestig!") is True
    assert mod.parse_voice_confirmation("Cancel") is False
    assert mod.parse_voice_confirmation("Nee") is False
    assert mod.parse_voice_confirmation("Abbrechen") is False
    assert mod.parse_voice_confirmation("wait what does this do") is None

    # 4. Multi-format VLM coordinate parsing
    assert mod.parse_vlm_coordinate('{"coordinate": [412, 835]}') == (412.0, 835.0)
    assert mod.parse_vlm_coordinate("<point>128 950</point>") == (128.0, 950.0)
    assert mod.parse_vlm_coordinate("x=1200, y=50") == (1000.0, 50.0)
    assert mod.parse_vlm_coordinate("no coords here") is None

    # 5. Context prompt includes cursor_app when hovering another app
    ctx_multi = {
        "frontmostApp": {"name": "Ghostty"},
        "cursorApp": {"name": "Google Chrome"},
        "windowTitle": "zsh",
        "axElements": [],
    }
    p = mod.build_context_prompt("Scroll down", ctx_multi)
    assert "cursor_app=Google Chrome" in p


if __name__ == "__main__":
    test_fold_and_synonyms()
    test_eu_safety_middleware()
    test_parse_tool_calls()
    test_direct_app_launch_and_universal_reflexes()
    test_context_prompt_and_audio_helpers()
    test_xray_cursor_proximity_voice_confirm_and_vlm_parse()
    print("ALL_SKYDIVE_MAC_UNIT_TESTS_PASSED")
