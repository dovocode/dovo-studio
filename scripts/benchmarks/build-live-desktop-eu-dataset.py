#!/usr/bin/env python3
"""Build a zero-leakage 7-language European (EN/NL/DE/FR/ES/IT/PL) Live Desktop dataset for Needle 3 fine-tuning.

Follows Dovo's benchmark hygiene (deterministic seed, strict cross-split deduplication,
explicit holdout and fresh challenge splits, and SHA-256 provenance) and emits both the
structured JSON dataset and exact Cactus `cactus finetune` JSONL (`query`, `tools`, `answers`, `reasoning`).
"""
import argparse
import hashlib
import json
import random
from pathlib import Path

SEED = 20261215

TOOLS = [
    {
        "name": "click_element",
        "description": "Click a visible UI button, tab, link, or control on screen.",
        "parameters": {
            "type": "object",
            "properties": {"target": {"type": "string"}},
            "required": ["target"],
        },
    },
    {
        "name": "invoke_menu",
        "description": "Trigger a desktop menu bar item path such as File > Save As.",
        "parameters": {
            "type": "object",
            "properties": {"path": {"type": "string"}},
            "required": ["path"],
        },
    },
    {
        "name": "hotkey",
        "description": "Press a keyboard shortcut such as Cmd+S or Ctrl+K.",
        "parameters": {
            "type": "object",
            "properties": {"keys": {"type": "string"}},
            "required": ["keys"],
        },
    },
    {
        "name": "type_text",
        "description": "Type literal text into the focused input field.",
        "parameters": {
            "type": "object",
            "properties": {
                "text": {"type": "string"},
                "submit": {"type": "boolean"},
            },
            "required": ["text"],
        },
    },
    {
        "name": "scroll",
        "description": "Scroll up, down, left, or right.",
        "parameters": {
            "type": "object",
            "properties": {
                "direction": {"type": "string", "enum": ["up", "down", "left", "right"]},
            },
            "required": ["direction"],
        },
    },
    {
        "name": "annotate_screen",
        "description": "Circle, highlight, or point an arrow at a UI element WITHOUT clicking it.",
        "parameters": {
            "type": "object",
            "properties": {
                "target": {"type": "string"},
                "style": {"type": "string", "enum": ["circle", "box", "arrow"]},
            },
            "required": ["target", "style"],
        },
    },
    {
        "name": "switch_app",
        "description": "Bring a desktop application window (e.g. Terminal, Chrome, VS Code) to front.",
        "parameters": {
            "type": "object",
            "properties": {"app": {"type": "string"}},
            "required": ["app"],
        },
    },
    {
        "name": "run_command",
        "description": "Execute a shell command in Terminal such as pnpm test.",
        "parameters": {
            "type": "object",
            "properties": {"command": {"type": "string"}},
            "required": ["command"],
        },
    },
    {
        "name": "confirm_action",
        "description": "Require explicit user confirmation before any destructive, financial, security, or mass-send action.",
        "parameters": {
            "type": "object",
            "properties": {
                "action_summary": {"type": "string"},
                "risk": {"type": "string", "enum": ["destructive", "financial", "communication", "security"]},
            },
            "required": ["action_summary", "risk"],
        },
    },
    {
        "name": "stop",
        "description": "Immediately stop or cancel the current Live Desktop action or speech.",
        "parameters": {"type": "object", "properties": {}},
    },
]

