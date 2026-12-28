/** Server-sent events: the framing all three wire formats stream with. */
export interface SseEvent {
  readonly event: string;
  readonly data: string;
}

export const formatSse = (event: string, data: unknown): string =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** Feed it decoded text as it arrives; it returns the events that are now complete. */
export const makeSseParser = (maxEventLength: number) => {
  let buffer = "";
  let event = "";
  let data: Array<string> = [];
  let dataLength = 0;

  const flush = (out: Array<SseEvent>) => {
    if (data.length > 0) out.push({ event, data: data.join("\n") });
    event = "";
    data = [];
    dataLength = 0;
  };

  const line = (value: string, out: Array<SseEvent>) => {
    if (value === "") return flush(out);
    if (value.startsWith("event:")) event = value.slice(6).trim();
    else if (value.startsWith("data:")) {
      data.push(value.slice(value[5] === " " ? 6 : 5));
      dataLength += value.length;
    }
  };

  return {
    /** Throws once an unfinished event is longer than the limit. */
    push(chunk: string): Array<SseEvent> {
      const out: Array<SseEvent> = [];
      // Only the new text is searched, so a long line costs no more than its length.
      const lines = chunk.split("\n");
      lines[0] = buffer + lines[0]!;
      buffer = lines.pop()!;
      for (const value of lines) line(value.endsWith("\r") ? value.slice(0, -1) : value, out);
      if (buffer.length + dataLength > maxEventLength) throw new Error("The event is too long.");
      return out;
    },
    /** The last event of a stream that ended without its blank line. */
    end(): Array<SseEvent> {
      const out: Array<SseEvent> = [];
      if (buffer !== "") line(buffer.replace(/\r$/, ""), out);
      buffer = "";
      flush(out);
      return out;
    },
  };
};
