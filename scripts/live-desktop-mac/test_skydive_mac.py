#!/usr/bin/env python3
"""Offline core and socket integration tests for the Live Desktop supervisor."""
import json
import queue
import socket
import struct
import tempfile
import threading
import unittest
import uuid
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
import skydive_mac as mod


def test_regressions():
    apps = {"system settings": "System Settings", "settings": "System Settings"}
    ctx = {"targets": [{"label": "Settings", "role": "AXButton"}]}
    for text, name, args in [
        ("Right click Settings", "right_click", {"target": "Settings"}),
        ("Bottom of page", "scroll", {"direction": "down", "amount": "bottom"}),
        ("Open System Settings", "switch_app", {"app": "System Settings"}),
        ("Open Settings", "click_element", {"target": "Settings"}),
        ("Click Save", "click_element", {"target": "Save"}),
        ("Double-click Folder", "double_click", {"target": "Folder"}),
        ("Circle Save", "annotate_screen", {"target": "Save", "style": "circle"}),
        ("Point at Export", "annotate_screen", {"target": "Export", "style": "arrow"}),
        ("Highlight the Save button", "annotate_screen", {"target": "Save", "style": "box"}),
        ("Scroll up", "scroll", {"direction": "up", "amount": "medium"}),
        ("Scroll down one page", "scroll", {"direction": "down", "amount": "page"}),
        ("Page up", "scroll", {"direction": "up", "amount": "page"}),
        ("Top of the page", "scroll", {"direction": "up", "amount": "top"}),
        ("Close window", "window_manage", {"action": "close_window"}),
        ("Stop", "stop", {}), ("Cancel", "stop", {}),
        *[(f"Press {key}", "hotkey", {"keys": key}) for key in ("tab", "escape", "enter")],
        *[(f"{verb} Safari", "switch_app", {"app": "Safari"})
          for verb in ("Switch to", "Schakel naar", "Wechsle zu", "Passe à")],
    ]:
        assert mod.resolve_universal_desktop_reflex(text, apps, ctx) == {"name": name, "arguments": args}, text

    assert not mod.is_phantom_transcript("7", xray_active=True)
    assert mod.is_phantom_transcript("7")
    for query, label in [
        ("Save", "Don't Save"), ("Save as PDF", "Save"), ("Delete project", "Delete user"),
        ("Settings", "Settings unavailable"), ("Send", "Resend"), ("Edit", "Credit"),
        ("Back", "Background"),
    ]:
        assert mod.ui_label_similarity(query, label) < 0.72
        assert mod.match_target_in_elements(query, [{"label": label}])[0] is None
    button = {"label": "Save", "role": "AXButton"}
    match, _ = mod.match_target_in_elements("Save", [button, {**button, "label": "Opslaan"}])
    assert match["status"] == "ambiguous" and len(match["candidates"]) == 2
    assert mod.match_target_in_elements("Save", [{**button, "enabled": False}])[0] is None
    assert mod.match_target_in_elements("Save", [{"label": "Save", "role": "AXStaticText"}, button])[0] == button
    for invalid in ("I cannot find it, image [1920,1080]", "[4,5]", '{"coordinate":[true,1]}',
                    '{"coordinate":[0,1001]}', '<point>10 -3</point>', 'no <point>12 40</point>'):
        assert mod.parse_vlm_coordinate(invalid) is None
    click = {"name": "click_element", "arguments": {"target": "Save"}}
    delete = {"name": "click_element", "arguments": {"target": "Delete"}}
    for text in ("Please don't click Save", "Klik niet op Opslaan", "Please don’t click Save"):
        assert mod.apply_eu_safety_middleware(text, [click])[0] == []
    assert mod.apply_eu_safety_middleware("7", [delete])[0][0]["name"] == "confirm_action"
    assert mod.apply_eu_safety_middleware("Delete, wait no, click Save", [delete, click])[0] == [click]
    assert mod.apply_eu_safety_middleware("Circle Save", [click, {"name": "hotkey", "arguments": {"keys": "cmd+v"}}])[0] == [
        {"name": "annotate_screen", "arguments": {"target": "Save", "style": "circle"}}
    ]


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

    # Safety guards: negation and destructive phrases must NEVER bypass to fast reflex
    assert mod.resolve_universal_desktop_reflex("Don't close this tab", apps) is None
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
    assert mod.parse_vlm_coordinate("x=1200, y=50") is None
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


