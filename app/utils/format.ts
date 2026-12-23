export function prettyObject(msg: any) {
  const obj = msg;
  if (typeof msg !== "string") {
    msg = JSON.stringify(msg, null, "  ");
  }
  if (msg === "{}") {
    return obj.toString();
  }
  if (msg.startsWith("```json")) {
    return msg;
  }
  return ["```json", msg, "```"].join("\n");
}

export function* chunks(s: string, maxBytes = 1000 * 1000) {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const bytes = new TextEncoder().encode(s);
  for (let start = 0; start < bytes.length; ) {
    let end = Math.min(start + maxBytes, bytes.length);
    // A UTF-8 continuation byte cannot start the next chunk.
    while (end > start && (bytes[end] & 0xc0) === 0x80) end--;
    if (end <= start) throw new RangeError("Chunk too small for a character");
    yield decoder.decode(bytes.subarray(start, end));
    start = end;
  }
}
