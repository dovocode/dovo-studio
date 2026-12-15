#!/usr/bin/env python3
"""Benchmark MAI-UI-2B (and optional Qwen3-VL) on Apple Silicon Metal GPU (`-ngl 99`)
across our 6 real unlabeled Dovo Studio UI icons at 640px, 768px, and 1024px.
"""
import argparse
import base64
import io
import json
import os
import re
import shutil
import subprocess
import time
import urllib.request
from pathlib import Path
from PIL import Image

ICON_TASKS = [
    {"id": "I1", "image": "apps/site/public/screenshots/workbench.png", "desc": "the blue up-arrow send button at the bottom right of the prompt input", "box": [818, 910, 845, 945]},
    {"id": "I2", "image": "apps/site/public/screenshots/workbench.png", "desc": "the paperclip attach-file icon next to the blue send button", "box": [796, 912, 816, 942]},
    {"id": "I3", "image": "apps/site/public/screenshots/workbench.png", "desc": "the settings gear icon at the very bottom-left corner of the window", "box": [4, 956, 28, 988]},
    {"id": "I4", "image": "apps/site/public/screenshots/automations.png", "desc": "the minus (-) zoom-out button in the small vertical canvas control bar near the bottom-left", "box": [230, 892, 258, 926]},
    {"id": "I5", "image": "output/imagegen/dovo-clipboard-history-redesign.png", "desc": "the trash can delete icon on the right side of the preview action bar", "box": [928, 654, 958, 690]},
    {"id": "I6", "image": "output/imagegen/dovo-clipboard-history-redesign.png", "desc": "the close X icon at the top-right corner of the dialog", "box": [920, 62, 958, 104]},
]

MAI_SYS = (
    "You are a GUI grounding agent. Given a screenshot and a target UI element description, "
    "locate the exact center point of that element in normalized [0, 1000] coordinates and output ONLY "
    'JSON: {"coordinate": [x, y]}'
)


def encode_img(path: Path, max_side: int) -> str:
    im = Image.open(path).convert("RGB")
    if max(im.size) > max_side:
        im.thumbnail((max_side, max_side), Image.Resampling.BILINEAR)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=88)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def wait_health(port: int, timeout: int = 90) -> None:
    t0 = time.perf_counter()
    while time.perf_counter() - t0 < timeout:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.05)
    raise TimeoutError("llama-server did not become healthy")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path("."))
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--mmproj", type=Path, required=True)
    parser.add_argument("--llama-server", type=str, default=shutil.which("llama-server") or "llama-server")
    parser.add_argument("--port", type=int, default=18210)
    parser.add_argument("--ngl", type=int, default=99)
    parser.add_argument("--sizes", type=int, nargs="+", default=[640, 1024])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    proc = subprocess.Popen(
        [
            args.llama_server,
            "-m", str(args.model),
            "--mmproj", str(args.mmproj),
            "-ngl", str(args.ngl),
            "--port", str(args.port),
            "--host", "127.0.0.1",
            "-c", "4096",
            "--jinja",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    try:
        wait_health(args.port)
        results = {}
        for max_side in args.sizes:
            seen = set()
            fresh_ms, cached_ms, dists = [], [], []
            hits = 0
            rows = []
            for task in ICON_TASKS:
                img_path = args.repo / task["image"]
                is_fresh = task["image"] not in seen
                seen.add(task["image"])
                data_url = encode_img(img_path, max_side)
                body = {
                    "model": "local",
                    "messages": [
                        {"role": "system", "content": MAI_SYS},
                        {"role": "user", "content": [
                            {"type": "image_url", "image_url": {"url": data_url}},
                            {"type": "text", "text": f"Click {task['desc']}"},
                        ]},
                    ],
                    "temperature": 0.0,
                    "max_tokens": 32,
                    "cache_prompt": True,
                }
                req = urllib.request.Request(
                    f"http://127.0.0.1:{args.port}/v1/chat/completions",
                    data=json.dumps(body).encode(),
                    headers={"Content-Type": "application/json"},
                )
                t0 = time.perf_counter()
                with urllib.request.urlopen(req, timeout=120) as resp:
                    data = json.loads(resp.read().decode())
                dt = round((time.perf_counter() - t0) * 1000, 1)
                txt = data["choices"][0]["message"].get("content", "")
                m = re.search(r"[\[\(]\s*(\d+)\s*,\s*(\d+)\s*[\]\)]", txt)
                x, y = (int(m.group(1)), int(m.group(2))) if m else (-1, -1)
                bx1, by1, bx2, by2 = task["box"]
                cx, cy = (bx1 + bx2) / 2, (by1 + by2) / 2
                in_box = (bx1 <= x <= bx2) and (by1 <= y <= by2)
                dist = round(((x - cx) ** 2 + (y - cy) ** 2) ** 0.5, 1) if x >= 0 else 9999.0
                hits += int(in_box)
                dists.append(dist)
                (fresh_ms if is_fresh else cached_ms).append(dt)
                rows.append({"id": task["id"], "fresh": is_fresh, "elapsed_ms": dt, "pred": [x, y], "box": task["box"], "dist": dist, "in_box": in_box})
                print(f"  [{max_side}px] {task['id']} ({'FRESH ' if is_fresh else 'CACHED'} {dt:6.1f}ms): pred=({x},{y}) dist={dist} in_box={in_box}")
            results[str(max_side)] = {
                "in_box": f"{hits}/6",
                "mean_dist": round(sum(dists) / len(dists), 1),
                "fresh_p50_ms": sorted(fresh_ms)[len(fresh_ms) // 2],
                "cached_p50_ms": sorted(cached_ms)[len(cached_ms) // 2],
                "rows": rows,
            }
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(results, indent=2) + "\n")
        print("SUMMARY:", json.dumps({k: {kk: vv for kk, vv in v.items() if kk != "rows"} for k, v in results.items()}, indent=2))
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main()
