/** Bound every command so a lost browser cannot leave the test hanging. */
export class DevTools {
  constructor(connection, timeoutMs = 15_000) {
    this.socket = connection;
    this.timeoutMs = timeoutMs;
    this.nextId = 0;
    this.pending = new Map();
    this.closed = false;
    const fail = () => {
      this.closed = true;
      for (const pending of this.pending.values()) {
        globalThis.clearTimeout(pending.timer);
        pending.reject(new Error('Browser connection closed'));
      }
      this.pending.clear();
    };
    connection.addEventListener('close', fail);
    connection.addEventListener('error', fail);
    connection.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      globalThis.clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error('Browser protocol error'));
      else pending.resolve(message.result);
    });
  }
  call(method, params = {}, sessionId) {
    if (this.closed)
      return Promise.reject(new Error('Browser connection closed'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = globalThis.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Browser protocol command timed out'));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.socket.send(
          JSON.stringify({
            id,
            method,
            params,
            ...(sessionId ? { sessionId } : {}),
          }),
        );
      } catch {
        globalThis.clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error('Browser connection closed'));
      }
    });
  }
  async evaluate(sessionId, expression) {
    const result = await this.call(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      sessionId,
    );
    if (result.exceptionDetails) {
      const name = result.exceptionDetails.exception?.className;
      const allowed = [
        'TypeError',
        'ReferenceError',
        'SyntaxError',
        'RangeError',
        'URIError',
        'EvalError',
      ];
      const error = new Error('Browser interaction failed');
      error.browserExceptionClass = allowed.includes(name)
        ? name
        : 'UnknownError';
      throw error;
    }
    return result.result.value;
  }
}
