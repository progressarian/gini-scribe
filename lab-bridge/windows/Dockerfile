FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
  mono-mcs libmono-system-windows-forms4.0-cil libmono-system-web-extensions4.0-cil libmono-system-core4.0-cil nsis imagemagick librsvg2-bin \
  && rm -rf /var/lib/apt/lists/*
