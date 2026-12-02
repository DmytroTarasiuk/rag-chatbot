# Build context: repository root (so demo-data and evals are available).
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    FASTEMBED_CACHE_PATH=/models
WORKDIR /app

COPY services/api/requirements.txt .
RUN pip install -r requirements.txt

COPY services/api/app ./app
COPY services/api/scripts ./scripts
COPY demo-data ./demo-data
COPY evals ./evals

# Bake local embedding/rerank models into the image (skipped when EMBED_PROVIDER=voyage at runtime).
RUN python -c "from app.rag import models; models.warm_up()"

RUN useradd --create-home app && chown -R app /app /models
USER app
EXPOSE 8000
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
