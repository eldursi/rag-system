# Spike for ticket 82: our [n] markers (A) against Converse native citations with searchResult blocks (B).
#
# Runs inside the aws-mcp `run_script` sandbox (it gives `call_boto3`, `json`, `re`, `time`, `asyncio`).
# The runner pastes this file with CASES set to a slice of eval/evaluation_set.json (id, query,
# expectSource, shouldRefuse). Calls run one at a time, so latency is not skewed by concurrency.
#
# Per case:
#   1. retrieve once, as hybridRetriever does (src/implementations/s3vectors/hybrid-retrieval.ts):
#      Titan V2 embedding (1024, normalised), 1 QueryVectors with the vector and a BM25 query on
#      AMAZON_BEDROCK_TEXT, topK 12, filter deprecated != true. Dev has no reranker.
#   2. A: Converse with SYSTEM_PROMPT and passagesPrompt copied from converse-generation.ts,
#      the question as guardContent, the input-output guardrail. Parse markers (port of parseCitationMarkers).
#   3. B: Converse with 12 searchResult blocks (citations enabled), the same question as guardContent,
#      the same guardrail. Cited passages come from searchResultLocation.searchResultIndex.
#   4. both: the Answer policy's grounding check (ApplyGuardrail, the grounding guardrail) on the cited
#      passages, the question and the answer text, as AnswerPolicy.finalise and GuardrailsGrounding do.
# Same model (the dev application inference profile, Claude Haiku 4.5), temperature 0.2, maxTokens 800
# (the dev Lambda settings). A and B swap order on every other case.
# score.mts checks that SYSTEM_PROMPT below equals the one in converse-generation.ts and that the
# Python marker parser agrees with parseCitationMarkers on every A answer.

MODEL = "arn:aws:bedrock:eu-west-1:284455008985:application-inference-profile/8sx92ly68a2j"
EMBED = "amazon.titan-embed-text-v2:0"
INDEX = ("arn:aws:s3vectors:eu-west-1:284455008985:bucket/ragingestionstack-s3vectorskbvectorbucketf84d2ab0-gh3dz4yie4yd"
         "/index/ragingestionstack-s3vectorskbvectorindex21db8e44-yamme99knewa")
IO_GUARDRAIL = {"guardrailIdentifier": "3tjxv2gep1dl", "guardrailVersion": "1", "trace": "enabled"}
GROUNDING_GUARDRAIL = ("jt3fldk42sl3", "1")
REGION = "eu-west-1"
INFERENCE = {"temperature": 0.2, "maxTokens": 800}
TOP_K = 12

SYSTEM_PROMPT = (
    'You answer questions about internal engineering documentation. Use only the numbered passages '
    'you are given. After each statement, cite the passage it comes from with its number in square '
    'brackets, one number per bracket, for example [1] or [2][3]. Do not cite a number that is not '
    'in the list. If the passages do not answer the question, say so and cite nothing.'
)
# B: the same instructions without the marker rules, which native citations replace.
SYSTEM_PROMPT_B = (
    'You answer questions about internal engineering documentation. Use only the search results '
    'you are given. If the search results do not answer the question, say so.'
)
BLOCKED_INPUT = 'This request cannot be processed.'

CASES = []  # set by the runner: a slice of 7 cases
START = 0   # set by the runner: the index of the first case in the slice
# The sandbox cannot write local files, so each batch goes to a temporary object in the dev CDK assets
# bucket; the runner downloads it with a presigned URL and deletes the object afterwards.
OUT_BUCKET = "cdk-hnb659fds-assets-284455008985-eu-west-1"


def passages_prompt(passages):
    lst = "\n\n".join(f"[{i + 1}]{(' ' + p['title']) if p.get('title') else ''}\n{p['text']}" for i, p in enumerate(passages))
    return f"Passages:\n\n{lst}\n\nQuestion: "


MARKER = re.compile(r'(```[\s\S]*?```|`[^`\n]*`)|(\s*)\[(\d+)\]')
GLUED = re.compile(r'[A-Za-z0-9_)`]')


