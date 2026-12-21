const REFUSED = new Set([400, 404, 413, 422]);

export class ScribeError extends Error {
  constructor(message, { status = 0, refused = false } = {}) {
    super(message);
    this.status = status;
    this.permanent = refused && REFUSED.has(status);
    this.unavailable = status === 0 || status === 401 || status === 429;
  }
}

export class ScribeClient {
  constructor({ scribeUrl, bridgeKey, timeoutMs = 20000, fetchImpl = fetch }) {
    this.base = `${scribeUrl}/api/lab-bridge`;
    this.bridgeKey = bridgeKey;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  async call(method, path, body, timeoutMs = this.timeoutMs, stopSignal = null) {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await this.fetch(`${this.base}${path}`, {
        method,
        redirect: "error",
        headers: {
          "x-bridge-key": this.bridgeKey,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: stopSignal ? AbortSignal.any([timeout, stopSignal]) : timeout,
      });
    } catch (error) {
      throw new ScribeError(`Scribe could not be reached (${error.cause?.code ?? error.name})`);
    }
    const reply = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ScribeError(reply?.error ?? `Scribe answered ${response.status}`, {
        status: response.status,
        refused: typeof reply?.error === "string",
      });
    }
    if (!reply) throw new ScribeError("Scribe sent an unreadable answer");
    return reply;
  }

  config() {
    return this.call("GET", "/config");
  }

  order(analyzerId, sampleId, timeoutMs) {
    const path = `/orders/${encodeURIComponent(sampleId)}?analyzer=${analyzerId}`;
    return this.call("GET", path, undefined, timeoutMs);
  }

  ordersSince(since) {
    const query = since ? `?since=${encodeURIComponent(since)}` : "";
    return this.call("GET", `/orders${query}`);
  }

  printOrders(waitSeconds, stopSignal) {
    const timeoutMs = waitSeconds * 1000 + this.timeoutMs;
    return this.call("GET", `/print-orders?wait=${waitSeconds}`, undefined, timeoutMs, stopSignal);
  }

  orderSent(id, outcome) {
    return this.call("POST", `/print-orders/${id}`, outcome);
  }

  results(payload) {
    return this.call("POST", "/results", payload);
  }

  heartbeat(beat) {
    return this.call("POST", "/heartbeat", beat);
  }
}
