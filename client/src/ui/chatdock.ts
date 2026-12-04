// Barra de conversa: fixa no rodapé, logo abaixo do feed de atividade. Você escolhe o escritório (a pasta do projeto)
// e conversa com o Claude Code dali, nativo: cada mensagem roda um `claude -p` na pasta (server/chat/chat.ts), que
// continua a mesma conversa com --resume. Não depende de terminal aberto: fechar o kitty não derruba nada. Enquanto
// trabalha, o Claude aparece no escritório como o Tech Lead da sala, com os agentes que ele chamar.
// Os balões mostram as últimas mensagens da conversa daquele projeto. Clicar numa sala ou num agente do escritório
// leva a barra para aquele projeto. A altura da barra vira --chat-h na raiz: o feed sobe e a área do escritório desconta.
import type { AgentInfo, RoomInfo } from '../../../shared/types';
import type { UiComponent, UiContext } from './context';
import { h, setHidden, setText } from './dom';
import { renderMarkdown } from './markdown';
import { tr } from '../../../shared/i18n';

const FOLDER_KEY = 'habblaud.chat.folder';
const FOLDERS_EVERY_MS = 15_000;
const THREAD_BUSY_MS = 1_500;
const THREAD_IDLE_MS = 8_000;

export interface ChatFolder {
  path: string;
  name: string;
  lastAt: number;
  busy?: boolean;
}

export interface ChatLine {
  role: 'user' | 'claude' | 'error';
  text: string;
  at: number;
}

interface Thread {
  folder: string;
  lines: ChatLine[];
  busy: number;
}

/**
 * Projetos da lista: os que o servidor sugere (conversas, histórico) mais as salas abertas agora, sem repetir pasta;
 * as salas abertas primeiro, depois o mais recente. Puro (testado em chatdock.test.ts).
 */
export function mergeFolders(server: readonly ChatFolder[], rooms: readonly RoomInfo[], agents: readonly AgentInfo[]): ChatFolder[] {
  const open = new Set(rooms.filter((r) => agents.some((a) => a.roomId === r.id && a.status !== 'offline')).map((r) => r.path));
  const byPath = new Map<string, ChatFolder>();
  for (const r of rooms) if (open.has(r.path)) byPath.set(r.path, { path: r.path, name: r.name, lastAt: Date.now() });
  for (const f of server) {
    const cur = byPath.get(f.path);
    if (cur) cur.busy = f.busy;
    else byPath.set(f.path, { ...f });
  }
  return [...byPath.values()].sort((a, b) => Number(open.has(b.path)) - Number(open.has(a.path)) || b.lastAt - a.lastAt);
}

/** Enter manda; Shift+Enter (ou compondo acento) quebra a linha. Puro. */
export function enterSends(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing'>): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.isComposing;
}

function readSaved(): string {
  try {
    return localStorage.getItem(FOLDER_KEY) ?? '';
  } catch {
    return '';
  }
}

function save(folder: string): void {
  try {
    localStorage.setItem(FOLDER_KEY, folder);
  } catch {
    // Sem armazenamento (aba privada): a escolha vale só nesta página.
  }
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || tr('erro {0}', [res.status]));
  return body;
}

async function postJson<T>(url: string, data: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || tr('erro {0}', [res.status]));
  return body;
}

export class ChatDock implements UiComponent {
  readonly el: HTMLElement;
  private folderSel: HTMLSelectElement;
  private threadEl: HTMLElement;
  private box: HTMLTextAreaElement;
  private sendBtn: HTMLButtonElement;
  private stopBtn: HTMLButtonElement;
  private resetBtn: HTMLButtonElement;
  private busyEl: HTMLElement;
  private note: HTMLElement;
  private folder = readSaved();
  private serverFolders: ChatFolder[] = [];
  private foldersKey = '';
  private thread: Thread | null = null;
  private threadKey = '';
  private available = true;
  private lastSel = '';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private drafts = new Map<string, string>();

