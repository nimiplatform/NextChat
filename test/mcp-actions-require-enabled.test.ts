/** @jest-environment node */
import { bindSession } from "../app/nimi/session";
import { getAllTools,getMcpConfigFromFile,executeMcpAction } from "../app/mcp/actions";
import type { NimiAppSession } from "@nimiplatform/app-shell";
import { jest } from '@jest/globals';

test("chat works without tool permission and a requested tool gives the user an actionable error",async()=>{
  const invoke=jest.fn();
  const integration={listCatalog:async()=>[{integrationId:"nextchat.mcp",available:true,permittedOperations:[]}],invoke};
  const signal=new AbortController().signal;
  bindSession({account:{kind:'app-session'},getSnapshot:()=>({runtime:{status:"connected",scope:{client:{integration},signal}}})} as unknown as NimiAppSession);
  expect(await getAllTools()).toEqual([]);
  await expect(getMcpConfigFromFile()).rejects.toThrow("Nimi Home");
  await expect(executeMcpAction("calculator",{method:"tools/call",params:{name:"sum"}})).rejects.toThrow("Nimi Home");
  expect(invoke).not.toHaveBeenCalled();
});
