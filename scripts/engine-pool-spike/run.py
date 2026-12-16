#!/usr/bin/env python3
"""Engine worker pool spike.

Builds the harness page (scripts/engine-pool-spike/vite.config.ts), serves it in Chromium
through Playwright, and drives a configurable number of independent production Bergamot
workers. Records wall-clock throughput per scenario and the browser process tree memory.

Prerequisites: `pnpm artifacts:fetch`, the uk-en/en-es test fixtures in
`.cache/bergamot-test-models/`, Playwright for Python with a Chromium build.

Usage: python3 scripts/engine-pool-spike/run.py [--out docs/benchmarks/engine-pool-spike.json]
"""

import argparse
import asyncio
import json
import os
import subprocess
import sys
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DIST = REPO_ROOT / ".cache" / "engine-pool-spike"
PAGE_PATH = "/scripts/engine-pool-spike/page.html"
MODELS = REPO_ROOT / ".cache" / "bergamot-test-models"

PAGE_PORT = 5174
MODEL_PORT = 8766


class CorsHandler(SimpleHTTPRequestHandler):
    """Static files with a permissive CORS header, so the page can fetch model fixtures."""

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def log_message(self, *_args):
        return


def start_static_server(root, port):
    handler = partial(CorsHandler, directory=str(root))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def build_page():
    vite = REPO_ROOT / "node_modules" / ".bin" / "vite"
    result = subprocess.run(
        [str(vite), "build", "-c", "scripts/engine-pool-spike/vite.config.ts"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
    )

    if result.returncode != 0:
        print(result.stdout, result.stderr, file=sys.stderr)
        raise SystemExit("harness page build failed")

    if not (DIST / Path(PAGE_PATH.strip("/"))).exists():
        raise SystemExit(f"harness page missing from {DIST}")


def wait_for_port(port, timeout=90.0):
    import socket

    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket() as sock:
            sock.settimeout(1.0)
            if sock.connect_ex(("127.0.0.1", port)) == 0:
                return True
        time.sleep(0.25)
    return False


def playwright_cache_root(chromium_exe):
    """Headless runs use the sibling chromium_headless_shell build, so match the shared cache root."""
    path = Path(chromium_exe)
    for parent in path.parents:
        if parent.name.startswith("chromium"):
            return parent.parent
    return path.parent


def chromium_processes(chromium_exe):
    """Descendants of this process whose executable belongs to the Playwright Chromium build."""
    import psutil

    root_dir = str(playwright_cache_root(chromium_exe))

    try:
        root = psutil.Process(os.getpid())
        found = []
        for proc in root.children(recursive=True):
            try:
                if proc.exe().startswith(root_dir):
                    found.append(proc)
            except psutil.Error:
                continue
        return found
    except psutil.Error:
        return []


def browser_memory(chromium_exe):
    import psutil

    procs = chromium_processes(chromium_exe)

    by_type = {}
    total = 0
    for proc in procs:
        try:
            rss = proc.memory_info().rss
            cmdline = " ".join(proc.cmdline())
        except psutil.Error:
            continue

        kind = "browser"
        if "--type=" in cmdline:
            kind = cmdline.split("--type=", 1)[1].split(" ", 1)[0]

        by_type[kind] = by_type.get(kind, 0) + rss
        total += rss

    return {"totalRssBytes": total, "byType": by_type}


class Sampler(threading.Thread):
    """Samples the browser process tree and keeps the peak and last value per phase."""

    def __init__(self, chromium_exe):
        super().__init__(daemon=True)
        self.chromium_exe = chromium_exe
        self.stop_flag = threading.Event()
        self.current_label = "init"
        self.snapshots = {}
        self._lock = threading.Lock()

    def mark(self, label):
        with self._lock:
            self.current_label = label
            self.snapshots[label] = {"peakRssBytes": 0, "lastRssBytes": 0, "byTypePeak": {}}

    def run(self):
        while not self.stop_flag.is_set():
            sample = browser_memory(self.chromium_exe)
            with self._lock:
                label = self.current_label
            entry = self.snapshots.get(label)
            if entry is None:
                continue

            entry["peakRssBytes"] = max(entry["peakRssBytes"], sample["totalRssBytes"])
            entry["lastRssBytes"] = sample["totalRssBytes"]
            for kind, rss in sample["byType"].items():
                entry["byTypePeak"][kind] = max(entry["byTypePeak"].get(kind, 0), rss)

            time.sleep(0.3)

    def result(self):
        with self._lock:
            return json.loads(json.dumps(self.snapshots))


async def evaluate(page, script, arg=None, label=""):
    started = time.time()
    try:
        result = await page.evaluate(script, arg)
    except Exception as error:  # noqa: BLE001 - the harness reports the failure verbatim
        result = {"phase": label, "ok": False, "error": f"{type(error).__name__}: {error}"}

    if isinstance(result, dict):
        result.setdefault("phase", label)
        result["harnessWallMs"] = round((time.time() - started) * 1000)

    status = "ok" if result.get("ok") else f"FAILED {result.get('error')}"
    print(f"  [{label}] {status}", flush=True)
    return result


async def run_phases(page, ctx):
    boot = "(opts) => window.glyphletPoolSpike.boot(opts)"
    direct = "(opts) => window.glyphletPoolSpike.runDirect(opts)"
    pivot = "(opts) => window.glyphletPoolSpike.runPivot(opts)"
    batched = "(opts) => window.glyphletPoolSpike.runBatched(opts)"
    teardown = "() => window.glyphletPoolSpike.teardown({})"

    pool_sizes = [1, 2, 3]
    runs = []

    for pool_size in pool_sizes:
        ctx.sampler.mark(f"boot-{pool_size}")
        runs.append(
            await evaluate(
                page, boot, {"poolSize": pool_size, "modelBaseUrl": ctx.model_url}, f"boot-p{pool_size}"
            )
        )

        ctx.sampler.mark(f"warm-{pool_size}")
        await asyncio.sleep(1.5)

        for concurrency in range(1, pool_size + 1):
            runs.append(
                await evaluate(
                    page,
                    direct,
                    {"requests": 48, "concurrency": concurrency, "repeats": 3},
                    f"direct-p{pool_size}-c{concurrency}",
                )
            )

        for concurrency in (2, 3):
            runs.append(
                await evaluate(
                    page,
                    pivot,
                    {"ops": 24, "opConcurrency": concurrency, "repeats": 3, "binding": "free"},
                    f"pivot-free-p{pool_size}-c{concurrency}",
                )
            )

        if pool_size >= 2:
            runs.append(
                await evaluate(
                    page,
                    pivot,
                    {"ops": 24, "opConcurrency": 2, "repeats": 3, "binding": "per-leg"},
                    f"pivot-perleg-p{pool_size}-c2",
                )
            )
            runs.append(
                await evaluate(
                    page,
                    batched,
                    {"ops": 48, "opConcurrency": pool_size, "repeats": 3, "batch": 4},
                    f"batched-p{pool_size}-b4",
                )
            )

        runs.append(await evaluate(page, teardown, None, f"teardown-p{pool_size}"))
        await asyncio.sleep(1.0)

    return runs


async def run_scale_up_phase(page, ctx):
    print("scale-up experiment", flush=True)
    await evaluate(
        page,
        "(opts) => window.glyphletPoolSpike.boot(opts)",
        {"poolSize": 1, "modelBaseUrl": ctx.model_url},
        "boot-p1-for-scale",
    )

    ctx.sampler.mark("scale-up-base")
    hold = asyncio.create_task(
        page.evaluate("(opts) => window.glyphletPoolSpike.holdLoad(opts)", {"seconds": 10})
    )
    await asyncio.sleep(0.5)

    ctx.sampler.mark("scale-up")
    scale = await evaluate(
        page,
        "(opts) => window.glyphletPoolSpike.scaleUp(opts)",
        {"index": 1, "underLoad": True},
        "scale-up",
    )
    hold_result = await hold

    ctx.sampler.mark("scale-up-settled")
    await asyncio.sleep(1.5)
    await evaluate(page, "() => window.glyphletPoolSpike.teardown({})", None, "teardown-scale")

    return {"scaleUp": scale, "holdWhileScaling": hold_result}


async def run_pool_phases(page, ctx):
    """Same workload driven through createEngineHostPool, the production code path."""
    print("engine host pool phases" , flush=True)

    boot = "(opts) => window.glyphletPoolSpike.bootPool(opts)"
    direct = "(opts) => window.glyphletPoolSpike.poolDirect(opts)"
    pivot = "(opts) => window.glyphletPoolSpike.poolPivot(opts)"
    teardown = "() => window.glyphletPoolSpike.teardownPool({})"

    runs = []

    ctx.sampler.mark("pool-single")
    runs.append(await evaluate(page, boot, {"maxSize": 2, "idleReleaseMs": 0}, "pool-boot-single"))
    runs.append(
        await evaluate(
            page, direct, {"requests": 24, "concurrency": 1, "repeats": 3}, "pool-direct-c1"
        )
    )
    runs.append(await evaluate(page, teardown, None, "pool-teardown-single"))
    await asyncio.sleep(1.0)

    ctx.sampler.mark("pool-2")
    runs.append(await evaluate(page, boot, {"maxSize": 2, "idleReleaseMs": 0}, "pool-boot-2"))
    runs.append(
        await evaluate(
            page, direct, {"requests": 48, "concurrency": 2, "repeats": 3}, "pool-direct-c2"
        )
    )
    runs.append(
        await evaluate(page, pivot, {"ops": 24, "opConcurrency": 2, "repeats": 3}, "pool-pivot-c2")
    )
    runs.append(await evaluate(page, teardown, None, "pool-teardown-2"))
    await asyncio.sleep(1.0)

    ctx.sampler.mark("pool-released")
    await asyncio.sleep(1.5)

    return runs


class Ctx:
    def __init__(self, sampler, model_url, label):
        self.sampler = sampler
        self.model_url = model_url
        self.label = label


async def main(args):
    from playwright.async_api import async_playwright

    if args.build:
        print("building harness page", flush=True)
        build_page()

    model_server = start_static_server(MODELS, MODEL_PORT)
    page_server = start_static_server(DIST, PAGE_PORT)
    model_url = f"http://127.0.0.1:{MODEL_PORT}"

    sampler = None

    try:
        if not wait_for_port(PAGE_PORT) or not wait_for_port(MODEL_PORT):
            print("static servers did not start", file=sys.stderr)
            return 2

        async with async_playwright() as playwright:
            chromium_exe = playwright.chromium.executable_path
            browser = await playwright.chromium.launch(args=[])
            context = await browser.new_context()
            page = await context.new_page()
            await page.goto(f"http://127.0.0.1:{PAGE_PORT}{PAGE_PATH}")
            await page.wait_for_function("() => !!window.glyphletPoolSpike")

            sampler = Sampler(chromium_exe)
            sampler.start()
            sampler.mark("browser-start")
            await asyncio.sleep(2.0)

            blank = await context.new_page()
            await blank.set_content("<p>baseline</p>")
            sampler.mark("blank-page")
            await asyncio.sleep(2.0)
            await blank.close()
            await asyncio.sleep(1.5)

            ctx = Ctx(sampler, model_url, args.out)
            print("measured phases", flush=True)
            runs = await run_phases(page, ctx)
            pool_runs = await run_pool_phases(page, ctx)
            scale = await run_scale_up_phase(page, ctx)

            log = await page.evaluate("() => window.glyphletPoolSpike.getLog()")
            await browser.close()
    finally:
        if sampler is not None:
            sampler.stop_flag.set()
        model_server.shutdown()
        page_server.shutdown()

    memory = sampler.result() if sampler else {}
    payload = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "harness": {
            "browser": "Chromium (Playwright, headless)",
            "page": PAGE_PATH,
            "runner": "scripts/engine-pool-spike/run.py",
            "cpuCount": os.cpu_count(),
            "totalMemoryBytes": psutil_total_memory(),
        },
        "fixtures": {
            "direct": "en-es",
            "pivot": "uk-en + en-es",
            "segments": "24 English / 24 Ukrainian sentences, one segment per request",
        },
        "runs": runs,
        "pool": pool_runs,
        "scaleUp": scale,
        "memoryByPhase": memory,
        "log": log[-40:],
    }

    Path(args.out).write_text(json.dumps(payload, indent=1, sort_keys=True), encoding="utf-8")
    print(f"\nwrote {args.out}", flush=True)
    print_summary(runs + pool_runs, scale, memory)
    return 0


