import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setQuiet } from '../log';
import { ChatService, chatArgs, parseStreamLine } from './chat';

setQuiet(true);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Um `claude` de mentira: lê o pedido da entrada e responde em stream-json, citando os argumentos que recebeu. */
function fakeClaude(): { bin: string; dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'habblaud-chat-'));
  dirs.push(dir);
  const bin = join(dir, 'claude');
  writeFileSync(
    bin,
    `#!/bin/sh
pedido=$(cat)
echo '{"type":"system","subtype":"init","session_id":"sessao-1"}'
printf '{"type":"result","subtype":"success","is_error":false,"result":"eco: %s | args: %s","session_id":"sessao-1"}\\n' "$pedido" "$*"
`,
  );
  chmodSync(bin, 0o755);
  return { bin, dir, file: join(dir, 'chat.json') };
}

async function idle(chat: ChatService, folder: string): Promise<void> {
  for (let i = 0; i < 200 && chat.thread(folder).busy; i++) await new Promise((r) => setTimeout(r, 10));
}

describe('chatArgs e parseStreamLine', () => {
  it('-p em stream-json, sem perguntas de permissão, e --resume quando há sessão', () => {
    expect(chatArgs(undefined, 'auto')).toEqual(['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto', '--permission-prompts', 'none']);
    expect(chatArgs('abc', 'auto').slice(-2)).toEqual(['--resume', 'abc']);
  });

  it('pega a sessão e a resposta final', () => {
    expect(parseStreamLine('{"type":"system","subtype":"init","session_id":"s"}')).toEqual({ sessionId: 's' });
    expect(parseStreamLine('{"type":"result","subtype":"success","result":"oi","session_id":"s"}')).toEqual({ sessionId: 's', result: { text: 'oi', error: false } });
    expect(parseStreamLine('{"type":"result","subtype":"error_max_turns","result":""}').result?.error).toBe(true);
    expect(parseStreamLine('não é json')).toEqual({});
  });
});

describe('ChatService', () => {
  it('manda, recebe a resposta e continua a mesma conversa com --resume', async () => {
    const f = fakeClaude();
    const chat = new ChatService({ bin: f.bin, file: f.file, env: { ...process.env, HABBLAUD_CHAT_PERMISSION: '' } });
    const r1 = chat.send(f.dir, 'olá');
    expect('error' in r1).toBe(false);
    await idle(chat, f.dir);
    const t1 = chat.thread(f.dir);
    expect(t1.sessionId).toBe('sessao-1');
    expect(t1.lines.map((l) => l.role)).toEqual(['user', 'claude']);
    expect(t1.lines[1].text).toContain('eco: olá');
    expect(t1.lines[1].text).not.toContain('--resume');

    chat.send(f.dir, 'de novo');
    await idle(chat, f.dir);
    expect(chat.thread(f.dir).lines.at(-1)?.text).toContain('--resume sessao-1');

    // A conversa fica gravada e volta num serviço novo.
    expect(JSON.parse(readFileSync(f.file, 'utf8'))[f.dir].sessionId).toBe('sessao-1');
    expect(new ChatService({ bin: f.bin, file: f.file }).thread(f.dir).lines).toHaveLength(4);
  });

  it('recusa pasta inválida e mensagem vazia', () => {
    const f = fakeClaude();
    const chat = new ChatService({ bin: f.bin, file: f.file });
    expect(chat.send('relativa/pasta', 'oi')).toHaveProperty('error');
    expect(chat.send(join(f.dir, 'não-existe'), 'oi')).toHaveProperty('error');
    expect(chat.send(f.dir, '   ')).toHaveProperty('error');
  });

  it('Nova conversa esquece a sessão', async () => {
    const f = fakeClaude();
    const chat = new ChatService({ bin: f.bin, file: f.file });
    chat.send(f.dir, 'oi');
    await idle(chat, f.dir);
    expect(chat.reset(f.dir)).toBe(true);
    expect(chat.thread(f.dir)).toMatchObject({ sessionId: undefined, lines: [] });
  });
});
