// C-ABI wrapper around Telegram TinyASR for iOS (staticlib) and Android (cdylib).
// Zero external Cargo dependencies; compiles strictly offline alongside the pinned tinyasr crate.
use std::collections::{BTreeMap, HashSet};
use std::ffi::{CStr, c_char, c_int};
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::slice;

use tinyasr::lid::Model as LidModel;
use tinyasr::{Event, Models, Options, Session, Word};

const MAX_SAMPLES: usize = 16_000 * 300;
const CHUNK_SAMPLES: usize = 3_200; // 200 ms at 16 kHz
const AUTO_SPEECH_TARGET_SAMPLES: usize = 24_000; // 1.5 s of VAD-verified speech
const AUTO_BUFFER_CAP_SAMPLES: usize = 64_000; // 4.0 s ceiling before locking language
const AUTO_MIN_SPEECH_SAMPLES: usize = 6_400; // 0.4 s minimum speech at ceiling
const AUTO_CHECK_STEP_SAMPLES: usize = 6_400; // re-check VAD every 0.4 s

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

    fn take_updated(&mut self) -> Option<String> {
        let next = format_words(&self.committed, &self.open, &self.tail);
        if next != self.last_emitted {
            self.last_emitted = next.clone();
            Some(next)
        } else {
            None
        }
    }

    fn current_text(&self) -> String {
        format_words(&self.committed, &self.open, &self.tail)
    }
}