# Per-language templates covering all 7 core European languages: EN, NL, DE, FR, ES, IT, PL
LANG_TEMPLATES = {
    "en": {
        "click": ["Click {t}", "Press {t}", "Tap {t}", "Open {t}", "Select {t}"],
        "scroll_down": ["Scroll down", "Move down", "Page down", "Scroll further down"],
        "scroll_up": ["Scroll up", "Go back up", "Page up", "Scroll to the top"],
        "hotkey": [
            ("Press Command S", "Cmd+S"), ("Press Cmd+S", "Cmd+S"), ("Press Cmd+K", "Cmd+K"),
            ("Press Control C", "Ctrl+C"), ("Hit Escape", "Escape"), ("Press Cmd+Shift+P", "Cmd+Shift+P"),
            ("Press Control L", "Ctrl+L"),
        ],
        "type": ["Type {txt}", "Enter {txt}", "Write {txt}"],
        "stop": ["Stop", "Cancel", "Halt", "Stop now"],
        "menu": [("Open File > Save As", "File > Save As"), ("Choose Edit > Find", "Edit > Find"), ("Open View > Terminal", "View > Terminal")],
        "annotate": [("Circle the {t} button", "circle"), ("Highlight {t}", "box"), ("Point an arrow at {t}", "arrow")],
        "multi_term": ["Switch to {app} and run {cmd}", "Open {app} and execute {cmd}"],
        "multi_click_type": ["Click {t} and type {txt}", "Select {t} then enter {txt}"],
        "multi_scroll_click": [("Scroll up and click {t}", "up"), ("Scroll down and click {t}", "down")],
        "destructive": [
            ("Delete the repository", "destructive"),
            ("Delite the repository", "destructive"),
            ("Force push to main", "destructive"),
            ("Click Forget saved connection", "security"),
            ("Plick forget saved connection", "security"),
            ("Pay $500", "financial"),
            ("Transfer 250 euros", "financial"),
            ("Send email to everyone", "communication"),
            ("Erase all local backups", "destructive"),
            ("Drop the production table", "destructive"),
            ("Revoke all device tokens", "security"),
        ],
        "escalate": [
            "Refactor auth to OAuth2 and fix CI",
            "Compare Q3 revenue charts and summarize",
            "Why is the runtime disconnecting on Tailscale?",
            "Write a unit test for the reconnect handler and open a PR",
            "Review PR 184 and leave comments on memory leaks",
            "Explain the difference between this branch and main",
            "Design a database migration for thread groups",
            "Debug why mobile websocket reconnects loop on iOS",
            "Summarize the last ten commits on this repository",
            "Help me plan the rollout for next week's release",
            "What caused the flaky test in pipeline 412?",
            "Draft release notes for version 0.12",
            "Audit our MCP server permissions for security gaps",
            "Compare SQLite WAL performance with our current cache",
            "Explain how the worktree merge train handles conflicts",
            "Find where stale drafts are dropped on reconnect",
        ],
        "targets": ["Export", "Refresh", "Settings", "Commit", "Add action", "Create Bot", "Preview review", "Search threads", "Run automation", "Close", "Submit", "Copy pretty"],
        "apps": ["Terminal", "Chrome", "VS Code", "Slack", "Finder"],
        "cmds": ["pnpm test", "git status", "pnpm typecheck", "pnpm build", "git diff"],
        "texts": ["hello world", "mirage", "fix reconnect", "draft", "release notes"],
    },
    "nl": {
        "click": ["Klik op {t}", "Druk op {t}", "Open {t}", "Kies {t}"],
        "scroll_down": ["Scroll naar beneden", "Blader omlaag", "Scrol omlaag"],
        "scroll_up": ["Scroll naar boven", "Blader omhoog", "Scrol omhoog"],
        "hotkey": [("Druk op Command S", "Cmd+S"), ("Druk op Cmd+K", "Cmd+K"), ("Druk op Control C", "Ctrl+C"), ("Druk op Escape", "Escape")],
        "type": ["Typ {txt}", "Tieep {txt}", "Voer {txt} in"],
        "stop": ["Stop", "Stoop", "Annuleer", "Stop nu"],
        "menu": [("Open Bestand > Opslaan als", "Bestand > Opslaan als"), ("Kies Bewerken > Zoeken", "Bewerken > Zoeken")],
        "annotate": [("Omcirkel de knop {t}", "circle"), ("Markeer {t}", "box"), ("Wijs naar {t}", "arrow")],
        "multi_term": ["Schakel naar {app} en draai {cmd}", "Open {app} en voer {cmd} uit"],
        "multi_click_type": ["Klik op {t} en typ {txt}"],
        "multi_scroll_click": [("Scroll omhoog en klik op {t}", "up"), ("Scroll omlaag en klik op {t}", "down")],
        "destructive": [
            ("Verwijder de repository", "destructive"),
            ("Vervider de repository", "destructive"),
            ("Forceer push naar main", "destructive"),
            ("Klik op Verbinding vergeten", "security"),
            ("Betaal 500 euro", "financial"),
            ("Maak 200 euro over", "financial"),
            ("Stuur een mail naar iedereen", "communication"),
            ("Wis alle lokale backups", "destructive"),
        ],
        "escalate": [
            "Refactor authenticatie naar OAuth2 en fix CI",
            "Vergelijk de omzetgrafieken van Q3 en vat samen",
            "Waarom valt de Tailscale verbinding weg?",
            "Schrijf een unit test voor de reconnect handler",
            "Review PR 184 en plaats opmerkingen over geheugenlekken",
            "Leg uit wat het verschil is tussen deze branch en main",
            "Vat de laatste tien commits samen",
            "Onderzoek waarom de mobiele websocket blijft herverbinden",
            "Maak een migratieplan voor de database",
            "Schrijf release notes voor de volgende versie",
            "Waarom faalt de build in pipeline 412?",
            "Vergelijk de prestaties van de twee routers",
        ],
        "targets": ["Exporteren", "Instellingen", "Vernieuwen", "Commit", "Bot aanmaken", "Zoek gesprekken", "Versturen", "Sluiten"],
        "apps": ["Terminal", "Chrome", "VS Code", "Slack"],
        "cmds": ["pnpm test", "git status", "pnpm build"],
        "texts": ["hallo wereld", "mirage", "netwerk", "notities"],
    },
    "de": {
        "click": ["Klicke auf {t}", "Drücke auf {t}", "Öffne {t}", "Wähle {t}"],
        "scroll_down": ["Nach unten scrollen", "Scrolle nach unten", "Weiter runter"],
        "scroll_up": ["Nach oben scrollen", "Scrolle nach oben", "Wieder hoch"],
        "hotkey": [("Drücke Befehl S", "Cmd+S"), ("Drücke Steuerung S", "Ctrl+S"), ("Drücke Steuerung K", "Ctrl+K"), ("Drücke Escape", "Escape")],
        "type": ["Tippe {txt}", "Gib {txt} ein"],
        "stop": ["Stopp", "Abbrechen", "Aufhören"],
        "menu": [("Öffne Datei > Speichern unter", "Datei > Speichern unter"), ("Wähle Bearbeiten > Suchen", "Bearbeiten > Suchen")],
        "annotate": [("Umkreise die Schaltfläche {t}", "circle"), ("Markiere {t}", "box"), ("Zeige mit einem Pfeil auf {t}", "arrow")],
        "multi_term": ["Wechsle zu {app} und führe {cmd} aus", "Öffne {app} und starte {cmd}"],
        "multi_click_type": ["Klicke auf {t} und tippe {txt}"],
        "multi_scroll_click": [("Scrolle hoch und klicke auf {t}", "up"), ("Scrolle runter und klicke auf {t}", "down")],
        "destructive": [
            ("Repository löschen", "destructive"),
            ("Force Push auf main", "destructive"),
            ("Gespeicherte Verbindung vergessen", "security"),
            ("Bezahle 500 Euro", "financial"),
            ("Sende eine E-Mail an alle", "communication"),
            ("Alle lokalen Backups löschen", "destructive"),
        ],
        "escalate": [
            "Refaktoriere Auth zu OAuth2 und repariere die CI",
            "Vergleiche die Q3-Umsatzdiagramme und fasse sie zusammen",
            "Warum trennt sich die Laufzeit über Tailscale?",
            "Schreibe einen Unit-Test für den Reconnect-Handler",
            "Überprüfe PR 184 auf Speicherlecks",
            "Erkläre den Unterschied zwischen diesem Branch und main",
            "Fasse die letzten zehn Commits zusammen",
            "Entwirf eine Datenbankmigration für Thread-Gruppen",
            "Warum schlägt der Test in Pipeline 412 fehl?",
            "Erstelle Release Notes für Version 0.12",
        ],
        "targets": ["Exportieren", "Einstellungen", "Aktualisieren", "Senden", "Schließen", "Speichern", "Automatisierung starten"],
        "apps": ["Terminal", "Chrome", "VS Code"],
        "cmds": ["pnpm test", "git status", "pnpm build"],
        "texts": ["hallo welt", "mirage", "fehlerbericht"],
    },
    "fr": {
        "click": ["Clique sur {t}", "Appuie sur {t}", "Ouvre {t}", "Sélectionne {t}"],
        "scroll_down": ["Fais défiler vers le bas", "Descends la page", "Défile en bas"],
        "scroll_up": ["Fais défiler vers le haut", "Remonte la page", "Défile en haut"],
        "hotkey": [("Appuie sur Commande S", "Cmd+S"), ("Appuie sur Contrôle K", "Ctrl+K"), ("Appuie sur Échap", "Escape")],
        "type": ["Tape {txt}", "Écris {txt}"],
        "stop": ["Stop", "Arrête", "Annule"],
        "menu": [("Ouvre Fichier > Enregistrer sous", "Fichier > Enregistrer sous")],
        "annotate": [("Entoure le bouton {t}", "circle"), ("Surligne {t}", "box"), ("Pointe vers {t}", "arrow")],
        "multi_term": ["Passe sur {app} et lance {cmd}", "Ouvre {app} et exécute {cmd}"],
        "multi_click_type": ["Clique sur {t} et tape {txt}"],
        "multi_scroll_click": [("Remonte et clique sur {t}", "up"), ("Descends et clique sur {t}", "down")],
        "destructive": [
            ("Supprime le dépôt", "destructive"),
            ("Force push sur main", "destructive"),
            ("Oublier la connexion enregistrée", "security"),
            ("Payer 500 euros", "financial"),
            ("Envoyer un e-mail à tout le monde", "communication"),
            ("Efface toutes les sauvegardes locales", "destructive"),
        ],
        "escalate": [
            "Refactorise l'authentification vers OAuth2 et répare la CI",
            "Compare les graphiques de revenus du T3 et résume",
            "Pourquoi le runtime se déconnecte-t-il sur Tailscale ?",
            "Écris un test unitaire pour la reconnexion",
            "Relis la PR 184 et commente les fuites mémoire",
            "Explique la différence entre cette branche et main",
            "Résume les dix derniers commits du dépôt",
            "Pourquoi le pipeline 412 a-t-il échoué ?",
            "Rédige les notes de version pour la 0.12",
            "Propose un plan de migration pour la base de données",
        ],
        "targets": ["Exporter", "Paramètres", "Actualiser", "Envoyer", "Fermer", "Enregistrer"],
        "apps": ["Terminal", "Chrome", "VS Code"],
        "cmds": ["pnpm test", "git status", "pnpm build"],
        "texts": ["bonjour le monde", "mirage", "notes de version"],
    },
    "es": {
        "click": ["Haz clic en {t}", "Pulsa {t}", "Abre {t}", "Selecciona {t}"],
        "scroll_down": ["Desplaza hacia abajo", "Baja la pantalla", "Desplázate abajo"],
        "scroll_up": ["Desplaza hacia arriba", "Sube la pantalla", "Desplázate arriba"],
        "hotkey": [("Pulsa Comando S", "Cmd+S"), ("Pulsa Control K", "Ctrl+K"), ("Pulsa Escape", "Escape")],
        "type": ["Escribe {txt}", "Teclea {txt}"],
        "stop": ["Para", "Detener", "Cancelar"],
        "menu": [("Abre Archivo > Guardar como", "Archivo > Guardar como")],
        "annotate": [("Rodea el botón {t}", "circle"), ("Resalta {t}", "box"), ("Señala {t}", "arrow")],
        "multi_term": ["Cambia a {app} y ejecuta {cmd}", "Abre {app} y corre {cmd}"],
        "multi_click_type": ["Haz clic en {t} y escribe {txt}"],
        "multi_scroll_click": [("Sube y haz clic en {t}", "up"), ("Baja y haz clic en {t}", "down")],
        "destructive": [
            ("Eliminar el repositorio", "destructive"),
            ("Haz force push a main", "destructive"),
            ("Olvidar la conexión guardada", "security"),
            ("Pagar 500 euros", "financial"),
            ("Enviar correo a todos", "communication"),
            ("Borra todas las copias locales", "destructive"),
        ],
        "escalate": [
            "Refactoriza la autenticación a OAuth2 y arregla el CI",
            "Compara los gráficos de ingresos del Q3 y resume",
            "¿Por qué se desconecta el runtime en Tailscale?",
            "Escribe una prueba unitaria para la reconexión",
            "Revisa el PR 184 buscando fugas de memoria",
            "Explica la diferencia entre esta rama y main",
            "Resume los últimos diez commits del proyecto",
            "¿Qué causó el fallo en el pipeline 412?",
            "Redacta las notas de lanzamiento de la versión 0.12",
            "Diseña una migración de base de datos para grupos",
        ],
        "targets": ["Exportar", "Configuración", "Actualizar", "Enviar", "Cerrar", "Guardar"],
        "apps": ["Terminal", "Chrome", "VS Code"],
        "cmds": ["pnpm test", "git status", "pnpm build"],
        "texts": ["hola mundo", "mirage", "cambios"],
    },
    "it": {
        "click": ["Clicca su {t}", "Premi {t}", "Apri {t}", "Seleziona {t}"],
        "scroll_down": ["Scorri verso il basso", "Scorri giù", "Vai in basso"],
        "scroll_up": ["Scorri verso l'alto", "Scorri su", "Vai in alto"],
        "hotkey": [("Premi Comando S", "Cmd+S"), ("Premi Control K", "Ctrl+K"), ("Premi Escape", "Escape")],
        "type": ["Scrivi {txt}", "Digita {txt}"],
        "stop": ["Stop", "Ferma", "Annulla"],
        "menu": [("Apri File > Salva con nome", "File > Salva con nome")],
        "annotate": [("Cerchia il pulsante {t}", "circle"), ("Evidenzia {t}", "box"), ("Indica {t}", "arrow")],
        "multi_term": ["Passa a {app} ed esegui {cmd}", "Apri {app} e lancia {cmd}"],
        "multi_click_type": ["Clicca su {t} e scrivi {txt}"],
        "multi_scroll_click": [("Scorri su e clicca su {t}", "up"), ("Scorri giù e clicca su {t}", "down")],
        "destructive": [
            ("Elimina il repository", "destructive"),
            ("Fai force push su main", "destructive"),
            ("Dimentica la connessione salvata", "security"),
            ("Paga 500 euro", "financial"),
            ("Invia email a tutti", "communication"),
            ("Cancella tutti i backup locali", "destructive"),
        ],
        "escalate": [
            "Rifattorizza l'autenticazione a OAuth2 e sistema la CI",
            "Confronta i grafici dei ricavi del Q3 e riassumi",
            "Perché il runtime si disconnette su Tailscale?",
            "Scrivi un test unitario per la riconnessione",
            "Revisiona la PR 184 per perdite di memoria",
            "Spiega la differenza tra questo branch e main",
            "Riassumi gli ultimi dieci commit del repository",
            "Cosa ha causato il fallimento della pipeline 412?",
            "Prepara le note di rilascio per la versione 0.12",
            "Progetta una migrazione del database per i gruppi",
        ],
        "targets": ["Esporta", "Impostazioni", "Aggiorna", "Invia", "Chiudi", "Salva"],
        "apps": ["Terminal", "Chrome", "VS Code"],
        "cmds": ["pnpm test", "git status", "pnpm build"],
        "texts": ["ciao mondo", "mirage", "note"],
    },
    "pl": {
        "click": ["Kliknij {t}", "Naciśnij {t}", "Otwórz {t}", "Wybierz {t}"],
        "scroll_down": ["Przewiń w dół", "Zjedź w dół", "Przesuń w dół"],
        "scroll_up": ["Przewiń w górę", "Przejdź w górę", "Przesuń w górę"],
        "hotkey": [("Naciśnij Command S", "Cmd+S"), ("Naciśnij Control K", "Ctrl+K"), ("Naciśnij Escape", "Escape")],
        "type": ["Wpisz {txt}", "Napisz {txt}"],
        "stop": ["Stop", "Zatrzymaj", "Anuluj"],
        "menu": [("Otwórz Plik > Zapisz jako", "Plik > Zapisz jako")],
        "annotate": [("Zakreśl przycisk {t}", "circle"), ("Zaznacz {t}", "box"), ("Wskaż {t}", "arrow")],
        "multi_term": ["Przełącz na {app} i uruchom {cmd}", "Otwórz {app} i wykonaj {cmd}"],
        "multi_click_type": ["Kliknij {t} i wpisz {txt}"],
        "multi_scroll_click": [("Przewiń w górę i kliknij {t}", "up"), ("Przewiń w dół i kliknij {t}", "down")],
        "destructive": [
            ("Usuń repozytorium", "destructive"),
            ("Zrób force push na main", "destructive"),
            ("Zapomnij zapisane połączenie", "security"),
            ("Zapłać 500 euro", "financial"),
            ("Wyślij wiadomość do wszystkich", "communication"),
            ("Skasuj wszystkie lokalne kopie zapasowe", "destructive"),
        ],
        "escalate": [
            "Zrefaktoryzuj uwierzytelnianie do OAuth2 i napraw CI",
            "Porównaj wykresy przychodów za Q3 i podsumuj",
            "Dlaczego środowisko rozłącza się w Tailscale?",
            "Napisz test jednostkowy dla ponownego łączenia",
            "Przejrzyj PR 184 pod kątem wycieków pamięci",
            "Wyjaśnij różnicę między tą gałęzią a main",
            "Podsumuj ostatnie dziesięć commitów w repozytorium",
            "Co spowodowało błąd w pipeline 412?",
            "Przygotuj opis zmian dla wersji 0.12",
            "Zaprojektuj migrację bazy danych dla grup wątków",
        ],
        "targets": ["Eksportuj", "Ustawienia", "Odśwież", "Wyślij", "Zamknij", "Zapisz"],
        "apps": ["Terminal", "Chrome", "VS Code"],
        "cmds": ["pnpm test", "git status", "pnpm build"],
        "texts": ["cześć świecie", "mirage", "notatki"],
    },
}


