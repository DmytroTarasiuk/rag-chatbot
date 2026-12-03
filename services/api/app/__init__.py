import os

# Serverless platforms (Vercel, AWS Lambda) only allow writes under /tmp: point every model cache there.
if os.environ.get("VERCEL") or os.environ.get("AWS_LAMBDA_FUNCTION_NAME"):
    for var, path in {
        "HF_HOME": "/tmp/hf",
        "FASTEMBED_CACHE_PATH": "/tmp/fastembed",
        "XDG_CACHE_HOME": "/tmp/cache",
        "HOME": "/tmp",
    }.items():
        os.environ.setdefault(var, path)
