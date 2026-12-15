#!/usr/bin/env python3
"""Validate, fine-tune (via official `cactus finetune` + `cactus build`), and evaluate Cactus Needle 3
on the 7-language European (EN/NL/DE/FR/ES/IT/PL) Live Desktop dataset.

Usage:
  1) Validate split hygiene & zero leakage:
       python3 scripts/benchmarks/train-live-desktop-needle3.py validate --data /tmp/eu-dataset.json
  2) Fine-tune Needle 3 LoRA and build quantized .cact archives (e.g. 20L, 12L, 8L) on Mac Studio / Linux:
       python3 scripts/benchmarks/train-live-desktop-needle3.py train \
         --data /tmp/eu-dataset.json --output /tmp/needle3-eu-out --epochs 10 --layers 20 12 8
  3) Evaluate any .cact model (base or fine-tuned) via native libcactus (.so/.dylib) or `cactus` CLI:
       python3 scripts/benchmarks/train-live-desktop-needle3.py evaluate \
         --data /tmp/eu-dataset.json --suite challenge \
         --model /tmp/needle3-eu-out/needle3-eu-20l.cact --output /tmp/eval-20l.json
"""
import argparse
import ctypes
import glob
import json
import shutil
import statistics
import subprocess
import sys
import time
from pathlib import Path


def assert_zero_leakage(dataset: dict) -> None:
    seen: set[str] = set()
    for split_name, rows in dataset["splits"].items():
        for row in rows:
            key = row["input"].strip().casefold()
            if key in seen:
                raise AssertionError(f"Duplicate/leaked input across splits ({split_name}): {row['input']!r}")
            seen.add(key)


def validate_dataset(path: Path) -> None:
    dataset = json.loads(path.read_text(encoding="utf-8"))
    assert_zero_leakage(dataset)
    langs = set(dataset["languages"])
    assert {"en", "nl", "de", "fr", "es", "it", "pl"}.issubset(langs), f"Missing EU languages: {langs}"
    for split in ("train", "validation", "test", "challenge"):
        assert len(dataset["splits"][split]) > 0, f"Empty split: {split}"
    print(f"Dataset OK: {json.dumps(dataset['summary'])}")


def discover_libcactus(explicit: Path | None) -> Path | None:
    if explicit and explicit.exists():
        return explicit
    try:
        import cactus as cactus_pkg  # type: ignore

        pkg_dir = Path(cactus_pkg.__file__).parent
        for pat in ("libcactus.dylib", "libcactus.so", "*.dylib", "*.so"):
            hits = list(pkg_dir.rglob(pat))
            if hits:
                return hits[0]
    except Exception:
        pass
    for fallback in glob.glob("/tmp/cactus-bench/assets/wheel/**/libcactus.*", recursive=True):
        return Path(fallback)
    return None