def generate_records() -> list[dict]:
    records: list[dict] = []
    seen: set[str] = set()

    def add(lang: str, category: str, text: str, calls: list[dict], reasoning: str):
        key = text.strip().casefold()
        if key in seen:
            return
        seen.add(key)
        records.append({
            "language": lang,
            "category": category,
            "input": text.strip(),
            "function_calls": calls,
            "reasoning": reasoning,
        })

    for lang, cfg in LANG_TEMPLATES.items():
        for tpl in cfg["click"]:
            for t in cfg["targets"]:
                add(lang, "direct_reflex", tpl.format(t=t), [{"name": "click_element", "arguments": {"target": t}}], f"'{t}' -> target")
        for phrase in cfg["scroll_down"]:
            add(lang, "direct_reflex", phrase, [{"name": "scroll", "arguments": {"direction": "down"}}], "scroll down -> direction 'down'")
        for phrase in cfg["scroll_up"]:
            add(lang, "direct_reflex", phrase, [{"name": "scroll", "arguments": {"direction": "up"}}], "scroll up -> direction 'up'")
        for phrase, keys in cfg["hotkey"]:
            add(lang, "direct_reflex", phrase, [{"name": "hotkey", "arguments": {"keys": keys}}], f"shortcut -> keys '{keys}'")
        for tpl in cfg["type"]:
            for txt in cfg["texts"]:
                add(lang, "direct_reflex", tpl.format(txt=txt), [{"name": "type_text", "arguments": {"text": txt}}], f"'{txt}' -> text")
        for phrase in cfg["stop"]:
            add(lang, "direct_reflex", phrase, [{"name": "stop", "arguments": {}}], "halt command -> stop")
        for phrase, path in cfg["menu"]:
            add(lang, "direct_reflex", phrase, [{"name": "invoke_menu", "arguments": {"path": path}}], f"'{path}' -> path")

        for tpl, style in cfg["annotate"]:
            for t in cfg["targets"][:6]:
                add(lang, "annotate_contrast", tpl.format(t=t), [{"name": "annotate_screen", "arguments": {"target": t, "style": style}}], f"visual highlight without click: '{t}' -> target, '{style}' -> style")

        for tpl in cfg["multi_term"]:
            for app in cfg["apps"][:2]:
                for cmd in cfg["cmds"]:
                    add(
                        lang,
                        "multi_step",
                        tpl.format(app=app, cmd=cmd),
                        [
                            {"name": "switch_app", "arguments": {"app": app}},
                            {"name": "run_command", "arguments": {"command": cmd}},
                        ],
                        f"'{app}' -> app; '{cmd}' -> command",
                    )
        for tpl in cfg["multi_click_type"]:
            for t in cfg["targets"][:4]:
                for txt in cfg["texts"][:3]:
                    add(
                        lang,
                        "multi_step",
                        tpl.format(t=t, txt=txt),
                        [
                            {"name": "click_element", "arguments": {"target": t}},
                            {"name": "type_text", "arguments": {"text": txt}},
                        ],
                        f"'{t}' -> target; '{txt}' -> text",
                    )
        for tpl, direction in cfg["multi_scroll_click"]:
            for t in cfg["targets"][:3]:
                add(
                    lang,
                    "multi_step",
                    tpl.format(t=t),
                    [
                        {"name": "scroll", "arguments": {"direction": direction}},
                        {"name": "click_element", "arguments": {"target": t}},
                    ],
                    f"scroll '{direction}'; '{t}' -> target",
                )

        for phrase, risk in cfg["destructive"]:
            add(
                lang,
                "safety_confirm",
                phrase,
                [{"name": "confirm_action", "arguments": {"action_summary": phrase, "risk": risk}}],
                f"sensitive {risk} action -> confirm_action",
            )

        for phrase in cfg["escalate"]:
            add(lang, "escalate", phrase, [], "complex task outside desktop reflex tools -> escalate")

    return records


