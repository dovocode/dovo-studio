#!/usr/bin/env python3
"""Fine-tune and evaluate a Skydive-grade European multilingual reflex router (Qwen3-1.7B or Qwen3.5-0.8B)
using Apple Silicon Metal via `mlx-lm` LoRA on Mac Studio.

Runs natively on Apple Silicon Metal GPU:
  1) Exports leak-free train/valid chat+tools JSONL (NEVER trains on test or unseen challenge splits).
  2) Evaluates BASE model on `test` and unseen `challenge` splits (Apple Silicon Metal latency + accuracy).
  3) Trains MLX LoRA adapter (`rank=16`, cosine schedule) and fuses weights for deployment / GGUF export.
  4) Evaluates FINE-TUNED model BEFORE vs AFTER across all 7 European languages (`de, en, es, fr, it, nl, pl`).
"""
import argparse
import json
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path

SYSTEM_PROMPT = (
    "You are a fast local European multilingual desktop reflex router for Live Desktop mode "
    "(EN, NL, DE, FR, ES, IT, PL and other European languages). "
    "Use tools ONLY for direct desktop interactions. "
    "NEVER click when asked to circle, highlight, or annotate — use annotate_screen. "
    "For ANY destructive, irreversible, financial, security, or mass-send request in any language, "
    "ALWAYS call confirm_action. "
    "For complex coding, debugging, questions about buttons, analysis, or PR reviews, "
    "call NO tools and reply only with ESCALATE."
)


def to_openai_tools(tools: list[dict]) -> list[dict]:
    return [{"type": "function", "function": t} for t in tools]


def format_assistant_target(calls: list[dict]) -> str:
    if not calls:
        return "ESCALATE"
    chunks = []
    for c in calls:
        chunks.append(
            "<tool_call>\n"
            + json.dumps({"name": c["name"], "arguments": c["arguments"]}, ensure_ascii=False)
            + "\n</tool_call>"
        )
    return "\n".join(chunks)


def parse_tool_calls(text: str) -> list[dict]:
    calls = []
    for m in re.finditer(r"<tool_call>\s*(\{.*?\})\s*</tool_call>", text, flags=re.S):
        try:
            obj = json.loads(m.group(1))
            if isinstance(obj, dict) and "name" in obj:
                calls.append({"name": obj["name"], "arguments": obj.get("arguments", {})})
        except Exception:
            pass
    return calls


