// Private pipe protocol: stdin is little-endian 16 kHz mono PCM16; EOF finalizes.
// stdout is length-prefixed UTF-8 cumulative text. An empty first frame means ready.
// Keep diagnostics on stderr so model output never becomes protocol data.
use std::collections::{BTreeMap, HashSet};
use std::env;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use tinyasr::{Event, Models, Options, Session, Word};
use tinyasr::lid::Model as LidModel;

const MAX_SAMPLES: usize = 16_000 * 300;
const MAX_FRAME_BYTES: usize = 100_000;
const CHUNK_SAMPLES: usize = 3_200; // 200 ms chunks at 16 kHz
const AUTO_SPEECH_TARGET_SAMPLES: usize = 24_000; // 1.5 s of VAD-verified speech
const AUTO_BUFFER_CAP_SAMPLES: usize = 64_000; // 4.0 s total audio ceiling before locking
const AUTO_MIN_SPEECH_SAMPLES: usize = 6_400; // 0.4 s speech minimum at ceiling
const AUTO_CHECK_STEP_SAMPLES: usize = 6_400; // re-check VAD every 0.4 s

fn emit(stdout: &mut io::StdoutLock<'_>, text: &str) -> io::Result<()> {
    let bytes = text.as_bytes();
    if bytes.len() > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "transcript frame exceeded protocol limit",
        ));
    }
    let header = (bytes.len() as u32).to_le_bytes();
    stdout.write_all(&header)?;
    stdout.write_all(bytes)?;
    stdout.flush()
}

fn format_words(committed: &[Word], open: &[Word], tail: &[Word]) -> String {
    let mut out = String::new();
    let mut has_prev = false;
    let mut prev_newline = false;
    for w in committed.iter().chain(open.iter()).chain(tail.iter()) {
        if w.text == "\n" || w.text == "\n\n" {
            if has_prev {
                out.push_str(&w.text);
                prev_newline = true;
            }
            continue;
        }
        if w.text.is_empty() {
            continue;
        }
        if has_prev && !prev_newline && !w.join {
            out.push(' ');
        }
        out.push_str(&w.text);
        has_prev = true;
        prev_newline = false;
    }
    out.trim().to_string()
}

struct TranscriptState {
    committed: Vec<Word>,
    open: Vec<Word>,
    tail: Vec<Word>,
    last_emitted: String,
}

impl TranscriptState {
    fn new() -> Self {
        Self {
            committed: Vec::new(),
            open: Vec::new(),
            tail: Vec::new(),
            last_emitted: String::new(),
        }
    }

    fn apply(&mut self, events: Vec<Event>) {
        for event in events {
            match event {
                Event::Commit(words) => {
                    self.committed.extend(words);
                    self.open.clear();
                    self.tail.clear();
                }
                Event::Replace(words) => {
                    self.committed = words;
                    self.open.clear();
                    self.tail.clear();
                }
                Event::Partial { open, tail } => {
                    self.open = open;
                    self.tail = tail;
                }
                Event::Eou { .. } => {}
            }
        }
    }

    fn emit_if_changed(&mut self, stdout: &mut io::StdoutLock<'_>) -> io::Result<()> {
        let next = format_words(&self.committed, &self.open, &self.tail);
        if next != self.last_emitted {
            emit(stdout, &next)?;
            self.last_emitted = next;
        }
        Ok(())
    }
}

struct AssetIndex {
    vad: PathBuf,
    lid: Option<PathBuf>,
    para: Option<PathBuf>,
    packs: Vec<(String, PathBuf, Vec<String>)>, // (stem, path, codes)
}

fn find_asset(dirs: &[PathBuf], filename: &str) -> Option<PathBuf> {
    for dir in dirs {
        let candidate = dir.join(filename);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn parse_pack_codes(stem: &str) -> Vec<String> {
    stem.split('-')
        .map(|part| part.trim().to_ascii_lowercase())
        .filter(|part| !part.is_empty())
        .collect()
}

fn discover_assets(bundled: &str, user: &str) -> Result<AssetIndex, String> {
    let mut dirs = Vec::new();
    // Prefer user-downloaded assets over bundled ones so updates/additions work seamlessly.
    if !user.is_empty() && user != "-" {
        let path = PathBuf::from(user);
        if path.is_dir() {
            dirs.push(path);
        }
    }
    if !bundled.is_empty() && bundled != "-" {
        let path = PathBuf::from(bundled);
        if path.is_dir() {
            dirs.push(path);
        }
    }
    if dirs.is_empty() {
        return Err("no TinyASR model directories found".to_string());
    }
    let vad = find_asset(&dirs, "silero_vad.onnx")
        .ok_or_else(|| "silero_vad.onnx is missing".to_string())?;
    let lid = find_asset(&dirs, "tinylid.bin");
    let para = find_asset(&dirs, "tinypar.tpar");

    let mut by_name: BTreeMap<String, PathBuf> = BTreeMap::new();
    for dir in &dirs {
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if path.extension().and_then(|e| e.to_str()) != Some("tzf") {
                continue;
            }
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                by_name.entry(name.to_string()).or_insert(path);
            }
        }
    }

    let mut packs: Vec<(String, PathBuf, Vec<String>)> = by_name
        .into_iter()
        .filter_map(|(name, path)| {
            let stem = name.strip_suffix(".tzf")?.to_string();
            let codes = parse_pack_codes(&stem);
            if codes.is_empty() {
                None
            } else {
                Some((stem, path, codes))
            }
        })
        .collect();

    // Put en-es-it-pt first so English prefers the primary Romance/English pack over en-ru-uk.
    packs.sort_by(|a, b| {
        let a_primary = a.0 == "en-es-it-pt";
        let b_primary = b.0 == "en-es-it-pt";
        b_primary.cmp(&a_primary).then_with(|| a.0.cmp(&b.0))
    });

    if packs.is_empty() {
        return Err("no .tzf language pack found".to_string());
    }

    Ok(AssetIndex {
        vad,
        lid,
        para,
        packs,
    })
}