def psutil_total_memory():
    import psutil

    return psutil.virtual_memory().total


def mb(value):
    return f"{value / 1024 / 1024:.0f} MB"


def print_summary(runs, scale, memory):
    def total_for(predicate):
        for run in runs:
            if run.get("ok") and predicate(run):
                return run
        return None

    direct_baseline = total_for(lambda r: r["phase"] == "direct" and r["poolSize"] == 1)
    pivot_baseline = total_for(
        lambda r: r["phase"] == "pivot" and r["poolSize"] == 1 and r["binding"] == "free"
    )

    print("\n=== throughput ===")
    for run in runs:
        if not run.get("ok"):
            print(f"{run.get('phase')}: FAILED {run.get('error')}")
            continue

        phase = run["phase"]
        if phase == "direct":
            speedup = direct_baseline["medianTotalMs"] / run["medianTotalMs"]
            print(
                f"direct  p={run['poolSize']} c={run['concurrency']}: "
                f"{run['medianTotalMs']} ms / {run['requests']} req ({run['msPerSegment']} ms/segment) "
                f"x{speedup:.2f}  lat p50={run['requestLatency']['median']} "
                f"p95={run['requestLatency']['p95']}"
            )
        elif phase == "pivot":
            speedup = pivot_baseline["medianTotalMs"] / run["medianTotalMs"]
            print(
                f"pivot   p={run['poolSize']} c={run['opConcurrency']} {run['binding']}: "
                f"{run['medianTotalMs']} ms / {run['ops']} ops ({run['msPerOp']} ms/op) x{speedup:.2f}  "
                f"leg1={run['leg1Engine']['median']} leg2={run['leg2Engine']['median']} "
                f"wait=({run['leg1Wait']['median']},{run['leg2Wait']['median']}) "
                f"op p50={run['opLatency']['median']} p95={run['opLatency']['p95']}"
            )
        elif phase == "batched":
            print(f"batched p={run['poolSize']} b={run['batch']}: {run['msPerSegment']} ms/segment")
        elif phase == "pool-boot":
            print(
                f"pool    boot: {run['totalMs']} ms (init {run['initMs']}, load {run['loadMs']}, "
                f"hosts {run['hostsCreated']}, models {run['loadedModelIds']})"
            )
        elif phase == "pool-direct":
            base = (
                direct_baseline["msPerSegment"]
                if direct_baseline
                else run["msPerSegment"]
            )
            print(
                f"pool    direct c={run['concurrency']}: "
                f"{run['medianTotalMs']} ms / {run['requests']} req ({run['msPerSegment']} ms/segment) "
                f"x{base / run['msPerSegment']:.2f}  hosts={run['hostsCreated']} "
                f"lat p50={run['requestLatency']['median']} p95={run['requestLatency']['p95']}"
            )
        elif phase == "pool-pivot":
            base = pivot_baseline["msPerOp"] if pivot_baseline else run["msPerOp"]
            print(
                f"pool    pivot c={run['opConcurrency']}: "
                f"{run['medianTotalMs']} ms / {run['ops']} ops ({run['msPerOp']} ms/op) "
                f"x{base / run['msPerOp']:.2f}  hosts={run['hostsCreated']} "
                f"leg1={run['leg1Latency']['median']} leg2={run['leg2Latency']['median']} "
                f"op p50={run['opLatency']['median']} p95={run['opLatency']['p95']}"
            )
        elif phase == "pool-teardown":
            print(f"pool    teardown: disposed {run['hostsDisposed']} hosts")
        elif phase == "boot":
            print(
                f"boot    p={run['poolSize']}: {run['totalMs']} ms "
                f"(init {run['initMs']}, load {run['loadMs']})"
            )

    if scale.get("scaleUp", {}).get("ok"):
        print(
            f"\nscale-up: second worker added in {scale['scaleUp']['totalMs']} ms "
            f"(init {scale['scaleUp']['initMs']}, load {scale['scaleUp']['loadMs']}); "
            f"single-worker load kept {scale['holdWhileScaling'].get('count')} requests in "
            f"{scale['holdWhileScaling'].get('ms')} ms"
        )

    print("\n=== memory (browser tree peak RSS) ===")
    for label, entry in memory.items():
        renderer = entry["byTypePeak"].get("renderer", 0)
        print(f"{label:22} total {mb(entry['peakRssBytes']):>9}  renderer {mb(renderer):>9}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=str(REPO_ROOT / "docs" / "benchmarks" / "engine-pool-spike.json"))
    parser.add_argument("--no-build", dest="build", action="store_false", help="reuse the built harness page")
    parser.set_defaults(build=True)
    parsed = parser.parse_args()
    raise SystemExit(asyncio.run(main(parsed)))
