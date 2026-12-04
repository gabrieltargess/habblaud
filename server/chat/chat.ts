// Conversa nativa com o Claude Code pela barra do escritório (client/src/ui/chatdock.ts), do jeito do Estúdio Potiguar:
// um processo `claude -p` por mensagem, com a pasta do projeto como diretório de trabalho, o pedido pela entrada padrão
// e a saída em stream-json. A conversa de cada pasta continua com `--resume <sessão>`, então não depende de terminal
// aberto: fechar o kitty não derruba nada. Enquanto roda, a sessão se registra como qualquer outra (kind sdk-cli) e
// aparece no escritório como o Tech Lead da sala, com os subagentes que ele chamar.
// Permissões: `--permission-mode auto` (aprova o que é seguro) e `--permission-prompts none` (o que pediria
// confirmação é negado; ninguém fica esperando um terminal que não existe). HABBLAUD_CHAT_PERMISSION troca o modo.
// Estado em <dataDir>/chat.json: a sessão e as últimas mensagens de cada pasta. Node puro, sem shell.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { tr } from '../../shared/i18n';
import { claudeLaunch } from '../claude-bin';
import { errMsg, log } from '../log';

export const CHAT_TEXT_MAX = 20_000;
/** Mensagens guardadas por pasta (o balão mostra as últimas). */
export const THREAD_MAX = 30;
const REPLY_MAX = 12_000;
const STDERR_MAX = 2_000;
const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'] as const;

export interface ChatLine {
  role: 'user' | 'claude' | 'error';
  text: string;
  at: number;
}

export interface ChatThread {
  folder: string;
  /** Sessão do Claude Code que continua a conversa (--resume). */
  sessionId?: string;
  lines: ChatLine[];
  /** Rodando agora (ou na fila): quantas mensagens ainda vão ser processadas. */
  busy: number;
}

interface FolderState {
  sessionId?: string;
  lines: ChatLine[];
}

export interface ChatOptions {
  bin: string;
  file: string;
  env?: NodeJS.ProcessEnv;
  /** Para testes: troca o spawn do `claude`. */
  spawnFn?: typeof spawn;
  now?: () => number;
}

/** Pasta válida para conversar: caminho absoluto de uma pasta que existe. */
export function validFolder(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const p = raw.trim().replace(/[\\/]+$/, '');
  if (!p || !isAbsolute(p) || p.length > 1024) return undefined;
  try {
    return statSync(p).isDirectory() ? p : undefined;
  } catch {
    return undefined;
  }
}

/** Argumentos do `claude -p` (puro, testado). */
export function chatArgs(sessionId: string | undefined, permission: string): string[] {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', permission, '--permission-prompts', 'none'];
  if (sessionId) args.push('--resume', sessionId);
  return args;
}

/** O que importa de uma linha do stream-json: a sessão (init) e a resposta final (result). Puro. */
export function parseStreamLine(line: string): { sessionId?: string; result?: { text: string; error: boolean } } {
  let j: { type?: unknown; subtype?: unknown; session_id?: unknown; result?: unknown; is_error?: unknown };
  try {
    j = JSON.parse(line);
  } catch {
    return {};
  }
  const out: { sessionId?: string; result?: { text: string; error: boolean } } = {};
  if (typeof j.session_id === 'string' && j.session_id) out.sessionId = j.session_id;
  if (j.type === 'result') {
    const text = typeof j.result === 'string' ? j.result : '';
    out.result = { text, error: j.is_error === true || (typeof j.subtype === 'string' && j.subtype !== 'success') };
  }
  return out;
}

export class ChatService {
  private state = new Map<string, FolderState>();
  private queues = new Map<string, string[]>();
  private running = new Map<string, ChildProcess>();
  private readonly permission: string;
  private readonly now: () => number;

  constructor(private opts: ChatOptions) {
    const env = opts.env ?? process.env;
    const wanted = env.HABBLAUD_CHAT_PERMISSION?.trim();
    this.permission = wanted && (PERMISSION_MODES as readonly string[]).includes(wanted) ? wanted : 'auto';
    this.now = opts.now ?? Date.now;
    this.load();
  }

  /** A conversa de uma pasta (vazia se nunca houve). */
  thread(folder: string): ChatThread {
    const st = this.state.get(folder);
    const busy = (this.queues.get(folder)?.length ?? 0) + (this.running.has(folder) ? 1 : 0);
    return { folder, sessionId: st?.sessionId, lines: st?.lines.map((l) => ({ ...l })) ?? [], busy };
  }

  /** Pastas com conversa guardada (para a lista da barra), da mais recente para a mais antiga. */
  folders(): { path: string; lastAt: number; busy: boolean }[] {
    return [...this.state.entries()]
      .map(([path, st]) => ({ path, lastAt: st.lines.at(-1)?.at ?? 0, busy: this.running.has(path) || !!this.queues.get(path)?.length }))
      .sort((a, b) => b.lastAt - a.lastAt);
  }

  /** Manda uma mensagem: entra na fila da pasta e roda quando a anterior terminar. */
  send(rawFolder: unknown, rawText: unknown): ChatThread | { error: string } {
    const folder = validFolder(rawFolder);
    if (!folder) return { error: tr('pasta do projeto inválida') };
    const text = typeof rawText === 'string' ? rawText.trim() : '';
    if (!text) return { error: tr('mensagem vazia') };
    if (text.length > CHAT_TEXT_MAX) return { error: tr('mensagem longa demais') };
    this.push(folder, { role: 'user', text, at: this.now() });
    const q = this.queues.get(folder) ?? [];
    q.push(text);
    this.queues.set(folder, q);
    this.next(folder);
    return this.thread(folder);
  }