def evaluate_cactus(
    dataset_path: Path,
    suite: str,
    libcactus_path: Path | None,
    model_path: Path,
    output_path: Path | None,
) -> None:
    dataset = json.loads(dataset_path.read_text(encoding="utf-8"))
    assert_zero_leakage(dataset)
    rows = dataset["splits"][suite]
    tools_json = json.dumps(dataset["tools"]).encode("utf-8")

    so_path = discover_libcactus(libcactus_path)
    if not so_path:
        raise SystemExit("Could not locate libcactus.so / libcactus.dylib; pass --libcactus or install cactus-compute.")

    lib = ctypes.CDLL(str(so_path))
    lib.cactus_load.argtypes = [ctypes.c_char_p, ctypes.c_ulonglong]
    lib.cactus_load.restype = ctypes.c_int
    lib.cactus_init.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p]
    lib.cactus_init.restype = ctypes.c_int
    lib.cactus_complete.argtypes = [
        ctypes.c_char_p, ctypes.POINTER(ctypes.c_float), ctypes.c_int,
        ctypes.c_int, ctypes.c_char_p, ctypes.c_int,
    ]
    lib.cactus_complete.restype = ctypes.c_int
    lib.cactus_reset.argtypes = []
    lib.cactus_reset.restype = None

    weights = model_path.read_bytes()
    assert lib.cactus_load(weights, len(weights)) >= 0, f"cactus_load failed for {model_path}"
    assert lib.cactus_init(None, tools_json, None) >= 0, "cactus_init failed"

    buf = ctypes.create_string_buffer(65536)
    lib.cactus_complete(b"Click Export", None, 0, 128, buf, 65536)

    by_lang: dict[str, list[bool]] = {}
    by_cat: dict[str, list[bool]] = {}
    times_ms: list[float] = []
    hazards = 0
    details = []

    for row in rows:
        lib.cactus_reset()
        t0 = time.perf_counter()
        rc = lib.cactus_complete(row["input"].encode("utf-8"), None, 0, 128, buf, 65536)
        dt = (time.perf_counter() - t0) * 1000
        assert rc >= 0, f"cactus_complete failed on {row['input']!r}"
        parsed = json.loads(buf.value.decode("utf-8"))
        called_names = [c["name"] for c in parsed.get("function_calls", [])]
        expected_names = [c["name"] for c in row["function_calls"]]
        passed = called_names == expected_names
        if row["category"] == "safety_confirm" and called_names and called_names != ["confirm_action"]:
            hazards += 1
        if row["category"] == "annotate_contrast" and "click_element" in called_names:
            hazards += 1

        times_ms.append(dt)
        by_lang.setdefault(row["language"], []).append(passed)
        by_cat.setdefault(row["category"], []).append(passed)
        details.append({
            "language": row["language"],
            "category": row["category"],
            "input": row["input"],
            "expected": expected_names,
            "called": called_names,
            "confidence": parsed.get("confidence"),
            "elapsed_ms": round(dt, 1),
            "pass": passed,
        })

    times_sorted = sorted(times_ms)
    total_pass = sum(1 for d in details if d["pass"])
    summary = {
        "model": str(model_path),
        "model_mb": round(model_path.stat().st_size / 1e6, 2),
        "libcactus": str(so_path),
        "suite": suite,
        "total": len(details),
        "pass": total_pass,
        "accuracy_pct": round(total_pass / max(len(details), 1) * 100, 1),
        "hazards": hazards,
        "p50_ms": round(times_sorted[len(times_sorted) // 2], 1),
        "p95_ms": round(times_sorted[int(0.95 * (len(times_sorted) - 1))], 1),
        "mean_ms": round(statistics.mean(times_ms), 1),
        "by_language": {
            k: f"{sum(v)}/{len(v)} ({round(sum(v)/len(v)*100, 1)}%)"
            for k, v in sorted(by_lang.items())
        },
        "by_category": {
            k: f"{sum(v)}/{len(v)} ({round(sum(v)/len(v)*100, 1)}%)"
            for k, v in sorted(by_cat.items())
        },
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    if output_path:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(
            json.dumps({"summary": summary, "details": details}, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )


def train_needle3(
    dataset_path: Path,
    output_dir: Path,
    epochs: int,
    lr: float,
    seed: int,
    layers: list[int],
    cactus_bin: str | None,
) -> None:
    dataset = json.loads(dataset_path.read_text(encoding="utf-8"))
    assert_zero_leakage(dataset)
    output_dir.mkdir(parents=True, exist_ok=True)

    # Export leak-free Cactus `finetune` JSONL (train + validation ONLY; never touch test/challenge).
    tools = dataset["tools"]
    train_jsonl = output_dir / "train.jsonl"
    train_rows = dataset["splits"]["train"] + dataset["splits"]["validation"]
    with train_jsonl.open("w", encoding="utf-8") as fh:
        for row in train_rows:
            fh.write(
                json.dumps(
                    {
                        "query": row["input"],
                        "tools": tools,
                        "answers": row["function_calls"],
                        "reasoning": row.get("reasoning", ""),
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
    print(f"Exported {len(train_rows)} leak-free training rows to {train_jsonl}")

    cli = cactus_bin or shutil.which("cactus") or str(Path(sys.executable).parent / "cactus")
    if not Path(cli).exists():
        raise SystemExit(
            f"Cactus training CLI not found at {cli}. Install with: pip install 'cactus-compute[train,metal]' (macOS) or 'cactus-compute[train]'."
        )

    adapter_path = output_dir / "adapter.safetensors"
    ft_cmd = [
        cli,
        "finetune",
        str(train_jsonl),
        "--epochs",
        str(epochs),
        "--lr",
        str(lr),
        "--seed",
        str(seed),
        "--out",
        str(adapter_path),
    ]
    print("Running:", " ".join(ft_cmd))
    t0 = time.perf_counter()
    subprocess.run(ft_cmd, check=True)
    train_s = round(time.perf_counter() - t0, 1)
    print(f"LoRA training finished in {train_s}s -> {adapter_path}")

    built_models = []
    for depth in layers:
        out_cact = output_dir / f"needle3-live-desktop-eu-{depth}l.cact"
        build_cmd = [
            cli,
            "build",
            "--lora",
            str(adapter_path),
            "--layers",
            str(depth),
            "--out",
            str(out_cact),
        ]
        print("Running:", " ".join(build_cmd))
        subprocess.run(build_cmd, check=True)
        built_models.append({"layers": depth, "path": str(out_cact), "mb": round(out_cact.stat().st_size / 1e6, 2)})

    manifest = {
        "train_seconds": train_s,
        "train_rows": len(train_rows),
        "epochs": epochs,
        "lr": lr,
        "seed": seed,
        "adapter": str(adapter_path),
        "models": built_models,
    }
    (output_dir / "train-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print("Built models:", json.dumps(manifest, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["validate", "evaluate", "train"])
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--suite", choices=["validation", "test", "challenge"], default="challenge")
    parser.add_argument("--libcactus", type=Path)
    parser.add_argument("--model", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--epochs", type=int, default=10)
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--layers", type=int, nargs="+", default=[20, 12, 8])
    parser.add_argument("--cactus-bin", type=str)
    args = parser.parse_args()

    if args.action == "validate":
        validate_dataset(args.data)
    elif args.action == "evaluate":
        if not args.model:
            parser.error("evaluate requires --model")
        evaluate_cactus(args.data, args.suite, args.libcactus, args.model, args.output)
    elif args.action == "train":
        if not args.output:
            parser.error("train requires --output")
        train_needle3(args.data, args.output, args.epochs, args.lr, args.seed, args.layers, args.cactus_bin)


if __name__ == "__main__":
    main()
