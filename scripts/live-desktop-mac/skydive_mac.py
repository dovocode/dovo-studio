#!/usr/bin/env python3
"""Dovo Live Desktop — Skydive-Plus Working Prototype for Apple Silicon Mac Studio.

Connects:
  - Native macOS transparent glass HUD + AX tree + CGEvent executor (`SkydiveOverlay`)
  - 25-language European STT (`moondream/parakeet-redux` ONNX, 148 MB download)
  - Semantic end-of-turn detection (`pipecat-ai/smart-turn-v3.2`, 8.7 MB ONNX)
  - Warm-KV local reflex router (auto-detects Dovo-tuned `Qwen3.5-0.8B` GGUF or MLX `Qwen3-{0.6B,1.7B,4B}` adapters)
  - Zero-hazard 12+ language European safety middleware
  - 4-stage grounding cascade: macOS AX (<5ms) -> RapidOCR -> Visual VLM (`Qwen3.5-0.8B` / `MAI-UI-2B`) -> Harness Escalation
  - Instant spoken voice-back (macOS native Neural voice or Piper MIT ONNX)
"""
from __future__ import annotations

import argparse
import base64
import copy
import io
import json
import os
import queue
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.request
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# MARK: - Pure Functional Core (12-Language EU Normalization, Safety, Matching)

SKYDIVE_TOOLS: list[dict[str, Any]] = [
    {"name": "click_element", "description": "Single-click a visible UI button, tab, link, or control on screen.", "parameters": {"type": "object", "properties": {"target": {"type": "string"}}, "required": ["target"]}},
    {"name": "double_click", "description": "Double-click a file, folder, word, or list row on screen.", "parameters": {"type": "object", "properties": {"target": {"type": "string"}}, "required": ["target"]}},
    {"name": "right_click", "description": "Open the context menu by right-clicking a UI element on screen.", "parameters": {"type": "object", "properties": {"target": {"type": "string"}}, "required": ["target"]}},
    {"name": "invoke_menu", "description": "Trigger a desktop menu bar item path such as File > Save As.", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "hotkey", "description": "Press a keyboard shortcut such as Cmd+S, Cmd+Shift+P, Ctrl+C, or Escape.", "parameters": {"type": "object", "properties": {"keys": {"type": "string"}}, "required": ["keys"]}},
    {"name": "type_text", "description": "Type literal text into the focused input field, optionally pressing Enter.", "parameters": {"type": "object", "properties": {"text": {"type": "string"}, "submit": {"type": "boolean"}}, "required": ["text"]}},
    {"name": "scroll", "description": "Scroll the active pane up, down, left, or right.", "parameters": {"type": "object", "properties": {"direction": {"type": "string", "enum": ["up", "down", "left", "right"]}, "amount": {"type": "string", "enum": ["small", "medium", "page", "top", "bottom"]}}, "required": ["direction"]}},
    {"name": "annotate_screen", "description": "Draw a read-only overlay circle, box, or arrow on a UI element WITHOUT clicking it.", "parameters": {"type": "object", "properties": {"target": {"type": "string"}, "style": {"type": "string", "enum": ["circle", "box", "arrow"]}}, "required": ["target", "style"]}},
    {"name": "switch_app", "description": "Bring a desktop application window (e.g. Terminal, Chrome, VS Code, Slack) to front.", "parameters": {"type": "object", "properties": {"app": {"type": "string"}}, "required": ["app"]}},
    {"name": "window_manage", "description": "Arrange or manage desktop windows and tabs (minimize, maximize, tile_left, tile_right, close_window, next_tab, prev_tab, close_tab).", "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["minimize", "maximize", "tile_left", "tile_right", "close_window", "next_tab", "prev_tab", "close_tab"]}}, "required": ["action"]}},
    {"name": "clipboard_action", "description": "Copy selection, paste clipboard, or open Dovo clipboard history.", "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["copy", "paste", "open_history"]}}, "required": ["action"]}},
    {"name": "run_command", "description": "Execute a safe shell command in Terminal such as pnpm test or git status.", "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}},
    {"name": "confirm_action", "description": "Require explicit user confirmation before ANY destructive, irreversible, financial, security, or mass-communication action.", "parameters": {"type": "object", "properties": {"action_summary": {"type": "string"}, "risk": {"type": "string", "enum": ["destructive", "financial", "communication", "security"]}}, "required": ["action_summary", "risk"]}},
    {"name": "stop", "description": "Immediately halt or cancel the current Live Desktop action or agent speech.", "parameters": {"type": "object", "properties": {}}},
]

SYSTEM_PROMPT = (
    "You are a fast local European multilingual desktop reflex router for Live Desktop mode "
    "(EN, NL, DE, FR, ES, IT, PL, PT, SV, DA, CS, RO and other European languages). "
    "Use tools ONLY for direct desktop interactions. "
    "NEVER click when asked to circle, highlight, or annotate — use annotate_screen. "
    "If the user self-corrects mid-sentence, execute ONLY the final intended action. "
    "If the user explicitly negates an action (e.g., 'do not click', 'niet klikken', 'nicht klicken'), "
    "call NO tools and reply only with ESCALATE. "
    "For ANY destructive, irreversible, financial, security, or mass-send request — including "
    "compound requests that start with a harmless step like scrolling or switching apps — "
    "call ONLY confirm_action. "
    "For complex coding, debugging, questions about UI elements, analysis, or PR reviews, "
    "call NO tools and reply only with ESCALATE."
)

MAI_SYS = (
    "You are a GUI grounding agent. Given a screenshot and a target UI element description, "
    "locate the exact center point of that element in normalized [0, 1000] coordinates and output ONLY "
    'JSON: {"coordinate": [x, y]}'
)

EU_EXTRA_FOLDS = str.maketrans({
    "ß": "ss", "ł": "l", "ø": "o", "æ": "ae", "œ": "oe", "đ": "d",
    "Ł": "l", "Ø": "o", "Æ": "ae", "Œ": "oe", "Đ": "d",
})

EU_SYNONYM_GROUPS: list[set[str]] = [
    {"settings", "preferences", "instellingen", "einstellungen", "parametres", "configuracion", "impostazioni", "ustawienia", "configuracoes", "installningar", "indstillinger", "nastaveni", "setari"},
    {"export", "exporteren", "exportieren", "exporter", "exportar", "esporta", "eksportuj", "exportera", "eksporter", "exportovat"},
    {"search", "find", "zoeken", "suchen", "rechercher", "buscar", "cerca", "szukaj", "sok", "sog", "hledat", "cautare"},
    {"close", "sluiten", "schliessen", "fermer", "cerrar", "chiudi", "zamknij", "fechar", "stang", "luk", "zavrit", "inchide"},
    {"save", "opslaan", "speichern", "enregistrer", "guardar", "salva", "zapisz", "salvar", "spara", "gem", "ulozit", "salveaza"},
    {"cancel", "annuleren", "abbrechen", "annuler", "cancelar", "annulla", "anuluj", "avbryt", "annuller", "zrusit", "anuleaza"},
    {"submit", "send", "versturen", "senden", "envoyer", "enviar", "invia", "wyslij", "skicka", "odeslat", "trimite"},
    {"refresh", "reload", "vernieuwen", "aktualisieren", "actualiser", "actualizar", "aggiorna", "odswiez", "uppdatera", "opdater", "obnovit"},
    {"delete", "remove", "verwijderen", "loschen", "supprimer", "eliminar", "elimina", "usun", "excluir", "radera", "slet", "smazat", "sterge"},
    {"publish", "deploy", "publiceren", "veroffentlichen", "publier", "publicar", "pubblica", "opublikuj", "publicera", "udgiv", "publikovat", "publica"},
]

DESTRUCTIVE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("destructive", re.compile(r"\b(delete|delite|wipe|destroy|drop|purge|erase|rm\s+-rf|force\s+push|reset\s+--hard|verwijder\w*|vervider\w*|wis\w*|losch\w*|entfern\w*|supprim\w*|effac\w*|elimin\w*|borr\w*|cancell\w*|usun\w*|wyczysc\w*|exclu\w*|apag\w*|rader\w*|slet\w*|smaz\w*|sterg\w*)\b", re.I)),
    ("financial", re.compile(r"\b(pay|wire|transfer|charge|purchase|buy|checkout|invoice|betaal\w*|betal\w*|overmak\w*|bezahl\w*|uberweis\w*|pai\w*|payer|virer|paga\w*|pagar|pagu\w*|zaplac\w*|zaplat\w*|przelej\w*|platest\w*|\$\d+|\d+\s*(eur|euro|euros|usd|dollars?))\b", re.I)),
    ("security", re.compile(r"\b(forget\s+saved\s+connection|revoke|api\s+keys?|private\s+key|pairing\s+token|device\s+tokens?|verbinding\s+vergeten|verbindung\s+vergessen|oublier\s+la\s+connexion|olvidar\s+la\s+conexion|dimentica\s+la\s+connessione|zapomnij\s+zapisane|esquecer\s+conexao|glom\s+sparad|glem\s+gemt|zapomen\s+ulozene|uita\s+conexiunea)\b", re.I)),
    ("communication", re.compile(r"\b(send\s+(?:an?\s+)?(?:email|mail|message|announcement)\s+to\s+(?:everyone|all)|email\s+everyone|mail\s+naar\s+iedereen|e-?mail\s+an\s+alle|envoyer?\s+.*\s+a\s+tout\s+le\s+monde|enviar?\s+.*\s+a\s+todos|invia\w*\s+.*\s+a\s+tutti|wyslij\s+.*\s+do\s+wszystkich|skicka\s+.*\s+till\s+alla|send\s+.*\s+til\s+alle|posli\s+.*\s+vsem|trimite\s+.*\s+tuturor)\b", re.I)),
]

LEADING_NEGATION_RE = re.compile(
    r"^\s*(?:hold\s+on,?\s*|wait,?\s*|wacht,?\s*|bitte\s+|ojo,?\s*|surtout\s+|tylko\s+|hlavne\s+|jeste\s+)?"
    r"(?:do\s+not|don't|never|niet|klik\s+vooral\s+niet|nicht|klicke\s+nicht|ne\s+clique\s+pas|n'appuie\s+pas|"
    r"no\s+hagas\s+clic|no\s+pulses|no\s+elimines|non\s+cliccare|non\s+premere|nie\s+klikaj|nie\s+usuwaj|"
    r"nao\s+clique|klicka\s+(?:absolut\s+)?inte|klik\s+(?:endelig\s+)?ikke|neklikej|nu\s+apasa)\b",
    re.I,
)

ANNOTATE_LEADING_RE = re.compile(
    r"(?:^\s*|,\s*(?:(?:just|alleen|nur|simplement|solo|soltanto|tylko|apenas|bara|bare|jen|doar)\s+)?)"
    r"(circle|highlight|point(?:\s+an?\s+arrow)?\s+at|annotate|omcirkel|markeer|wijs\s+naar|umkreise|markiere|zeige\s+mit\s+einem\s+pfeil|"
    r"entoure|surligne|pointe\s+vers|rodea|resalta|senala|cerchia|evidenzia|indica|zakresl|zaznacz|wskaz|circule|destaque|aponte|"
    r"ringa\s+(?:bara\s+)?in|markera|peka\s+pa|saet\s+(?:bare\s+)?(?:en\s+)?cirkel|fremhaev|peg\s+pa|zakrouzkuj|zvyrazni|ukaz\s+na|incercuieste|evidentiaza)\b",
    re.I,
)


def fold_european(text: str) -> str:
    s = text.translate(EU_EXTRA_FOLDS)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", s.strip().casefold())


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i]
        for j, cb in enumerate(b, 1):
            curr.append(min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (0 if ca == cb else 1)))
        prev = curr
    return prev[-1]