  constructor(private ctx: UiContext) {
    this.folderSel = h('select', { class: 'ui-chat__select', attrs: { 'aria-label': tr('Escritório') } });
    this.folderSel.addEventListener('change', () => this.choose(this.folderSel.value));
    this.folderSel.addEventListener('keydown', (e) => e.stopPropagation());

    this.busyEl = h('span', { class: 'ui-chat__busy', text: tr('trabalhando…'), hidden: true });
    this.stopBtn = h('button', { class: 'ui-chat__mini', text: tr('Parar'), hidden: true, attrs: { type: 'button' } });
    this.stopBtn.addEventListener('click', () => void this.post('/api/chat/stop'));
    this.resetBtn = h('button', { class: 'ui-chat__mini', text: tr('Nova conversa'), attrs: { type: 'button', title: tr('Esquece esta conversa: a próxima mensagem começa do zero') } });
    this.resetBtn.addEventListener('click', () => void this.post('/api/chat/reset'));

    this.threadEl = h('ol', { class: 'ui-chat__thread', hidden: true, attrs: { 'aria-label': tr('Conversa'), 'aria-live': 'polite' } });
    this.box = h('textarea', { class: 'ui-chat__input', attrs: { rows: '1', placeholder: tr('Peça algo para o time deste escritório…'), 'aria-label': tr('Mensagem') } });
    this.box.addEventListener('keydown', (e) => {
      if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
      if (enterSends(e)) {
        e.preventDefault();
        void this.send();
      }
    });
    this.box.addEventListener('input', () => {
      this.drafts.set(this.folder, this.box.value);
      this.resize();
      this.sync();
    });
    this.sendBtn = h('button', { class: 'ui-btn ui-chat__send', text: tr('Enviar'), attrs: { type: 'button' } });
    this.sendBtn.addEventListener('click', () => void this.send());
    this.note = h('p', { class: 'ui-chat__note', hidden: true });

    const head = h(
      'div',
      { class: 'ui-chat__head' },
      h('span', { class: 'ui-chat__icon', text: '💬', attrs: { 'aria-hidden': 'true' } }),
      h('label', { class: 'ui-chat__field' }, h('span', { class: 'ui-chat__label', text: tr('Escritório') }), this.folderSel),
      this.busyEl,
      h('span', { class: 'ui-chat__spacer' }),
      this.stopBtn,
      this.resetBtn,
    );
    const row = h('div', { class: 'ui-chat__row' }, this.box, this.sendBtn);
    this.el = h('section', { class: 'ui-panel ui-chat', attrs: { 'aria-label': tr('Conversa com o escritório'), id: 'ui-chat' } }, head, this.threadEl, row, this.note);
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => this.publishHeight()).observe(this.el);
    void this.loadFolders();
    setInterval(() => void this.loadFolders(), FOLDERS_EVERY_MS);
  }

  render(): void {
    this.followSelection();
    const snap = this.ctx.store.snapshot;
    const folders = mergeFolders(this.serverFolders, snap?.rooms ?? [], snap?.agents ?? []);
    if (!folders.some((f) => f.path === this.folder) && folders[0]) this.choose(folders[0].path, false);
    const key = folders.map((f) => `${f.path}\u0000${f.name}`).join('\u0001');
    if (key !== this.foldersKey) {
      this.foldersKey = key;
      this.folderSel.replaceChildren(...folders.map((f) => h('option', { text: f.name, attrs: { value: f.path, title: f.path } })));
    }
    this.folderSel.value = this.folder;
    this.folderSel.disabled = !folders.length;
    this.sync();
  }

  // ---------------------------------------------------------------- internos

  /** Troca de projeto: o rascunho é de cada um, e a conversa vem do servidor. */
  private choose(folder: string, remember = true): void {
    if (folder === this.folder && this.thread) return;
    this.folder = folder;
    if (remember) save(folder);
    this.box.value = this.drafts.get(folder) ?? '';
    this.resize();
    this.thread = null;
    this.threadKey = '';
    this.threadEl.replaceChildren();
    void this.loadThread();
  }

  /** Clicou numa sala ou num agente do escritório: a barra passa a falar com aquele projeto. */
  private followSelection(): void {
    const sel = this.ctx.selection();
    const key = sel ? `${sel.type}:${sel.id}` : '';
    if (key === this.lastSel) return;
    this.lastSel = key;
    if (!sel) return;
    const roomId = sel.type === 'room' ? sel.id : this.ctx.agent(sel.id)?.roomId;
    const path = this.ctx.store.snapshot?.rooms.find((r) => r.id === roomId)?.path;
    if (path) this.choose(path);
  }

  private async loadFolders(): Promise<void> {
    try {
      const r = await getJson<{ folders: ChatFolder[] }>('/api/chat');
      this.serverFolders = r.folders ?? [];
      this.available = true;
    } catch (err) {
      this.available = false;
      this.showNote((err as Error).message);
    }
    this.ctx.invalidate();
  }

  private async loadThread(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const folder = this.folder;
    if (!folder || !this.available) return;
    try {
      const t = await getJson<Thread>(`/api/chat/thread?folder=${encodeURIComponent(folder)}`);
      if (folder !== this.folder) return;
      this.thread = t;
    } catch {
      // Sem conexão: tenta de novo na próxima volta.
    }
    this.ctx.invalidate();
    this.timer = setTimeout(() => void this.loadThread(), this.thread?.busy ? THREAD_BUSY_MS : THREAD_IDLE_MS);
  }

  private async send(): Promise<void> {
    const text = this.box.value.trim();
    if (!text || !this.folder) return;
    this.sendBtn.disabled = true;
    try {
      this.thread = await postJson<Thread>('/api/chat', { folder: this.folder, text });
      this.box.value = '';
      this.drafts.delete(this.folder);
      this.resize();
      this.showNote('');
    } catch (err) {
      this.showNote((err as Error).message);
    }
    this.sendBtn.disabled = false;
    this.ctx.invalidate();
    void this.loadThread();
    this.box.focus();
  }

  private async post(url: string): Promise<void> {
    try {
      await postJson(url, { folder: this.folder });
      this.showNote('');
    } catch (err) {
      this.showNote((err as Error).message);
    }
    void this.loadThread();
  }

  /** Balões, botões e o "trabalhando…" conforme a conversa carregada. */
  private sync(): void {
    const t = this.thread;
    const busy = !!t?.busy;
    setHidden(this.busyEl, !busy);
    setHidden(this.stopBtn, !busy);
    setHidden(this.resetBtn, busy || !t?.lines.length);
    this.sendBtn.disabled = !this.available || !this.folder || !this.box.value.trim();
    this.box.disabled = !this.available || !this.folder;

    const lines = t?.lines.slice(-12) ?? [];
    const key = `${t?.folder}|${lines.length}|${lines.at(-1)?.at}|${busy}`;
    if (key === this.threadKey) return;
    this.threadKey = key;
    this.threadEl.replaceChildren(
      ...lines.map((l) => {
        const body = h('div', { class: 'ui-chat__text' });
        if (l.role === 'claude') body.append(renderMarkdown(l.text));
        else setText(body, l.text);
        return h('li', { class: `ui-chat__bubble ui-chat__bubble--${l.role}` }, body);
      }),
      ...(busy ? [h('li', { class: 'ui-chat__bubble ui-chat__bubble--claude is-typing', text: '…' })] : []),
    );
    setHidden(this.threadEl, !lines.length && !busy);
    this.threadEl.scrollTop = this.threadEl.scrollHeight;
  }

  private showNote(text: string): void {
    setText(this.note, text);
    setHidden(this.note, !text);
  }

  private resize(): void {
    this.box.style.height = 'auto';
    this.box.style.height = `${Math.min(this.box.scrollHeight, 140)}px`;
  }

  private publishHeight(): void {
    // Fixa na tela, a barra não tem offsetParent: escondida (modo cidade), a altura é 0.
    this.ctx.root.style.setProperty('--chat-h', `${this.el.offsetHeight}px`);
  }
}
