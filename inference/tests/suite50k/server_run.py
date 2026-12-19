#!/usr/bin/env python3
"""One fresh llama-server run of a case: both requests sent at once, streamed, timed by the client.

    server_run.py --scale full --case coding-new --setting greedy --tag plain [-- extra server args]

Run it through runner.py's lock and guard (runner.py server ...), never directly on a busy machine.
The server gets two slots (-np 2) and a context of 2 x (prompt + 1,024), the same per-sequence size
as suite_probe; the prompts are sent as token IDs to /completion, with ignore_eos so that both
requests generate exactly 1,024 tokens. The client records when each streamed chunk arrives; the
server's own timings (prompt_ms, predicted_ms, draft_n, draft_n_accepted) come with the last chunk.
"""
import argparse
import json
from pathlib import Path
import subprocess
import threading
import time
import urllib.request

import runner
import suite

PORT = 18451
SERVER = runner.ROOT / ".build/lwie/llama.cpp/build/bin/llama-server"


def stream(port, body, record):
    req = urllib.request.Request(f"http://127.0.0.1:{port}/completion", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    record["sent"] = time.monotonic()
    chunks = []
    with urllib.request.urlopen(req, timeout=3600) as resp:
        for raw in resp:
            line = raw.decode().strip()
            if not line.startswith("data: "):
                continue
            msg = json.loads(line[6:])
            chunks.append(dict(t=time.monotonic(), tokens=msg.get("tokens", []), content=msg.get("content", "")))
            if msg.get("stop"):
                record["final"] = {k: v for k, v in msg.items() if k not in ("content", "tokens")}
    record["chunks"] = chunks


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--scale", default="full")
    p.add_argument("--case", required=True)
    p.add_argument("--setting", required=True)
    p.add_argument("--model", default=str(runner.ROOT / ".build/lwie/models/omnicoder-mtp.gguf"))
    p.add_argument("--out", required=True)
    p.add_argument("extra", nargs="*")
    args = p.parse_args()
    prompts = runner.case_prompts(args.scale, args.case)
    setting = suite.SETTINGS[args.setting]
    n_ctx = runner.n_ctx_for(args.scale)
    argv = [str(SERVER), "-m", args.model, "-c", str(n_ctx), "-np", "2", "-ngl", "99", "--no-webui", "--offline",
            "--host", "127.0.0.1", "--port", str(PORT), *args.extra]
    log = open(args.out + ".srv", "wb")
    server = subprocess.Popen(argv, stdout=log, stderr=subprocess.STDOUT)
    try:
        for _ in range(1200):
            try:
                if urllib.request.urlopen(f"http://127.0.0.1:{PORT}/health", timeout=1).status == 200:
                    break
            except Exception:
                pass
            if server.poll() is not None:
                raise RuntimeError("server ended")
            time.sleep(0.25)
        else:
            raise RuntimeError("server did not start")
        bodies = []
        for i, prompt in enumerate(prompts):
            body = dict(prompt=prompt["ids"], n_predict=suite.N_PREDICT, ignore_eos=True, stream=True,
                        return_tokens=True, cache_prompt=False, id_slot=i)
            if setting["name"] == "greedy":
                body.update(temperature=0.0)
            else:
                body.update(temperature=setting["temperature"], top_p=setting["top_p"], top_k=setting["top_k"],
                            min_p=setting["min_p"], presence_penalty=setting["presence_penalty"],
                            repeat_penalty=setting["repetition_penalty"], seed=setting["seed"] + i)
            bodies.append(body)
        records = [{} for _ in prompts]
        threads = [threading.Thread(target=stream, args=(PORT, b, r)) for b, r in zip(bodies, records)]
        start = time.monotonic()
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        result = dict(argv=argv, setting=setting, case=args.case, scale=args.scale, requests=[])
        for prompt, rec in zip(prompts, records):
            ids = [t for c in rec["chunks"] for t in c["tokens"]]
            times, n = [], 0
            for c in rec["chunks"]:
                n += len(c["tokens"])
                if c["tokens"]:
                    times.append((n, (c["t"] - start) * 1000))
            result["requests"].append(dict(prompt=prompt["name"], ids=ids, token_times_ms=times,
                                           timings=rec.get("final", {}).get("timings"),
                                           final={k: v for k, v in rec.get("final", {}).items()
                                                  if k in ("tokens_predicted", "tokens_evaluated", "stop_type")}))
        Path(args.out).write_text(json.dumps(result) + "\n")
    finally:
        server.terminate()
        try:
            server.wait(30)
        except subprocess.TimeoutExpired:
            server.kill()
        log.close()


if __name__ == "__main__":
    main()