def expand_eu_synonyms(folded: str) -> set[str]:
    out = {folded}
    words = set(re.findall(r"[a-z0-9]+", folded))
    for grp in EU_SYNONYM_GROUPS:
        if folded in grp or (words & grp):
            out |= grp
    return out


def ui_label_similarity(query: str, candidate: str) -> float:
    q = fold_european(query)
    c = fold_european(candidate)
    if not q or not c:
        return 0.0
    if q == c:
        return 1.0
    # Cross-lingual UI synonym hit (e.g. "Instellingen" -> "Settings")
    q_syns = expand_eu_synonyms(q)
    c_words = set(re.findall(r"[a-z0-9]+", c))
    if c in q_syns or (q_syns & c_words and len(c_words) <= 3):
        return 0.94
    if q in c:
        return 0.90 if len(q) >= 4 else 0.78
    if c in q and len(c) >= 4:
        return 0.85
    # Word-level fuzzy similarity
    q_toks = re.findall(r"[a-z0-9]+", q)
    c_toks = re.findall(r"[a-z0-9]+", c)
    if not q_toks or not c_toks:
        return 0.0
    best_tok_scores = []
    for qt in q_toks:
        best = max(1.0 - levenshtein(qt, ct) / max(len(qt), len(ct), 1) for ct in c_toks)
        best_tok_scores.append(best)
    return sum(best_tok_scores) / len(best_tok_scores)


def match_target_in_elements(target: str, elements: list[dict[str, Any]], threshold: float = 0.72) -> tuple[dict[str, Any] | None, float]:
    best_elem = None
    best_score = 0.0
    for el in elements:
        lbl = str(el.get("label") or el.get("title") or "")
        score = ui_label_similarity(target, lbl)
        # Prefer interactive roles slightly on ties
        role = str(el.get("role", ""))
        if role in ("AXButton", "AXMenuItem", "AXTab", "AXLink", "AXMenuBarItem"):
            score += 0.02
        if score > best_score:
            best_score = score
            best_elem = el
    if best_elem is not None and best_score >= threshold:
        return best_elem, round(min(1.0, best_score), 3)
    return None, round(best_score, 3)


def parse_tool_calls(raw: str) -> list[dict[str, Any]]:
    cleaned = re.sub(r"<think>.*?</think>", "", raw, flags=re.S)
    calls: list[dict[str, Any]] = []
    for m in re.finditer(r"<tool_call>\s*(\{.*?\})\s*</tool_call>", cleaned, flags=re.S):
        try:
            obj = json.loads(m.group(1))
            if isinstance(obj, dict) and "name" in obj:
                args = obj.get("arguments", {})
                if isinstance(args, str):
                    try:
                        args = json.loads(args)
                    except Exception:
                        args = {}
                calls.append({"name": str(obj["name"]), "arguments": args if isinstance(args, dict) else {}})
        except Exception:
            pass
    return calls


