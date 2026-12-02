# Hugging Face Space (Docker SDK) for the Groundwork API.
# Builds straight from the GitHub repo, so the Space only needs this file and README.md.
# Secrets to set in the Space settings: DATABASE_URL, ANTHROPIC_API_KEY, DEMO_ADMIN_TOKEN.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    FASTEMBED_CACHE_PATH=/models PORT=7860
WORKDIR /app

# Re-downloaded on every build; the layer cache is invalidated when the repo changes.
ADD https://github.com/DmytroTarasiuk/rag-chatbot/archive/refs/heads/main.tar.gz /tmp/src.tar.gz
RUN tar -xzf /tmp/src.tar.gz -C /tmp \
 && SRC=/tmp/rag-chatbot-main \
 && cp -r $SRC/services/api/requirements.txt $SRC/services/api/app $SRC/services/api/scripts $SRC/demo-data $SRC/evals /app/ \
 && rm -rf /tmp/src.tar.gz $SRC \
 && pip install -r requirements.txt \
 && python -c "from app.rag import models; models.warm_up()"

# Spaces run containers as uid 1000.
RUN useradd -m -u 1000 user && chown -R user /app /models
USER user
EXPOSE 7860
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
