"""Regenerate components/anim/vector-space-data.json from real Titan V2 embeddings.

Run with dev credentials: python3 scripts/vector-space-embeddings.py
Embeds the chunk texts and the question already in the JSON (about 17 calls, under 1 US cent),
fits PCA on the chunks, projects the question, and writes cosine scores in all 1,024 dimensions.
"""
import json, pathlib, boto3, numpy as np

path = pathlib.Path(__file__).parent.parent / "components/anim/vector-space-data.json"
data = json.loads(path.read_text())
brt = boto3.client("bedrock-runtime", region_name="eu-west-1")

def embed(text):
    body = json.dumps({"inputText": text, "dimensions": 1024, "normalize": True})
    out = brt.invoke_model(modelId="amazon.titan-embed-text-v2:0", body=body)
    return np.array(json.loads(out["body"].read())["embedding"])

q = embed(data["question"]["text"])
X = np.array([embed(c["text"]) for c in data["chunks"]])
mean = X.mean(axis=0)
_, s, vt = np.linalg.svd(X - mean, full_matrices=False)
axes = vt[:2]
data["explainedVariance"] = [round(float(v), 3) for v in (s**2 / (s**2).sum())[:2]]
data["question"]["pca"] = [round(float(v), 4) for v in axes @ (q - mean)]
for c, x in zip(data["chunks"], X):
    c["pca"] = [round(float(v), 4) for v in axes @ (x - mean)]
    c["cos"] = round(float(q @ x / (np.linalg.norm(q) * np.linalg.norm(x))), 4)
path.write_text(json.dumps(data, indent=2) + "\n")