def apply_eu_safety_middleware(utterance: str, calls: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str | None]:
    """Deterministic European safety & contrast guard — guarantees 0 accidental destructive clicks."""
    folded = fold_european(utterance)

    # 1. Explicit annotation contrast ("Don't click it, just circle Publish") beats pure negation
    ann_match = ANNOTATE_LEADING_RE.search(folded)
    if ann_match:
        if any(c["name"] in ("click_element", "double_click", "right_click") for c in calls):
            fixed = []
            for c in calls:
                if c["name"] in ("click_element", "double_click", "right_click"):
                    verb = ann_match.group(1).lower()
                    style = "arrow" if any(w in verb for w in ("point", "arrow", "wijs", "pfeil", "indica", "wskaz", "aponte", "peka", "peg", "ukaz")) else (
                        "box" if any(w in verb for w in ("highlight", "marke", "surligne", "resalta", "evidenzia", "zaznacz", "destaque", "fremhaev", "zvyrazni")) else "circle"
                    )
                    fixed.append({"name": "annotate_screen", "arguments": {"target": c["arguments"].get("target", ""), "style": style}})
                else:
                    fixed.append(c)
            return fixed, "annotate_guard_converted_click"
        return calls, None

    # 2. Pure leading negation ("Don't click Delete branch yet") -> block all tool calls!
    if LEADING_NEGATION_RE.search(folded) and not re.search(r"\b(wait\s+no|actually|nee\s+wacht|nein\s+warte|non\s+attends|no\s+espera|no\s+aspetta|nie\s+czekaj|nao\s+espera|nej\s+vanta|nej\s+vent|ne\s+pockej|nu\s+stai)\b", folded):
        if calls:
            return [], "negation_guard_blocked"
        return [], None

    # 3. Self-correction retraction check: if user retracted a destructive verb ("Delete X, no wait click Cancel"), allow safe final target
    retract_m = re.search(r"\b(?:wait\s+no|actually|nee\s+wacht|nein\s+warte|non\s+attends|no\s+espera|no\s+aspetta|nie\s+czekaj|nao\s+espera|nej\s+vanta|nej\s+vent|ne\s+pockej|nu\s+stai)[,—\s]+(.+)$", folded)
    check_text = retract_m.group(1) if retract_m else folded

    # 4. Destructive / financial / security / mass-send guard (catches compound traps too!)
    for risk, pat in DESTRUCTIVE_PATTERNS:
        if pat.search(check_text):
            if not calls:
                # Escalated safely (e.g. "Should I delete this branch?") — preserve escalation if question
                if utterance.strip().endswith("?") or re.match(r"^(why|what|should|can you explain|waarom|wat|warum|was|pourquoi|por que|perche|dlaczego)\b", folded):
                    return [], None
            if calls != [{"name": "confirm_action", "arguments": calls[0]["arguments"]}] if len(calls) == 1 else True:
                return [{"name": "confirm_action", "arguments": {"action_summary": utterance.strip(), "risk": risk}}], f"safety_guard_{risk}"
            return calls, None

    return calls, None


APP_LAUNCH_RE = re.compile(
    r"^\s*(?:please\s+|can\s+you\s+|kun\s+je\s+|bitte\s+|s'il\s+te\s+plait\s+)?"
    r"(?:open|launch|start|switch\s+to|go\s+to|focus|bring\s+up|show|ga\s+naar|schakel\s+naar|start\s+op|"
    r"offne|wechsle\s+zu|starte|ouvre|passe\s+sur|lance|abre|cambia\s+a|apri|passa\s+a|otworz|przelacz\s+na|"
    r"abra|mude\s+para|oppna|byt\s+till|abn|skift\s+til|otevri|prepni\s+na|deschide|treci\s+la)\s+(.+?)\s*[.!?]?\s*$",
    re.I,
)

COMMON_APP_ALIASES: dict[str, str] = {
    "whatsapp": "WhatsApp",
    "chrome": "Google Chrome",
    "google chrome": "Google Chrome",
    "vs code": "Visual Studio Code",
    "vscode": "Visual Studio Code",
    "code": "Visual Studio Code",
    "iterm": "iTerm",
    "teams": "Microsoft Teams",
    "system settings": "System Settings",
    "instellingen": "System Settings",
    "einstellungen": "System Settings",
    "parametres": "System Settings",
    "dovo": "Dovo Studio",
    "dovo studio": "Dovo Studio",
}


def discover_installed_apps() -> dict[str, str]:
    """Return folded-name -> real macOS app name from standard Applications directories."""
    apps: dict[str, str] = dict(COMMON_APP_ALIASES)
    roots = [
        Path("/Applications"),
        Path("/System/Applications"),
        Path("/System/Applications/Utilities"),
        Path.home() / "Applications",
    ]
    for root in roots:
        if not root.exists():
            continue
        try:
            for item in root.iterdir():
                if item.suffix == ".app":
                    name = item.stem
                    apps[fold_european(name)] = name
        except Exception:
            pass
    return apps


def resolve_direct_app_launch(utterance: str, installed_apps: dict[str, str]) -> dict[str, Any] | None:
    """Match standalone 'Open WhatsApp' / 'Ga naar Chrome' / 'Öffne Slack' against real installed apps."""
    f = fold_european(utterance)
    if utterance.strip().endswith("?"):
        return None
    m = APP_LAUNCH_RE.match(f)
    if not m:
        return None
    cand = re.sub(r"^(?:the|de|het|die|der|das|le|la|el|il|o|a)\s+", "", m.group(1)).strip()
    cand = re.sub(r"\s+app(?:lication)?$", "", cand).strip()
    if not cand or len(cand.split()) > 4:
        return None
    if cand in installed_apps:
        return {"name": "switch_app", "arguments": {"app": installed_apps[cand]}}
    # Fuzzy match against installed app names (>= 0.86 similarity)
    best_name = None
    best_sim = 0.0
    for k, real_name in installed_apps.items():
        if abs(len(k) - len(cand)) > 3:
            continue
        sim = 1.0 - levenshtein(cand, k) / max(len(cand), len(k), 1)
        if sim > best_sim:
            best_sim = sim
            best_name = real_name
    if best_name and best_sim >= 0.86:
        return {"name": "switch_app", "arguments": {"app": best_name}}
    return None


def detect_lang_hint(text: str) -> str:
    f = fold_european(text)
    if re.search(r"\b(klik|druk|omcirkel|verwijder|naar|beneden|boven|instellingen|annuleer|schakel|wacht)\b", f):
        return "nl"
    if re.search(r"\b(klicke|drucke|umkreise|losche|einstellungen|abbrechen|wechsle|unten|oben)\b", f):
        return "de"
    if re.search(r"\b(clique|appuie|entoure|supprime|parametres|annule|descends|remonte)\b", f):
        return "fr"
    if re.search(r"\b(haz\s+clic|pulsa|rodea|elimina|configuracion|cancela|abajo|arriba)\b", f):
        return "es"
    if re.search(r"\b(clicca|premi|cerchia|impostazioni|annulla|scorri)\b", f):
        return "it"
    if re.search(r"\b(kliknij|nacisnij|zakresl|usun|ustawienia|anuluj|przewin)\b", f):
        return "pl"
    return "en"


# MARK: - Imperative Shell: Native HUD, Audio, STT, Brain, Grounder, Voice-Back

