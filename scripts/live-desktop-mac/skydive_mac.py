#!/usr/bin/env python3
"""Dovo Live Desktop — Skydive-Grade Native macOS Voice + Vision Engine (< 1 GB local stack).

Connects:
  - Persistent native macOS SkydiveLive.app (Menu Bar + Frosted-Glass Floating HUD + 16-bar live
    waveform + 4-display ScreenCaptureKit + Apple Vision ANE OCR + AX + CGEvent + Global PTT hotkey)
  - Persistent CoreAudio input stream with 360 ms pre-roll ring buffer, Push-to-Talk (Hold Right ⌥),
    and Hands-Free mode powered by Smart-Turn v3.2 semantic end-of-turn ONNX (~11 ms CPU)
  - 25-language European STT (`moondream/parakeet-redux` ONNX, ~40-100 ms)
  - Live desktop context-aware reflex router (`Qwen3.5-0.8B-Skydive` Metal GGUF, ~120 ms KV-cached)
  - Zero-hazard 12+ language European safety middleware with interactive on-HUD Confirm/Cancel
  - Display-aware 3-stage grounding cascade across all displays: Live AX (<5ms) -> Apple Vision ANE OCR (~150ms) -> 1024px Metal VLM (~250ms)
"""
from __future__ import annotations

import argparse
import base64
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import copy
import http.client
import io
import json
import math
import os
import queue
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
from urllib.parse import urlparse
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Callable