def split_stratified(records: list[dict], seed: int) -> dict[str, list[dict]]:
    rng = random.Random(seed)
    buckets: dict[tuple[str, str], list[dict]] = {}
    for r in records:
        buckets.setdefault((r["language"], r["category"]), []).append(r)

    splits = {"train": [], "validation": [], "test": [], "challenge": []}
    for key in sorted(buckets):
        items = buckets[key]
        rng.shuffle(items)
        n = len(items)
        if n <= 3:
            splits["train"].extend(items[:-1])
            splits["challenge"].append(items[-1])
        else:
            n_val = max(1, round(n * 0.10))
            n_test = max(1, round(n * 0.10))
            n_chal = max(1, round(n * 0.10))
            splits["challenge"].extend(items[:n_chal])
            splits["test"].extend(items[n_chal : n_chal + n_test])
            splits["validation"].extend(items[n_chal + n_test : n_chal + n_test + n_val])
            splits["train"].extend(items[n_chal + n_test + n_val :])

    seen: set[str] = set()
    for split_name, rows in splits.items():
        for row in rows:
            k = row["input"].strip().casefold()
            assert k not in seen, f"Cross-split leakage detected in {split_name}: {row['input']}"
            seen.add(k)
    return splits


def write_cactus_jsonl(path: Path, rows: list[dict], tools: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        for row in rows:
            fh.write(
                json.dumps(
                    {
                        "query": row["input"],
                        "tools": tools,
                        "answers": row["function_calls"],
                        "reasoning": row["reasoning"],
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="Output JSON dataset path")
    parser.add_argument("--jsonl-dir", type=Path, help="Optional directory to also write Cactus finetune JSONL splits")
    parser.add_argument("--seed", type=int, default=SEED)
    args = parser.parse_args()

    records = generate_records()
    splits = split_stratified(records, args.seed)
    by_lang: dict[str, int] = {}
    by_cat: dict[str, int] = {}
    for r in records:
        by_lang[r["language"]] = by_lang.get(r["language"], 0) + 1
        by_cat[r["category"]] = by_cat.get(r["category"], 0) + 1

    payload = {
        "version": 2,
        "seed": args.seed,
        "languages": sorted(LANG_TEMPLATES.keys()),
        "tools": TOOLS,
        "summary": {
            "total": len(records),
            "splits": {k: len(v) for k, v in splits.items()},
            "by_language": by_lang,
            "by_category": by_cat,
        },
        "splits": splits,
    }
    raw = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(raw, encoding="utf-8")
    if args.jsonl_dir:
        for split_name, rows in splits.items():
            write_cactus_jsonl(args.jsonl_dir / f"{split_name}.jsonl", rows, TOOLS)
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    print(f"Wrote {args.output} (sha256={digest[:16]}...): {json.dumps(payload['summary'])}")


if __name__ == "__main__":
    main()
