# syntax=docker/dockerfile:1

FROM python:3.12.8-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN groupadd --gid 10001 appuser \
    && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin appuser \
    && mkdir -p /shared \
    && chown 10001:10001 /shared

WORKDIR /scripts

COPY requirements.txt ./
RUN pip install --no-cache-dir httpx==0.28.1

COPY --chown=10001:10001 seed_demo.py smoke_test.py ./

USER 10001:10001

CMD ["python", "seed_demo.py"]