  /** Para o pedido em andamento da pasta e esvazia a fila dela. */
  stop(rawFolder: unknown): boolean {
    const folder = validFolder(rawFolder);
    if (!folder) return false;
    this.queues.delete(folder);
    const child = this.running.get(folder);
    if (!child) return false;
    child.kill('SIGTERM');
    return true;
  }

  /** Conversa nova na pasta: esquece a sessão (a próxima mensagem começa do zero) e o histórico. */
  reset(rawFolder: unknown): boolean {
    const folder = validFolder(rawFolder);
    if (!folder || this.running.has(folder)) return false;
    this.state.delete(folder);
    this.save();
    return true;
  }

  /** Encerra o que estiver rodando (o servidor vai parar). */
  close(): void {
    this.queues.clear();
    for (const child of this.running.values()) child.kill('SIGTERM');
  }

  // ---------------------------------------------------------------- internos

  private next(folder: string): void {
    if (this.running.has(folder)) return;
    const q = this.queues.get(folder);
    const text = q?.shift();
    if (!q?.length) this.queues.delete(folder);
    if (text === undefined) return;
    this.run(folder, text, this.state.get(folder)?.sessionId, true);
  }

  private run(folder: string, text: string, sessionId: string | undefined, canRetry: boolean): void {
    const launch = claudeLaunch(this.opts.bin, chatArgs(sessionId, this.permission), this.opts.env);
    const spawnFn = this.opts.spawnFn ?? spawn;
    let child: ChildProcess;
    try {
      child = spawnFn(launch.file, launch.args, {
        cwd: folder,
        env: this.opts.env ?? process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: launch.verbatim,
      });
    } catch (err) {
      this.push(folder, { role: 'error', text: tr('não consegui abrir o Claude Code: {0}', [errMsg(err)]), at: this.now() });
      this.next(folder);
      return;
    }
    this.running.set(folder, child);
    let result: { text: string; error: boolean } | undefined;
    let stderr = '';
    let newSession: string | undefined;
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => {
      stderr = (stderr + d).slice(-STDERR_MAX);
    });
    if (child.stdout) {
      createInterface({ input: child.stdout }).on('line', (line) => {
        const p = parseStreamLine(line);
        if (p.sessionId && !newSession) {
          newSession = p.sessionId;
          this.setSession(folder, p.sessionId);
        }
        if (p.result) result = p.result;
      });
    }
    child.on('error', (err) => {
      stderr = (stderr + errMsg(err)).slice(-STDERR_MAX);
    });
    child.on('close', (code, signal) => {
      this.running.delete(folder);
      // A sessão guardada sumiu (apagada, outra conta): tenta uma vez começando do zero.
      if (!result && sessionId && canRetry && /no conversation found|session.*not found/i.test(stderr)) {
        this.setSession(folder, undefined);
        this.run(folder, text, undefined, false);
        return;
      }
      if (result && !result.error) this.push(folder, { role: 'claude', text: result.text.slice(0, REPLY_MAX) || tr('(feito, sem texto na resposta)'), at: this.now() });
      else if (signal === 'SIGTERM') this.push(folder, { role: 'error', text: tr('parado'), at: this.now() });
      else {
        const why = result?.text || stderr.trim().split('\n').slice(-3).join(' ') || tr('o Claude Code saiu com o código {0}', [code ?? '?']);
        this.push(folder, { role: 'error', text: why.slice(0, REPLY_MAX), at: this.now() });
      }
      this.next(folder);
    });
    child.stdin?.on('error', () => {
      // O processo fechou a entrada antes de ler (falhou ao abrir): o 'close' conta o motivo.
    });
    child.stdin?.end(text);
  }

  private setSession(folder: string, sessionId: string | undefined): void {
    const st = this.state.get(folder) ?? { lines: [] };
    st.sessionId = sessionId;
    this.state.set(folder, st);
    this.save();
  }

  private push(folder: string, line: ChatLine): void {
    const st = this.state.get(folder) ?? { lines: [] };
    st.lines.push(line);
    if (st.lines.length > THREAD_MAX) st.lines.splice(0, st.lines.length - THREAD_MAX);
    this.state.set(folder, st);
    this.save();
  }

  private load(): void {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.opts.file, 'utf8'));
    } catch {
      return;
    }
    if (!raw || typeof raw !== 'object') return;
    for (const [folder, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!isAbsolute(folder) || !v || typeof v !== 'object') continue;
      const o = v as { sessionId?: unknown; lines?: unknown };
      const lines = Array.isArray(o.lines)
        ? o.lines
            .filter((l): l is ChatLine => !!l && typeof l === 'object' && ['user', 'claude', 'error'].includes((l as ChatLine).role) && typeof (l as ChatLine).text === 'string' && typeof (l as ChatLine).at === 'number')
            .slice(-THREAD_MAX)
        : [];
      this.state.set(folder, { sessionId: typeof o.sessionId === 'string' ? o.sessionId : undefined, lines });
    }
  }

  private save(): void {
    const out: Record<string, FolderState> = {};
    for (const [folder, st] of this.state) out[folder] = st;
    try {
      mkdirSync(dirname(this.opts.file), { recursive: true });
      const tmp = `${this.opts.file}.${randomUUID()}.tmp`;
      writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
      renameSync(tmp, this.opts.file);
    } catch (err) {
      log.warn(tr('Falha ao gravar a conversa: {0}', [errMsg(err)]));
    }
  }
}