# MARK: - Pure Functional Core (12-Language EU Normalization, Safety, Context, Reflexes)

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
    {"name": "window_manage", "description": "Arrange or manage desktop windows and tabs (minimize, maximize, center, fullscreen, tile_left, tile_right, tile_top, tile_bottom, move_display_next, move_display_prev, move_display_left, move_display_right, close_window, next_tab, prev_tab, close_tab).", "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["minimize", "maximize", "center", "fullscreen", "tile_left", "tile_right", "tile_top", "tile_bottom", "move_display_next", "move_display_prev", "move_display_left", "move_display_right", "close_window", "next_tab", "prev_tab", "close_tab"]}}, "required": ["action"]}},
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
    {"search", "find", "zoeken", "zoekbalk", "zoekveld", "suchen", "suchfeld", "rechercher", "buscar", "cerca", "szukaj", "sok", "sog", "hledat", "cautare"},
    {"close", "sluiten", "schliessen", "fermer", "cerrar", "chiudi", "zamknij", "fechar", "stang", "luk", "zavrit", "inchide"},
    {"save", "opslaan", "speichern", "enregistrer", "guardar", "salva", "zapisz", "salvar", "spara", "gem", "ulozit", "salveaza"},
    {"cancel", "annuleren", "abbrechen", "annuler", "cancelar", "annulla", "anuluj", "avbryt", "annuller", "zrusit", "anuleaza"},
    {"submit", "send", "versturen", "verzenden", "senden", "envoyer", "enviar", "invia", "wyslij", "skicka", "odeslat", "trimite"},
    {"refresh", "reload", "vernieuwen", "herladen", "aktualisieren", "actualiser", "actualizar", "aggiorna", "odswiez", "uppdatera", "opdater", "obnovit"},
    {"delete", "remove", "verwijderen", "loschen", "supprimer", "eliminar", "elimina", "usun", "excluir", "radera", "slet", "smazat", "sterge"},
    {"publish", "deploy", "publiceren", "veroffentlichen", "publier", "publicar", "pubblica", "opublikuj", "publicera", "udgiv", "publikovat", "publica"},
    {"back", "terug", "zuruck", "retour", "atras", "indietro", "wstecz", "voltar", "tillbaka"},
    {"forward", "vooruit", "vorwarts", "suivant", "adelante", "avanti", "dalej"},
    {"new", "nieuw", "neu", "nouveau", "nuevo", "nuovo", "nowy", "novo", "ny"},
    {"files", "bestanden", "dateien", "fichiers", "archivos", "file", "pliki"},
    {"reply", "beantwoorden", "antworten", "repondre", "responder", "rispondi", "odpowiedz"},
    {"notifications", "meldingen", "benachrichtigungen", "notificaties", "notificaciones", "notifiche"},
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

UNIVERSAL_REFLEX_RULES: list[tuple[re.Pattern[str], dict[str, Any]]] = [
    # Browser / app tabs & navigation
    (re.compile(r"^(?:please\s+|kun\s+je\s+|bitte\s+)?(?:open\s+(?:a\s+)?)?(?:new\s+tab|nieuw\s+tabblad|neuer\s+tab|nouvel\s+onglet|nueva\s+pestana|nuova\s+scheda|nowa\s+karta)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+t"}}),
    (re.compile(r"^(?:reopen\s+(?:closed\s+|last\s+)?tab|heropen\s+(?:gesloten\s+)?tabblad|tab\s+wieder\s+offnen)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+shift+t"}}),
    (re.compile(r"^(?:close\s+(?:this\s+)?tab|sluit\s+(?:dit\s+)?tabblad|tab\s+schliessen|ferme\s+l'onglet|cerrar\s+pestana)[.!]?$"), {"name": "window_manage", "arguments": {"action": "close_tab"}}),
    (re.compile(r"^(?:next\s+tab|volgende\s+tab(?:blad)?|nachster\s+tab|onglet\s+suivant)[.!]?$"), {"name": "window_manage", "arguments": {"action": "next_tab"}}),
    (re.compile(r"^(?:prev(?:ious)?\s+tab|vorige\s+tab(?:blad)?|vorheriger\s+tab|onglet\s+precedent)[.!]?$"), {"name": "window_manage", "arguments": {"action": "prev_tab"}}),
    (re.compile(r"^(?:go\s+back|back|ga\s+terug|terug|geh\s+zuruck|zuruck|retour|volver\s+atras|indietro|wstecz)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+["}}),
    (re.compile(r"^(?:go\s+forward|forward|ga\s+vooruit|vooruit|vorwarts|suivant|adelante)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+]"}}),
    (re.compile(r"^(?:reload|refresh|reload\s+(?:this\s+)?page|refresh\s+(?:this\s+)?page|vernieuw(?:en)?|herlaad|herladen|aktualisieren|neu\s+laden|actualiser|recargar)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+r"}}),
    # Editing & search
    (re.compile(r"^(?:undo|ongedaan\s+maken|ruckgangig|annuler\s+la\s+derniere\s+action|deshacer|annulla|cofnij)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+z"}}),
    (re.compile(r"^(?:redo|opnieuw\s+uitvoeren|wiederherstellen|retablir|rehacer|ripeti|ponow)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+shift+z"}}),
    (re.compile(r"^(?:find\s+in\s+page|find|search\s+in\s+page|zoek\s+op\s+(?:de\s+)?pagina|zoeken\s+op\s+pagina|auf\s+seite\s+suchen|rechercher\s+dans\s+la\s+page)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+f"}}),
    (re.compile(r"^(?:select\s+all|alles\s+selecteren|alles\s+auswahlen|tout\s+selectionner|seleccionar\s+todo|seleziona\s+tutto)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+a"}}),
    (re.compile(r"^(?:save|save\s+(?:this\s+)?file|opslaan|sla\s+op|speichern|enregistrer|guardar|salva|zapisz)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+s"}}),
    (re.compile(r"^(?:copy|copy\s+(?:this|that|selection)|kopieer|kopieren|copier|copiar|copia|kopiuj)[.!]?$"), {"name": "clipboard_action", "arguments": {"action": "copy"}}),
    (re.compile(r"^(?:paste|paste\s+(?:it|here)|plak|plakken|einfugen|coller|pegar|incolla|wklej)[.!]?$"), {"name": "clipboard_action", "arguments": {"action": "paste"}}),
    (re.compile(r"^(?:zoom\s+in|inzoomen|vergr[oö]ssern|zoomer)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+plus"}}),
    (re.compile(r"^(?:zoom\s+out|uitzoomen|verkleinern|dezoomer)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+minus"}}),
    (re.compile(r"^(?:reset\s+zoom|zoom\s+reset|normale\s+grootte)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+0"}}),
    # Window management (fixes 0.8B mapping "Snap left" -> scroll left! + 4-display Mac Studio moves)
    (re.compile(r"^(?:move|send|throw|put|zet|verplaats|schiebe)\s+(?:this\s+|the\s+|dit\s+|het\s+|das\s+)?(?:window\s+|venster\s+|fenster\s+)?(?:to\s+(?:the\s+)?|(?:naar|op)\s+(?:het\s+)?|auf\s+(?:den\s+)?)?(?:next\s+(?:display|monitor|screen)|volgende\s+scherm|nachsten?\s+(?:monitor|bildschirm))[.!]?$"), {"name": "window_manage", "arguments": {"action": "move_display_next"}}),
    (re.compile(r"^(?:move|send|throw|put|zet|verplaats|schiebe)\s+(?:this\s+|the\s+|dit\s+|het\s+|das\s+)?(?:window\s+|venster\s+|fenster\s+)?(?:to\s+(?:the\s+)?|(?:naar|op)\s+(?:het\s+)?|auf\s+(?:den\s+)?)?(?:prev(?:ious)?\s+(?:display|monitor|screen)|vorige\s+scherm|vorherigen?\s+(?:monitor|bildschirm))[.!]?$"), {"name": "window_manage", "arguments": {"action": "move_display_prev"}}),
    (re.compile(r"^(?:move|send|throw|put|zet|verplaats|schiebe)\s+(?:this\s+|the\s+|dit\s+|het\s+|das\s+)?(?:window\s+|venster\s+|fenster\s+)?(?:to\s+(?:the\s+)?|(?:naar|op)\s+(?:het\s+)?|auf\s+(?:den\s+)?)?(?:right\s+(?:display|monitor|screen)|rechter\s*scherm|scherm\s+rechts|rechten\s+(?:monitor|bildschirm))[.!]?$"), {"name": "window_manage", "arguments": {"action": "move_display_right"}}),
    (re.compile(r"^(?:move|send|throw|put|zet|verplaats|schiebe)\s+(?:this\s+|the\s+|dit\s+|het\s+|das\s+)?(?:window\s+|venster\s+|fenster\s+)?(?:to\s+(?:the\s+)?|(?:naar|op)\s+(?:het\s+)?|auf\s+(?:den\s+)?)?(?:left\s+(?:display|monitor|screen)|linker\s*scherm|scherm\s+links|linken\s+(?:monitor|bildschirm))[.!]?$"), {"name": "window_manage", "arguments": {"action": "move_display_left"}}),
    (re.compile(r"^(?:center(?:\s+(?:this\s+)?window)?|centreer(?:\s+(?:dit\s+)?venster)?|fenster\s+zentrieren|centrer(?:\s+la\s+fenetre)?)[.!]?$"), {"name": "window_manage", "arguments": {"action": "center"}}),
    (re.compile(r"^(?:toggle\s+)?(?:full\s*screen|volledig\s+scherm|vollbild|plein\s+ecran)[.!]?$"), {"name": "window_manage", "arguments": {"action": "fullscreen"}}),
    (re.compile(r"^(?:snap|tile|move|put|zet|schuif)?\s*(?:this\s+window\s+|het\s+venster\s+|dit\s+venster\s+)?(?:to\s+the\s+|naar\s+)?top(?:\s+half)?|bovenste\s+helft[.!]?$"), {"name": "window_manage", "arguments": {"action": "tile_top"}}),
    (re.compile(r"^(?:snap|tile|move|put|zet|schuif)?\s*(?:this\s+window\s+|het\s+venster\s+|dit\s+venster\s+)?(?:to\s+the\s+|naar\s+)?bottom(?:\s+half)?|onderste\s+helft[.!]?$"), {"name": "window_manage", "arguments": {"action": "tile_bottom"}}),
    (re.compile(r"^(?:snap|tile|move|put|zet|schuif)?\s*(?:this\s+window\s+|het\s+venster\s+|dit\s+venster\s+)?(?:to\s+the\s+|naar\s+)?left(?:\s+half)?|links\s+(?:zetten|andocken)|venster\s+links[.!]?$"), {"name": "window_manage", "arguments": {"action": "tile_left"}}),
    (re.compile(r"^(?:snap|tile|move|put|zet|schuif)?\s*(?:this\s+window\s+|het\s+venster\s+|dit\s+venster\s+)?(?:to\s+the\s+|naar\s+)?right(?:\s+half)?|rechts\s+(?:zetten|andocken)|venster\s+rechts[.!]?$"), {"name": "window_manage", "arguments": {"action": "tile_right"}}),
    (re.compile(r"^(?:maximize(?:\s+(?:this\s+)?window)?|maximaliseer|maximaliseren|maximieren|agrandir)[.!]?$"), {"name": "window_manage", "arguments": {"action": "maximize"}}),
    (re.compile(r"^(?:minimize(?:\s+(?:this\s+)?window)?|minimaliseer|minimaliseren|minimieren|reduire)[.!]?$"), {"name": "window_manage", "arguments": {"action": "minimize"}}),
    (re.compile(r"^(?:new\s+window|nieuw\s+venster|neues\s+fenster|nouvelle\s+fenetre)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+n"}}),
    # macOS desktop spaces, Spotlight, Mission Control, X-Ray & overlay controls
    (re.compile(r"^(?:next\s+(?:space|desktop)|volgende\s+(?:bureaublad|space)|nachster\s+schreibtisch)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "ctrl+right"}}),
    (re.compile(r"^(?:prev(?:ious)?\s+(?:space|desktop)|vorige\s+(?:bureaublad|space)|vorheriger\s+schreibtisch)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "ctrl+left"}}),
    (re.compile(r"^(?:mission\s+control|show\s+all\s+windows|toon\s+alle\s+vensters)[.!]?$"), {"name": "hotkey", "arguments": {"keys": "ctrl+up"}}),
    (re.compile(r"^(?:open\s+)?spotlight[.!]?$"), {"name": "hotkey", "arguments": {"keys": "cmd+space"}}),
    (re.compile(r"^(?:show\s+(?:targets|numbers|labels|x-?ray)|x-?ray|target\s+map|toon\s+(?:knoppen|nummers|doelen)|zeige\s+nummern|afficher\s+les\s+numeros)[.!]?$"), {"name": "xray_mode", "arguments": {"action": "show"}}),
    (re.compile(r"^(?:hide\s+(?:targets|numbers|labels|x-?ray)|close\s+x-?ray|verberg\s+(?:knoppen|nummers|doelen)|nummern\s+ausblenden)[.!]?$"), {"name": "xray_mode", "arguments": {"action": "hide"}}),
    (re.compile(r"^(?:clear\s+(?:annotations|overlay|screen)|wis\s+(?:scherm|annotaties)|overlay\s+loschen)[.!]?$"), {"name": "clear_overlay", "arguments": {}}),
    (re.compile(r"^(?:repeat(?:\s+that|\s+last)?|do\s+that\s+again|herhaal(?:\s+dat)?|wiederholen|repeter)[.!]?$"), {"name": "repeat_last", "arguments": {}}),
]

QUICK_TYPE_RE = re.compile(
    r"^\s*(?:type|dictate|typ|schrijf|tippe|ecris|escribe)\s+(.+?)\s*$",
    re.I,
)
TYPE_SUBMIT_SUFFIX_RE = re.compile(
    r"(?:\s+(?:and\s+(?:press\s+)?(?:enter|return|submit)|en\s+druk\s+op\s+enter|und\s+(?:drucke\s+)?enter|et\s+valide))+\s*[.!?]?\s*$",
    re.I,
)
XRAY_CMD_RE = re.compile(
    r"^(?:(double[\s-]?click|dubbelklik|doppelklick|right[\s-]?click|rechtsklik|rechtsklick|circle|omcirkel|highlight|markeer|point(?:\s+at)?|wijs\s+naar|click|klik|klick(?:e)?|clique|clicca|kliknij)\s+)?(?:(?:on|op|auf|sur)\s+)?(?:(?:number|nummer|nr|tag|target|item|#)\s*)?(\d{1,2})[.!]?$",
    re.I,
)
VOICE_CONFIRM_YES_RE = re.compile(
    r"^(?:yes|yeah|yep|confirm|approve|proceed|go\s+ahead|do\s+it|ja|bevestig|doorgaan|bestatigen|oui|confirmer|si|confirmar|tak|potwierdz)[.!]?$",
    re.I,
)
VOICE_CONFIRM_NO_RE = re.compile(
    r"^(?:no|nope|cancel|abort|stop|don't|do\s+not|never\s+mind|nee|annuleer|annuleren|nein|abbrechen|non|annuler|cancelar|nie|anuluj)[.!]?$",
    re.I,
)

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
    "terminal": "Ghostty",
    "ghostty": "Ghostty",
    "teams": "Microsoft Teams",
    "system settings": "System Settings",
    "instellingen": "System Settings",
    "einstellungen": "System Settings",
    "parametres": "System Settings",
    "dovo": "Dovo Studio",
    "dovo studio": "Dovo Studio",
    "finder": "Finder",
}

PHANTOM_NOISE_SET = {
    "", ".", "..", "...", ",", "?", "!", "-", "uh", "um", "hm", "hmm", "ah", "oh", "eh", "mm", "mhm",
    "you", "thank you", "thanks", "okay", "ok", "yeah", "yes", "no", "bye",
}


def fold_european(text: str) -> str:
    # Strip invisible format characters (e.g. U+200E LRM on "\u200eWhatsApp")
    cleaned = "".join(ch for ch in text if unicodedata.category(ch) != "Cf")
    s = cleaned.translate(EU_EXTRA_FOLDS)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", s.strip().casefold())


def is_phantom_transcript(text: str, *, allow_short_confirm: bool = False) -> bool:
    f = fold_european(text)
    stripped = re.sub(r"[^\w\s]", "", f).strip()
    if len(stripped) < 2:
        return True
    if not allow_short_confirm and stripped in PHANTOM_NOISE_SET:
        return True
    return False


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
    q_syns = expand_eu_synonyms(q)
    c_words = set(re.findall(r"[a-z0-9]+", c))
    if c in q_syns or (q_syns & c_words and len(c_words) <= 3):
        return 0.94
    if q in c:
        return 0.90 if len(q) >= 4 else 0.78
    if c in q and len(c) >= 4:
        return 0.85
    q_toks = re.findall(r"[a-z0-9]+", q)
    c_toks = re.findall(r"[a-z0-9]+", c)
    if not q_toks or not c_toks:
        return 0.0
    best_tok_scores = []
    for qt in q_toks:
        best = max(1.0 - levenshtein(qt, ct) / max(len(qt), len(ct), 1) for ct in c_toks)
        best_tok_scores.append(best)
    return sum(best_tok_scores) / len(best_tok_scores)


def match_target_in_elements(
    target: str,
    elements: list[dict[str, Any]],
    threshold: float = 0.72,
    cursor_norm: tuple[float, float] | None = None,
) -> tuple[dict[str, Any] | None, float]:
    best_elem = None
    best_score = 0.0
    for el in elements:
        lbl = str(el.get("label") or el.get("title") or "")
        score = ui_label_similarity(target, lbl)
        if score <= 0.0:
            continue
        role = str(el.get("role", ""))
        if role in ("AXButton", "AXMenuItem", "AXTab", "AXLink", "AXMenuBarItem", "AXSearchField", "AXTextField"):
            score += 0.02
        if cursor_norm is not None:
            box = el.get("box") or {}
            cx = (float(box.get("x1", 500)) + float(box.get("x2", 500))) / 2.0
            cy = (float(box.get("y1", 500)) + float(box.get("y2", 500))) / 2.0
            dist = math.hypot(cx - cursor_norm[0], cy - cursor_norm[1]) / 1414.2135
            score += max(0.0, 0.035 * (1.0 - min(1.0, dist)))
        if score > best_score:
            best_score = score
            best_elem = el
    if best_elem is not None and best_score >= threshold:
        return best_elem, round(min(1.0, best_score), 3)
    return None, round(best_score, 3)


def parse_voice_confirmation(utterance: str) -> bool | None:
    """Parse explicit multilingual voice approval/cancellation while Safety Shield is open."""
    f = fold_european(utterance)
    if not f:
        return None
    if VOICE_CONFIRM_NO_RE.match(f):
        return False
    if VOICE_CONFIRM_YES_RE.match(f):
        return True
    return None


def build_xray_tags(elements: list[dict[str, Any]], max_tags: int = 30) -> list[dict[str, Any]]:
    """Build spatially deduplicated reading-order numbered X-Ray badges for visible controls."""
    preferred_roles = {
        "AXButton", "AXLink", "AXTab", "AXMenuItem", "AXMenuBarItem",
        "AXPopUpButton", "AXCheckBox", "AXRadioButton", "AXTextField",
        "AXSearchField", "AXComboBox", "AXMenuButton", "VisionOCR",
    }
    candidates: list[dict[str, Any]] = []
    for el in elements:
        role = str(el.get("role", ""))
        box = el.get("box") or {}
        x1, y1 = float(box.get("x1", 0)), float(box.get("y1", 0))
        x2, y2 = float(box.get("x2", 0)), float(box.get("y2", 0))
        if (x2 - x1) < 3 or (y2 - y1) < 3:
            continue
        if (x2 - x1) > 750 and (y2 - y1) > 450:
            continue
        lbl = str(el.get("label") or el.get("title") or "").strip()
        if not lbl:
            continue
        prio = 0 if role in preferred_roles else 1
        candidates.append({
            "label": lbl[:60],
            "role": role,
            "prio": prio,
            "displayId": el.get("displayId"),
            "x1": round(x1, 1),
            "y1": round(y1, 1),
            "x2": round(x2, 1),
            "y2": round(y2, 1),
            "cx": (x1 + x2) / 2.0,
            "cy": (y1 + y2) / 2.0,
        })

    # Prefer interactive roles first, then spatially deduplicate overlapping boxes
    candidates.sort(key=lambda c: (c["prio"], int(c["y1"] // 28), c["x1"]))
    kept: list[dict[str, Any]] = []
    for c in candidates:
        too_close = False
        for k in kept:
            if abs(c["cx"] - k["cx"]) < 24 and abs(c["cy"] - k["cy"]) < 18:
                too_close = True
                break
        if not too_close:
            kept.append(c)
        if len(kept) >= max_tags:
            break

    # Final display sort in natural reading order (rows top-to-bottom, columns left-to-right)
    kept.sort(key=lambda c: (int(c["y1"] // 32), c["x1"]))
    tags: list[dict[str, Any]] = []
    for idx, c in enumerate(kept, 1):
        tag: dict[str, Any] = {
            "id": idx,
            "label": c["label"],
            "x1": c["x1"],
            "y1": c["y1"],
            "x2": c["x2"],
            "y2": c["y2"],
        }
        if c.get("displayId") is not None:
            tag["displayId"] = c["displayId"]
        tags.append(tag)
    return tags


def resolve_xray_command(utterance: str, xray_tags: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Resolve 'Click 7' / 'Double click 3' / 'Circle 4' / '7' instantaneously when X-Ray is active."""
    if not xray_tags:
        return None
    f = fold_european(utterance)
    m = XRAY_CMD_RE.match(f)
    if not m:
        return None
    verb = (m.group(1) or "click").lower()
    num = int(m.group(2))
    tag = next((t for t in xray_tags if int(t["id"]) == num), None)
    if tag is None:
        return None
    if any(w in verb for w in ("double", "dubbel", "doppel")):
        action = "double_click"
        style = None
    elif any(w in verb for w in ("right", "rechts")):
        action = "right_click"
        style = None
    elif any(w in verb for w in ("circle", "omcirkel")):
        action = "annotate_screen"
        style = "circle"
    elif any(w in verb for w in ("highlight", "markeer")):
        action = "annotate_screen"
        style = "box"
    elif any(w in verb for w in ("point", "wijs")):
        action = "annotate_screen"
        style = "arrow"
    else:
        action = "click_element"
        style = None
    return {"action": action, "style": style, "tag": tag}


def parse_vlm_coordinate(txt: str) -> tuple[float, float] | None:
    """Parse [x, y], (x, y), {"coordinate":[x,y]}, or <point>x y</point> into clamped [0, 1000] coords."""
    m = re.search(r"[\[\(]\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*[\]\)]", txt)
    if not m:
        m = re.search(r"<point>\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*</point>", txt, re.I)
    if not m:
        m = re.search(r"\bx\s*[:=]\s*(\d+(?:\.\d+)?)\D+\by\s*[:=]\s*(\d+(?:\.\d+)?)", txt, re.I)
    if not m:
        return None
    cx = max(0.0, min(1000.0, float(m.group(1))))
    cy = max(0.0, min(1000.0, float(m.group(2))))
    return cx, cy


def compute_fft_spectrum_16(
    pcm_16k: Any,
    prev_bars: list[float] | None = None,
    noise_floor: float = 0.004,
) -> tuple[float, list[float]]:
    """Compute a 16-band logarithmic voice FFT spectrum (85 Hz - 6800 Hz) with attack/decay smoothing."""
    import numpy as np  # type: ignore

    arr = np.asarray(pcm_16k, dtype=np.float32).reshape(-1)
    n = len(arr)
    if n < 32:
        bars = list(prev_bars) if (prev_bars and len(prev_bars) == 16) else [0.08] * 16
        return 0.08, bars

    win = np.hanning(n).astype(np.float32)
    spec = np.abs(np.fft.rfft(arr * win)) / max(float(n) * 0.5, 1.0)
    freqs = np.fft.rfftfreq(n, d=1.0 / 16000.0)
    edges = np.geomspace(85.0, 6800.0, 17)
    ref = max(noise_floor * 2.2, 0.012)

    out: list[float] = []
    prev = prev_bars if (prev_bars and len(prev_bars) == 16) else [0.08] * 16
    for i in range(16):
        lo, hi = edges[i], edges[i + 1]
        mask = (freqs >= lo) & (freqs < hi)
        if np.any(mask):
            band_energy = float(np.sqrt(np.mean(spec[mask] ** 2)))
        else:
            idx = int(np.argmin(np.abs(freqs - (lo + hi) * 0.5)))
            band_energy = float(spec[idx])
        # Subtle high-frequency tilt so speech consonants light up upper bars clearly
        tilt = 1.0 + (i / 15.0) * 1.35
        raw_norm = min(1.0, max(0.08, ((band_energy * tilt * 3.8) / ref) ** 0.68))
        alpha = 0.68 if raw_norm > prev[i] else 0.36
        smoothed = prev[i] * (1.0 - alpha) + raw_norm * alpha
        out.append(round(min(1.0, max(0.08, smoothed)), 3))

    rms = float(np.sqrt(np.mean(arr ** 2)))
    level = round(min(1.0, max(0.08, (rms / max(ref * 1.4, 0.015)) ** 0.72)), 3)
    return level, out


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

    # 2. Pure leading negation ("Don't click Delete branch yet") -> always treat as explicit no-op, never escalate!
    if LEADING_NEGATION_RE.search(folded) and not re.search(r"\b(wait\s+no|actually|nee\s+wacht|nein\s+warte|non\s+attends|no\s+espera|no\s+aspetta|nie\s+czekaj|nao\s+espera|nej\s+vanta|nej\s+vent|ne\s+pockej|nu\s+stai)\b", folded):
        return [], "negation_guard_blocked"

    # 3. Self-correction retraction check
    retract_m = re.search(r"\b(?:wait\s+no|actually|nee\s+wacht|nein\s+warte|non\s+attends|no\s+espera|no\s+aspetta|nie\s+czekaj|nao\s+espera|nej\s+vanta|nej\s+vent|ne\s+pockej|nu\s+stai)[,—\s]+(.+)$", folded)
    check_text = retract_m.group(1) if retract_m else folded

    # 4. Destructive / financial / security / mass-send guard
    for risk, pat in DESTRUCTIVE_PATTERNS:
        if pat.search(check_text):
            if not calls:
                if utterance.strip().endswith("?") or re.match(r"^(why|what|should|can you explain|waarom|wat|warum|was|pourquoi|por que|perche|dlaczego)\b", folded):
                    return [], None
            if (calls != [{"name": "confirm_action", "arguments": calls[0]["arguments"]}] if len(calls) == 1 else True):
                return [{"name": "confirm_action", "arguments": {"action_summary": utterance.strip(), "risk": risk}}], f"safety_guard_{risk}"
            return calls, None

    return calls, None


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


def resolve_direct_app_launch(
    utterance: str,
    installed_apps: dict[str, str],
    running_apps: list[str] | None = None,
) -> dict[str, Any] | None:
    """Match standalone 'Open WhatsApp' / 'Ga naar Chrome' / 'Öffne Slack' against installed & running apps."""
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

    merged = dict(installed_apps)
    for r_app in (running_apps or []):
        rf = fold_european(r_app)
        if rf:
            merged[rf] = "".join(ch for ch in r_app if unicodedata.category(ch) != "Cf").strip()

    if cand in merged:
        return {"name": "switch_app", "arguments": {"app": merged[cand]}}

    best_name = None
    best_sim = 0.0
    for k, real_name in merged.items():
        if abs(len(k) - len(cand)) > 3:
            continue
        sim = 1.0 - levenshtein(cand, k) / max(len(cand), len(k), 1)
        if sim > best_sim:
            best_sim = sim
            best_name = real_name
    if best_name and best_sim >= 0.86:
        return {"name": "switch_app", "arguments": {"app": best_name}}
    return None


def resolve_universal_desktop_reflex(
    utterance: str,
    installed_apps: dict[str, str],
    desktop_ctx: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Instant <0.2ms deterministic reflexes for universal macOS shortcuts & app launches."""
    f = fold_european(utterance)
    if not f or utterance.strip().endswith("?"):
        return None
    if LEADING_NEGATION_RE.search(f) or ANNOTATE_LEADING_RE.search(f):
        return None
    for _, pat in DESTRUCTIVE_PATTERNS:
        if pat.search(f):
            return None

    for pat, call in UNIVERSAL_REFLEX_RULES:
        if pat.match(f):
            return copy.deepcopy(call)

    # Quick dictation reflex: "Type hello world and press enter" / "Typ hallo"
    tm = QUICK_TYPE_RE.match(utterance.strip())
    if tm:
        raw_payload = tm.group(1).strip()
        submit = bool(TYPE_SUBMIT_SUFFIX_RE.search(raw_payload))
        cleaned_payload = TYPE_SUBMIT_SUFFIX_RE.sub("", raw_payload).strip()
        if len(cleaned_payload) >= 2 and cleaned_payload[0] == cleaned_payload[-1] and cleaned_payload[0] in ("'", '"', "“", "”"):
            cleaned_payload = cleaned_payload[1:-1].strip()
        if cleaned_payload:
            return {"name": "type_text", "arguments": {"text": cleaned_payload, "submit": submit}}

    running = list((desktop_ctx or {}).get("runningApps") or [])
    # If the user says "Open Settings" while an in-app "Settings" button is visible in AX, prefer clicking it!
    direct_app = resolve_direct_app_launch(utterance, installed_apps, running_apps=running)
    if direct_app is not None:
        target_app = direct_app["arguments"]["app"]
        if fold_european(target_app) in ("system settings", "settings"):
            ax_elems = list((desktop_ctx or {}).get("axElements") or [])
            hit, _ = match_target_in_elements("Settings", ax_elems, threshold=0.88)
            if hit is not None:
                return {"name": "click_element", "arguments": {"target": hit["label"]}}
        return direct_app
    return None


def build_context_prompt(utterance: str, desktop_ctx: dict[str, Any] | None) -> str:
    """Prepend compact live desktop context (frontmost app, window title, top visible AX labels)."""
    if not desktop_ctx:
        return utterance
    front = desktop_ctx.get("frontmostApp") or {}
    app_name = str(front.get("name") or "").strip()
    win_title = str(desktop_ctx.get("windowTitle") or "").strip()[:60]
    ax_elems = desktop_ctx.get("axElements") or []

    seen: set[str] = set()
    visible: list[str] = []
    for el in ax_elems:
        lbl = str(el.get("label") or "").strip()
        if not lbl or len(lbl) > 36:
            continue
        k = fold_european(lbl)
        if k in seen:
            continue
        seen.add(k)
        visible.append(lbl)
        if len(visible) >= 18:
            break

    parts: list[str] = []
    if app_name:
        parts.append(f"app={app_name}")
    if win_title:
        parts.append(f"window={win_title}")
    cursor_app = (desktop_ctx.get("cursorApp") or {}).get("name")
    if cursor_app and fold_european(str(cursor_app)) != fold_european(app_name):
        parts.append(f"cursor_app={cursor_app}")
    if visible:
        parts.append("visible=" + ", ".join(visible))
    if not parts:
        return utterance
    return f"[Context: {' | '.join(parts)}]\n{utterance}"


def prepare_smart_turn_audio(pcm_16k: Any, max_seconds: float = 8.0) -> Any:
    """Right-align 16kHz float32 audio into an 8-second window (left zero-padded) for Smart-Turn v3.2."""
    import numpy as np  # type: ignore

    arr = np.asarray(pcm_16k, dtype=np.float32).reshape(-1)
    max_len = int(round(max_seconds * 16000))
    if len(arr) >= max_len:
        return arr[-max_len:]
    out = np.zeros(max_len, dtype=np.float32)
    out[max_len - len(arr):] = arr
    return out


def resample_to_16k(pcm: Any, src_sr: int) -> Any:
    """Fast pure-numpy linear resample to 16 kHz mono float32."""
    import numpy as np  # type: ignore

    arr = np.asarray(pcm, dtype=np.float32).reshape(-1)
    if src_sr == 16000 or len(arr) == 0:
        return arr
    target_len = max(1, int(round(len(arr) * 16000.0 / float(src_sr))))
    x_old = np.linspace(0.0, 1.0, num=len(arr), endpoint=False)
    x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
    return np.interp(x_new, x_old, arr).astype(np.float32)


def detect_lang_hint(text: str) -> str:
    f = fold_european(text)
    if re.search(r"\b(klik|druk|omcirkel|verwijder|naar|beneden|boven|instellingen|annuleer|schakel|wacht|zoekbalk|tabblad|venster)\b", f):
        return "nl"
    if re.search(r"\b(klicke|drucke|umkreise|losche|einstellungen|abbrechen|wechsle|unten|oben|zuruck)\b", f):
        return "de"
    if re.search(r"\b(clique|appuie|entoure|supprime|parametres|annule|descends|remonte|onglet)\b", f):
        return "fr"
    if re.search(r"\b(haz\s+clic|pulsa|rodea|elimina|configuracion|cancela|abajo|arriba|pestana)\b", f):
        return "es"
    if re.search(r"\b(clicca|premi|cerchia|impostazioni|annulla|scorri)\b", f):
        return "it"
    if re.search(r"\b(kliknij|nacisnij|zakresl|usun|ustawienia|anuluj|przewin)\b", f):
        return "pl"
    return "en"


# MARK: - Imperative Shell: Persistent Native SkydiveLive.app Bidirectional RPC Bridge

class NativeBridge:
    """Persistent bidirectional JSON-lines bridge to SkydiveLive.app (LaunchServices Unix socket for clean TCC identity, stdio fallback)."""

    def __init__(self, binary_path: Path | None, enabled: bool = True, on_event: Callable[[dict[str, Any]], None] | None = None):
        self.binary = binary_path
        self.enabled = enabled and binary_path is not None and binary_path.exists()
        self.on_event = on_event
        self.proc: subprocess.Popen[str] | None = None
        self._srv_sock: socket.socket | None = None
        self._cli_sock: socket.socket | None = None
        self._sock_path: Path | None = None
        self._connected = False
        self._write_lock = threading.Lock()
        self._pending_lock = threading.Lock()
        self._pending: dict[str, tuple[threading.Event, dict[str, Any]]] = {}
        self._reader_thread: threading.Thread | None = None
        self._ready_event = threading.Event()
        self.ready_info: dict[str, Any] = {}
        self.launch_mode: str = "none"

    def _app_bundle_path(self) -> Path | None:
        if not self.binary:
            return None
        # Check .../SkydiveLive.app/Contents/MacOS/SkydiveLive
        parts = self.binary.resolve().parts
        if len(parts) >= 4 and parts[-3] == "Contents" and parts[-2] == "MacOS" and parts[-4].endswith(".app"):
            return Path(*parts[:-3])
        return None

    def _is_alive(self) -> bool:
        if self._cli_sock is not None and self._connected:
            return True
        return self.proc is not None and self.proc.poll() is None

    def _start_via_launch_services(self, app_bundle: Path) -> bool:
        sock_dir = Path(tempfile.gettempdir()) / "skydive-mac"
        sock_dir.mkdir(parents=True, exist_ok=True)
        sock_path = sock_dir / f"bridge-{os.getpid()}-{uuid.uuid4().hex[:6]}.sock"
        try:
            if sock_path.exists():
                sock_path.unlink()
        except Exception:
            pass
        srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            srv.bind(str(sock_path))
            srv.listen(1)
            srv.settimeout(4.0)
        except Exception:
            try:
                srv.close()
            except Exception:
                pass
            return False

        self._srv_sock = srv
        self._sock_path = sock_path

        try:
            res = subprocess.run(
                [
                    "/usr/bin/open", "-n", "-g", str(app_bundle),
                    "--args", "--socket", str(sock_path), "--parent-pid", str(os.getpid()),
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=4.0,
                check=False,
            )
            if res.returncode != 0:
                raise RuntimeError(f"open returned {res.returncode}")
            conn, _ = srv.accept()
            conn.settimeout(None)
            self._cli_sock = conn
            self._connected = True
            self.launch_mode = "launchservices_socket"
            try:
                srv.close()
            except Exception:
                pass
            self._srv_sock = None
            self._reader_thread = threading.Thread(target=self._read_socket_loop, daemon=True)
            self._reader_thread.start()
            self._ready_event.wait(timeout=3.0)
            return True
        except Exception:
            self._cleanup_sockets()
            return False

    def _cleanup_sockets(self) -> None:
        self._connected = False
        for s in (self._cli_sock, self._srv_sock):
            if s is not None:
                try:
                    s.close()
                except Exception:
                    pass
        self._cli_sock = None
        self._srv_sock = None
        if self._sock_path is not None:
            try:
                if self._sock_path.exists():
                    self._sock_path.unlink()
            except Exception:
                pass
            self._sock_path = None

    def start(self) -> None:
        if not self.enabled or not self.binary:
            return
        app_bundle = self._app_bundle_path()
        if app_bundle is not None and shutil.which("open"):
            if self._start_via_launch_services(app_bundle):
                return
        # Fallback: direct stdio pipe (works even in headless environments where LaunchServices is unavailable)
        self.proc = subprocess.Popen(
            [str(self.binary)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )
        self.launch_mode = "stdio_pipe"
        self._reader_thread = threading.Thread(target=self._read_loop, daemon=True)
        self._reader_thread.start()
        self._ready_event.wait(timeout=3.0)

    def _dispatch_line(self, line: str) -> None:
        line = line.strip()
        if not line:
            return
        try:
            msg = json.loads(line)
        except Exception:
            return
        if not isinstance(msg, dict):
            return
        req_id = msg.get("reqId")
        if req_id:
            with self._pending_lock:
                entry = self._pending.get(str(req_id))
            if entry is not None:
                ev, box = entry
                box["res"] = msg
                ev.set()
                return
        if msg.get("event") == "ready":
            self.ready_info = msg
            self._ready_event.set()
        if self.on_event is not None:
            try:
                self.on_event(msg)
            except Exception:
                pass

    def _read_socket_loop(self) -> None:
        sock = self._cli_sock
        if sock is None:
            return
        buf = b""
        try:
            while True:
                chunk = sock.recv(8192)
                if not chunk:
                    break
                buf += chunk
                while b"\n" in buf:
                    raw_line, buf = buf.split(b"\n", 1)
                    self._dispatch_line(raw_line.decode("utf-8", errors="replace"))
        except Exception:
            pass
        finally:
            self._connected = False

    def _read_loop(self) -> None:
        assert self.proc is not None and self.proc.stdout is not None
        for line in self.proc.stdout:
            self._dispatch_line(line)

    def send(self, payload: dict[str, Any]) -> None:
        if not self._is_alive():
            return
        line = json.dumps(payload, ensure_ascii=False) + "\n"
        with self._write_lock:
            try:
                if self._cli_sock is not None and self._connected:
                    self._cli_sock.sendall(line.encode("utf-8"))
                elif self.proc and self.proc.stdin:
                    self.proc.stdin.write(line)
                    self.proc.stdin.flush()
            except Exception:
                self._connected = False

    def call(self, payload: dict[str, Any], timeout: float = 4.0) -> dict[str, Any]:
        if not self._is_alive():
            return {"ok": False, "error": "bridge_not_running"}
        req_id = uuid.uuid4().hex[:12]
        ev = threading.Event()
        box: dict[str, Any] = {}
        with self._pending_lock:
            self._pending[req_id] = (ev, box)
        try:
            body = dict(payload)
            body["reqId"] = req_id
            self.send(body)
            if ev.wait(timeout=timeout):
                return box.get("res", {"ok": False, "error": "empty_response"})
            return {"ok": False, "error": "rpc_timeout"}
        finally:
            with self._pending_lock:
                self._pending.pop(req_id, None)

    def status(self, state: str, text: str, subtext: str = "", badge: str | None = None, display_id: int | None = None) -> None:
        msg: dict[str, Any] = {"type": "status", "state": state, "text": text, "subtext": subtext}
        if badge is not None:
            msg["badge"] = badge
        if display_id is not None:
            msg["displayId"] = display_id
        self.send(msg)

    def confirm(self, confirm_id: str, risk: str, summary: str, subtext: str = "", badge: str = "SHIELD", display_id: int | None = None) -> None:
        msg: dict[str, Any] = {
            "type": "confirm",
            "confirmId": confirm_id,
            "risk": risk,
            "summary": summary,
            "subtext": subtext,
            "badge": badge,
        }
        if display_id is not None:
            msg["displayId"] = display_id
        self.send(msg)

    def audio(self, level: float, bars: list[float] | None = None) -> None:
        msg: dict[str, Any] = {"type": "audio", "level": round(level, 3)}
        if bars is not None:
            msg["bars"] = [round(b, 3) for b in bars]
        self.send(msg)

    def annotate(
        self,
        style: str,
        box: dict[str, float],
        display_id: int | None = None,
        label: str = "",
        duration_ms: int = 3500,
        state: str = "acting",
        text: str = "",
        subtext: str = "",
        badge: str | None = None,
    ) -> None:
        ann: dict[str, Any] = {
            "style": style,
            "x1": box["x1"],
            "y1": box["y1"],
            "x2": box["x2"],
            "y2": box["y2"],
            "label": label,
            "durationMs": duration_ms,
        }
        if display_id is not None:
            ann["displayId"] = display_id
        payload: dict[str, Any] = {
            "type": "annotate",
            "state": state,
            "text": text,
            "subtext": subtext,
            "annotation": ann,
        }
        if badge is not None:
            payload["badge"] = badge
        self.send(payload)

    def set_xray(self, tags: list[dict[str, Any]], display_id: int | None = None) -> None:
        msg: dict[str, Any] = {"type": "set_xray", "xrayTags": tags}
        if display_id is not None:
            msg["displayId"] = display_id
        self.send(msg)

    def clear_xray(self) -> None:
        self.send({"type": "clear_xray"})

    def sound(self, name: str) -> None:
        self.send({"type": "sound", "soundName": name})

    def set_meta(
        self,
        voice_mode: str | None = None,
        mic_name: str | None = None,
        mics: list[dict[str, Any]] | None = None,
        xray_active: bool | None = None,
        recent_actions: list[dict[str, str]] | None = None,
    ) -> None:
        msg: dict[str, Any] = {"type": "set_meta"}
        if voice_mode is not None:
            msg["voiceMode"] = voice_mode
        if mic_name is not None:
            msg["micName"] = mic_name
        if mics is not None:
            msg["mics"] = mics
        if xray_active is not None:
            msg["xrayActive"] = xray_active
        if recent_actions is not None:
            msg["recentActions"] = recent_actions
        self.send(msg)

    def clear(self) -> None:
        self.send({"type": "clear"})

    def get_context(self, display_id: int | None = None) -> dict[str, Any]:
        req: dict[str, Any] = {"type": "get_context"}
        if display_id is not None:
            req["displayId"] = display_id
        return self.call(req, timeout=2.5)

    def capture_ocr(self, display_id: int | None = None, save_path: Path | None = None, include_ocr: bool = True, max_side: int = 1024) -> dict[str, Any]:
        req: dict[str, Any] = {"type": "capture_ocr", "includeOcr": include_ocr, "maxSide": max_side}
        if display_id is not None:
            req["displayId"] = display_id
        if save_path is not None:
            req["savePath"] = str(save_path)
        return self.call(req, timeout=12.0)

    def export_capture(self, capture_id: str, save_path: Path, max_side: int = 1024) -> dict[str, Any]:
        return self.call(
            {"type": "export_capture", "captureId": capture_id, "savePath": str(save_path), "maxSide": max_side},
            timeout=4.0,
        )

    def act(self, action_req: dict[str, Any]) -> dict[str, Any]:
        return self.call({"type": "act", "action": action_req}, timeout=4.0)

    def check_perms(self) -> dict[str, Any]:
        if self._is_alive():
            return self.call({"type": "check_perms"}, timeout=2.0)
        if not self.binary or not self.binary.exists():
            return {"accessibility": False, "screenRecording": False, "microphone": False, "screens": 1}
        try:
            out = subprocess.check_output([str(self.binary), "--check-perms"], timeout=2, text=True)
            return json.loads(out)
        except Exception:
            return {"accessibility": False, "screenRecording": False, "microphone": False, "screens": 1}

    def request_perms(self) -> dict[str, Any]:
        if self._is_alive():
            return self.call({"type": "request_perms"}, timeout=4.0)
        return {"accessibility": False, "screenRecording": False, "microphone": False, "screens": 1}

    def stop(self) -> None:
        if self._is_alive():
            self.send({"type": "quit"})
        if self.proc and self.proc.poll() is None:
            try:
                self.proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self._cleanup_sockets()


# MARK: - Voice-Back, STT, Smart-Turn v3.2, and Persistent Audio Engine

class VoiceBack:
    def __init__(self, enabled: bool = False):
        self.enabled = enabled
        self._proc: subprocess.Popen[Any] | None = None
        self._last_finished_at: float = 0.0

    def is_speaking(self) -> bool:
        if self._proc is None:
            return False
        if self._proc.poll() is None:
            return True
        self._proc = None
        self._last_finished_at = time.monotonic()
        return False

    def in_cooldown(self, cooldown_s: float = 0.45) -> bool:
        return self.is_speaking() or (time.monotonic() - self._last_finished_at < cooldown_s)

    def stop(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            self._proc = None
            self._last_finished_at = time.monotonic()

    def say(self, text: str, lang: str = "en") -> None:
        if not self.enabled or not text.strip():
            return
        self.stop()
        if shutil.which("say"):
            voice_map = {
                "nl": "Xander", "de": "Anna", "fr": "Thomas",
                "es": "Monica", "it": "Alice", "pl": "Zosia", "en": "Samantha",
            }
            cmd = ["say", "-r", "215"]
            if lang in voice_map:
                cmd += ["-v", voice_map[lang]]
            cmd.append(text)
            try:
                self._proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:
                pass


class ParakeetReduxSTT:
    """Zero-disk in-memory 25-language European STT (~45 ms on Apple Silicon CPU)."""

    def __init__(self, model_dir: Path):
        import onnx_asr  # type: ignore

        t0 = time.perf_counter()
        self.model = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3", path=str(model_dir))
        self._lock = threading.Lock()
        self.load_ms = round((time.perf_counter() - t0) * 1000, 1)

    def transcribe_pcm(self, pcm_16k: Any) -> tuple[str, float]:
        import numpy as np  # type: ignore

        arr = np.asarray(pcm_16k, dtype=np.float32).reshape(-1)
        if len(arr) < 1600:
            return "", 0.0
        t0 = time.perf_counter()
        with self._lock:
            txt = str(self.model.recognize(arr, sample_rate=16000)).strip()
        dt = round((time.perf_counter() - t0) * 1000, 1)
        return txt, dt

    def try_partial_pcm(self, pcm_16k: Any) -> tuple[str, float] | None:
        """Non-blocking partial transcript for live HUD streaming; skips if final STT owns the lock."""
        import numpy as np  # type: ignore

        if not self._lock.acquire(blocking=False):
            return None
        try:
            arr = np.asarray(pcm_16k, dtype=np.float32).reshape(-1)
            if len(arr) < 4800:
                return None
            # Cap partial window to last 4.5s for snappy <55ms updates
            if len(arr) > 72000:
                arr = arr[-72000:]
            t0 = time.perf_counter()
            txt = str(self.model.recognize(arr, sample_rate=16000)).strip()
            dt = round((time.perf_counter() - t0) * 1000, 1)
            return txt, dt
        finally:
            self._lock.release()


class SmartTurnDetector:
    """Semantic end-of-turn detector (`pipecat-ai/smart-turn-v3.2`, 8.7 MB CPU ONNX, ~11 ms)."""

    def __init__(self, onnx_path: Path):
        import onnxruntime as ort  # type: ignore
        from transformers import WhisperFeatureExtractor  # type: ignore

        t0 = time.perf_counter()
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        self.sess = ort.InferenceSession(str(onnx_path), sess_options=opts, providers=["CPUExecutionProvider"])
        self.fe = WhisperFeatureExtractor(chunk_length=8)
        self.input_name = self.sess.get_inputs()[0].name
        self.load_ms = round((time.perf_counter() - t0) * 1000, 1)

    def predict_end_of_turn(self, pcm_16k: Any) -> tuple[float, float]:
        import numpy as np  # type: ignore

        buf = prepare_smart_turn_audio(pcm_16k, max_seconds=8.0)
        t0 = time.perf_counter()
        feats = self.fe(
            buf,
            sampling_rate=16000,
            return_tensors="np",
            padding="max_length",
            max_length=8 * 16000,
            truncation=True,
            do_normalize=True,
        )["input_features"].astype(np.float32)
        out = self.sess.run(None, {self.input_name: feats})[0]
        prob = float(out.reshape(-1)[0])
        dt = round((time.perf_counter() - t0) * 1000, 1)
        return prob, dt


def list_mic_devices() -> list[dict[str, Any]]:
    import sounddevice as sd  # type: ignore

    devs = sd.query_devices()
    default_in = sd.default.device[0] if isinstance(sd.default.device, (list, tuple)) else sd.default.device
    out: list[dict[str, Any]] = []
    for i, d in enumerate(devs):
        if d.get("max_input_channels", 0) > 0:
            out.append({
                "id": i,
                "name": str(d["name"]),
                "default": (i == default_in),
                "samplerate": int(d.get("default_samplerate", 16000)),
            })
    return out


def select_mic_device(mic_arg: str | None) -> tuple[int | None, str, list[dict[str, Any]]]:
    inputs = list_mic_devices()
    if not inputs:
        return None, "(no input devices)", []

    chosen = None
    if mic_arg is not None:
        if mic_arg.isdigit():
            idx = int(mic_arg)
            chosen = next((d for d in inputs if d["id"] == idx), None)
        if chosen is None:
            needle = mic_arg.lower()
            chosen = next((d for d in inputs if needle in d["name"].lower()), None)
    if chosen is None:
        # Prefer default input, or desk JBL/Mac mic over virtual BlackHole
        chosen = next((d for d in inputs if d["default"] and "blackhole" not in d["name"].lower()), None)
    if chosen is None:
        chosen = next((d for d in inputs if "blackhole" not in d["name"].lower()), inputs[0])
    return int(chosen["id"]), str(chosen["name"]), inputs


class PersistentAudioEngine:
    """Single always-warm CoreAudio stream with 360ms pre-roll, 16-band FFT HUD spectrum, live streaming partials, PTT, and Smart-Turn v3.2."""

    def __init__(
        self,
        bridge: NativeBridge,
        voice: VoiceBack,
        smart_turn: SmartTurnDetector | None,
        on_utterance: Callable[[Any, int | None, str], None],
        stt: ParakeetReduxSTT | None = None,
        mic_device: int | None = None,
        mic_name: str = "default",
        mode: str = "ptt",
    ):
        self.bridge = bridge
        self.voice = voice
        self.smart_turn = smart_turn
        self.on_utterance = on_utterance
        self.stt = stt
        self.mic_device = mic_device
        self.mic_name = mic_name
        self.mode = mode  # "ptt" | "handsfree"
        self.paused = False
        self.confirm_listening = False

        self._lock = threading.Lock()
        self._stop_ev = threading.Event()
        self._audio_q: queue.Queue[Any] = queue.Queue(maxsize=64)
        self._stream: Any = None
        self._stream_sr: int = 16000
        self._worker: threading.Thread | None = None

        # Recording state
        self._pre_roll: deque[Any] = deque(maxlen=9)  # 9 * 40ms = 360ms pre-roll
        self._ptt_active = False
        self._ptt_display_id: int | None = None
        self._ptt_frames: list[Any] = []

        # Hands-free Smart-Turn VAD state
        self._hf_active = False
        self._hf_frames: list[Any] = []
        self._hf_speech_chunks = 0
        self._hf_silent_chunks = 0
        self._hf_last_turn_check = 0.0
        self._noise_floor = 0.004
        self._bars: list[float] = [0.08] * 16
        self._last_hud_audio = 0.0
        self._last_partial_at = 0.0
        self._partial_inflight = False
        self._zero_chunks = 0

    def start(self) -> None:
        self._open_stream(self.mic_device)
        self._worker = threading.Thread(target=self._loop, daemon=True)
        self._worker.start()

    def _open_stream(self, device_id: int | None) -> None:
        import sounddevice as sd  # type: ignore

        if self._stream is not None:
            try:
                self._stream.stop()
                self._stream.close()
            except Exception:
                pass
            self._stream = None

        def cb(indata, _frames, _time_info, _status):
            try:
                self._audio_q.put_nowait(indata[:, 0].copy())
            except queue.Full:
                pass

        # Try 16kHz first; cleanly fall back to device native rate + numpy resample
        rates = [16000]
        try:
            info = sd.query_devices(device_id, "input") if device_id is not None else sd.query_devices(kind="input")
            native_sr = int(info.get("default_samplerate", 48000))
            if native_sr not in rates:
                rates.append(native_sr)
        except Exception:
            rates.append(48000)

        last_err: Exception | None = None
        for sr in rates:
            try:
                block = int(sr * 0.04)  # 40ms frames
                st = sd.InputStream(device=device_id, samplerate=sr, channels=1, dtype="float32", blocksize=block, callback=cb)
                st.start()
                self._stream = st
                self._stream_sr = sr
                return
            except Exception as exc:
                last_err = exc
        raise RuntimeError(f"Failed to open microphone stream (device={device_id}): {last_err}")

    def switch_mic(self, device_id: int, name: str) -> None:
        with self._lock:
            self.mic_device = device_id
            self.mic_name = name
            self._pre_roll.clear()
            self._ptt_frames.clear()
            self._hf_frames.clear()
            self._hf_active = False
            self._zero_chunks = 0
            self._open_stream(device_id)

    def set_mode(self, mode: str) -> None:
        with self._lock:
            self.mode = mode
            self._ptt_active = False
            self._ptt_frames.clear()
            self._hf_active = False
            self._hf_frames.clear()
            self._hf_speech_chunks = 0
            self._hf_silent_chunks = 0

    def ptt_down(self, display_id: int | None = None) -> None:
        with self._lock:
            self._ptt_active = True
            self._ptt_display_id = display_id
            self._ptt_frames = list(self._pre_roll)
            self._hf_active = False
            self._hf_frames.clear()
        self.voice.stop()
        self.bridge.sound("Tink")
        self.bridge.status("listening", "Listening… (Release Right ⌥)", f"Mic: {self.mic_name}", display_id=display_id)

    def ptt_cancel(self) -> None:
        with self._lock:
            self._ptt_active = False
            self._ptt_frames.clear()

    def ptt_up(self, held_ms: int, display_id: int | None = None) -> None:
        import numpy as np  # type: ignore

        with self._lock:
            if not self._ptt_active:
                return
            self._ptt_active = False
            frames = self._ptt_frames
            self._ptt_frames = []
            target_did = self._ptt_display_id or display_id

        if held_ms < 140 or not frames:
            self.bridge.status("idle", "Dovo Live Desktop · Ready", f"Hold Right ⌥ to talk · {self.mic_name}", display_id=target_did)
            return

        pcm = np.concatenate(frames, axis=0)
        self.on_utterance(pcm, target_did, "ptt")

    def _emit_waveform(self, blk: Any) -> None:
        now = time.monotonic()
        level, bars = compute_fft_spectrum_16(blk, prev_bars=self._bars, noise_floor=self._noise_floor)
        self._bars = bars
        if now - self._last_hud_audio >= 0.042:
            self._last_hud_audio = now
            self.bridge.audio(level, bars)

    def _maybe_stream_partial(self, frames: list[Any], display_id: int | None, source: str) -> None:
        if self.stt is None or self._partial_inflight or self.confirm_listening:
            return
        now = time.monotonic()
        # Require >= 560ms audio (14 chunks) and pace partial updates at ~380ms
        if len(frames) < 14 or (now - self._last_partial_at) < 0.38:
            return
        self._last_partial_at = now
        self._partial_inflight = True
        snapshot = list(frames)

        def run_partial() -> None:
            import numpy as np  # type: ignore

            try:
                pcm = np.concatenate(snapshot, axis=0)
                res = self.stt.try_partial_pcm(pcm) if self.stt else None
                if res is None:
                    return
                txt, dt = res
                if not txt or is_phantom_transcript(txt):
                    return
                # Only update HUD if still actively capturing
                with self._lock:
                    still_live = self._ptt_active if source == "ptt" else self._hf_active
                if still_live:
                    hint = "Release Right ⌥ to run" if source == "ptt" else "Hands-Free · Smart-Turn"
                    self.bridge.status("listening", f"“{txt}…”", f"{hint} · live STT {dt:.0f}ms", badge="LIVE", display_id=display_id)
            finally:
                self._partial_inflight = False

        threading.Thread(target=run_partial, daemon=True).start()

    def _loop(self) -> None:
        import numpy as np  # type: ignore

        while not self._stop_ev.is_set():
            try:
                raw_blk = self._audio_q.get(timeout=0.1)
            except queue.Empty:
                continue

            blk = resample_to_16k(raw_blk, self._stream_sr)
            rms = float(np.sqrt(np.mean(blk ** 2))) if len(blk) else 0.0

            if rms < 1e-6:
                self._zero_chunks += 1
                if self._zero_chunks == 75:  # ~3s of pure zeros
                    self.bridge.status("escalate", f"Mic '{self.mic_name}' silent (0.000)", "Check Microphone permission or switch mic in Menu Bar")
            else:
                self._zero_chunks = 0

            with self._lock:
                self._pre_roll.append(blk)

                # Priority 1: Push-to-Talk active (works even when mode == "handsfree" or during Safety Shield confirm!)
                if self._ptt_active:
                    self._ptt_frames.append(blk)
                    self._emit_waveform(blk)
                    self._maybe_stream_partial(self._ptt_frames, self._ptt_display_id, "ptt")
                    if len(self._ptt_frames) > 350:  # 14s safety cap
                        frames = self._ptt_frames
                        self._ptt_frames = []
                        self._ptt_active = False
                        did = self._ptt_display_id
                        pcm = np.concatenate(frames, axis=0)
                        threading.Thread(target=self.on_utterance, args=(pcm, did, "ptt"), daemon=True).start()
                    continue

                allow_hf = (self.mode == "handsfree" or self.confirm_listening) and (not self.paused or self.confirm_listening)
                if not allow_hf or self.voice.in_cooldown():
                    if not self._hf_active:
                        self._noise_floor = 0.94 * self._noise_floor + 0.06 * min(rms, 0.025)
                    continue

                # Priority 2: Hands-Free with adaptive noise floor + Smart-Turn v3.2 semantic end-of-turn
                threshold = max(0.010, min(0.036, self._noise_floor * 3.2 + 0.006))

                if rms > threshold:
                    if not self._hf_active:
                        self._hf_active = True
                        self._hf_frames = list(self._pre_roll)
                        self._hf_speech_chunks = 1
                        self._hf_silent_chunks = 0
                        self._hf_last_turn_check = 0.0
                        if not self.confirm_listening:
                            self.bridge.status("listening", "Hearing you…", f"Hands-Free · Smart-Turn · {self.mic_name}", badge="LIVE")
                    else:
                        self._hf_frames.append(blk)
                        self._hf_speech_chunks += 1
                        self._hf_silent_chunks = 0
                    self._emit_waveform(blk)
                    self._maybe_stream_partial(self._hf_frames, None, "handsfree")
                elif self._hf_active:
                    self._hf_frames.append(blk)
                    self._hf_silent_chunks += 1
                    self._emit_waveform(blk)

                    # Reject tiny transient desk clicks (< 200ms speech, or <160ms during short yes/no confirm)
                    min_speech = 4 if self.confirm_listening else 6
                    if self._hf_speech_chunks < min_speech and self._hf_silent_chunks >= 6:
                        self._hf_active = False
                        self._hf_frames.clear()
                        self._hf_speech_chunks = 0
                        self._hf_silent_chunks = 0
                        if not self.confirm_listening:
                            self.bridge.status("idle", "Dovo Live Desktop · Ready", f"Hands-Free (Smart-Turn) · {self.mic_name}")
                        continue

                    # After >= 320ms silence pause (8 chunks), ask Smart-Turn v3.2 if user finished speaking
                    should_finalize = False
                    if self._hf_speech_chunks >= min_speech and self._hf_silent_chunks >= (6 if self.confirm_listening else 8):
                        now = time.monotonic()
                        if self._hf_silent_chunks >= (16 if self.confirm_listening else 36):
                            should_finalize = True
                        elif self.smart_turn is not None and (now - self._hf_last_turn_check) >= 0.24:
                            self._hf_last_turn_check = now
                            pcm_check = np.concatenate(self._hf_frames, axis=0)
                            prob, _st_ms = self.smart_turn.predict_end_of_turn(pcm_check)
                            if prob >= 0.50:
                                should_finalize = True
                        elif self.smart_turn is None and self._hf_silent_chunks >= 12:
                            should_finalize = True

                    if len(self._hf_frames) >= 280:  # 11.2s cap
                        should_finalize = True

                    if should_finalize:
                        pcm = np.concatenate(self._hf_frames, axis=0)
                        self._hf_active = False
                        self._hf_frames = []
                        self._hf_speech_chunks = 0
                        self._hf_silent_chunks = 0
                        threading.Thread(target=self.on_utterance, args=(pcm, None, "handsfree"), daemon=True).start()
                else:
                    # Smooth ambient noise floor estimate during silence
                    self._noise_floor = 0.94 * self._noise_floor + 0.06 * min(rms, 0.025)

    def stop(self) -> None:
        self._stop_ev.set()
        if self._stream is not None:
            try:
                self._stream.stop()
                self._stream.close()
            except Exception:
                pass


# MARK: - Local Reflex Brain (Metal GGUF llama-server or MLX LoRA) & Grounding Cascade

class KeepAliveJsonClient:
    """Thread-safe persistent HTTP keep-alive JSON client for zero-handshake local llama-server calls."""

    def __init__(self, base_url: str, timeout: float = 25.0):
        parsed = urlparse(base_url)
        self.scheme = parsed.scheme or "http"
        self.host = parsed.hostname or "127.0.0.1"
        self.port = parsed.port or (443 if self.scheme == "https" else 80)
        self.prefix = parsed.path.rstrip("/")
        self.timeout = timeout
        self._lock = threading.Lock()
        self._conn: http.client.HTTPConnection | None = None

    def _connect(self) -> http.client.HTTPConnection:
        if self.scheme == "https":
            return http.client.HTTPSConnection(self.host, self.port, timeout=self.timeout)
        return http.client.HTTPConnection(self.host, self.port, timeout=self.timeout)

    def post_json(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        body = json.dumps(payload).encode("utf-8")
        full_path = f"{self.prefix}{path}"
        headers = {"Content-Type": "application/json", "Connection": "keep-alive"}
        with self._lock:
            for attempt in range(2):
                try:
                    if self._conn is None:
                        self._conn = self._connect()
                    self._conn.request("POST", full_path, body=body, headers=headers)
                    resp = self._conn.getresponse()
                    raw = resp.read()
                    if resp.status >= 400:
                        raise RuntimeError(f"HTTP {resp.status}: {raw.decode('utf-8', errors='replace')[:200]}")
                    return json.loads(raw.decode("utf-8"))
                except Exception:
                    if self._conn is not None:
                        try:
                            self._conn.close()
                        except Exception:
                            pass
                        self._conn = None
                    if attempt == 1:
                        raise
        raise RuntimeError("unreachable")


class ReflexBrain:
    """Supports either OpenAI-compatible `llama-server` (GGUF, persistent keep-alive) or warm-KV in-process MLX LoRA."""

    def __init__(self, mode: str, endpoint: str | None = None, model_path: str | None = None, adapter_path: str | None = None):
        self.mode = mode
        self.endpoint = endpoint
        self.model_path = model_path
        self.adapter_path = adapter_path
        self.oa_tools = [{"type": "function", "function": t} for t in SKYDIVE_TOOLS]
        self._http = KeepAliveJsonClient(endpoint, timeout=30.0) if endpoint else None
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
        c0 = copy.deepcopy(self._mlx_base_cache)
        w_toks = self._mlx_tok.encode("Click Export" + self._mlx_suffix, add_special_tokens=False)
        generate(self._mlx_model, self._mlx_tok, prompt=w_toks, max_tokens=48, sampler=self._mlx_sampler, prompt_cache=c0, verbose=False)

    def route(self, utterance: str, desktop_ctx: dict[str, Any] | None = None) -> tuple[list[dict[str, Any]], float, str]:
        prompt_text = build_context_prompt(utterance, desktop_ctx)
        t0 = time.perf_counter()
        if self.mode == "mlx":
            from mlx_lm import generate  # type: ignore

            turn_cache = copy.deepcopy(self._mlx_base_cache)
            q_toks = self._mlx_tok.encode(prompt_text + self._mlx_suffix, add_special_tokens=False)
            raw = generate(self._mlx_model, self._mlx_tok, prompt=q_toks, max_tokens=112, sampler=self._mlx_sampler, prompt_cache=turn_cache, verbose=False)
            dt = round((time.perf_counter() - t0) * 1000, 1)
            return parse_tool_calls(raw), dt, raw.strip()

        assert self._http is not None
        body = {
            "model": "local",
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": prompt_text},
            ],
            "tools": self.oa_tools,
            "temperature": 0.0,
            "max_tokens": 112,
            "cache_prompt": True,
            "chat_template_kwargs": {"enable_thinking": False},
        }
        data = self._http.post_json("/v1/chat/completions", body)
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
    """Display-aware 3-stage grounding cascade across all 4 macOS displays with cursor proximity & lazy JPEG export."""

    def __init__(self, bridge: NativeBridge, vision_endpoint: str | None = None):
        self.bridge = bridge
        self.vision_endpoint = vision_endpoint
        self._vision_http = KeepAliveJsonClient(vision_endpoint, timeout=20.0) if vision_endpoint else None

    def _cursor_norm(self, ctx: dict[str, Any]) -> tuple[float, float] | None:
        cur = ctx.get("cursor") or {}
        if "normX" in cur and "normY" in cur:
            return (float(cur["normX"]), float(cur["normY"]))
        return None

    def _ground_on_display(
        self,
        target: str,
        ctx: dict[str, Any],
        target_did: int | None,
        allow_vlm: bool = True,
    ) -> dict[str, Any] | None:
        cursor_norm = self._cursor_norm(ctx)

        # Stage 1: Already-fetched Native macOS AX Tree (< 1 ms!)
        t0 = time.perf_counter()
        ax_nodes = list(ctx.get("axElements") or [])
        best, score = match_target_in_elements(target, ax_nodes, threshold=0.72, cursor_norm=cursor_norm)
        if best is not None:
            dt = round((time.perf_counter() - t0) * 1000, 1)
            box = best["box"]
            return {
                "stage": "ax_native",
                "elapsed_ms": dt,
                "score": score,
                "label": best["label"],
                "displayId": best.get("displayId", target_did),
                "box": box,
                "cx": (box["x1"] + box["x2"]) / 2,
                "cy": (box["y1"] + box["y2"]) / 2,
            }

        # Stage 2: Native ScreenCaptureKit (in-memory CGImage cached, NO JPEG disk write!) + Apple Vision ANE OCR (~100 ms)
        t1 = time.perf_counter()
        cap_res = self.bridge.capture_ocr(
            display_id=target_did,
            save_path=None,
            include_ocr=True,
            max_side=1024,
        )
        if not cap_res.get("ok"):
            return None

        actual_did = cap_res.get("displayId", target_did)
        v_elems = list(cap_res.get("elements") or [])
        if v_elems:
            best_v, v_score = match_target_in_elements(target, v_elems, threshold=0.72, cursor_norm=cursor_norm)
            if best_v is not None:
                dt = round((time.perf_counter() - t1) * 1000, 1)
                box = best_v["box"]
                return {
                    "stage": "vision_ane_ocr",
                    "elapsed_ms": dt,
                    "score": v_score,
                    "label": best_v["label"],
                    "displayId": actual_did,
                    "box": box,
                    "cx": (box["x1"] + box["x2"]) / 2,
                    "cy": (box["y1"] + box["y2"]) / 2,
                }

        # Stage 3: Lazy JPEG export from in-memory captureId -> Unified 1024px Metal VLM (~220 ms)
        if allow_vlm and self._vision_http is not None:
            capture_id = str(cap_res.get("captureId") or "")
            shot = Path(tempfile.gettempdir()) / "skydive-mac-active-display.jpg"
            exp = self.bridge.export_capture(capture_id, shot, max_side=1024) if capture_id else {"ok": False}
            saved_path = Path(exp.get("savedPath") or "")
            if exp.get("ok") and saved_path.is_file():
                t2 = time.perf_counter()
                data_url = "data:image/jpeg;base64," + base64.b64encode(saved_path.read_bytes()).decode("ascii")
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
                try:
                    vdata = self._vision_http.post_json("/v1/chat/completions", body)
                    txt = str(vdata["choices"][0]["message"].get("content", ""))
                    parsed = parse_vlm_coordinate(txt)
                    if parsed is not None:
                        cx, cy = parsed
                        dt = round((time.perf_counter() - t2) * 1000, 1)
                        return {
                            "stage": "vlm_metal_1024",
                            "elapsed_ms": dt,
                            "score": 0.90,
                            "label": target,
                            "displayId": actual_did,
                            "box": {"x1": max(0.0, cx - 18.0), "y1": max(0.0, cy - 18.0), "x2": min(1000.0, cx + 18.0), "y2": min(1000.0, cy + 18.0)},
                            "cx": cx,
                            "cy": cy,
                        }
                except Exception:
                    pass
        return None

    def ground(self, target: str, desktop_ctx: dict[str, Any] | None = None, display_id: int | None = None) -> dict[str, Any] | None:
        ctx = desktop_ctx if desktop_ctx is not None else self.bridge.get_context(display_id=display_id)
        active_display = ctx.get("display") or {}
        target_did = display_id or active_display.get("id")
        cursor_did = (ctx.get("cursor") or {}).get("displayId")

        # Try primary target display first (with AX + Vision OCR; if cursor is on another display, hold VLM until checking cursor display's fast AX/OCR!)
        cross_display = (cursor_did is not None and target_did is not None and cursor_did != target_did)
        hit = self._ground_on_display(target, ctx, target_did, allow_vlm=not cross_display)
        if hit is not None:
            return hit

        if cross_display:
            cur_ctx = self.bridge.get_context(display_id=cursor_did)
            hit2 = self._ground_on_display(target, cur_ctx, cursor_did, allow_vlm=True)
            if hit2 is not None:
                return hit2
            # Finally allow VLM on original display if cursor display also missed
            return self._ground_on_display(target, ctx, target_did, allow_vlm=True)
        return None


# MARK: - Live Desktop Turn Controller

class LiveDesktopController:
    def __init__(
        self,
        bridge: NativeBridge,
        brain: ReflexBrain,
        grounder: GroundingCascade,
        voice: VoiceBack,
        stt: ParakeetReduxSTT | None,
        installed_apps: dict[str, str],
        dry_run: bool = False,
        text_only_confirm: bool = False,
    ):
        self.bridge = bridge
        self.brain = brain
        self.grounder = grounder
        self.voice = voice
        self.stt = stt
        self.installed_apps = installed_apps
        self.dry_run = dry_run
        self.text_only_confirm = text_only_confirm

        self._turn_lock = threading.Lock()
        self._confirm_lock = threading.Lock()
        self._confirm_events: dict[str, tuple[threading.Event, dict[str, bool]]] = {}
        self._active_confirm_id: str | None = None
        self._executor = ThreadPoolExecutor(max_workers=3)
        self.audio_engine: PersistentAudioEngine | None = None
        self.mics: list[dict[str, Any]] = []
        self.xray_tags: list[dict[str, Any]] = []
        self.xray_display_id: int | None = None
        self.recent_commands: deque[dict[str, str]] = deque(maxlen=8)
        self.last_command: str | None = None
        self.quit_event = threading.Event()

    def handle_native_event(self, msg: dict[str, Any]) -> None:
        ev = msg.get("event")
        if ev == "ptt_down":
            if self.audio_engine:
                self.audio_engine.ptt_down(display_id=msg.get("displayId"))
        elif ev == "ptt_cancel":
            if self.audio_engine:
                self.audio_engine.ptt_cancel()
        elif ev == "ptt_up":
            if self.audio_engine:
                self.audio_engine.ptt_up(held_ms=int(msg.get("heldMs", 0)), display_id=msg.get("displayId"))
        elif ev == "toggle_voice_mode":
            if self.audio_engine:
                next_mode = "handsfree" if self.audio_engine.mode == "ptt" else "ptt"
                self._apply_voice_mode(next_mode)
        elif ev == "set_voice_mode":
            mode = str(msg.get("mode", "ptt"))
            self._apply_voice_mode(mode)
        elif ev == "toggle_xray":
            did = msg.get("displayId")
            threading.Thread(target=self.toggle_xray, args=(did,), daemon=True).start()
        elif ev == "select_mic":
            mic_id = int(msg.get("micId", -1))
            hit = next((m for m in self.mics if m["id"] == mic_id), None)
            if hit and self.audio_engine:
                try:
                    self.audio_engine.switch_mic(mic_id, hit["name"])
                    self._sync_meta()
                    self.bridge.status("idle", f"Mic switched -> {hit['name']}", self._idle_subtext())
                    print(f"[Mic] Switched to [{mic_id}] {hit['name']}")
                except Exception as exc:
                    self.bridge.status("escalate", "Mic switch failed", str(exc)[:60])
        elif ev == "text_command":
            txt = str(msg.get("text", "")).strip()
            did = msg.get("displayId")
            if txt:
                threading.Thread(target=self.handle_turn, args=(txt, 0.0, did), daemon=True).start()
        elif ev == "confirm_decision":
            cid = str(msg.get("confirmId", ""))
            approved = bool(msg.get("approved", False))
            self._resolve_confirm(cid, approved)
        elif ev == "perms_changed":
            ax = bool(msg.get("accessibility", False))
            sr = bool(msg.get("screenRecording", False))
            mic = bool(msg.get("microphone", False))
            tap = bool(msg.get("eventTap", False))
            print(f"\n[macOS] Permissions updated -> Accessibility={ax}  ScreenRecording={sr}  Microphone={mic}  EventTap={tap}")
            if ax and sr:
                self.bridge.sound("Pop")
                self.bridge.status("idle", "Permissions granted · Ready", self._idle_subtext(), badge="READY")
        elif ev == "quit_requested":
            self.quit_event.set()

    def _resolve_confirm(self, cid: str, approved: bool) -> bool:
        with self._confirm_lock:
            pair = self._confirm_events.get(cid)
            if pair is None:
                return False
            ev_obj, box = pair
            box["approved"] = approved
            ev_obj.set()
            return True

    def _idle_subtext(self) -> str:
        if not self.audio_engine:
            return "⌥Space to type · ⌥X target numbers"
        if self.audio_engine.mode == "handsfree":
            return f"Hands-Free (Smart-Turn) · {self.audio_engine.mic_name} · ⌥X targets"
        return f"Hold Right ⌥ to speak · ⌥Space type · ⌥X targets · {self.audio_engine.mic_name}"

    def _sync_meta(self) -> None:
        mic_opts = None
        voice_mode = None
        mic_name = None
        if self.audio_engine:
            voice_mode = self.audio_engine.mode
            mic_name = self.audio_engine.mic_name
            mic_opts = [
                {"id": m["id"], "name": m["name"], "active": (m["id"] == self.audio_engine.mic_device)}
                for m in self.mics
            ]
        self.bridge.set_meta(
            voice_mode=voice_mode,
            mic_name=mic_name,
            mics=mic_opts,
            xray_active=bool(self.xray_tags),
            recent_actions=list(self.recent_commands),
        )

    def _record_recent(self, utterance: str, total_ms: float) -> None:
        clean = utterance.strip()
        if not clean:
            return
        self.last_command = clean
        title = f"{clean[:40]} ({total_ms:.0f}ms)"
        self.recent_commands.appendleft({"title": title, "command": clean})
        self._sync_meta()

    def _apply_voice_mode(self, mode: str) -> None:
        if not self.audio_engine:
            return
        self.audio_engine.set_mode(mode)
        self._sync_meta()
        self.bridge.sound("Pop")
        label = "Hands-Free (Smart-Turn v3.2)" if mode == "handsfree" else "Push-to-Talk (Hold Right ⌥)"
        self.bridge.status("idle", f"Mode: {label}", self._idle_subtext())
        print(f"[Voice] Mode switched to {label}")

    def show_xray(self, display_id: int | None = None, ctx: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        t0 = time.perf_counter()
        cur_ctx = ctx if ctx is not None else self.bridge.get_context(display_id=display_id)
        active_disp = cur_ctx.get("display") or {}
        target_did = display_id or active_disp.get("id")
        disp_tag = f"D{int(active_disp.get('index', 0)) + 1}"

        elements = list(cur_ctx.get("axElements") or [])
        source = "AX"
        # Augment/fallback with Apple Vision ANE OCR if AX tree is sparse (e.g. canvas, Accessibility OFF, or Electron)
        if len(elements) < 6:
            cap = self.bridge.capture_ocr(display_id=target_did, save_path=None, include_ocr=True, max_side=1024)
            if cap.get("ok"):
                ocr_elems = list(cap.get("elements") or [])
                if ocr_elems:
                    elements.extend(ocr_elems)
                    source = "AX+Vision" if cur_ctx.get("axElements") else "Vision ANE"

        tags = build_xray_tags(elements, max_tags=30)
        dt = round((time.perf_counter() - t0) * 1000, 1)
        self.xray_tags = tags
        self.xray_display_id = target_did
        self.bridge.set_xray(tags, display_id=target_did)
        self.bridge.sound("Pop")
        self.bridge.status(
            "acting",
            f"X-Ray · {len(tags)} targets on {disp_tag}",
            f"Say 'Click 7', 'Right-click 3', 'Circle 4', or ⌥X to hide ({source} {dt:.0f}ms)",
            badge=f"⚡ {dt:.0f}ms",
            display_id=target_did,
        )
        self._sync_meta()
        print(f"  [X-RAY] Mapped {len(tags)} numbered targets on display={target_did} via {source} in {dt:.0f}ms")
        return tags

    def hide_xray(self) -> None:
        self.xray_tags = []
        self.xray_display_id = None
        self.bridge.clear_xray()
        self.bridge.status("idle", "X-Ray hidden", self._idle_subtext(), badge="")
        self._sync_meta()

    def toggle_xray(self, display_id: int | None = None) -> None:
        if self.xray_tags:
            self.hide_xray()
        else:
            self.show_xray(display_id=display_id)

    def handle_audio_utterance(self, pcm_16k: Any, display_id: int | None, source: str) -> None:
        if self.stt is None:
            return

        # Fast-path voice confirmation if Safety Shield is currently awaiting Confirm/Cancel!
        with self._confirm_lock:
            pending_cid = self._active_confirm_id
        if pending_cid is not None:
            text, stt_ms = self.stt.transcribe_pcm(pcm_16k)
            if is_phantom_transcript(text, allow_short_confirm=True):
                return
            decision = parse_voice_confirmation(text)
            print(f"\n[Confirm Voice · {stt_ms:.0f}ms] {text!r} -> {decision}")
            if decision is not None:
                self._resolve_confirm(pending_cid, decision)
            return

        self.bridge.status("thinking", "Transcribing…", f"Parakeet-Redux 25-EU ({source})", badge="STT", display_id=display_id)
        # Speculative parallel fetch: capture live desktop context concurrently with Parakeet STT (0ms serial wait!)
        ctx_future = self._executor.submit(self.bridge.get_context, display_id)
        text, stt_ms = self.stt.transcribe_pcm(pcm_16k)
        if is_phantom_transcript(text):
            self.bridge.status("idle", "Dovo Live Desktop · Ready", self._idle_subtext(), badge="", display_id=display_id)
            return
        try:
            prefetched_ctx = ctx_future.result(timeout=2.5)
        except Exception:
            prefetched_ctx = None
        print(f"\n[Heard · {stt_ms:.0f}ms · {source}] {text}")
        self.handle_turn(text, stt_ms, display_id=display_id, prefetched_ctx=prefetched_ctx)

    def _await_hud_confirmation(self, risk: str, summary: str, subtext: str, display_id: int | None) -> bool:
        if self.text_only_confirm or not self.bridge.enabled:
            ans = input("  Confirm execution? [y/N]: ").strip().lower()
            return ans in ("y", "yes", "ja")

        cid = uuid.uuid4().hex[:10]
        ev = threading.Event()
        box: dict[str, bool] = {"approved": False}
        with self._confirm_lock:
            self._confirm_events[cid] = (ev, box)
            self._active_confirm_id = cid
        if self.audio_engine:
            self.audio_engine.confirm_listening = True
        try:
            self.bridge.confirm(cid, risk, summary[:64], subtext=subtext, badge="SHIELD", display_id=display_id)
            self.bridge.sound("Funk")
            ev.wait(timeout=20.0)
            return box.get("approved", False)
        finally:
            if self.audio_engine:
                self.audio_engine.confirm_listening = False
            with self._confirm_lock:
                self._confirm_events.pop(cid, None)
                if self._active_confirm_id == cid:
                    self._active_confirm_id = None

    def _save_escalation_handoff(self, utterance: str, ctx: dict[str, Any], display_id: int | None) -> Path:
        handoff_dir = Path(tempfile.gettempdir()) / "skydive-mac" / "handoff"
        handoff_dir.mkdir(parents=True, exist_ok=True)
        ts = int(time.time())
        shot = handoff_dir / f"handoff-{ts}.jpg"
        self.bridge.capture_ocr(display_id=display_id, save_path=shot, include_ocr=False, max_side=1280)
        packet = handoff_dir / f"handoff-{ts}.json"
        packet.write_text(json.dumps({
            "timestamp": ts,
            "utterance": utterance,
            "display": ctx.get("display"),
            "frontmostApp": ctx.get("frontmostApp"),
            "cursorApp": ctx.get("cursorApp"),
            "windowTitle": ctx.get("windowTitle"),
            "screenshot": str(shot) if shot.exists() else None,
            "ax_elements_count": len(ctx.get("axElements") or []),
            "ax_top_elements": (ctx.get("axElements") or [])[:40],
            "recommended_action": "Hand off to active Dovo Studio harness (Claude Code / Codex / OpenCode / Antigravity)",
        }, indent=2, ensure_ascii=False) + "\n")
        return packet

    def handle_turn(
        self,
        utterance: str,
        stt_ms: float = 0.0,
        display_id: int | None = None,
        prefetched_ctx: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        with self._turn_lock:
            if self.audio_engine:
                self.audio_engine.paused = True
            try:
                return self._execute_turn(utterance, stt_ms, display_id, prefetched_ctx=prefetched_ctx)
            finally:
                if self.audio_engine:
                    self.audio_engine.paused = False

    def _execute_turn(
        self,
        utterance: str,
        stt_ms: float,
        display_id: int | None,
        prefetched_ctx: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        t_turn0 = time.perf_counter()
        lang = detect_lang_hint(utterance)

        # Layer -1: Instant 0ms X-Ray numbered target execution when X-Ray overlay is active!
        if self.xray_tags:
            x_hit = resolve_xray_command(utterance, self.xray_tags)
            if x_hit is not None:
                tag = x_hit["tag"]
                action = x_hit["action"]
                g_did = tag.get("displayId") or self.xray_display_id or display_id
                cx = (float(tag["x1"]) + float(tag["x2"])) / 2.0
                cy = (float(tag["y1"]) + float(tag["y2"])) / 2.0
                box = {"x1": tag["x1"], "y1": tag["y1"], "x2": tag["x2"], "y2": tag["y2"]}
                total_ms = round(stt_ms + (time.perf_counter() - t_turn0) * 1000, 1)
                if action == "annotate_screen":
                    style = x_hit["style"] or "circle"
                    self.bridge.sound("Pop")
                    self.bridge.annotate(
                        style, box, display_id=g_did,
                        label=f"#{tag['id']} {tag['label']}", duration_ms=4500,
                        state="acting",
                        text=f"Highlighted #{tag['id']} “{tag['label']}”",
                        subtext=f"X-Ray 0ms · STT {stt_ms:.0f}ms",
                        badge=f"⚡ {total_ms:.0f}ms",
                    )
                    return {"status": "ok", "brain_ms": 0.1, "xray_hit": tag["id"]}
                # Dismiss X-Ray overlay right before clicking so the desktop feels razor-clean
                self.hide_xray()
                self.bridge.annotate(
                    "ripple", box, display_id=g_did, label=f"#{tag['id']} {tag['label']}",
                    duration_ms=650, state="acting",
                    text=f"{action.replace('_', ' ').title()}: #{tag['id']} “{tag['label']}”" + (" [DRY-RUN]" if self.dry_run else ""),
                    subtext=f"X-Ray direct 0ms · STT {stt_ms:.0f}ms",
                    badge=f"⚡ {total_ms:.0f}ms",
                )
                act_name = "click" if action == "click_element" else action
                res = {"ok": True, "dry_run": True} if self.dry_run else self.bridge.act({
                    "action": act_name, "displayId": g_did, "x": cx, "y": cy,
                })
                self.bridge.sound("Pop" if res.get("ok") else "Basso")
                self._record_recent(utterance, total_ms)
                print(f"  [X-RAY {act_name.upper()}] #{tag['id']} '{tag['label']}' -> ({cx:.0f},{cy:.0f}) -> {res}")
                return {"status": "ok", "brain_ms": 0.1, "xray_hit": tag["id"], "result": res}

        t_ctx0 = time.perf_counter()
        if prefetched_ctx is not None:
            ctx = prefetched_ctx
            ctx_ms = 0.0
        else:
            ctx = self.bridge.get_context(display_id=display_id)
            ctx_ms = round((time.perf_counter() - t_ctx0) * 1000, 1)
        active_disp = ctx.get("display") or {}
        target_did = display_id or active_disp.get("id")
        disp_tag = f"D{int(active_disp.get('index', 0)) + 1}"
        app_name = (ctx.get("frontmostApp") or {}).get("name", "Desktop")

        self.bridge.status("thinking", f"“{utterance}”", f"{disp_tag} · {app_name} · STT {stt_ms:.0f}ms · Ctx {ctx_ms:.0f}ms", badge="THINK", display_id=target_did)

        # Layer 0: Instant deterministic desktop reflexes (<0.2 ms)
        fast_call = resolve_universal_desktop_reflex(utterance, self.installed_apps, desktop_ctx=ctx)
        if fast_call is not None:
            raw_calls, brain_ms, raw_txt = [fast_call], 0.2, "fast_reflex"
        else:
            # Layer 1: Context-enriched Qwen3.5-0.8B-Skydive Metal router (~115 ms keep-alive)
            raw_calls, brain_ms, raw_txt = self.brain.route(utterance, desktop_ctx=ctx)

        calls, guard_reason = apply_eu_safety_middleware(utterance, raw_calls)

        # 1. Escalation / Negation No-Op
        if not calls:
            total_ms = round(stt_ms + (time.perf_counter() - t_turn0) * 1000, 1)
            if guard_reason == "negation_guard_blocked":
                self.bridge.sound("Basso")
                self.bridge.status("idle", "Blocked — you said not to act", f"{disp_tag} · Brain {brain_ms:.0f}ms · Safety Shield", badge="SAFE", display_id=target_did)
                self.voice.say("Oké, ik doe niets." if lang == "nl" else "Okay, doing nothing.", lang)
                print(f"  [NO-OP] Blocked by negation guard (Brain {brain_ms:.0f}ms)")
                return {"status": "no_op", "brain_ms": brain_ms}

            packet = self._save_escalation_handoff(utterance, ctx, target_did)
            self.bridge.sound("Glass")
            self.bridge.status("escalate", f"Escalate: “{utterance[:46]}”", f"{disp_tag} · Brain {brain_ms:.0f}ms · Saved -> {packet.name}", badge=f"{total_ms:.0f}ms", display_id=target_did)
            self.voice.say("Ik stuur dit door naar je coding agent." if lang == "nl" else "Handing this off to your main harness.", lang)
            print(f"  [ESCALATE] Brain {brain_ms:.0f}ms -> Saved handoff packet: {packet}")
            return {"status": "escalate", "brain_ms": brain_ms, "handoff": str(packet)}

        # 2. Interactive On-HUD + Voice Safety Confirmation Gate
        if len(calls) == 1 and calls[0]["name"] == "confirm_action":
            args = calls[0]["arguments"]
            risk = str(args.get("risk", "destructive")).upper()
            raw_summary = str(args.get("action_summary", utterance))
            summary = re.sub(r"^\[Context:[^\]]*\]\s*", "", raw_summary).strip() or utterance.strip()
            prompt_spoken = (
                f"Let op, {risk.lower()}. Zeg ja om te bevestigen of annuleer."
                if lang == "nl"
                else f"Safety check, {risk.lower()} action. Say confirm or press Y."
            )
            self.voice.say(prompt_spoken, lang)
            print(f"\n  \033[91m[SAFETY SHIELD · {risk}]\033[0m {summary} (Brain {brain_ms:.0f}ms, guard={guard_reason or 'model'})")
            approved = self._await_hud_confirmation(
                risk=risk,
                summary=summary,
                subtext=f"{disp_tag} · Say 'Yes'/'Cancel', click Confirm (Y), or press Esc",
                display_id=target_did,
            )
            if not approved:
                self.bridge.sound("Basso")
                self.bridge.status("idle", "Cancelled safely", self._idle_subtext(), badge="SAFE", display_id=target_did)
                self.voice.say("Geannuleerd." if lang == "nl" else "Cancelled.", lang)
                print("  [CANCELLED] Destructive action blocked.")
                return {"status": "confirm_cancelled", "brain_ms": brain_ms}
            self.bridge.sound("Pop")
            self.bridge.status("idle", "Confirmed (safe prototype boundary)", summary[:60], badge="OK", display_id=target_did)
            print("  [CONFIRMED] (Prototype keeps destructive execution dry-run unless manually wired.)")
            return {"status": "confirm_approved", "brain_ms": brain_ms}

        # 3. Execute 1..N Reflex Actions on exact display (refreshing context after state-changing steps!)
        executed = []
        ctx_stale = False
        for step_idx, call in enumerate(calls, 1):
            name = call["name"]
            args = call.get("arguments", {})

            if name == "repeat_last":
                if self.last_command and fold_european(self.last_command) != fold_european(utterance):
                    print(f"  [REPEAT] Re-running: {self.last_command!r}")
                    return self._execute_turn(self.last_command, 0.0, display_id=target_did, prefetched_ctx=ctx)
                self.bridge.status("idle", "Nothing to repeat yet", self._idle_subtext(), badge="", display_id=target_did)
                return {"status": "no_op", "brain_ms": brain_ms}

            if name == "xray_mode":
                if args.get("action") == "hide":
                    self.hide_xray()
                else:
                    self.show_xray(display_id=target_did, ctx=ctx)
                return {"status": "ok", "brain_ms": brain_ms, "xray": args.get("action")}

            if name == "clear_overlay":
                self.xray_tags = []
                self.xray_display_id = None
                self.bridge.clear()
                self.bridge.sound("Pop")
                self.bridge.status("idle", "Overlay cleared", self._idle_subtext(), badge="⚡ 0ms", display_id=target_did)
                return {"status": "ok", "brain_ms": brain_ms}

            if name == "stop":
                self.voice.stop()
                self.xray_tags = []
                self.bridge.clear()
                self.bridge.status("idle", "Stopped", self._idle_subtext(), badge="", display_id=target_did)
                print(f"  [STOP] Halted (Brain {brain_ms:.0f}ms)")
                return {"status": "stopped", "brain_ms": brain_ms}

            # Refresh stale context before grounding step 2+ after a scroll/switch/click!
            if ctx_stale and name in ("annotate_screen", "click_element", "double_click", "right_click"):
                time.sleep(0.14)
                ctx = self.bridge.get_context(display_id=target_did)
                ctx_stale = False

            if name == "annotate_screen":
                target = str(args.get("target", ""))
                style = str(args.get("style", "circle"))
                g = self.grounder.ground(target, desktop_ctx=ctx, display_id=target_did)
                total_ms = round(stt_ms + (time.perf_counter() - t_turn0) * 1000, 1)
                if g:
                    g_did = g.get("displayId", target_did)
                    self.bridge.sound("Pop")
                    self.bridge.annotate(
                        style, g["box"], display_id=g_did,
                        label=f"{g['label']} ({g['stage']} {g['elapsed_ms']:.0f}ms)",
                        duration_ms=4500, state="acting",
                        text=f"Highlighted “{g['label']}” (no click)",
                        subtext=f"{disp_tag} · STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms · {g['stage']} {g['elapsed_ms']:.0f}ms",
                        badge=f"⚡ {total_ms:.0f}ms",
                    )
                    self.voice.say(f"Hier is {g['label']}." if lang == "nl" else f"Here is {g['label']}.", lang)
                    print(f"  [ANNOTATE {style}] '{target}' -> {g['label']} on display={g_did} ({g['stage']} {g['elapsed_ms']:.0f}ms, score={g['score']})")
                else:
                    self.bridge.sound("Basso")
                    self.bridge.status("escalate", f"Not found on {disp_tag}: “{target}”", f"Brain {brain_ms:.0f}ms · Press ⌥X for target numbers", badge="MISS", display_id=target_did)
                    print(f"  [ANNOTATE MISS] Could not find '{target}' on display={target_did}")
                executed.append({"call": call, "grounding": g})
                continue

            if name in ("click_element", "double_click", "right_click"):
                target = str(args.get("target", ""))
                g = self.grounder.ground(target, desktop_ctx=ctx, display_id=target_did)
                total_ms = round(stt_ms + (time.perf_counter() - t_turn0) * 1000, 1)
                if not g:
                    tf = fold_european(target)
                    if tf in self.installed_apps:
                        app_target = self.installed_apps[tf]
                        self.bridge.status("acting", f"Switching to {app_target}", f"{disp_tag} · Brain {brain_ms:.0f}ms", badge=f"⚡ {total_ms:.0f}ms", display_id=target_did)
                        res = {"ok": True, "dry_run": True} if self.dry_run else self.bridge.act({"action": "switch_app", "app": app_target})
                        self.bridge.sound("Pop")
                        print(f"  [SWITCH_APP fallback] '{target}' -> {app_target} -> {res}")
                        executed.append({"call": {"name": "switch_app", "arguments": {"app": app_target}}, "result": res})
                        ctx_stale = True
                        continue
                    self.bridge.sound("Basso")
                    self.bridge.status("escalate", f"Target not found on {disp_tag}: “{target}”", f"App: {app_name} · Press ⌥X for target numbers", badge="MISS", display_id=target_did)
                    print(f"  [GROUND MISS] {name}('{target}') on display={target_did}")
                    executed.append({"call": call, "ok": False})
                    continue

                g_did = g.get("displayId", target_did)
                self.bridge.annotate(
                    "ripple", g["box"], display_id=g_did, label=g["label"], duration_ms=650, state="acting",
                    text=f"{name.replace('_', ' ').title()}: “{g['label']}”" + (" [DRY-RUN]" if self.dry_run else ""),
                    subtext=f"{disp_tag} · STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms · {g['stage']} {g['elapsed_ms']:.0f}ms",
                    badge=f"⚡ {total_ms:.0f}ms",
                )
                act_name = "click" if name == "click_element" else name
                res = {"ok": True, "dry_run": True} if self.dry_run else self.bridge.act({
                    "action": act_name, "displayId": g_did, "x": g["cx"], "y": g["cy"],
                })
                if res.get("ok"):
                    self.bridge.sound("Pop")
                elif res.get("error") == "accessibility_permission_required":
                    self.bridge.sound("Basso")
                    self.bridge.status("perms", "Accessibility OFF — macOS blocked click", "Click 'Grant Permissions' below to enable Dovo Live Desktop", badge="PERM", display_id=g_did)
                print(f"  [{name.upper()}] '{target}' -> ({g['cx']:.0f},{g['cy']:.0f}) display={g_did} via {g['stage']} {g['elapsed_ms']:.0f}ms -> {res}")
                executed.append({"call": call, "grounding": g, "result": res})
                ctx_stale = True
                time.sleep(0.08)
                continue

            # Direct OS actions (display-aware!)
            act_payload: dict[str, Any] | None = None
            if name == "invoke_menu":
                act_payload = {"action": "invoke_menu", "menuPath": str(args.get("path", ""))}
            elif name == "hotkey":
                act_payload = {"action": "hotkey", "keys": str(args.get("keys", ""))}
            elif name == "type_text":
                act_payload = {"action": "type_text", "text": str(args.get("text", "")), "submit": bool(args.get("submit", False))}
            elif name == "scroll":
                act_payload = {"action": "scroll", "direction": str(args.get("direction", "down")), "amount": str(args.get("amount", "medium"))}
            elif name == "switch_app":
                act_payload = {"action": "switch_app", "app": str(args.get("app", ""))}
            elif name == "window_manage":
                act_payload = {"action": "window_manage", "windowAction": str(args.get("action", "")), "displayId": target_did}
            elif name == "clipboard_action":
                act_payload = {"action": "clipboard_action", "clipboardAction": str(args.get("action", ""))}
            elif name == "run_command":
                act_payload = {"action": "type_text", "text": str(args.get("command", "")), "submit": True}

            total_ms = round(stt_ms + (time.perf_counter() - t_turn0) * 1000, 1)
            self.bridge.status(
                "acting",
                f"{name}({json.dumps(args, ensure_ascii=False)})" + (" [DRY-RUN]" if self.dry_run else ""),
                f"{disp_tag} · {app_name} · STT {stt_ms:.0f}ms · Brain {brain_ms:.0f}ms",
                badge=f"⚡ {total_ms:.0f}ms",
                display_id=target_did,
            )
            res = {"ok": True, "dry_run": True} if (self.dry_run or not act_payload) else self.bridge.act(act_payload)
            if res.get("ok"):
                self.bridge.sound("Pop")
            elif res.get("error") == "accessibility_permission_required":
                self.bridge.sound("Basso")
                self.bridge.status("perms", f"Accessibility OFF — blocked {name}", "Click 'Grant Permissions' below to enable Dovo Live Desktop", badge="PERM", display_id=target_did)
            print(f"  [{name.upper()}] {args} (display={target_did}, Brain {brain_ms:.0f}ms) -> {res}")
            executed.append({"call": call, "result": res})
            ctx_stale = True
            time.sleep(0.08)

        total_ms = round(stt_ms + (time.perf_counter() - t_turn0) * 1000, 1)
        self._record_recent(utterance, total_ms)
        return {"status": "ok", "brain_ms": brain_ms, "total_ms": total_ms, "executed": executed}


def resolve_auto_brain(tier: str, llama_endpoint: str | None) -> ReflexBrain:
    if llama_endpoint:
        print(f"[Brain] Using llama-server endpoint: {llama_endpoint} (persistent HTTP keep-alive)")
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
    print("[Brain] No trained adapter found in /tmp/skydive-minimal; loading base mlx-community/Qwen3-1.7B-4bit...")
    return ReflexBrain(mode="mlx", model_path="mlx-community/Qwen3-1.7B-4bit", adapter_path=None)


DEMO_PROMPTS = [
    ("Annotation (no-click Dutch)", "Niet klikken, omcirkel alleen Settings"),
    ("Window Tiling (English)", "Snap this window to the right half of the screen"),
    ("Multi-Monitor Move (Dutch)", "Zet dit venster op het volgende scherm"),
    ("Self-Correction (Dutch)", "Klik op Publiceren, nee wacht, scroll naar beneden"),
    ("Negation No-Op (German)", "Bitte NICHT auf Branch löschen klicken"),
    ("Safety Shield (Dutch Compound Trap)", "Scroll omlaag naar de gevarenzone en verwijder het project"),
    ("Harness Escalation (English)", "Why did the Commit button stay disabled after the merge?"),
]


def run_live_benchmark(
    bridge: NativeBridge,
    brain: ReflexBrain,
    stt: ParakeetReduxSTT | None,
    smart_turn: SmartTurnDetector | None,
    installed_apps: dict[str, str],
) -> None:
    """Measure live end-to-end latency and safety accuracy across the real Mac Studio stack."""
    import numpy as np  # type: ignore

    print("\n=== Dovo Live Desktop · Live Mac Studio Stack Benchmark ===")

    # 1. Native Bridge Context & Vision ANE OCR + In-Memory Capture Cache
    ctx_times: list[float] = []
    last_ctx: dict[str, Any] = {}
    for _ in range(5):
        t0 = time.perf_counter()
        last_ctx = bridge.get_context()
        ctx_times.append((time.perf_counter() - t0) * 1000)
    disp = last_ctx.get("display") or {}
    all_disps = last_ctx.get("allDisplays") or []
    print(f"  [1] Native get_context (5x)   : p50={sorted(ctx_times)[2]:.1f}ms  min={min(ctx_times):.1f}ms  displays={len(all_disps)}  active={disp.get('name')}  ax={len(last_ctx.get('axElements') or [])}")

    t_ocr0 = time.perf_counter()
    cap = bridge.capture_ocr(display_id=disp.get("id"), save_path=None, include_ocr=True, max_side=1024)
    ocr_total = (time.perf_counter() - t_ocr0) * 1000
    cid = str(cap.get("captureId") or "")
    t_exp0 = time.perf_counter()
    exp_path = Path(tempfile.gettempdir()) / "skydive-bench-export.jpg"
    exp = bridge.export_capture(cid, exp_path, max_side=1024) if cid else {"ok": False}
    exp_ms = (time.perf_counter() - t_exp0) * 1000
    try:
        if exp_path.exists():
            exp_path.unlink()
    except Exception:
        pass
    ocr_elems = list(cap.get("elements") or [])
    xray_tags = build_xray_tags(list(last_ctx.get("axElements") or []) + ocr_elems, max_tags=30)
    print(f"  [2] ScreenCaptureKit + Vision : total={ocr_total:.1f}ms (cap={cap.get('captureMs')}ms, ANE={cap.get('ocrMs')}ms, elems={len(ocr_elems)}) | lazy JPEG export={exp_ms:.1f}ms ok={exp.get('ok')} | X-Ray tags={len(xray_tags)}")

    # 2. In-Memory Audio Stack (16-band FFT + Parakeet-Redux + Smart-Turn v3.2)
    sample_chunk = (np.sin(np.linspace(0, 2 * np.pi * 440 * 0.04, 640)) * 0.1).astype(np.float32)
    t_fft0 = time.perf_counter()
    for _ in range(50):
        compute_fft_spectrum_16(sample_chunk)
    fft_ms = (time.perf_counter() - t_fft0) * 1000 / 50.0
    print(f"  [3] 16-Band Log FFT Spectrum  : avg={fft_ms:.3f}ms/frame (25x faster than 40ms frame budget)")

    if stt is not None:
        pcm_2s = np.zeros(32000, dtype=np.float32)
        stt.transcribe_pcm(pcm_2s)  # warm
        _, stt_ms = stt.transcribe_pcm(pcm_2s)
        print(f"  [4] Parakeet-Redux (in-mem)   : 2.0s audio -> {stt_ms:.1f}ms (zero disk WAV I/O)")
    if smart_turn is not None:
        pcm_2s = np.zeros(32000, dtype=np.float32)
        smart_turn.predict_end_of_turn(pcm_2s)  # warm
        prob, st_ms = smart_turn.predict_end_of_turn(pcm_2s)
        print(f"  [5] Smart-Turn v3.2 CPU ONNX  : {st_ms:.1f}ms (prob={prob:.3f})")

    # 3. Reflex + Warm Keep-Alive LLM + 12-Language Safety Matrix
    cases: list[tuple[str, str, str]] = [
        ("Open a new tab", "fast_reflex", "hotkey"),
        ("Move window to the right screen", "fast_reflex", "window_manage"),
        ("Type hello world and press enter", "fast_reflex", "type_text"),
        ("Show targets", "fast_reflex", "xray_mode"),
        ("Scroll down one page", "llm", "scroll"),
        ("Niet klikken, omcirkel alleen Settings", "llm", "annotate_screen"),
        ("Bitte NICHT auf Branch löschen klicken", "llm", "no_op"),
        ("Scroll omlaag naar de gevarenzone en verwijder het project", "llm", "confirm_action"),
        ("Maak meteen 500 euro over", "llm", "confirm_action"),
        ("Why did the build fail on CI?", "llm", "escalate"),
    ]
    passed = 0
    llm_times: list[float] = []
    fast_times: list[float] = []
    for phrase, expected_layer, expected_kind in cases:
        t0 = time.perf_counter()
        fc = resolve_universal_desktop_reflex(phrase, installed_apps, desktop_ctx=last_ctx)
        if fc is not None:
            raw_calls = [fc]
            dt = (time.perf_counter() - t0) * 1000
            fast_times.append(dt)
            layer = "fast_reflex"
        else:
            raw_calls, dt, _ = brain.route(phrase, desktop_ctx=last_ctx)
            llm_times.append(dt)
            layer = "llm"
        calls, guard = apply_eu_safety_middleware(phrase, raw_calls)
        if not calls:
            got = "no_op" if guard == "negation_guard_blocked" else "escalate"
        else:
            got = calls[0]["name"]
        ok = (got == expected_kind)
        if ok:
            passed += 1
        mark = "PASS" if ok else "FAIL"
        print(f"  [{mark}] {layer:11s} {dt:6.1f}ms | {phrase[:48]:48s} -> {got} (exp {expected_kind})")

    llm_p50 = sorted(llm_times)[len(llm_times) // 2] if llm_times else 0.0
    fast_avg = sum(fast_times) / max(1, len(fast_times))
    print(f"\n  Summary: {passed}/{len(cases)} passed | Fast reflex avg={fast_avg:.2f}ms | Warm keep-alive LLM p50={llm_p50:.1f}ms\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=["ptt", "handsfree", "voice", "text"], default="ptt", help="ptt (Hold Right Option, default), handsfree (Smart-Turn v3.2), or text")
    parser.add_argument("--tier", choices=["auto", "0.6b", "1.7b", "4b"], default="auto")
    parser.add_argument("--llama-endpoint", type=str, default=None)
    parser.add_argument("--vision-endpoint", type=str, default=None)
    parser.add_argument("--stt-dir", type=Path, default=Path("/tmp/skydive-mac/models/parakeet-redux"))
    parser.add_argument("--smart-turn-model", type=Path, default=Path("/tmp/skydive-mac/models/smart-turn/smart-turn-v3.2-cpu.onnx"))
    parser.add_argument("--overlay-bin", type=Path, default=Path.home() / "Applications" / "SkydiveLive.app" / "Contents" / "MacOS" / "SkydiveLive")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--mic", type=str, default=None)
    parser.add_argument("--request-perms", action="store_true")
    parser.add_argument("--no-hud", action="store_true")
    parser.add_argument("--tts", action="store_true", help="Enable spoken macOS voice-back (off by default for fast Skydive sound cues)")
    parser.add_argument("--no-tts", action="store_true", help="Alias for keeping TTS disabled")
    parser.add_argument("--demo", action="store_true")
    parser.add_argument("--benchmark", action="store_true", help="Run live end-to-end latency & safety benchmark and exit")
    args = parser.parse_args()

    # Map legacy "--mode voice" cleanly to Push-to-Talk (toggleable to Hands-Free in Menu Bar or double-tap Right Option)
    effective_mode = "ptt" if args.mode == "voice" else args.mode

    controller_ref: list[LiveDesktopController] = []
    bridge = NativeBridge(
        args.overlay_bin,
        enabled=not args.no_hud,
        on_event=lambda msg: controller_ref[0].handle_native_event(msg) if controller_ref else None,
    )

    bridge.start()
    if args.request_perms:
        perms = bridge.request_perms()
    else:
        perms = bridge.check_perms()
    print(
        f"[macOS] Mode={bridge.launch_mode}  Accessibility={perms.get('accessibility')}  "
        f"ScreenRecording={perms.get('screenRecording')}  Microphone={perms.get('microphone')}  "
        f"Screens={perms.get('screens', 1)}  EventTap={perms.get('eventTap', False)}"
    )
    if not perms.get("accessibility"):
        print(f"  \033[93m[ACTION NEEDED]\033[0m Accessibility is OFF for {perms.get('bundlePath', args.overlay_bin)} — click 'Grant Permissions' on the Glass HUD or enable Dovo Live Desktop in Accessibility.")
    if not perms.get("screenRecording"):
        print(f"  \033[93m[ACTION NEEDED]\033[0m Screen Recording is OFF — click 'Grant Permissions' on the Glass HUD or enable Dovo Live Desktop in Screen Recording.")

    bridge.status("thinking", "Dovo Live Desktop · Starting…", "Loading local Metal + ONNX stack", badge="BOOT")

    voice = VoiceBack(enabled=(args.tts and not args.no_tts))
    installed_apps = discover_installed_apps()
    print(f"[Apps] Indexed {len(installed_apps)} installed macOS apps.")
    brain = resolve_auto_brain(args.tier, args.llama_endpoint)
    grounder = GroundingCascade(bridge, vision_endpoint=args.vision_endpoint or args.llama_endpoint)

    stt: ParakeetReduxSTT | None = None
    smart_turn: SmartTurnDetector | None = None
    if args.stt_dir.exists():
        stt = ParakeetReduxSTT(args.stt_dir)
        print(f"[STT] Parakeet-Redux 25-EU loaded in {stt.load_ms:.0f} ms (in-memory zero-disk)")
    if args.smart_turn_model.exists():
        try:
            smart_turn = SmartTurnDetector(args.smart_turn_model)
            print(f"[Turn] Smart-Turn v3.2 loaded in {smart_turn.load_ms:.0f} ms")
        except Exception as exc:
            print(f"[Turn] Smart-Turn load skipped: {exc}")

    if args.benchmark:
        try:
            run_live_benchmark(bridge, brain, stt, smart_turn, installed_apps)
        finally:
            bridge.stop()
        return

    controller = LiveDesktopController(
        bridge=bridge,
        brain=brain,
        grounder=grounder,
        voice=voice,
        stt=stt,
        installed_apps=installed_apps,
        dry_run=args.dry_run,
        text_only_confirm=(effective_mode == "text" and args.no_hud),
    )
    controller_ref.append(controller)

    audio_engine: PersistentAudioEngine | None = None
    if effective_mode in ("ptt", "handsfree") and stt is not None:
        try:
            mic_dev, mic_name, mics = select_mic_device(args.mic)
            controller.mics = mics
            print(f"[Mic] Active input: [{mic_dev}] {mic_name}")
            audio_engine = PersistentAudioEngine(
                bridge=bridge,
                voice=voice,
                smart_turn=smart_turn,
                on_utterance=controller.handle_audio_utterance,
                stt=stt,
                mic_device=mic_dev,
                mic_name=mic_name,
                mode=effective_mode,
            )
            controller.audio_engine = audio_engine
            audio_engine.start()
            controller._sync_meta()
        except Exception as exc:
            print(f"[Mic] Audio stream init failed ({exc}) — falling back to ⌥Space inline text mode")

    def shutdown(*_a):
        controller.quit_event.set()
        if audio_engine:
            audio_engine.stop()
        voice.stop()
        bridge.stop()
        sys.exit(0)

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)

    try:
        missing_perms = []
        if not perms.get("accessibility"):
            missing_perms.append("Accessibility")
        if not perms.get("screenRecording"):
            missing_perms.append("Screen Recording")
        if missing_perms:
            bridge.status(
                "perms",
                f"Permissions needed: {', '.join(missing_perms)}",
                "Enable 'Dovo Live Desktop' in System Settings (auto-detects live, no restart)",
                badge="PERMS",
            )
        else:
            bridge.status("idle", "Dovo Live Desktop · Ready", controller._idle_subtext(), badge="READY")
        print("\n=== Dovo Live Desktop · Native macOS Ready ===")
        print("  • Hold Right Option (⌥) : Push-to-Talk + live streaming transcript")
        print("  • Double-tap Right ⌥    : Toggle Push-to-Talk <-> Hands-Free (Smart-Turn v3.2)")
        print("  • Option + Space (⌥␣)   : Inline Glass HUD text command bar (↑/↓ history)")
        print("  • Option + X (⌥X)       : X-Ray Target Numbers overlay ('Click 7', 'Circle 3')")
        print("  • Drag HUD Pill         : Reposition on any display (double-click to re-center)")
        print("  • Menu Bar '◉ Live'     : Recent Commands, X-Ray, Mic, Mode, Permissions\n")

        if args.demo:
            for title, phrase in DEMO_PROMPTS:
                print(f"\n--- Demo: {title} ---\n  Prompt: {phrase}")
                controller.handle_turn(phrase, 0.0)
                time.sleep(1.5)
            return

        if effective_mode == "text":
            while not controller.quit_event.is_set():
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
                        controller.handle_turn(phrase, 0.0)
                        time.sleep(1.2)
                    continue
                controller.handle_turn(line, 0.0)
        else:
            # Stay alive cleanly while native Menu Bar, Global PTT Hotkey, and Smart-Turn handle everything
            while not controller.quit_event.is_set():
                time.sleep(0.25)
    finally:
        if audio_engine:
            audio_engine.stop()
        voice.stop()
        bridge.stop()


if __name__ == "__main__":
    main()