def parse_markers(raw, k):
    text, last, seg, cits, unknown = "", 0, 0, [], []
    for m in MARKER.finditer(raw):
        if m.group(1) is not None:
            continue
        marker = int(m.group(3))
        out = marker < 1 or marker > k
        if out and m.group(2) == "" and m.start() > 0 and GLUED.match(raw[m.start() - 1]):
            continue
        before = raw[last:m.start()]
        if before:
            seg = len(text)
            text += before
        last = m.end()
        if out:
            unknown.append(marker)
        else:
            cits.append(marker)
    text += raw[last:]
    if unknown:
        return {"kind": "unknown-marker", "markers": unknown}
    if not cits:
        return {"kind": "no-marker"}
    return {"kind": "cited", "text": text, "markers": cits}


async def retrieve(q):
    emb = await call_boto3(service_name="bedrock-runtime", operation_name="InvokeModel", region_name=REGION, params={
        "modelId": EMBED, "contentType": "application/json", "accept": "application/json",
        "body": json.dumps({"inputText": q, "dimensions": 1024, "normalize": True})})
    body = emb["body"]
    if hasattr(body, "read"):
        body = body.read()
    if isinstance(body, (bytes, bytearray)):
        body = body.decode()
    vec = json.loads(body)["embedding"]
    p = {"indexArn": INDEX, "topK": TOP_K, "queryVector": {"float32": vec}, "filter": {"deprecated": {"$ne": True}}, "returnMetadata": True}
    p["query" + "Texts"] = [{"text": q[:1024], "metadataKey": "AMAZON_BEDROCK_TEXT"}]
    p["return" + "Scores"] = True
    r = await call_boto3(service_name="s3vectors", operation_name="QueryVectors", region_name=REGION, params=p)
    out = []
    for v in r.get("vectors", []):
        meta = v.get("metadata", {})
        loc = None
        try:
            loc = json.loads(meta.get("AMAZON_BEDROCK_METADATA", "{}")).get("source", {}).get("sourceLocation")
        except Exception:
            pass
        loc = loc or meta.get("x-amz-bedrock-kb-source-uri")
        out.append({"text": meta.get("AMAZON_BEDROCK_TEXT", ""), "title": meta.get("title"),
                    "sourceUri": meta.get("url") or loc, "key": loc or meta.get("url")})
    return out


async def converse(params):
    t0 = time.perf_counter()
    r = await call_boto3(service_name="bedrock-runtime", operation_name="Converse", region_name=REGION, params=params)
    wall = round((time.perf_counter() - t0) * 1000)
    return r, wall


def input_blocked(r):
    ia = (r.get("trace") or {}).get("guardrail", {}).get("inputAssessment")
    return ia is not None and '"action": "BLOCKED"' in json.dumps(ia)


async def ground(question, answer, cited_texts):
    evidence = "\n".join(dict.fromkeys(cited_texts))[:50000]
    r = await call_boto3(service_name="bedrock-runtime", operation_name="ApplyGuardrail", region_name=REGION, params={
        "guardrailIdentifier": GROUNDING_GUARDRAIL[0], "guardrailVersion": GROUNDING_GUARDRAIL[1], "source": "OUTPUT",
        "content": [{"text": {"text": evidence, "qualifiers": ["grounding_source"]}},
                    {"text": {"text": question[:1000], "qualifiers": ["query"]}},
                    {"text": {"text": answer[:5000], "qualifiers": ["guard_content"]}}]})
    filters = [f for a in r.get("assessments", []) for f in (a.get("contextualGroundingPolicy") or {}).get("filters", [])]
    g = [f for f in filters if f.get("type") == "GROUNDING"]
    bad = r.get("action") == "GUARDRAIL_INTERVENED" or any(
        f.get("detected") or f.get("action") == "BLOCKED" or (f.get("score", 1) < f.get("threshold", 0)) for f in g)
    return {"grounded": (not bad) and len(g) > 0 and len(answer) <= 5000,
            "scores": [round(f.get("score", -1), 3) for f in g]}