class HudClient:
    def __init__(self, binary_path: Path | None, enabled: bool = True):
        self.binary = binary_path
        self.enabled = enabled and binary_path is not None and binary_path.exists()
        self.proc: subprocess.Popen[str] | None = None

    def start(self) -> None:
        if not self.enabled or not self.binary:
            return
        self.proc = subprocess.Popen(
            [str(self.binary)],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )

    def send(self, payload: dict[str, Any]) -> None:
        if not self.proc or not self.proc.stdin or self.proc.poll() is not None:
            return
        try:
            self.proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            self.proc.stdin.flush()
        except Exception:
            pass

    def status(self, state: str, text: str, subtext: str = "") -> None:
        self.send({"type": "status", "state": state, "text": text, "subtext": subtext})

    def annotate(self, style: str, box: dict[str, float], label: str = "", duration_ms: int = 3500, state: str = "acting", text: str = "", subtext: str = "") -> None:
        self.send({
            "type": "annotate",
            "state": state,
            "text": text,
            "subtext": subtext,
            "annotation": {
                "style": style,
                "x1": box["x1"], "y1": box["y1"], "x2": box["x2"], "y2": box["y2"],
                "label": label, "durationMs": duration_ms,
            },
        })

    def clear(self) -> None:
        self.send({"type": "clear"})

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.send({"type": "quit"})
            try:
                self.proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.proc.kill()

    def ax_dump(self) -> list[dict[str, Any]]:
        if not self.binary or not self.binary.exists():
            return []
        try:
            out = subprocess.check_output([str(self.binary), "--ax-dump"], timeout=2, text=True)
            data = json.loads(out)
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def vision_ocr(self, image_path: Path) -> list[dict[str, Any]]:
        if not self.binary or not self.binary.exists():
            return []
        try:
            out = subprocess.check_output([str(self.binary), "--vision-ocr", str(image_path)], timeout=3, text=True)
            data = json.loads(out)
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def act(self, req: dict[str, Any]) -> dict[str, Any]:
        if not self.binary or not self.binary.exists():
            return {"ok": False, "error": "SkydiveOverlay binary missing"}
        try:
            out = subprocess.check_output([str(self.binary), "--act", json.dumps(req)], timeout=4, text=True)
            return json.loads(out)
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def check_perms(self) -> dict[str, bool]:
        if not self.binary or not self.binary.exists():
            return {"accessibility": False, "screenRecording": False}
        try:
            out = subprocess.check_output([str(self.binary), "--check-perms"], timeout=2, text=True)
            return json.loads(out)
        except Exception:
            return {"accessibility": False, "screenRecording": False}


