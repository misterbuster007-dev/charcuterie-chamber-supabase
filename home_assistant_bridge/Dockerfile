FROM python:3.13-alpine

WORKDIR /app
COPY bridge.py project.json ./
ENV CURING_BRIDGE_PAIRING_DIR=/data
ENTRYPOINT ["python", "-u", "/app/bridge.py"]
CMD ["--addon"]
