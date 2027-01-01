import { Html6McpServer, type Html6McpServerOptions, type JsonRpcRequest } from "./server.js";

export interface StdioTransportOptions extends Html6McpServerOptions {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}

/**
 * Runs the Omega HTML6 MCP server over stdio using newline-delimited JSON-RPC 2.0
 * (and transparently accepts Content-Length framed messages as well).
 */
export function runStdioMcpServer(options: StdioTransportOptions = {}): {
  server: Html6McpServer;
  stop: () => void;
} {
  const server = new Html6McpServer(options);
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;

  let buffer = "";
  let useContentLength = false;
  let pendingChain: Promise<void> = Promise.resolve();

  const writeResponse = (payload: unknown) => {
    const json = JSON.stringify(payload);
    if (useContentLength) {
      const bytes = Buffer.byteLength(json, "utf8");
      output.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
    } else {
      output.write(`${json}\n`);
    }
  };

  const dispatchRawJson = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    pendingChain = pendingChain.then(async () => {
      let req: JsonRpcRequest;
      try {
        req = JSON.parse(trimmed) as JsonRpcRequest;
      } catch {
        writeResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: invalid JSON" }
        });
        return;
      }
      const res = await server.handleMessage(req);
      if (res) {
        writeResponse(res);
      }
    });
  };

  const drainBuffer = () => {
    while (buffer.length > 0) {
      if (buffer.startsWith("Content-Length:")) {
        useContentLength = true;
        const sep = buffer.indexOf("\r\n\r\n");
        if (sep === -1) return;
        const header = buffer.slice(0, sep);
        const match = /Content-Length:\s*(\d+)/i.exec(header);
        if (!match) {
          buffer = buffer.slice(sep + 4);
          continue;
        }
        const byteLen = Number(match[1]);
        const rest = buffer.slice(sep + 4);
        if (Buffer.byteLength(rest, "utf8") < byteLen) return;
        const bodyBuf = Buffer.from(rest, "utf8");
        const message = bodyBuf.subarray(0, byteLen).toString("utf8");
        buffer = bodyBuf.subarray(byteLen).toString("utf8");
        dispatchRawJson(message);
        continue;
      }

      const nl = buffer.indexOf("\n");
      if (nl === -1) return;
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      dispatchRawJson(line);
    }
  };

  const onData = (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    drainBuffer();
  };

  input.on("data", onData);

  return {
    server,
    stop: () => {
      input.off("data", onData);
    }
  };
}
