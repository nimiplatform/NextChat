import { getMcpChildEnvironment } from "../src-electron/mcp-env";

describe("MCP child process environment", () => {
  const ORIGINAL_OPENAI_API_KEY = process.env.OPENAI_API_KEY;

  afterEach(() => {
    if (ORIGINAL_OPENAI_API_KEY === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = ORIGINAL_OPENAI_API_KEY;
    }
  });

  test("does not inherit application secrets", () => {
    process.env.OPENAI_API_KEY = "should-not-be-inherited";

    const env = getMcpChildEnvironment({
      MCP_SERVER_TOKEN: "explicit-server-token",
    });

    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.MCP_SERVER_TOKEN).toBe("explicit-server-token");
  });
});

test("Chinese MCP data round-trips through the child process pipe",()=>{
  const child=spawnSync(process.execPath,["-e","process.stdin.setEncoding('utf8');process.stdin.on('data',text=>process.stdout.write(text))"],{
    env:getMcpChildEnvironment(),input:"冬夜月光",encoding:"utf8"
  });
  expect(child.status).toBe(0);
  expect(child.stdout).toBe("冬夜月光");
});
import { spawnSync } from "node:child_process";