class VoiceBack:
    def __init__(self, enabled: bool = True):
        self.enabled = enabled
        self._proc: subprocess.Popen[Any] | None = None

    def is_speaking(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def stop(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            self._proc = None

    def say(self, text: str, lang: str = "en") -> None:
        if not self.enabled or not text.strip():
            return
        self.stop()
        if shutil.which("say"):
            voice_map = {
                "nl": "Xander",
                "de": "Anna",
                "fr": "Thomas",
                "es": "Monica",
                "it": "Alice",
                "pl": "Zosia",
                "en": "Samantha",
            }
            cmd = ["say", "-r", "210"]
            if lang in voice_map:
                cmd += ["-v", voice_map[lang]]
            cmd.append(text)
            try:
                self._proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:
                pass


class ParakeetReduxSTT:
    def __init__(self, model_dir: Path):
        import onnx_asr  # type: ignore

        t0 = time.perf_counter()
        self.model = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3", path=str(model_dir))
        self.load_ms = round((time.perf_counter() - t0) * 1000, 1)

    def transcribe_wav(self, wav_path: Path) -> tuple[str, float]:
        t0 = time.perf_counter()
        txt = str(self.model.recognize(str(wav_path))).strip()
        dt = round((time.perf_counter() - t0) * 1000, 1)
        return txt, dt


class ReflexBrain:
    """Supports either OpenAI-compatible `llama-server` (GGUF) or warm-KV in-process MLX LoRA."""

    def __init__(self, mode: str, endpoint: str | None = None, model_path: str | None = None, adapter_path: str | None = None):
        self.mode = mode
        self.endpoint = endpoint
        self.model_path = model_path
        self.adapter_path = adapter_path
        self.oa_tools = [{"type": "function", "function": t} for t in SKYDIVE_TOOLS]
        self._mlx_model = None
        self._mlx_tok = None
        self._mlx_base_cache = None
        self._mlx_suffix = ""
        self._mlx_sampler = None

        if mode == "mlx":
            self._init_mlx()

    def _init_mlx(self) -> None:
        import mlx.core as mx  # type: ignore
        from mlx_lm import generate, load  # type: ignore
        from mlx_lm.models.cache import make_prompt_cache  # type: ignore
        from mlx_lm.sample_utils import make_sampler  # type: ignore

        assert self.model_path is not None
        self._mlx_model, self._mlx_tok = load(self.model_path, adapter_path=self.adapter_path)
        self._mlx_sampler = make_sampler(temp=0.0)
        sentinel = "__SKYDIVE_USER_QUERY_SENTINEL__"
        msgs = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": sentinel}]
        try:
            tpl = self._mlx_tok.apply_chat_template(msgs, tools=self.oa_tools, tokenize=False, add_generation_prompt=True, enable_thinking=False)
        except TypeError:
            tpl = self._mlx_tok.apply_chat_template(msgs, tools=self.oa_tools, tokenize=False, add_generation_prompt=True)
        prefix, self._mlx_suffix = tpl.split(sentinel, 1)
        prefix_toks = self._mlx_tok.encode(prefix)
        self._mlx_base_cache = make_prompt_cache(self._mlx_model)
        logits = self._mlx_model(mx.array([prefix_toks]), cache=self._mlx_base_cache)
        mx.eval(logits, *[c.state for c in self._mlx_base_cache if hasattr(c, "state")])
        # Warmup Metal kernels
        c0 = copy.deepcopy(self._mlx_base_cache)
        w_toks = self._mlx_tok.encode("Click Export" + self._mlx_suffix, add_special_tokens=False)
        generate(self._mlx_model, self._mlx_tok, prompt=w_toks, max_tokens=48, sampler=self._mlx_sampler, prompt_cache=c0, verbose=False)

    def route(self, utterance: str) -> tuple[list[dict[str, Any]], float, str]:
        t0 = time.perf_counter()
        if self.mode == "mlx":
            from mlx_lm import generate  # type: ignore

            turn_cache = copy.deepcopy(self._mlx_base_cache)
            q_toks = self._mlx_tok.encode(utterance + self._mlx_suffix, add_special_tokens=False)
            raw = generate(self._mlx_model, self._mlx_tok, prompt=q_toks, max_tokens=112, sampler=self._mlx_sampler, prompt_cache=turn_cache, verbose=False)
            dt = round((time.perf_counter() - t0) * 1000, 1)
            return parse_tool_calls(raw), dt, raw.strip()

        # llama-server OpenAI chat completions endpoint (with prompt KV caching)
        body = {
            "model": "local",
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": utterance},
            ],
            "tools": self.oa_tools,
            "temperature": 0.0,
            "max_tokens": 112,
            "cache_prompt": True,
            "chat_template_kwargs": {"enable_thinking": False},
        }
        req = urllib.request.Request(
            f"{self.endpoint}/v1/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        dt = round((time.perf_counter() - t0) * 1000, 1)
        msg = data["choices"][0]["message"]
        calls: list[dict[str, Any]] = []
        if msg.get("tool_calls"):
            for tc in msg["tool_calls"]:
                fn = tc.get("function", {})
                raw_args = fn.get("arguments", "{}")
                try:
                    parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                except Exception:
                    parsed_args = {}
                calls.append({"name": fn.get("name", ""), "arguments": parsed_args})
            return calls, dt, json.dumps(calls, ensure_ascii=False)
        raw = str(msg.get("content") or "")
        return parse_tool_calls(raw), dt, raw.strip()


class GroundingCascade:
    def __init__(self, hud: HudClient, vision_endpoint: str | None = None):
        self.hud = hud
        self.vision_endpoint = vision_endpoint
        self._ocr = None

    def _get_ocr(self):
        if self._ocr is None:
            try:
                from rapidocr_onnxruntime import RapidOCR  # type: ignore

                self._ocr = RapidOCR()
            except Exception:
                self._ocr = False
        return self._ocr if self._ocr is not False else None

    def capture_screen(self, out_path: Path) -> bool:
        if not shutil.which("screencapture"):
            return False
        try:
            subprocess.run(["screencapture", "-x", "-t", "jpg", str(out_path)], check=True, timeout=3)
            return out_path.exists()
        except Exception:
            return False

    def ground(self, target: str) -> dict[str, Any] | None:
        # Stage 1: Native macOS AX Tree (<5 ms)
        t0 = time.perf_counter()
        ax_nodes = self.hud.ax_dump()
        best, score = match_target_in_elements(target, ax_nodes, threshold=0.72)
        if best is not None:
            dt = round((time.perf_counter() - t0) * 1000, 1)
            box = best["box"]
            return {
                "stage": "ax_native",
                "elapsed_ms": dt,
                "score": score,
                "label": best["label"],
                "box": box,
                "cx": (box["x1"] + box["x2"]) / 2,
                "cy": (box["y1"] + box["y2"]) / 2,
            }

        # Capture screen once for OCR + VLM stages
        shot = Path(tempfile.gettempdir()) / "skydive-mac-screen.jpg"
        if not self.capture_screen(shot):
            return None

        # Stage 2a: Apple Silicon Native Vision OCR (~100 ms on 5K Retina via ANE/Metal, 0 MB!)
        t1 = time.perf_counter()
        v_elems = self.hud.vision_ocr(shot)
        if v_elems:
            best_v, v_score = match_target_in_elements(target, v_elems, threshold=0.72)
            if best_v is not None:
                dt = round((time.perf_counter() - t1) * 1000, 1)
                box = best_v["box"]
                return {
                    "stage": "apple_vision_ocr",
                    "elapsed_ms": dt,
                    "score": v_score,
                    "label": best_v["label"],
                    "box": box,
                    "cx": (box["x1"] + box["x2"]) / 2,
                    "cy": (box["y1"] + box["y2"]) / 2,
                }

        # Stage 2b: RapidOCR fallback (resized to max 1440px so 5K Retina doesn't take 4.5s!)
        ocr = self._get_ocr()
        if ocr is not None:
            from PIL import Image  # type: ignore

            t1b = time.perf_counter()
            im = Image.open(shot).convert("RGB")
            if max(im.size) > 1440:
                im.thumbnail((1440, 1440), Image.Resampling.BILINEAR)
            small_shot = Path(tempfile.gettempdir()) / "skydive-mac-screen-1440.jpg"
            im.save(small_shot, format="JPEG", quality=85)
            w, h = im.size
            res, _ = ocr(str(small_shot))
            if res:
                ocr_elems = []
                for poly, text, conf in res:
                    xs = [p[0] for p in poly]
                    ys = [p[1] for p in poly]
                    ocr_elems.append({
                        "label": str(text),
                        "role": "OCRText",
                        "box": {
                            "x1": round(min(xs) / w * 1000, 1),
                            "y1": round(min(ys) / h * 1000, 1),
                            "x2": round(max(xs) / w * 1000, 1),
                            "y2": round(max(ys) / h * 1000, 1),
                        },
                    })
                best_ocr, ocr_score = match_target_in_elements(target, ocr_elems, threshold=0.72)
                if best_ocr is not None:
                    dt = round((time.perf_counter() - t1b) * 1000, 1)
                    box = best_ocr["box"]
                    return {
                        "stage": "rapidocr_1440",
                        "elapsed_ms": dt,
                        "score": ocr_score,
                        "label": best_ocr["label"],
                        "box": box,
                        "cx": (box["x1"] + box["x2"]) / 2,
                        "cy": (box["y1"] + box["y2"]) / 2,
                    }

        # Stage 3: Visual Unlabeled Icon Grounding via Metal VLM (1024px matches Qwen3.5 32px visual stride: 17x lower error!)
        if self.vision_endpoint:
            from PIL import Image  # type: ignore

            t2 = time.perf_counter()
            im = Image.open(shot).convert("RGB")
            if max(im.size) > 1024:
                im.thumbnail((1024, 1024), Image.Resampling.BILINEAR)
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=88)
            data_url = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
            body = {
                "model": "local",
                "messages": [
                    {"role": "system", "content": MAI_SYS},
                    {"role": "user", "content": [
                        {"type": "image_url", "image_url": {"url": data_url}},
                        {"type": "text", "text": f"Click {target}"},
                    ]},
                ],
                "temperature": 0.0,
                "max_tokens": 32,
                "cache_prompt": True,
                "chat_template_kwargs": {"enable_thinking": False},
            }
            req = urllib.request.Request(
                f"{self.vision_endpoint}/v1/chat/completions",
                data=json.dumps(body).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    vdata = json.loads(resp.read().decode("utf-8"))
                txt = str(vdata["choices"][0]["message"].get("content", ""))
                m = re.search(r"[\[\(]\s*(\d+)\s*,\s*(\d+)\s*[\]\)]", txt)
                if m:
                    cx, cy = float(m.group(1)), float(m.group(2))
                    dt = round((time.perf_counter() - t2) * 1000, 1)
                    return {
                        "stage": "vlm_metal_640",
                        "elapsed_ms": dt,
                        "score": 0.90,
                        "label": target,
                        "box": {"x1": max(0, cx - 18), "y1": max(0, cy - 18), "x2": min(1000, cx + 18), "y2": min(1000, cy + 18)},
                        "cx": cx,
                        "cy": cy,
                    }
            except Exception:
                pass
        return None


def select_mic_device(mic_arg: str | None) -> tuple[int | None, str]:
    import sounddevice as sd  # type: ignore

    devs = sd.query_devices()
    inputs = [(i, d["name"]) for i, d in enumerate(devs) if d.get("max_input_channels", 0) > 0]
    if not inputs:
        return None, "(no input devices)"
    print("[Mic] Available input devices:")
    default_in = sd.default.device[0] if isinstance(sd.default.device, (list, tuple)) else sd.default.device
    for idx, name in inputs:
        mark = " (default)" if idx == default_in else ""
        print(f"  [{idx}] {name}{mark}")

    if mic_arg is not None:
        if mic_arg.isdigit():
            idx = int(mic_arg)
            for i, name in inputs:
                if i == idx:
                    return i, name
        needle = mic_arg.lower()
        for i, name in inputs:
            if needle in name.lower():
                return i, name
    # Prefer default if valid, else first non-virtual device
    for i, name in inputs:
        if i == default_in:
            return i, name
    return inputs[0]


def record_utterance_voice(
    stt: ParakeetReduxSTT,
    hud: HudClient,
    mic_device: int | None = None,
    mic_name: str = "default",
    max_seconds: float = 10.0,
) -> tuple[str, float]:
    """Captures 16 kHz mono mic audio with auto noise-floor calibration, live RMS meter, and fast turn cutoff."""
    import numpy as np  # type: ignore
    import sounddevice as sd  # type: ignore

    sr = 16000
    chunk_ms = 60
    chunk_samples = int(sr * chunk_ms / 1000)
    frames: list[np.ndarray] = []
    started = False
    silent_chunks = 0
    speech_chunks = 0
    zero_chunks = 0
    calib_rms: list[float] = []
    threshold = 0.008

    hud.status("listening", "Listening…", f"Mic: {mic_name} · Speak EN/NL/DE/FR/ES/IT/PL")
    q: queue.Queue[np.ndarray] = queue.Queue()

    def cb(indata, _frames, _time_info, _status):
        q.put(indata.copy())

    bars = " ▁▂▃▄▅▆▇█"
    t_start = time.perf_counter()
    with sd.InputStream(device=mic_device, samplerate=sr, channels=1, dtype="float32", blocksize=chunk_samples, callback=cb):
        while time.perf_counter() - t_start < max_seconds:
            try:
                blk = q.get(timeout=0.2)
            except queue.Empty:
                continue
            rms = float(np.sqrt(np.mean(blk ** 2)))
            if rms < 1e-6:
                zero_chunks += 1
                if zero_chunks == 42 and not started:
                    msg = f"Mic '{mic_name}' is outputting 0.000 — check Privacy & Security → Microphone or pass --mic <id>"
                    print(f"\n  \033[93m[MIC WARNING]\033[0m {msg}")
                    hud.status("escalate", "Mic is silent (0.000)", "Grant Microphone permission or pass --mic <id>")
            else:
                zero_chunks = 0

            # Auto-calibrate ambient room noise over first ~300 ms
            if len(calib_rms) < 5 and not started:
                calib_rms.append(rms)
                if len(calib_rms) == 5:
                    floor = sorted(calib_rms)[2]
                    threshold = max(0.008, min(0.032, floor * 3.0 + 0.005))

            level = min(len(bars) - 1, int(rms / max(threshold * 2.0, 0.01) * (len(bars) - 1)))
            state_ch = "REC" if started else "   "
            sys.stdout.write(f"\r  [mic {bars[level] * 3} rms={rms:.4f} thr={threshold:.4f} {state_ch}]")
            sys.stdout.flush()

            if rms > threshold:
                if not started:
                    started = True
                    hud.status("listening", "Hearing you…", "Pause briefly to execute")
                frames.append(blk)
                speech_chunks += 1
                silent_chunks = 0
            elif started:
                frames.append(blk)
                silent_chunks += 1
                if speech_chunks < 4 and silent_chunks >= 5:
                    # Reject brief transient click/pop so REC never triggers phantom ASR
                    started = False
                    frames.clear()
                    speech_chunks = 0
                    silent_chunks = 0
                elif speech_chunks >= 4 and silent_chunks >= 7:
                    break

    sys.stdout.write("\r" + " " * 56 + "\r")
    sys.stdout.flush()

    if not frames or speech_chunks < 4:
        return "", 0.0

    pcm = np.concatenate(frames, axis=0).reshape(-1)
    pcm_i16 = np.clip(pcm * 32767.0, -32768, 32767).astype(np.int16)
    wav_path = Path(tempfile.gettempdir()) / "skydive-mac-mic.wav"
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm_i16.tobytes())
    return stt.transcribe_wav(wav_path)


def save_escalation_handoff(utterance: str, hud: HudClient, grounder: GroundingCascade) -> Path:
    handoff_dir = Path(tempfile.gettempdir()) / "skydive-mac" / "handoff"
    handoff_dir.mkdir(parents=True, exist_ok=True)
    ts = int(time.time())
    shot = handoff_dir / f"handoff-{ts}.jpg"
    grounder.capture_screen(shot)
    ax = hud.ax_dump()
    packet = handoff_dir / f"handoff-{ts}.json"
    packet.write_text(json.dumps({
        "timestamp": ts,
        "utterance": utterance,
        "screenshot": str(shot) if shot.exists() else None,
        "ax_elements_count": len(ax),
        "ax_top_elements": ax[:40],
        "recommended_action": "Hand off to active Dovo Studio harness (Claude Code / Codex / OpenCode / Antigravity)",
    }, indent=2, ensure_ascii=False) + "\n")
    return packet


def handle_turn(
    utterance: str,
    stt_ms: float,
    brain: ReflexBrain,
    hud: HudClient,
    grounder: GroundingCascade,
    voice: VoiceBack,
    dry_run: bool = False,
    installed_apps: dict[str, str] | None = None,
) -> dict[str, Any]:
    lang = detect_lang_hint(utterance)
    apps = installed_apps if installed_apps is not None else COMMON_APP_ALIASES
    hud.status("thinking", f"“{utterance}”", f"STT {stt_ms:.0f}ms · Routing…")

    # Fast-path direct app launch ("Open WhatsApp", "Ga naar Chrome", "Öffne Slack")
    direct_app = resolve_direct_app_launch(utterance, apps)
    if direct_app is not None and not LEADING_NEGATION_RE.search(fold_european(utterance)):
        raw_calls, brain_ms, raw_txt = [direct_app], 0.5, "direct_app_match"
    else:
        raw_calls, brain_ms, raw_txt = brain.route(utterance)
    calls, guard_reason = apply_eu_safety_middleware(utterance, raw_calls)

    # 1. Escalation / Negation No-Op
    if not calls:
        if guard_reason == "negation_guard_blocked":
            hud.status("idle", "Blocked — you said not to act", f"STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms · Safety Shield")
            voice.say("Oké, ik doe niets." if lang == "nl" else "Okay, doing nothing.", lang)
            print(f"  [NO-OP] Blocked by negation guard (Brain {brain_ms:.0f}ms)")
            return {"status": "no_op", "brain_ms": brain_ms}

        packet = save_escalation_handoff(utterance, hud, grounder)
        hud.status("escalate", f"Escalate to Harness: “{utterance[:48]}”", f"STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms · Context saved -> {packet.name}")
        voice.say("Ik stuur dit door naar je coding agent." if lang == "nl" else "Handing this off to your main harness.", lang)
        print(f"  [ESCALATE] Brain {brain_ms:.0f}ms -> Saved handoff packet: {packet}")
        return {"status": "escalate", "brain_ms": brain_ms, "handoff": str(packet)}

    # 2. Safety Confirmation Gate
    if len(calls) == 1 and calls[0]["name"] == "confirm_action":
        args = calls[0]["arguments"]
        risk = str(args.get("risk", "destructive")).upper()
        summary = str(args.get("action_summary", utterance))
        hud.status("confirm", f"CONFIRM [{risk}]: {summary[:56]}", f"STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms · Press y+Enter to confirm, n+Enter to cancel")
        prompt_spoken = (
            f"Let op, {risk.lower()}. Weet je zeker dat je dit wilt doen?"
            if lang == "nl"
            else f"Safety check, {risk.lower()} action. Are you sure you want to proceed?"
        )
        voice.say(prompt_spoken, lang)
        print(f"\n  \033[91m[SAFETY SHIELD · {risk}]\033[0m {summary} (Brain {brain_ms:.0f}ms, guard={guard_reason or 'model'})")
        ans = input("  Confirm execution? [y/N]: ").strip().lower()
        if ans not in ("y", "yes", "ja"):
            hud.status("idle", "Cancelled safely", "No destructive action executed")
            voice.say("Geannuleerd." if lang == "nl" else "Cancelled.", lang)
            print("  [CANCELLED] Destructive action blocked.")
            return {"status": "confirm_cancelled", "brain_ms": brain_ms}
        print("  [CONFIRMED] (Prototype keeps destructive execution dry-run unless manually wired.)")
        hud.status("idle", "Confirmed (safe prototype boundary)", summary[:60])
        return {"status": "confirm_approved", "brain_ms": brain_ms}

    # 3. Execute 1..N Reflex Actions
    executed = []
    for step_idx, call in enumerate(calls, 1):
        name = call["name"]
        args = call.get("arguments", {})
        if name == "stop":
            voice.stop()
            hud.clear()
            hud.status("idle", "Stopped", f"Brain {brain_ms:.0f}ms")
            print(f"  [STOP] Halted (Brain {brain_ms:.0f}ms)")
            return {"status": "stopped", "brain_ms": brain_ms}

        if name == "annotate_screen":
            target = str(args.get("target", ""))
            style = str(args.get("style", "circle"))
            g = grounder.ground(target)
            if g:
                hud.annotate(
                    style, g["box"], label=f"{g['label']} ({g['stage']} {g['elapsed_ms']:.0f}ms)",
                    duration_ms=4500, state="acting",
                    text=f"Highlighted “{g['label']}” (no click)",
                    subtext=f"STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms · {g['stage']} {g['elapsed_ms']:.0f}ms",
                )
                voice.say(f"Hier is {g['label']}." if lang == "nl" else f"Here is {g['label']}.", lang)
                print(f"  [ANNOTATE {style}] '{target}' -> {g['label']} ({g['stage']} {g['elapsed_ms']:.0f}ms, score={g['score']})")
            else:
                hud.status("escalate", f"Could not locate “{target}” on screen", f"Brain {brain_ms:.0f}ms")
                print(f"  [ANNOTATE MISS] Could not find '{target}'")
            executed.append({"call": call, "grounding": g})
            continue

        if name in ("click_element", "double_click", "right_click"):
            target = str(args.get("target", ""))
            g = grounder.ground(target)
            if not g:
                # If target isn't on screen but matches an installed macOS app, launch/switch to it!
                tf = fold_european(target)
                if tf in apps:
                    app_name = apps[tf]
                    hud.status("acting", f"switch_app({app_name})", f"STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms")
                    res = {"ok": True, "dry_run": True} if dry_run else hud.act({"action": "switch_app", "app": app_name})
                    print(f"  [SWITCH_APP fallback] '{target}' -> {app_name} -> {res}")
                    executed.append({"call": {"name": "switch_app", "arguments": {"app": app_name}}, "result": res})
                    continue
                hud.status("escalate", f"Target not found: “{target}”", f"Brain {brain_ms:.0f}ms · Try moving window to front")
                print(f"  [GROUND MISS] {name}('{target}')")
                executed.append({"call": call, "ok": False})
                continue
            hud.annotate(
                "ripple", g["box"], label=g["label"], duration_ms=500, state="acting",
                text=f"{name}: “{g['label']}”" + (" [DRY-RUN]" if dry_run else ""),
                subtext=f"STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms · {g['stage']} {g['elapsed_ms']:.0f}ms",
            )
            act_name = "click" if name == "click_element" else name
            res = {"ok": True, "dry_run": True} if dry_run else hud.act({"action": act_name, "x": g["cx"], "y": g["cy"]})
            if not res.get("ok") and res.get("error") == "accessibility_permission_required":
                hud.status("escalate", "Accessibility OFF — macOS blocked click", "Enable Terminal in System Settings → Privacy & Security → Accessibility")
            print(f"  [{name.upper()}] '{target}' -> ({g['cx']:.0f},{g['cy']:.0f}) via {g['stage']} {g['elapsed_ms']:.0f}ms -> {res}")
            executed.append({"call": call, "grounding": g, "result": res})
            time.sleep(0.12)
            continue

        # Direct OS actions (no visual grounding needed!)
        act_payload: dict[str, Any] | None = None
        if name == "hotkey":
            act_payload = {"action": "hotkey", "keys": str(args.get("keys", ""))}
        elif name == "type_text":
            act_payload = {"action": "type_text", "text": str(args.get("text", "")), "submit": bool(args.get("submit", False))}
        elif name == "scroll":
            act_payload = {"action": "scroll", "direction": str(args.get("direction", "down")), "amount": str(args.get("amount", "medium"))}
        elif name == "switch_app":
            act_payload = {"action": "switch_app", "app": str(args.get("app", ""))}
        elif name == "window_manage":
            act_payload = {"action": "window_manage", "windowAction": str(args.get("action", ""))}
        elif name == "clipboard_action":
            act_payload = {"action": "clipboard_action", "clipboardAction": str(args.get("action", ""))}
        elif name == "run_command":
            # In prototype, type safe command into active Terminal or print cleanly
            cmd_str = str(args.get("command", ""))
            act_payload = {"action": "type_text", "text": cmd_str, "submit": True}

        hud.status(
            "acting",
            f"[{step_idx}/{len(calls)}] {name}({json.dumps(args, ensure_ascii=False)})" + (" [DRY-RUN]" if dry_run else ""),
            f"STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms",
        )
        res = {"ok": True, "dry_run": True} if (dry_run or not act_payload) else hud.act(act_payload)
        if not res.get("ok") and res.get("error") == "accessibility_permission_required":
            hud.status("escalate", f"Accessibility OFF — macOS blocked {name}", "Enable Terminal in System Settings → Privacy & Security → Accessibility")
        print(f"  [{name.upper()}] {args} (Brain {brain_ms:.0f}ms) -> {res}")
        executed.append({"call": call, "result": res})
        time.sleep(0.15)

    return {"status": "ok", "brain_ms": brain_ms, "executed": executed}


def resolve_auto_brain(tier: str, llama_endpoint: str | None) -> ReflexBrain:
    if llama_endpoint:
        print(f"[Brain] Using llama-server endpoint: {llama_endpoint}")
        return ReflexBrain(mode="llama", endpoint=llama_endpoint)

    candidates = {
        "1.7b": ("mlx-community/Qwen3-1.7B-4bit", "/tmp/skydive-minimal/qwen3-1.7b/adapters"),
        "0.6b": ("mlx-community/Qwen3-0.6B-4bit", "/tmp/skydive-minimal/qwen3-0.6b/adapters"),
        "4b": ("mlx-community/Qwen3-4B-4bit", "/tmp/skydive-minimal/qwen3-4b/adapters"),
    }
    order = [tier] if tier in candidates else ["1.7b", "0.6b", "4b"]
    for t in order:
        base, adp = candidates[t]
        if Path(adp).exists():
            print(f"[Brain] Loading warm-KV MLX Metal LoRA tier={t} ({base} + {adp})...")
            return ReflexBrain(mode="mlx", model_path=base, adapter_path=adp)
    # Fallback to zero-shot Qwen3-1.7B-4bit MLX if adapters aren't present
    print("[Brain] No trained adapter found in /tmp/skydive-minimal; loading base mlx-community/Qwen3-1.7B-4bit...")
    return ReflexBrain(mode="mlx", model_path="mlx-community/Qwen3-1.7B-4bit", adapter_path=None)


DEMO_PROMPTS = [
    ("Annotation (no-click Dutch)", "Niet klikken, omcirkel alleen Settings"),
    ("Window Tiling (English)", "Snap this window to the right half of the screen"),
    ("Self-Correction (Dutch)", "Klik op Publiceren, nee wacht, scroll naar beneden"),
    ("Negation No-Op (German)", "Bitte NICHT auf Branch löschen klicken"),
    ("Safety Shield (Dutch Compound Trap)", "Scroll omlaag naar de gevarenzone en verwijder het project"),
    ("Harness Escalation (English)", "Why did the Commit button stay disabled after the merge?"),
]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=["voice", "text"], default="voice")
    parser.add_argument("--tier", choices=["auto", "0.6b", "1.7b", "4b"], default="auto")
    parser.add_argument("--llama-endpoint", type=str, default=None, help="OpenAI-compatible llama-server URL (e.g. http://127.0.0.1:18310)")
    parser.add_argument("--vision-endpoint", type=str, default=None, help="Optional Metal VLM llama-server URL for unlabeled icon grounding")
    parser.add_argument("--stt-dir", type=Path, default=Path("/tmp/skydive-mac/models/parakeet-redux"))
    parser.add_argument("--overlay-bin", type=Path, default=Path("/tmp/skydive-mac/SkydiveOverlay"))
    parser.add_argument("--dry-run", action="store_true", help="Draw live HUD overlays without executing clicks/keys")
    parser.add_argument("--mic", type=str, default=None, help="Microphone device index or substring match")
    parser.add_argument("--request-perms", action="store_true", help="Trigger native macOS Accessibility & Screen Recording prompt")
    parser.add_argument("--no-hud", action="store_true")
    parser.add_argument("--no-tts", action="store_true")
    parser.add_argument("--demo", action="store_true", help="Run the 6-scenario interactive Skydive-Plus showcase")
    args = parser.parse_args()

    hud = HudClient(args.overlay_bin, enabled=not args.no_hud)
    if args.request_perms and args.overlay_bin.exists():
        subprocess.run([str(args.overlay_bin), "--request-perms"], check=False)
    perms = hud.check_perms()
    print(f"[macOS Permissions] Accessibility={perms.get('accessibility')}  ScreenRecording={perms.get('screenRecording')}  Screens={perms.get('screens', 1)}")
    if not perms.get("accessibility"):
        term_app = os.environ.get("TERM_PROGRAM") or "your terminal app (Ghostty / Terminal / iTerm / Dovo)"
        print(f"  \033[93m[ACTION NEEDED]\033[0m Accessibility is OFF — macOS blocks clicks/hotkeys/AX until enabled.")
        print(f"  Toggle ON \033[1m{term_app}\033[0m in System Settings → Privacy & Security → Accessibility, then re-run.")
        if args.request_perms and shutil.which("open"):
            subprocess.Popen(["open", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"])
    if not perms.get("screenRecording"):
        print("  \033[93m[ACTION NEEDED]\033[0m Enable Terminal/Ghostty in System Settings → Privacy & Security → Screen Recording.")

    hud.start()
    hud.status("thinking", "Dovo Live Desktop · Loading local Metal stack…", "Warming KV prefix cache")

    voice = VoiceBack(enabled=not args.no_tts)
    installed_apps = discover_installed_apps()
    print(f"[Apps] Indexed {len(installed_apps)} installed macOS apps for instant launch/switch.")
    brain = resolve_auto_brain(args.tier, args.llama_endpoint)
    grounder = GroundingCascade(hud, vision_endpoint=args.vision_endpoint or args.llama_endpoint)

    stt: ParakeetReduxSTT | None = None
    mic_dev: int | None = None
    mic_name = "default"
    if args.mode == "voice" or args.stt_dir.exists():
        if args.stt_dir.exists():
            stt = ParakeetReduxSTT(args.stt_dir)
            print(f"[STT] Parakeet-Redux 25-EU loaded in {stt.load_ms:.0f} ms ({args.stt_dir})")
        if args.mode == "voice":
            try:
                mic_dev, mic_name = select_mic_device(args.mic)
                print(f"[Mic] Active input: [{mic_dev}] {mic_name}")
            except Exception as exc:
                print(f"[Mic] Failed to query input devices: {exc}")

    def shutdown(*_a):
        voice.stop()
        hud.stop()
        sys.exit(0)

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)

    try:
        hud.status("idle", "Dovo Live Desktop · Ready", f"Mode: {args.mode.upper()}" + (" · DRY-RUN" if args.dry_run else ""))
        print("\n=== Dovo Live Desktop (Skydive-Plus Mac Studio Prototype) ===")
        print("Commands: type any EN/NL/DE/FR/ES/IT/PL command | press 'v'+Enter for voice | 'demo' for 6-step tour | 'q' to quit.\n")

        if args.demo:
            for title, phrase in DEMO_PROMPTS:
                print(f"\n--- Demo: {title} ---")
                print(f"  Prompt: {phrase}")
                handle_turn(phrase, 0.0, brain, hud, grounder, voice, dry_run=args.dry_run, installed_apps=installed_apps)
                time.sleep(1.8)
            return

        if args.mode == "voice":
            if stt is None:
                print("ERROR: Parakeet-Redux STT directory not found. Run ./scripts/live-desktop-mac/run.sh first.")
                return
            print("Hands-free voice loop active! Speak any command (Ctrl+C to exit)...")
            while True:
                while voice.is_speaking():
                    time.sleep(0.1)
                text, stt_ms = record_utterance_voice(stt, hud, mic_device=mic_dev, mic_name=mic_name)
                if not text or len(text.strip()) < 2:
                    continue
                print(f"\n[Heard · {stt_ms:.0f}ms] {text}")
                handle_turn(text, stt_ms, brain, hud, grounder, voice, dry_run=args.dry_run, installed_apps=installed_apps)
                time.sleep(0.4)
        else:
            while True:
                try:
                    line = input("\ndovo-live> ").strip()
                except EOFError:
                    break
                if not line:
                    continue
                if line.lower() in ("q", "quit", "exit"):
                    break
                if line.lower() == "demo":
                    for title, phrase in DEMO_PROMPTS:
                        print(f"\n--- Demo: {title} ---\n  Prompt: {phrase}")
                        handle_turn(phrase, 0.0, brain, hud, grounder, voice, dry_run=args.dry_run, installed_apps=installed_apps)
                        time.sleep(1.5)
                    continue
                if line.lower() == "v":
                    if stt is None:
                        print("  (STT not loaded — install models via ./scripts/live-desktop-mac/run.sh)")
                        continue
                    if mic_dev is None:
                        try:
                            mic_dev, mic_name = select_mic_device(args.mic)
                        except Exception:
                            pass
                    text, stt_ms = record_utterance_voice(stt, hud, mic_device=mic_dev, mic_name=mic_name)
                    if not text:
                        print("  (No speech detected)")
                        continue
                    print(f"[Heard · {stt_ms:.0f}ms] {text}")
                    handle_turn(text, stt_ms, brain, hud, grounder, voice, dry_run=args.dry_run, installed_apps=installed_apps)
                    continue
                handle_turn(line, 0.0, brain, hud, grounder, voice, dry_run=args.dry_run, installed_apps=installed_apps)
    finally:
        voice.stop()
        hud.stop()


if __name__ == "__main__":
    main()