struct AssetIndex {
    vad: PathBuf,
    lid: Option<PathBuf>,
    para: Option<PathBuf>,
    packs: Vec<(String, PathBuf, Vec<String>)>,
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

fn normalize_lang(raw: &str) -> Option<String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed == "auto" {
        return None;
    }
    let base = trimmed.split(['-', '_']).next().unwrap_or(&trimmed);
    match base {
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

fn candidate_codes(assets: &AssetIndex, allowed_csv: &str) -> Vec<String> {
    let allowed: HashSet<String> = allowed_csv
        .split(',')
        .filter_map(normalize_lang)
        .collect();
    let mut seen = HashSet::new();
    let mut filtered = Vec::new();
    let mut all = Vec::new();
    for (_, _, codes) in &assets.packs {
        for code in codes {
            if seen.insert(code.clone()) {
                all.push(code.clone());
                if allowed.is_empty() || allowed.contains(code) {
                    filtered.push(code.clone());
                }
            }
        }
    }
    if filtered.is_empty() {
        all
    } else {
        filtered
    }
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

/// Self-referential owner: `session` borrows `models`; Drop guarantees `session` drops first.
struct ActiveAsr {
    session: Option<Session<'static>>,
    models: *mut Models,
}

impl ActiveAsr {
    fn new(assets: &AssetIndex, lang: &str, threads: usize) -> Result<Self, String> {
        let pack = select_pack_for_lang(assets, lang)
            .ok_or_else(|| format!("no TinyASR language pack installed for '{lang}'"))?;
        let models = load_models(assets, pack, threads)?;
        let models_ptr = Box::into_raw(Box::new(models));
        let session_result = unsafe {
            let models_ref: &'static Models = &*models_ptr;
            Session::new(models_ref, lang, Options::default())
        };
        match session_result {
            Ok(session) => Ok(Self {
                session: Some(session),
                models: models_ptr,
            }),
            Err(err) => {
                unsafe { drop(Box::from_raw(models_ptr)) };
                Err(err)
            }
        }
    }

    fn push(&mut self, samples: &[f32]) -> Vec<Event> {
        match self.session.as_mut() {
            Some(session) => session.push(samples),
            None => Vec::new(),
        }
    }

    fn finish(&mut self) -> Vec<Event> {
        match self.session.as_mut() {
            Some(session) => session.finish(),
            None => Vec::new(),
        }
    }
}

impl Drop for ActiveAsr {
    fn drop(&mut self) {
        self.session.take();
        if !self.models.is_null() {
            unsafe { drop(Box::from_raw(self.models)) };
            self.models = std::ptr::null_mut();
        }
    }
}

enum EngineMode {
    Active(ActiveAsr),
    AutoDetect {
        lid: LidModel,
        candidates: Vec<String>,
        buffer: Vec<f32>,
        next_check_at: usize,
    },
}

pub struct DovoTinyAsrSession {
    assets: AssetIndex,
    threads: usize,
    mode: Option<EngineMode>,
    state: TranscriptState,
    total_samples: usize,
    audible: bool,
    finished: bool,
}

impl DovoTinyAsrSession {
    fn create(
        bundled_dir: &str,
        user_dir: &str,
        requested_lang: &str,
        allowed_langs_csv: &str,
        threads: usize,
    ) -> Result<Self, String> {
        let assets = discover_assets(bundled_dir, user_dir)?;
        let mode = match normalize_lang(requested_lang) {
            Some(lang) => EngineMode::Active(ActiveAsr::new(&assets, &lang, threads)?),
            None => {
                let candidates = candidate_codes(&assets, allowed_langs_csv);
                if candidates.len() <= 1 || assets.lid.is_none() {
                    let fallback = candidates.first().map(String::as_str).unwrap_or("en");
                    EngineMode::Active(ActiveAsr::new(&assets, fallback, threads)?)
                } else {
                    let lid_path = assets.lid.as_ref().unwrap();
                    let mut lid = LidModel::from_file(lid_path)
                        .map_err(|e| format!("failed to load {}: {e}", lid_path.display()))?;
                    let vad_bytes = fs::read(&assets.vad)
                        .map_err(|e| format!("failed to read {}: {e}", assets.vad.display()))?;
                    lid.set_vad(&vad_bytes)
                        .map_err(|e| format!("failed to configure tinylid VAD: {e}"))?;
                    lid.set_threads(threads);
                    EngineMode::AutoDetect {
                        lid,
                        candidates,
                        buffer: Vec::with_capacity(AUTO_BUFFER_CAP_SAMPLES),
                        next_check_at: 16_000,
                    }
                }
            }
        };

        Ok(Self {
            assets,
            threads,
            mode: Some(mode),
            state: TranscriptState::new(),
            total_samples: 0,
            audible: false,
            finished: false,
        })
    }

    fn feed(&mut self, pcm16: &[i16]) -> Result<Option<String>, String> {
        if self.finished {
            return Err("TinyASR session already finished".to_string());
        }
        if pcm16.is_empty() {
            return Ok(None);
        }
        self.total_samples += pcm16.len();
        if self.total_samples > MAX_SAMPLES {
            return Err("recording exceeded maximum duration".to_string());
        }

        let mut samples = Vec::with_capacity(pcm16.len());
        for &s in pcm16 {
            if s != 0 {
                self.audible = true;
            }
            samples.push(f32::from(s) / 32768.0);
        }

        let transition_lang = match self.mode.as_mut() {
            Some(EngineMode::Active(asr)) => {
                for piece in samples.chunks(CHUNK_SAMPLES) {
                    let events = asr.push(piece);
                    self.state.apply(events);
                }
                return Ok(self.state.take_updated());
            }
            Some(EngineMode::AutoDetect {
                lid,
                candidates,
                buffer,
                next_check_at,
            }) => {
                buffer.extend_from_slice(&samples);
                if buffer.len() >= *next_check_at {
                    *next_check_at = buffer.len() + AUTO_CHECK_STEP_SAMPLES;
                    let speech_len = lid.speech(buffer).map_or(0, |s| s.len());
                    if speech_len >= AUTO_SPEECH_TARGET_SAMPLES
                        || (buffer.len() >= AUTO_BUFFER_CAP_SAMPLES
                            && speech_len >= AUTO_MIN_SPEECH_SAMPLES)
                    {
                        Some(detect_language(lid, buffer, candidates))
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
            None => return Err("TinyASR session is not active".to_string()),
        };

        if let Some(lang) = transition_lang {
            let buffered = match self.mode.take() {
                Some(EngineMode::AutoDetect { buffer, .. }) => buffer,
                _ => Vec::new(),
            };
            let mut asr = ActiveAsr::new(&self.assets, &lang, self.threads)?;
            for piece in buffered.chunks(CHUNK_SAMPLES) {
                let events = asr.push(piece);
                self.state.apply(events);
            }
            self.mode = Some(EngineMode::Active(asr));
            return Ok(self.state.take_updated());
        }

        Ok(None)
    }

    fn finish(&mut self) -> Result<String, String> {
        if self.finished {
            return Ok(self.state.current_text());
        }
        self.finished = true;
        if !self.audible {
            self.mode = None;
            return Ok(String::new());
        }

        match self.mode.take() {
            Some(EngineMode::Active(mut asr)) => {
                let events = asr.finish();
                self.state.apply(events);
                Ok(self.state.current_text())
            }
            Some(EngineMode::AutoDetect {
                lid,
                candidates,
                buffer,
                ..
            }) => {
                let lang = detect_language(&lid, &buffer, &candidates);
                drop(lid);
                let mut asr = ActiveAsr::new(&self.assets, &lang, self.threads)?;
                for piece in buffer.chunks(CHUNK_SAMPLES) {
                    let events = asr.push(piece);
                    self.state.apply(events);
                }
                let events = asr.finish();
                self.state.apply(events);
                Ok(self.state.current_text())
            }
            None => Ok(self.state.current_text()),
        }
    }
}

unsafe fn read_cstr<'a>(ptr: *const c_char) -> &'a str {
    if ptr.is_null() {
        return "";
    }
    CStr::from_ptr(ptr).to_str().unwrap_or("")
}

unsafe fn write_bytes(text: &str, buf: *mut c_char, buf_len: usize) -> c_int {
    if buf.is_null() || buf_len == 0 {
        return 0;
    }
    let bytes = text.as_bytes();
    let max_copy = buf_len.saturating_sub(1);
    let mut copy_len = bytes.len().min(max_copy);
    // Avoid slicing in the middle of a multi-byte UTF-8 sequence.
    while copy_len > 0 && !text.is_char_boundary(copy_len) {
        copy_len -= 1;
    }
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), buf as *mut u8, copy_len);
    *(buf.add(copy_len)) = 0;
    copy_len as c_int
}

#[no_mangle]
pub unsafe extern "C" fn dovo_tinyasr_session_create(
    bundled_dir: *const c_char,
    user_dir: *const c_char,
    requested_lang: *const c_char,
    allowed_langs_csv: *const c_char,
    threads: c_int,
    err_buf: *mut c_char,
    err_buf_len: usize,
) -> *mut DovoTinyAsrSession {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let bundled = read_cstr(bundled_dir);
        let user = read_cstr(user_dir);
        let lang = read_cstr(requested_lang);
        let allowed = read_cstr(allowed_langs_csv);
        let clamped_threads = (threads as isize).clamp(1, 8) as usize;
        DovoTinyAsrSession::create(bundled, user, lang, allowed, clamped_threads)
    }));

    match result {
        Ok(Ok(session)) => Box::into_raw(Box::new(session)),
        Ok(Err(err)) => {
            write_bytes(&err, err_buf, err_buf_len);
            std::ptr::null_mut()
        }
        Err(_) => {
            write_bytes("TinyASR panicked during initialization", err_buf, err_buf_len);
            std::ptr::null_mut()
        }
    }
}

/// Returns >0 (byte length written to out_buf) on transcript update, 0 if unchanged, -1 on error.
#[no_mangle]
pub unsafe extern "C" fn dovo_tinyasr_session_feed(
    session: *mut DovoTinyAsrSession,
    pcm16: *const i16,
    num_samples: usize,
    out_buf: *mut c_char,
    out_buf_len: usize,
    err_buf: *mut c_char,
    err_buf_len: usize,
) -> c_int {
    if session.is_null() {
        write_bytes("null TinyASR session", err_buf, err_buf_len);
        return -1;
    }
    if pcm16.is_null() || num_samples == 0 {
        return 0;
    }
    let result = catch_unwind(AssertUnwindSafe(|| {
        let handle = &mut *session;
        let samples = slice::from_raw_parts(pcm16, num_samples);
        handle.feed(samples)
    }));

    match result {
        Ok(Ok(Some(text))) => write_bytes(&text, out_buf, out_buf_len),
        Ok(Ok(None)) => 0,
        Ok(Err(err)) => {
            write_bytes(&err, err_buf, err_buf_len);
            -1
        }
        Err(_) => {
            write_bytes("TinyASR panicked while feeding audio", err_buf, err_buf_len);
            -1
        }
    }
}

/// Finalizes the session and writes the final UTF-8 transcript to out_buf. Returns >=0 bytes, or -1 on error.
#[no_mangle]
pub unsafe extern "C" fn dovo_tinyasr_session_finish(
    session: *mut DovoTinyAsrSession,
    out_buf: *mut c_char,
    out_buf_len: usize,
    err_buf: *mut c_char,
    err_buf_len: usize,
) -> c_int {
    if session.is_null() {
        write_bytes("null TinyASR session", err_buf, err_buf_len);
        return -1;
    }
    let result = catch_unwind(AssertUnwindSafe(|| {
        let handle = &mut *session;
        handle.finish()
    }));

    match result {
        Ok(Ok(text)) => write_bytes(&text, out_buf, out_buf_len),
        Ok(Err(err)) => {
            write_bytes(&err, err_buf, err_buf_len);
            -1
        }
        Err(_) => {
            write_bytes("TinyASR panicked while finalizing audio", err_buf, err_buf_len);
            -1
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn dovo_tinyasr_session_destroy(session: *mut DovoTinyAsrSession) {
    if session.is_null() {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        drop(Box::from_raw(session));
    }));
}