fn normalize_requested_lang(requested: &str) -> Option<String> {
    let trimmed = requested.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed == "auto" {
        return None;
    }
    let base = trimmed.split(['-', '_']).next().unwrap_or(&trimmed);
    match base {
        // Norwegian Bokmal / Nynorsk map to TinyASR's "no" group (nl-sv-no-da-is-af.tzf).
        "nb" | "nn" => Some("no".to_string()),
        other => Some(other.to_string()),
    }
}

fn select_pack_for_lang<'a>(assets: &'a AssetIndex, lang: &str) -> Option<&'a Path> {
    let base = lang.split(['-', '_']).next().unwrap_or(lang).to_ascii_lowercase();
    for (_, path, codes) in &assets.packs {
        if codes.iter().any(|c| c == &base) {
            return Some(path.as_path());
        }
    }
    None
}

fn load_models(assets: &AssetIndex, pack_path: &Path, threads: usize) -> Result<Models, String> {
    let mut models = Models::load_file(pack_path, &assets.vad)
        .map_err(|e| format!("failed to load {}: {e}", pack_path.display()))?;
    if let Some(ref para) = assets.para {
        models
            .set_para_file(Some(para.as_path()))
            .map_err(|e| format!("failed to load {}: {e}", para.display()))?;
    }
    models.set_threads(threads);
    Ok(models)
}

fn all_candidate_codes(assets: &AssetIndex) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut list = Vec::new();
    for (_, _, codes) in &assets.packs {
        for code in codes {
            if seen.insert(code.clone()) {
                list.push(code.clone());
            }
        }
    }
    list
}

struct PcmReader<'a> {
    stdin: io::StdinLock<'a>,
    carry: Option<u8>,
    total_samples: usize,
    audible: bool,
    raw: Vec<u8>,
}

impl<'a> PcmReader<'a> {
    fn new(stdin: io::StdinLock<'a>) -> Self {
        Self {
            stdin,
            carry: None,
            total_samples: 0,
            audible: false,
            raw: vec![0u8; CHUNK_SAMPLES * 2],
        }
    }

    fn read_chunk(&mut self, out: &mut Vec<f32>) -> Result<bool, String> {
        out.clear();
        let n = self
            .stdin
            .read(&mut self.raw)
            .map_err(|e| format!("stdin read failed: {e}"))?;
        if n == 0 {
            if self.carry.is_some() {
                return Err("odd number of PCM bytes on stdin".to_string());
            }
            return Ok(false);
        }

        let mut i = 0;
        if let Some(prev) = self.carry.take() {
            let sample = i16::from_le_bytes([prev, self.raw[0]]);
            if sample != 0 {
                self.audible = true;
            }
            out.push(f32::from(sample) / 32768.0);
            i = 1;
        }
        while i + 1 < n {
            let sample = i16::from_le_bytes([self.raw[i], self.raw[i + 1]]);
            if sample != 0 {
                self.audible = true;
            }
            out.push(f32::from(sample) / 32768.0);
            i += 2;
        }
        if i < n {
            self.carry = Some(self.raw[i]);
        }

        self.total_samples += out.len();
        if self.total_samples > MAX_SAMPLES {
            return Err("recording exceeded maximum duration".to_string());
        }
        Ok(true)
    }
}

fn run_explicit(
    assets: &AssetIndex,
    lang: &str,
    threads: usize,
    reader: &mut PcmReader<'_>,
    stdout: &mut io::StdoutLock<'_>,
) -> Result<(), String> {
    let pack = select_pack_for_lang(assets, lang)
        .ok_or_else(|| format!("no TinyASR language pack installed for '{lang}'"))?;
    let models = load_models(assets, pack, threads)?;
    let mut session = Session::new(&models, lang, Options::default())?;
    emit(stdout, "").map_err(|e| format!("stdout write failed: {e}"))?;

    let mut state = TranscriptState::new();
    let mut chunk = Vec::with_capacity(CHUNK_SAMPLES);
    while reader.read_chunk(&mut chunk)? {
        if chunk.is_empty() {
            continue;
        }
        let events = session.push(&chunk);
        state.apply(events);
        state
            .emit_if_changed(stdout)
            .map_err(|e| format!("stdout write failed: {e}"))?;
    }

    if reader.audible {
        let events = session.finish();
        state.apply(events);
        state
            .emit_if_changed(stdout)
            .map_err(|e| format!("stdout write failed: {e}"))?;
    }
    Ok(())
}