class BridgeTests(unittest.TestCase):
    """The native side is a pair of real stream sockets. Only models and desktop results are fakes."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.bridge = mod.NativeBridge(support=root, socket_dir=root / "sockets")
        self.addCleanup(self.bridge.stop)
        self.brain = Mock()
        self.stt = Mock()
        self.stt.try_partial_pcm.return_value = None
        self.stt.transcribe_pcm.return_value = ("Scroll down", 1.0)
        self.controller = mod.LiveDesktopController(
            self.bridge, self.brain, mod.GroundingCascade(self.bridge), mod.VoiceBack(), self.stt, {})
        self.addCleanup(self.controller.close)
        self.bridge.start()
        self.session = json.loads(self.bridge.session_file.read_text())
        self.context = {"snapshotId": "s1", "display": {"id": 9}, "targets": []}
        self.connect()

    def socket(self, key):
        sock = socket.socket(socket.AF_UNIX)
        self.addCleanup(sock.close)
        sock.settimeout(3)
        sock.connect(self.session[key])
        stream = sock.makefile("rb")
        self.addCleanup(stream.close)
        return sock, stream

    def connect(self):
        self.control, self.reader = self.socket("controlSocket")
        self.control.sendall(mod.encode_line({
            "jsonrpc": "2.0", "id": "hello", "method": "session.hello",
            "params": {"protocolVersion": 2, "token": self.session["token"]}}))
        hello = mod.read_header(self.reader)["result"]
        self.assertEqual(hello["sessionId"], self.session["sessionId"])
        self.assertEqual(hello["audioFormat"]["frameSamples"], 320)
        self.scope = {k: hello[k] for k in ("sessionId", "connectionId")}
        self.audio, stream = self.socket("audioSocket")
        self.audio.sendall(mod.encode_line({**self.scope, "token": self.session["token"]}))
        self.assertEqual(mod.read_header(stream), {"ok": True})

    def send(self, method, **params):
        self.control.sendall(mod.encode_line({
            "jsonrpc": "2.0", "method": method, "params": {**params, **self.scope}}))

    def reply(self, request, **result):
        self.control.sendall(mod.encode_line({"jsonrpc": "2.0", "id": request["id"], "result": result}))

    def expect(self, method):
        while True:
            msg = mod.read_header(self.reader)
            params = msg["params"]
            for key, value in self.scope.items():
                self.assertEqual(params[key], value)
            if msg["method"] == method:
                return msg
            if msg["method"] == "context.get":
                self.reply(msg, **self.context)
            elif msg["method"] in ("session.sync", "audio.configure"):
                self.reply(msg, ok=True)
            elif msg["method"] == "session.ping":
                self.reply(msg, sequence=params["sequence"])
            elif msg["method"] == "hud.status":
                self.assertNotEqual(params["activity"], "failed", params)
            elif msg["method"] not in ("hud.partial", "hud.sound", "hud.annotate", "hud.clear", "xray.clear"):
                self.fail(f"Unexpected {msg}")

    def command(self, text):
        tid = str(uuid.uuid4())
        self.send("command.submit", turnId=tid, text=text, displayId=9)
        return tid

    def begin(self, tid, source="ptt"):
        self.send("voice.begin", turnId=tid, source=source, displayId=9)

    def frame(self, tid, seq, samples, flags=0):
        pcm = struct.pack(f"<{len(samples)}h", *samples)
        return struct.pack("<16sIHH640s", uuid.UUID(tid).bytes, seq, len(samples), flags, pcm)

    def test_control_reader_can_cancel_while_ptt_transcribes(self):
        started, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def slow_stt(pcm):
            started.set()
            release.wait(5)
            return "Press Enter", 10.0

        self.stt.transcribe_pcm.side_effect = slow_stt
        tid = str(uuid.uuid4())
        self.begin(tid)
        self.audio.sendall(self.frame(tid, 0, [1000] * 320))
        self.send("voice.end", turnId=tid, lastSequence=0, sampleCount=320)
        self.assertTrue(started.wait(2))
        self.send("voice.cancel", turnId=tid, reason="escape")
        cancel = self.expect("action.cancel")
        self.assertEqual(cancel["params"]["turnId"], tid)
        self.reply(cancel, cancelled=True)
        next_tid = self.command("Scroll down")
        self.assertEqual(self.expect("action.execute")["params"]["turnId"], next_tid)
        release.set()

    def test_pcm_stream_fragmentation_padding_and_end_before_tail(self):
        tid = str(uuid.uuid4()).upper()
        first = self.frame(tid, 0, [-32768, 0, 16384], 1)
        self.assertEqual(len(first), 664)
        self.audio.sendall(first[:13])
        self.audio.sendall(first[13:])
        self.begin(tid)
        self.send("voice.end", turnId=tid, lastSequence=2, sampleCount=325)
        self.audio.sendall(self.frame(tid, 1, [8192] * 320) + self.frame(tid, 2, [1, -2], 2))
        action = self.expect("action.execute")["params"]
        self.assertEqual(action["turnId"], tid)
        self.assertEqual(action["action"], {"kind": "scroll", "direction": "down", "amount": "medium"})
        self.stt.transcribe_pcm.assert_called_once()
        np.testing.assert_array_equal(self.stt.transcribe_pcm.call_args.args[0],
                                      [-1, 0, .5] + [.25] * 320 + [1 / 32768, -2 / 32768])


    def status(self, activity):
        for _ in range(10):
            params = self.expect("hud.status")["params"]
            if params["activity"] == activity:
                return params
            self.assertNotEqual(params["activity"], "failed", params)
        self.fail(f"Missing HUD state {activity}")

    def verified(self, request, **fields):
        self.reply(request, actionId=request["params"]["actionId"], outcome="verified", **fields)

    def test_bad_handshakes_leave_existing_connection_intact(self):
        for version, token, code in ((1, self.session["token"], -32001), (2, "wrong", -32002)):
            other, stream = self.socket("controlSocket")
            other.sendall(mod.encode_line({"jsonrpc": "2.0", "id": "test", "method": "session.hello",
                                          "params": {"protocolVersion": version, "token": token}}))
            self.assertEqual(mod.read_header(stream)["error"]["code"], code)
        other, stream = self.socket("audioSocket")
        other.sendall(mod.encode_line({**self.scope, "token": "wrong"}))
        self.assertEqual(mod.read_header(stream), {"ok": False})
        self.assertEqual(self.bridge.connection_id, self.scope["connectionId"])
        for path in (self.bridge.session_file, Path(self.session["controlSocket"]), Path(self.session["audioSocket"])):
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(path.parent.stat().st_mode & 0o777, 0o700)

    def test_disconnect_pending_action_then_reconnect_both_channels(self):
        old = self.scope["connectionId"]
        turn = mod.Turn(str(uuid.uuid4()), old)
        errors = queue.Queue()

        def run():
            try:
                self.bridge.call("action.execute", {"turnId": turn.id, "actionId": "a",
                                 "action": {"kind": "press"}}, turn=turn)
            except mod.RpcError as exc:
                errors.put(exc.code)

        worker = mod.background(run)
        request = self.expect("action.execute")
        self.control.shutdown(socket.SHUT_RDWR)
        self.assertEqual(errors.get(timeout=2), -32011)
        worker.join(1)
        self.connect()
        self.assertNotEqual(self.scope["connectionId"], old)
        self.reply(request, outcome="verified", actionId="a")
        with self.assertRaisesRegex(mod.RpcError, "-32011"):
            self.bridge.notify("hud.clear", {}, turn=turn)
        tid = str(uuid.uuid4())
        self.begin(tid)
        self.audio.sendall(self.frame(tid, 0, [700] * 320))
        self.send("voice.end", turnId=tid, lastSequence=0, sampleCount=320)
        self.assertEqual(self.expect("action.execute")["params"]["turnId"], tid)

    def test_startup_ready_before_models_syncs_progress_and_keeps_reader_free(self):
        self.controller.models.update(stt="loading", brain="loading")
        self.controller.stt = self.controller.brain = None
        self.controller.request_perms = True
        self.send("native.ready", revision=1)
        self.expect("permissions.showOnboarding")
        first = self.expect("session.sync")
        self.assertFalse(first["params"]["capabilitiesReady"]["voice"])
        self.assertEqual(first["params"]["modelState"]["brain"], "loading")
        tid = self.command("Press Tab")
        request = self.expect("action.execute")
        self.assertEqual(request["params"]["turnId"], tid)
        self.verified(request)
        self.status("done")
        self.controller.load_model("stt", lambda: self.stt)
        self.reply(first, ok=True)
        self.assertTrue(self.expect("session.sync")["params"]["capabilitiesReady"]["voice"])

    def test_mode_device_and_recent_survive_reconnect(self):
        self.send("native.ready")
        self.reply(self.expect("session.sync"), ok=True)
        self.reply(self.expect("audio.configure"), ok=True)
        self.send("mode.change", mode="handsfree")
        mode = self.expect("audio.configure")
        self.assertEqual(mode["params"]["mode"], "handsfree")
        self.reply(mode, ok=True)
        self.send("audio.selectDevice", deviceUid="usb-mic")
        mic = self.expect("audio.configure")
        self.assertEqual(mic["params"]["deviceUid"], "usb-mic")
        self.reply(mic, ok=True)
        self.command("Press Tab")
        self.verified(self.expect("action.execute"))
        self.status("done")
        self.connect()
        self.send("native.ready")
        state = self.expect("session.sync")["params"]
        self.assertEqual(state["preferences"], {"mode": "handsfree", "deviceUid": "usb-mic"})
        self.assertEqual(state["recentActions"][0]["command"], "Press Tab")

    def test_gap_duplicate_bad_count_flags_and_missing_tail_fail_closed(self):
        for name, sequences, total in [
            ("gap", [(0, 320, 0), (2, 320, 0)], (2, 960)),
            ("duplicate", [(0, 320, 0), (0, 320, 0)], (1, 640)),
            ("after_final", [(0, 320, 2), (1, 320, 0)], (1, 640)),
            ("empty", [(0, 0, 0)], (0, 1)),
            ("oversized", [(0, 321, 0)], (0, 320)),
            ("bad flags", [(0, 320, 4)], (0, 320)),
            ("sample mismatch", [(0, 320, 2)], (0, 319)),
            ("missing tail", [(0, 320, 0)], (1, 640)),
        ]:
            with self.subTest(name=name), patch.object(mod, "AUDIO_DRAIN_SECONDS", 0.1):
                tid = str(uuid.uuid4())
                self.begin(tid)
                self.audio.sendall(b"".join(self.frame(tid, seq, [1] * count, flags)
                                            for seq, count, flags in sequences))
                self.send("voice.end", turnId=tid, lastSequence=total[0], sampleCount=total[1])
                error = self.status("failed")
                self.assertEqual(error["turnId"], tid)
                self.assertIn("-32010", error["subtitle"])
        self.stt.transcribe_pcm.assert_not_called()

    def test_partial_and_cancel_drop_late_audio(self):
        self.stt.try_partial_pcm.return_value = ("Scroll", 2)
        tid = str(uuid.uuid4())
        self.begin(tid)
        self.audio.sendall(b"".join(self.frame(tid, n, [1024] * 320) for n in range(15)))
        p = self.expect("hud.partial")["params"]
        self.assertEqual((p["turnId"], p["sequence"], p["text"]), (tid, 14, "Scroll"))
        self.send("voice.cancel", turnId=tid, reason="chord")
        self.reply(self.expect("action.cancel"), cancelled=True)
        self.audio.sendall(self.frame(tid, 15, [0] * 320))
        self.send("voice.end", turnId=tid, lastSequence=15, sampleCount=5120)
        new = str(uuid.uuid4())
        self.begin(new)
        self.audio.sendall(self.frame(new, 0, [500] * 320))
        self.send("voice.end", turnId=new, lastSequence=0, sampleCount=320)
        self.assertEqual(self.expect("action.execute")["params"]["turnId"], new)
        self.stt.transcribe_pcm.assert_called_once()
        np.testing.assert_array_equal(self.stt.transcribe_pcm.call_args.args[0], np.full(320, 500 / 32768))

    def test_smart_turn_finish_rejected_then_accepted_and_end_are_one_final(self):
        detector = self.controller.smart_turn = Mock()
        detector.predict_end_of_turn.return_value = (.91, 4)
        tid = str(uuid.uuid4()).upper()
        self.begin(tid, "handsfree")
        self.audio.sendall(b"".join(self.frame(tid, n, [4096 if n < 8 else 0] * 320) for n in range(24)))
        finish = self.expect("voice.finish")
        self.assertEqual(finish["params"]["turnId"], tid)
        self.assertEqual(finish["params"]["throughSequence"], 23)
        self.reply(finish, accepted=False, reason="speech_resumed")
        self.stt.transcribe_pcm.assert_not_called()
        self.audio.sendall(b"".join(self.frame(tid, n, [0] * 320) for n in range(24, 29)))
        finish = self.expect("voice.finish")
        self.assertEqual(finish["params"]["throughSequence"], 28)
        self.send("voice.end", turnId=tid, lastSequence=28, sampleCount=9280, reason="endpoint")
        self.reply(finish, accepted=True, lastSequence=28, sampleCount=9280)
        self.verified(self.expect("action.execute"))
        self.status("done")
        self.stt.transcribe_pcm.assert_called_once()
        self.assertEqual(len(self.stt.transcribe_pcm.call_args.args[0]), 9280)

    def test_verified_steps_refresh_context_then_undo_once(self):
        self.brain.route.return_value = ([
            {"name": "switch_app", "arguments": {"app": "Safari"}},
            {"name": "click_element", "arguments": {"target": "Save"}},
        ], 1, "")
        turn = self.command("Do both steps")
        first = self.expect("action.execute")
        self.assertEqual(first["params"]["action"], {"kind": "switchApp", "app": "Safari"})
        self.verified(first)
        refresh = self.expect("context.get")
        self.reply(refresh, snapshotId="s2", display={"id": 9}, targets=[
            {"targetId": "save", "label": "Save", "role": "AXButton", "actions": ["AXPress"]}])
        second = self.expect("action.execute")
        params = second["params"]
        self.assertEqual(params["turnId"], turn)
        self.assertEqual(params["action"], {"kind": "press"})
        self.assertEqual(params["snapshotId"], "s2")
        self.assertEqual(params["target"]["targetId"], "save")
        token = str(uuid.uuid4())
        self.verified(second, undoToken=token)
        self.assertEqual(self.status("done")["undoToken"], token)
        self.send("undo.request", undoToken="stale")
        self.send("undo.request", undoToken=token)
        undo = self.expect("action.execute")
        self.assertEqual(undo["params"]["action"], {"kind": "undo", "undoToken": token})
        self.verified(undo)
        self.assertEqual(self.status("ready")["title"], "Undone")
        self.send("undo.request", undoToken=token)
        tid = self.command("Scroll down")
        self.assertEqual(self.expect("action.execute")["params"]["turnId"], tid)

    def test_unverified_or_mismatched_response_stops_plan(self):
        self.brain.route.return_value = ([{"name": "scroll", "arguments": {"direction": "down"}},
                                          {"name": "hotkey", "arguments": {"keys": "enter"}}], 1, "")
        for outcome in ("failed", "blocked", "dispatched", "stale", "verified"):
            with self.subTest(outcome=outcome):
                self.command("Do both steps")
                request = self.expect("action.execute")
                aid = "wrong" if outcome == "verified" else request["params"]["actionId"]
                self.reply(request, actionId=aid, outcome=outcome)
                self.status("failed")
        self.assertFalse(self.controller.recent)

    def test_multi_step_miss_never_types_or_launches_fallback(self):
        self.controller.installed_apps["safari"] = "Safari"
        self.brain.route.return_value = ([{"name": "hotkey", "arguments": {"keys": "cmd+t"}},
                                          {"name": "click_element", "arguments": {"target": "Safari"}},
                                          {"name": "type_text", "arguments": {"text": "hello"}}], 1, "")
        self.command("Do these steps")
        self.verified(self.expect("action.execute"))
        self.reply(self.expect("capture.ocr"), ok=True, displayId=9, elements=[])
        self.assertIn("Target not found", self.status("failed")["subtitle"])
        self.assertFalse(self.controller.recent)

    def test_ambiguous_ax_never_falls_through_to_capture(self):
        self.context["targets"] = [{"label": "Save", "role": "AXButton", "targetId": n} for n in ("a", "b")]
        self.command("Click Save")
        self.assertIn("-32007", self.status("failed")["subtitle"])

    def test_vlm_uses_only_in_memory_jpeg_and_preserves_display(self):
        vision = self.controller.grounder.vision = Mock()
        vision.post_json.return_value = {"choices": [{"message": {"content": '{"coordinate":[250,300]}'}}]}
        self.command("Right click Palette")
        self.reply(self.expect("capture.ocr"), ok=True, captureId="shot", elements=[], displayId=9)
        export = self.expect("capture.export")
        self.assertEqual(export["params"], {**self.scope, "captureId": "shot", "maxSide": 1024})
        self.reply(export, ok=True, mime="image/jpeg", dataBase64="/9j/2Q==", displayId=9)
        action = self.expect("action.execute")["params"]["action"]
        self.assertEqual(action, {"kind": "click", "x": 250, "y": 300, "button": "right",
                                  "count": 1, "displayId": 9})
        payload = vision.post_json.call_args.args[1]
        image = payload["messages"][1]["content"][0]
        self.assertEqual(image["image_url"]["url"], "data:image/jpeg;base64,/9j/2Q==")

    def test_xray_delete_requires_matching_boolean_confirmation(self):
        self.context["frontmostApp"] = {"pid": 42}
        self.context["targets"] = [{"label": "Delete", "role": "AXButton", "targetId": "delete",
                                    "box": {"x1": 10, "x2": 70, "y1": 20, "y2": 40}}]
        self.send("xray.toggle", displayId=9)
        self.reply(self.expect("capture.ocr"), ok=True, displayId=9, elements=[])
        tags = self.expect("xray.set")["params"]["tags"]
        self.assertEqual(tags[0]["label"], "Delete")
        for approve in (False, True):
            tid = str(uuid.uuid4())
            self.send("command.submit", turnId=tid, displayId=9, targetPid=42, text="1")
            confirm = self.expect("hud.confirm")
            p = confirm["params"]
            self.assertEqual(p["risk"], "destructive")
            self.assertIn("Delete", p["summary"])
            self.reply(confirm, presented=True)
            valid = {"turnId": tid, "confirmationId": p["confirmationId"], "source": "button", "approved": True}
            for invalid in ({"turnId": "stale"}, {"confirmationId": "wrong"}, {"approved": "false"},
                            {"approved": 1}, {"source": "unknown"}):
                self.send("confirmation.decide", **{**valid, **invalid})
            self.send("confirmation.decide", **{**valid, "approved": approve})
            self.send("confirmation.decide", **{**valid, "approved": not approve})
            if not approve:
                self.assertEqual(self.status("ready")["title"], "Cancelled")
                continue
            action = self.expect("action.execute")
            self.assertEqual(action["params"]["target"], {"targetId": "delete"})
            self.assertEqual(action["params"]["snapshotId"], "s1")
            self.verified(action)
            self.status("done")
        self.brain.route.assert_not_called()


    def test_bad_target_pid_blocks_type_and_real_pid_is_pinned(self):
        self.context["frontmostApp"] = {"name": "Notes", "pid": 42}
        self.send("command.submit", turnId="stale", targetPid=99, text="Type hello")
        self.assertIn("-32005", self.status("failed")["subtitle"])
        self.send("command.submit", turnId="valid", targetPid=42, text="Type hello")
        request = self.expect("action.execute")
        self.assertEqual(request["params"]["target"], {"pid": 42})
        self.assertEqual(request["params"]["action"], {"kind": "typeText", "text": "hello", "submit": False})

    def test_cancel_dismisses_prompt_and_rejects_late_approval(self):
        tid = self.command("Click Delete")
        prompt = self.expect("hud.confirm")
        self.reply(prompt, presented=True)
        self.send("command.cancel", turnId=tid, reason="escape")
        clear = self.expect("hud.clear")
        self.assertEqual(clear["params"]["scope"], "confirm")
        self.reply(self.expect("action.cancel"), cancelled=True)
        self.send("confirmation.decide", turnId=tid, confirmationId=prompt["params"]["confirmationId"],
                  approved=True, source="keyboard")
        next_tid = self.command("Press Tab")
        self.assertEqual(self.expect("action.execute")["params"]["turnId"], next_tid)

    def test_only_the_corrected_plan_can_be_confirmed(self):
        self.context["targets"] = [{"targetId": label, "label": label, "role": "AXButton"}
                                   for label in ("Save", "Delete")]
        self.brain.route.return_value = ([{"name": "click_element", "arguments": {"target": "Save"}}], 1, "")
        tid = self.command("Click Save, wait no, click Delete")
        request = self.expect("hud.confirm")
        self.assertIn("Delete", request["params"]["summary"])
        self.reply(request, presented=True)
        self.send("confirmation.decide", turnId=tid, confirmationId=request["params"]["confirmationId"],
                  approved=True, source="button")
        self.assertEqual(self.expect("action.execute")["params"]["target"], {"targetId": "Delete"})

    def test_disabled_target_cannot_be_clicked_through_ocr(self):
        self.context["targets"] = [{"label": "Save", "role": "AXButton", "enabled": False}]
        self.command("Click Save")
        self.assertIn("disabled", self.status("failed")["subtitle"])

    def test_cancel_before_partial_returns_hides_old_transcript(self):
        started, release, finished = threading.Event(), threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def partial(pcm):
            started.set()
            release.wait(5)
            finished.set()
            return "Delete", 4

        self.stt.try_partial_pcm.side_effect = partial
        tid = str(uuid.uuid4())
        self.begin(tid)
        self.audio.sendall(b"".join(self.frame(tid, n, [1024] * 320) for n in range(15)))
        self.assertTrue(started.wait(2))
        self.send("voice.cancel", turnId=tid, reason="escape")
        self.reply(self.expect("action.cancel"), cancelled=True)
        release.set()
        self.assertTrue(finished.wait(2))
        next_tid = self.command("Press Tab")
        self.assertEqual(mod.read_header(self.reader)["params"]["turnId"], next_tid)
        self.stt.transcribe_pcm.assert_not_called()


class ValidationTests(unittest.TestCase):
    def test_only_local_http_endpoints(self):
        for url in ("http://127.0.0.1:18310", "https://localhost", "http://[::1]:8000/api"):
            mod.KeepAliveJsonClient(url)
        for url in ("https://localhost.example", "http://192.168.10.2", "http://0.0.0.0:80", "localhost:42",
                    "https://localhost@example.com", "http://user@localhost", "file:///tmp", "http://[::2]"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                mod.KeepAliveJsonClient(url)

    def test_invalid_step_invalidates_entire_plan(self):
        first = {"name": "switch_app", "arguments": {"app": "Notes"}}
        for invalid in [{"name": "hotkey", "arguments": {"keys": "shift+bogus"}},
                        {"name": "type_text", "arguments": {"text": "hey", "submit": 1}},
                        {"name": "invoke_menu", "arguments": {"path": "File > "}},
                        {"name": "scroll", "arguments": {"direction": "up", "extra": True}},
                        {"name": "stop", "arguments": {}}, {"name": "unknown", "arguments": {}}]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                mod.apply_eu_safety_middleware("Do both", [first, invalid])

    def test_vlm_accepts_only_one_unambiguous_normalized_point(self):
        for text in ('{"coordinate":[20,30],"coordinate":[12,30]}', '{"coordinate":[20,30],"note":"yes"}',
                     '{"coordinate":[-1,0]}', '{"coordinate":[NaN,30]}', '[500,500]', '<point>2 3</point>.'):
            self.assertIsNone(mod.parse_vlm_coordinate(text), text)
        self.assertEqual(mod.parse_vlm_coordinate('{"coordinate":[0.5,1000]}'), (0.5, 1000))

    def test_native_variants(self):
        for name, args, expected in (
            ("hotkey", {"keys": "cmd+shift+p"}, {"kind": "hotkey", "key": "p", "modifiers": ["cmd", "shift"]}),
            ("window_manage", {"action": "tile_left"}, {"kind": "windowManage", "operation": "tile_left"}),
            ("clipboard_action", {"action": "paste"}, {"kind": "clipboard", "operation": "paste"}),
            ("invoke_menu", {"path": "File > Save As..."}, {"kind": "invokeMenu", "segments": ["File", "Save As..."]}),
        ):
            self.assertEqual(mod.native_action({"name": name, "arguments": args}), expected)


class StartupTests(unittest.TestCase):
    def test_text_command_while_launch_is_returning_before_any_model_loads(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as directory:
            root = Path(directory)
            bridge = mod.NativeBridge(Path("test"), support=root, socket_dir=root / "sockets")
            calls = []

            def launch():
                # Simulate a Finder-launched client reading session.json immediately.
                with socket.socket(socket.AF_UNIX) as sock:
                    sock.settimeout(2)
                    sock.connect(bridge.session["controlSocket"])
                    with sock.makefile("rb") as stream:
                        sock.sendall(mod.encode_line({
                            "jsonrpc": "2.0", "id": "hello", "method": "session.hello",
                            "params": {"protocolVersion": 2, "token": bridge.session["token"]}}))
                        hello = mod.read_header(stream)["result"]
                        scope = {k: hello[k] for k in ("sessionId", "connectionId")}

                        def send(method, **params):
                            sock.sendall(mod.encode_line({"jsonrpc": "2.0", "method": method,
                                                          "params": {**scope, **params}}))

                        send("native.ready", revision=1)
                        send("command.submit", turnId="first", text="Press Tab", displayId=9)
                        while True:
                            msg = mod.read_header(stream)
                            method, params = msg["method"], msg["params"]
                            calls.append(method)
                            result = {"ok": True}
                            if method == "session.sync":
                                self.assertEqual(params["modelState"]["brain"], "loading")
                            elif method == "audio.configure":
                                self.assertIs(params["active"], False)
                            elif method == "context.get":
                                result = {"snapshotId": "s1", "display": {"id": 9}, "targets": []}
                            elif method == "action.execute":
                                self.assertEqual(params["action"], {"kind": "hotkey", "key": "tab", "modifiers": []})
                                result = {"outcome": "dispatched", "actionId": params["actionId"]}
                            if "id" in msg:
                                sock.sendall(mod.encode_line({"jsonrpc": "2.0", "id": msg["id"], "result": result}))
                            if "audio.configure" in calls and "hud.sound" in calls:
                                send("session.quit", reason="user_menu")
                                break
                self.assertIn("action.execute", calls)

            start = mod.start_models

            def check_quit(controller, args):
                self.assertTrue(controller.quit_event.wait(2), "Lost session.quit followed by EOF")
                workers = start(controller, args)
                for worker in workers:
                    worker.join(2)
                return workers

            with (patch.object(mod, "NativeBridge", return_value=bridge),
                  patch.object(bridge, "_launch", side_effect=launch),
                  patch.object(mod, "load_brain", side_effect=lambda *_: calls.append("load") or Mock()),
                  patch.object(mod, "ParakeetReduxSTT") as stt,
                  patch.object(mod, "discover_installed_apps", return_value={}),
                  patch.object(mod.signal, "signal"),
                  patch.object(mod.sys, "argv", ["skydive_mac.py", "--mode", "text"]),
                  patch.object(mod.sys, "stdin", isatty=lambda: False),
                  patch.object(mod, "start_models", side_effect=check_quit)):
                mod.main()
            stt.assert_not_called()
            self.assertLess(calls.index("action.execute"), calls.index("load"))
            self.assertFalse(bridge.session_file.exists())

    def test_benchmark_export_is_in_memory(self):
        bridge, brain, stt, smart = Mock(), Mock(), Mock(), Mock()
        bridge.get_context.return_value = {"snapshotId": "s1", "display": {"id": 9}, "targets": []}
        bridge.capture_ocr.return_value = {"ok": True, "captureId": "frame", "displayId": 9}
        bridge.export_capture.return_value = {"ok": True, "dataBase64": "/9j/2Q=="}
        stt.transcribe_pcm.return_value = ("", 1)
        smart.predict_end_of_turn.return_value = (.75, 1)
        click = {"name": "click_element", "arguments": {"target": "Settings"}}
        brain.route.side_effect = lambda text, **_: ([click] if "omcirkel" in text else [], 1, "")
        with patch("builtins.print"):
            mod.run_live_benchmark(bridge, brain, stt, smart, {})
        bridge.capture_ocr.assert_called_once_with(9, "s1")
        bridge.export_capture.assert_called_once_with("frame")
        bridge.call.assert_not_called()

    def test_demo_cannot_mutate_the_desktop(self):
        bridge = Mock(enabled=True, connection_id="session")
        bridge.get_context.return_value = {"display": {"id": 9}, "snapshotId": "s1", "targets": []}
        with (patch.object(mod, "NativeBridge", return_value=bridge),
              patch.object(mod, "load_brain", return_value=Mock()),
              patch.object(mod, "discover_installed_apps", return_value={}),
              patch.object(mod.signal, "signal"),
              patch.object(mod.sys, "argv", ["skydive_mac.py", "--mode", "text", "--demo"]),
              patch.object(mod, "DEMO_STEP_SECONDS", 0),
              patch.object(mod, "DEMO_PROMPTS", [("safe", "Press Tab"), ("risky", "Click Delete")]),
              patch("builtins.print") as output):
            bridge.start.side_effect = lambda: bridge.on_event({"method": "native.ready",
                                                                 "params": {"connectionId": "session"}})
            mod.main()
        self.assertTrue(any("dry-run" in str(c) for c in output.call_args_list))
        self.assertFalse(any(c.args[0] == "action.execute" for c in bridge.call.call_args_list))


def load_tests(loader, tests, pattern):
    for name, function in globals().items():
        if name.startswith("test_"):
            tests.addTest(unittest.FunctionTestCase(function))
    return tests


if __name__ == "__main__":
    unittest.main(verbosity=2)
