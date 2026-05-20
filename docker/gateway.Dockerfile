FROM python:3.12-slim

WORKDIR /app/gateway
COPY gateway/pyproject.toml ./
COPY gateway/mullet_control_gateway ./mullet_control_gateway
RUN pip install --no-cache-dir .

EXPOSE 8000
CMD ["uvicorn", "mullet_control_gateway.main:app", "--host", "0.0.0.0", "--port", "8000"]