fn detect_language(lid: &LidModel, audio: &[f32], candidates: &[String]) -> String {
    let refs: Vec<&str> = candidates.iter().map(String::as_str).collect();
    if let Some((lang, _p)) = lid.detect(audio, &refs) {
        return lang;
    }
    if candidates.iter().any(|c| c == "en") {
        "en".to_string()
    } else {
        candidates
            .first()
            .cloned()
            .unwrap_or_else(|| "en".to_string())
    }
}

fn run_auto(
    assets: &AssetIndex,
    threads: usize,
    reader: &mut PcmReader<'_>,
    stdout: &mut io::StdoutLock<'_>,
) -> Result<(), String> {
    let candidates = all_candidate_codes(assets);
    if candidates.len() <= 1 || assets.lid.is_none() {
        let fallback = candidates
            .first()
            .map(String::as_str)
            .unwrap_or("en");
        return run_explicit(assets, fallback, threads, reader, stdout);
    }

    let lid_path = assets.lid.as_ref().unwrap();
    let mut lid = LidModel::from_file(lid_path)
        .map_err(|e| format!("failed to load {}: {e}", lid_path.display()))?;
    let vad_bytes = fs::read(&assets.vad)
        .map_err(|e| format!("failed to read {}: {e}", assets.vad.display()))?;
    lid.set_vad(&vad_bytes)
        .map_err(|e| format!("failed to configure tinylid VAD: {e}"))?;
    lid.set_threads(threads);

    emit(stdout, "").map_err(|e| format!("stdout write failed: {e}"))?;

    let mut buffer: Vec<f32> = Vec::new();
    let mut chunk = Vec::with_capacity(CHUNK_SAMPLES);
    let mut next_check_at = 16_000usize;
    let mut chosen_lang: Option<String> = None;

    while reader.read_chunk(&mut chunk)? {
        if chunk.is_empty() {
            continue;
        }
        buffer.extend_from_slice(&chunk);
        if buffer.len() >= next_check_at {
            next_check_at = buffer.len() + AUTO_CHECK_STEP_SAMPLES;
            let speech_len = lid.speech(&buffer).map_or(0, |s| s.len());
            if speech_len >= AUTO_SPEECH_TARGET_SAMPLES
                || (buffer.len() >= AUTO_BUFFER_CAP_SAMPLES
                    && speech_len >= AUTO_MIN_SPEECH_SAMPLES)
            {
                chosen_lang = Some(detect_language(&lid, &buffer, &candidates));
                break;
            }
        }
    }

    let reached_eof = chosen_lang.is_none();
    if reached_eof && !reader.audible {
        return Ok(());
    }

    let lang = chosen_lang.unwrap_or_else(|| detect_language(&lid, &buffer, &candidates));
    drop(lid);

    let pack = select_pack_for_lang(assets, &lang)
        .ok_or_else(|| format!("no TinyASR language pack installed for detected '{lang}'"))?;
    let models = load_models(assets, pack, threads)?;
    let mut session = Session::new(&models, &lang, Options::default())?;
    let mut state = TranscriptState::new();

    for piece in buffer.chunks(CHUNK_SAMPLES) {
        let events = session.push(piece);
        state.apply(events);
        state
            .emit_if_changed(stdout)
            .map_err(|e| format!("stdout write failed: {e}"))?;
    }
    buffer.clear();
    buffer.shrink_to_fit();

    if !reached_eof {
        while reader.read_chunk(&mut chunk)? {
            if chunk.is_empty() {
                continue;
            }
            let events = session.push(&chunk);
            state.apply(events);
            state
                .emit_if_changed(stdout)
                .map_err(|e| format!("stdout write failed: {e}"))?;
        }
    }

    if reader.audible {
        let events = session.finish();
        state.apply(events);
        state
            .emit_if_changed(stdout)
            .map_err(|e| format!("stdout write failed: {e}"))?;
    }
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    if args.len() != 5 {
        return ExitCode::from(2);
    }
    let bundled_dir = &args[1];
    let user_dir = &args[2];
    let requested_lang = &args[3];
    let threads = args[4].parse::<usize>().unwrap_or(1).clamp(1, 8);

    let assets = match discover_assets(bundled_dir, user_dir) {
        Ok(assets) => assets,
        Err(reason) => {
            eprintln!("Could not load TinyASR models: {reason}");
            return ExitCode::from(1);
        }
    };

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = PcmReader::new(stdin.lock());
    let mut out = stdout.lock();

    let result = match normalize_requested_lang(requested_lang) {
        Some(lang) => run_explicit(&assets, &lang, threads, &mut reader, &mut out),
        None => run_auto(&assets, threads, &mut reader, &mut out),
    };

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(reason) => {
            eprintln!("Could not load TinyASR models: {reason}");
            ExitCode::from(1)
        }
    }
}