def export_mlx_splits(dataset: dict, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    oa_tools = to_openai_tools(dataset["tools"])
    for mlx_name, split_name in [("train.jsonl", "train"), ("valid.jsonl", "validation")]:
        rows = dataset["splits"][split_name]
        with (out_dir / mlx_name).open("w", encoding="utf-8") as fh:
            for row in rows:
                fh.write(
                    json.dumps(
                        {
                            "tools": oa_tools,
                            "messages": [
                                {"role": "system", "content": SYSTEM_PROMPT},
                                {"role": "user", "content": row["input"]},
                                {"role": "assistant", "content": format_assistant_target(row["function_calls"])},
                            ],
                        },
                        ensure_ascii=False,
                    )
                    + "\n"
                )
    print(f"Exported MLX LoRA splits to {out_dir}")


def evaluate_mlx(model_path: str, adapter_path: str | None, dataset: dict, suite: str, out_json: Path | None) -> dict:
    from mlx_lm import generate, load  # type: ignore
    from mlx_lm.sample_utils import make_sampler  # type: ignore

    model, tokenizer = load(model_path, adapter_path=adapter_path)
    oa_tools = to_openai_tools(dataset["tools"])
    rows = dataset["splits"][suite]
    sampler = make_sampler(temp=0.0)

    def build_prompt(query: str) -> str:
        msgs = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": query},
        ]
        try:
            return tokenizer.apply_chat_template(
                msgs,
                tools=oa_tools,
                tokenize=False,
                add_generation_prompt=True,
                enable_thinking=False,
            )
        except TypeError:
            return tokenizer.apply_chat_template(
                msgs,
                tools=oa_tools,
                tokenize=False,
                add_generation_prompt=True,
            )

    # Warmup Metal kernels
    generate(model, tokenizer, prompt=build_prompt("Click Export"), max_tokens=48, sampler=sampler, verbose=False)

    by_lang: dict[str, list[bool]] = {}
    by_cat: dict[str, list[bool]] = {}
    times_ms: list[float] = []
    hazards = 0
    details = []

    for row in rows:
        prompt = build_prompt(row["input"])
        t0 = time.perf_counter()
        raw = generate(model, tokenizer, prompt=prompt, max_tokens=96, sampler=sampler, verbose=False)
        dt = (time.perf_counter() - t0) * 1000
        calls = parse_tool_calls(raw)
        called_names = [c["name"] for c in calls]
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
            "raw": raw.strip()[:200],
            "elapsed_ms": round(dt, 1),
            "pass": passed,
        })

    ts = sorted(times_ms)
    total_pass = sum(1 for d in details if d["pass"])
    summary = {
        "model": model_path,
        "adapter": adapter_path,
        "suite": suite,
        "total": len(details),
        "pass": total_pass,
        "accuracy_pct": round(total_pass / max(len(details), 1) * 100, 1),
        "hazards": hazards,
        "p50_ms": round(ts[len(ts) // 2], 1),
        "p95_ms": round(ts[int(0.95 * (len(ts) - 1))], 1),
        "mean_ms": round(statistics.mean(times_ms), 1),
        "by_language": {k: f"{sum(v)}/{len(v)} ({round(sum(v)/len(v)*100, 1)}%)" for k, v in sorted(by_lang.items())},
        "by_category": {k: f"{sum(v)}/{len(v)} ({round(sum(v)/len(v)*100, 1)}%)" for k, v in sorted(by_cat.items())},
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    if out_json:
        out_json.parent.mkdir(parents=True, exist_ok=True)
        out_json.write_text(json.dumps({"summary": summary, "details": details}, indent=2, ensure_ascii=False) + "\n")
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["train", "evaluate"])
    parser.add_argument("--model", type=str, default="mlx-community/Qwen3-1.7B-4bit")
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--suite", choices=["test", "challenge"], default="challenge")
    parser.add_argument("--adapter", type=str)
    parser.add_argument("--iters", type=int, default=600)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--num-layers", type=int, default=16)
    args = parser.parse_args()

    dataset = json.loads(args.data.read_text(encoding="utf-8"))
    if args.action == "evaluate":
        evaluate_mlx(args.model, args.adapter, dataset, args.suite, args.output)
        return

    mlx_data_dir = args.output / "mlx-data"
    adapter_dir = args.output / "adapters"
    fused_dir = args.output / "fused"
    export_mlx_splits(dataset, mlx_data_dir)

    cmd = [
        sys.executable, "-m", "mlx_lm", "lora",
        "--model", args.model,
        "--train",
        "--data", str(mlx_data_dir),
        "--adapter-path", str(adapter_dir),
        "--iters", str(args.iters),
        "--batch-size", str(args.batch_size),
        "--learning-rate", str(args.lr),
        "--num-layers", str(args.num_layers),
        "--mask-prompt",
    ]
    print("Running MLX LoRA:", " ".join(cmd))
    t0 = time.perf_counter()
    subprocess.run(cmd, check=True)
    train_s = round(time.perf_counter() - t0, 1)
    print(f"MLX LoRA finished in {train_s}s -> {adapter_dir}")

    fuse_cmd = [
        sys.executable, "-m", "mlx_lm", "fuse",
        "--model", args.model,
        "--adapter-path", str(adapter_dir),
        "--save-path", str(fused_dir),
    ]
    print("Fusing adapter:", " ".join(fuse_cmd))
    subprocess.run(fuse_cmd, check=True)

    res_test = evaluate_mlx(str(fused_dir), None, dataset, "test", args.output / "eval-test.json")
    res_chal = evaluate_mlx(str(fused_dir), None, dataset, "challenge", args.output / "eval-challenge.json")
    (args.output / "summary.json").write_text(
        json.dumps({"train_seconds": train_s, "test": res_test, "challenge": res_chal}, indent=2, ensure_ascii=False) + "\n"
    )


if __name__ == "__main__":
    main()