async def run_a(q, passages):
    r, wall = await converse({"modelId": MODEL, "system": [{"text": SYSTEM_PROMPT}],
                              "messages": [{"role": "user", "content": [{"text": passages_prompt(passages)}, {"guardContent": {"text": {"text": q}}}]}],
                              "inferenceConfig": INFERENCE, "guardrailConfig": IO_GUARDRAIL})
    raw = "".join(b.get("text", "") for b in r["output"]["message"]["content"])
    res = {"raw": raw, "stop": r.get("stopReason"), "usage": r["usage"], "latencyMs": r["metrics"]["latencyMs"], "wallMs": wall}
    if r.get("stopReason") == "guardrail_intervened" and (input_blocked(r) or raw == BLOCKED_INPUT):
        res.update(outcome="input-blocked", cited=[])
        return res
    parsed = parse_markers(raw, len(passages))
    res["parse"] = parsed["kind"]
    if parsed["kind"] != "cited":
        res.update(outcome=parsed["kind"], cited=[], unknown=parsed.get("markers", []))
        return res
    cited = list(dict.fromkeys(m - 1 for m in parsed["markers"]))
    res["cited"] = cited
    res["grounding"] = await ground(q, parsed["text"], [passages[i]["text"] for i in cited])
    res["outcome"] = "answered" if res["grounding"]["grounded"] else "ungrounded"
    return res


async def run_b(q, passages):
    blocks = [{"searchResult": {"source": p.get("sourceUri") or p.get("key") or f"passage-{i}", "title": p.get("title") or f"Passage {i + 1}",
                                "content": [{"text": p["text"] or " "}], "citations": {"enabled": True}}} for i, p in enumerate(passages)]
    r, wall = await converse({"modelId": MODEL, "system": [{"text": SYSTEM_PROMPT_B}],
                              "messages": [{"role": "user", "content": blocks + [{"guardContent": {"text": {"text": q}}}]}],
                              "inferenceConfig": INFERENCE, "guardrailConfig": IO_GUARDRAIL})
    content = r["output"]["message"]["content"]
    text, cited, spans, kinds = "", [], [], []
    for b in content:
        if "text" in b:
            text += b["text"]
            kinds.append("text")
        elif "citationsContent" in b:
            cc = b["citationsContent"]
            seg = "".join(c.get("text", "") for c in cc.get("content", []))
            start = len(text)
            text += seg
            kinds.append("citationsContent")
            for c in cc.get("citations", []):
                loc = c.get("location", {})
                if "searchResultLocation" in loc:
                    idx = loc["searchResultLocation"].get("searchResultIndex")
                    spans.append([start, len(text), idx])
                    if idx is not None and 0 <= idx < len(passages) and idx not in cited:
                        cited.append(idx)
                else:
                    kinds.append("other-location:" + ",".join(loc.keys()))
        else:
            kinds.append("other:" + ",".join(b.keys()))
    res = {"raw": text, "stop": r.get("stopReason"), "usage": r["usage"], "latencyMs": r["metrics"]["latencyMs"], "wallMs": wall,
           "blocks": kinds, "spans": spans, "cited": cited}
    if r.get("stopReason") == "guardrail_intervened" and (input_blocked(r) or text == BLOCKED_INPUT):
        res["outcome"] = "input-blocked"
        return res
    if not cited:
        res["outcome"] = "no-citation"
        return res
    res["grounding"] = await ground(q, text, [passages[i]["text"] for i in cited])
    res["outcome"] = "answered" if res["grounding"]["grounded"] else "ungrounded"
    return res


async def run_case(n, case):
    q = case["query"]
    passages = await retrieve(q)
    out = {"id": case["id"], "passages": [{"sourceUri": p["sourceUri"], "key": p["key"], "title": p["title"]} for p in passages]}
    if not passages:
        out["a"] = out["b"] = {"outcome": "no-evidence", "cited": []}
        return out
    if n % 2 == 0:
        out["a"] = await run_a(q, passages)
        out["b"] = await run_b(q, passages)
    else:
        out["b"] = await run_b(q, passages)
        out["a"] = await run_a(q, passages)
    return out


async def main(start):
    results = []
    for n, case in enumerate(CASES):
        try:
            results.append(await run_case(start + n, case))
        except Exception as e:
            results.append({"id": case["id"], "error": str(e)[:500]})
    return results


async def run_batch():
    results = await main(START)
    key = f"spike-82/batch-{START:02d}.json"
    await call_boto3(service_name="s3", operation_name="PutObject", region_name=REGION,
                     params={"Bucket": OUT_BUCKET, "Key": key, "Body": json.dumps(results).encode(), "ContentType": "application/json"})
    return {"key": key, "cases": [(r["id"], r.get("a", {}).get("outcome"), r.get("b", {}).get("outcome"), r.get("error")) for r in results]}

# Runner tail: result = await run_batch(); result
