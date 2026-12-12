/** @jest-environment node */
import { jest } from '@jest/globals';
import type { NimiAppSession } from '@nimiplatform/app-shell';
import { bindSession } from '../app/nimi/session';
import { chat } from '../app/nimi/chat';

test('ending a session stops the stream and prevents late chat or tool writes',async()=>{
  const lifetime=new AbortController();
  const cancel=jest.fn(async()=>{});
  const stream={
    cancel,
    async *[Symbol.asyncIterator](){
      yield {type:'delta',text:'冬夜',itemIndex:0};
      yield {type:'delta',text:'stale',itemIndex:0};
      yield {type:'completed',finishReason:'stop'};
    },
  };
  const scope={signal:lifetime.signal,client:{ai:{text:{streamTurn:async()=>stream}}}};
  bindSession({getSnapshot:()=>({runtime:{status:'connected',scope}})} as unknown as NimiAppSession);
  const finish=jest.fn(),error=jest.fn(),settled=jest.fn(),updates:string[]=[];
  await chat({messages:[{role:'user',content:'请写一句诗'}],config:{model:'Nimi',stream:true},
    onUpdate:text=>{updates.push(text);lifetime.abort();},onFinish:finish,onError:error,onSettled:settled});
  expect(updates).toEqual(['冬夜']);
  expect(cancel).toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  expect(settled).toHaveBeenCalledTimes(1);
});

test('a content-filtered partial reply reports an error and never finishes the message', async () => {
  const stream = {
    cancel: async () => {},
    async *[Symbol.asyncIterator]() {
      yield { type: 'delta', text: 'Partial answer', itemIndex: 0 };
      yield { type: 'completed', finishReason: 'content-filter' };
    },
  };
  const scope = {
    signal: new AbortController().signal,
    client: { ai: { text: { streamTurn: async () => stream } } },
  };
  bindSession({ getSnapshot: () => ({ runtime: { status: 'connected', scope } }) } as unknown as NimiAppSession);
  const onFinish = jest.fn(), onError = jest.fn(), onSettled = jest.fn();
  await chat({
    messages: [{ role: 'user', content: 'Hello' }], config: { model: 'Nimi', stream: true },
    onFinish, onError, onSettled,
  });
  expect(onFinish).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/filter/i) }));
  expect(onSettled).toHaveBeenCalledTimes(1);
});

test.each([false, undefined])('a complete reply uses the selected slot once and returns only visible text (stream %s)', async (stream) => {
  const execute = jest.fn(async () => ({
    output: {
      type: 'text-generate', finishReason: 'stop',
      items: [
        { type: 'reasoning-summary', text: 'Omit' },
        { type: 'text', text: 'Harbor ' },
        { type: 'text', text: 'schedule' },
      ],
    },
  }));
  const streamTurn = jest.fn();
  const scope = {
    signal: new AbortController().signal,
    client: { ai: { scenario: { execute }, text: { streamTurn } } },
  };
  bindSession({ getSnapshot: () => ({ runtime: { status: 'connected', scope } }) } as unknown as NimiAppSession);
  const onUpdate = jest.fn(), onFinish = jest.fn(), onError = jest.fn();
  await chat({
    messages: [{ role: 'user', content: 'Name this conversation.' }],
    config: { model: 'Nimi', stream },
    onUpdate, onFinish, onError,
  });
  expect(streamTurn).not.toHaveBeenCalled();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'text-generate', messages: [{ role: 'user', text: 'Name this conversation.' }] }),
    expect.objectContaining({ selection: { slotId: 'main' }, signal: expect.any(AbortSignal) }),
  );
  expect(onFinish).toHaveBeenCalledWith('Harbor schedule');
  expect(onUpdate).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});
