// Barra de conversa: campo de mensagem fixo no rodapé, logo abaixo do feed de atividade. Você escolhe o escritório
// (a sala do projeto) e, se a sala tiver mais de uma sessão, com qual Tech Lead falar; a mensagem vai pelo mesmo
// caminho da caixa da gaveta (MessageComposer → POST /api/messages → plugin habblaud-mensagens), como se você tivesse
// digitado no terminal daquela sessão. Clicar numa sala ou num agente do escritório leva a barra para aquela sala.
// A altura da barra vira a variável --chat-h na raiz: o feed sobe e a área livre do escritório desconta a barra.
import type { AgentInfo, RoomInfo } from '../../../shared/types';
import { MessageComposer } from './composer';
import type { UiComponent, UiContext } from './context';
import { h, setHidden, setText } from './dom';
import { statusLabel } from './model';
import { tr } from '../../../shared/i18n';

const ROOM_KEY = 'habblaud.chat.room';

/** Quem atende a sala: quem precisa de você, depois quem está trabalhando, depois o mais recente. */
const STATUS_RANK: Record<string, number> = { waiting: 0, working: 1, shell: 2, idle: 3 };

/**
 * Principais presentes na sala, na ordem de quem atende: primeiro quem recebe mensagens (sessão com o plugin), depois
 * quem precisa de você, quem está trabalhando e o mais recente. Puro (testado em chatdock.test.ts).
 */
export function roomLeads(agents: readonly AgentInfo[], roomId: string): AgentInfo[] {
  return agents
    .filter((a) => a.kind === 'main' && a.roomId === roomId && a.status !== 'offline' && a.status !== 'done')
    .sort(
      (a, b) =>
        Number(!a.canMessage) - Number(!b.canMessage) ||
        (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) ||
        b.lastEventAt - a.lastEventAt,
    );
}

/** A sala tem alguém que recebe mensagens agora. Puro. */
export function canChat(agents: readonly AgentInfo[], roomId: string): boolean {
  return roomLeads(agents, roomId).some((a) => a.canMessage);
}

/** Salas com alguém para conversar, em ordem alfabética. Puro. */
export function chatRooms(rooms: readonly RoomInfo[], agents: readonly AgentInfo[]): RoomInfo[] {
  return rooms.filter((r) => roomLeads(agents, r.id).length > 0).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

function readSaved(): string {
  try {
    return localStorage.getItem(ROOM_KEY) ?? '';
  } catch {
    return '';
  }
}

function save(roomId: string): void {
  try {
    localStorage.setItem(ROOM_KEY, roomId);
  } catch {
    // Sem armazenamento (aba privada): a escolha vale só nesta página.
  }
}

export class ChatDock implements UiComponent {
  readonly el: HTMLElement;
  private roomSel: HTMLSelectElement;
  private leadSel: HTMLSelectElement;
  private leadWrap: HTMLElement;
  private composer: MessageComposer;
  private note: HTMLElement;
  private roomId = readSaved();
  /** Tech Lead escolhido à mão em cada sala (senão vale quem atende). */
  private leadByRoom = new Map<string, string>();
  private roomsKey = '';
  private leadsKey = '';
  private lastSel = '';
  /** Escolheu a sala nesta página (no seletor ou clicando no escritório): a barra não troca sozinha. */
  private picked = false;

  constructor(private ctx: UiContext) {
    this.roomSel = h('select', { class: 'ui-chat__select', attrs: { 'aria-label': tr('Escritório') } });
    this.leadSel = h('select', { class: 'ui-chat__select', attrs: { 'aria-label': tr('Falar com') } });
    this.roomSel.addEventListener('change', () => {
      this.roomId = this.roomSel.value;
      this.picked = true;
      save(this.roomId);
      ctx.invalidate();
    });
    this.leadSel.addEventListener('change', () => {
      this.leadByRoom.set(this.roomId, this.leadSel.value);
      ctx.invalidate();
    });
    // Teclas dentro dos seletores não disparam os atalhos globais (setas, letras).
    for (const s of [this.roomSel, this.leadSel]) s.addEventListener('keydown', (e) => e.stopPropagation());
    this.leadWrap = h('label', { class: 'ui-chat__field' }, h('span', { class: 'ui-chat__label', text: tr('Falar com') }), this.leadSel);
    this.composer = new MessageComposer(ctx, 'drawer');
    this.note = h('p', { class: 'ui-chat__note', hidden: true });
    const head = h(
      'div',
      { class: 'ui-chat__head' },
      h('span', { class: 'ui-chat__icon', text: '💬', attrs: { 'aria-hidden': 'true' } }),
      h('label', { class: 'ui-chat__field' }, h('span', { class: 'ui-chat__label', text: tr('Escritório') }), this.roomSel),
      this.leadWrap,
    );
    this.el = h('section', { class: 'ui-panel ui-chat', attrs: { 'aria-label': tr('Conversa com o escritório'), id: 'ui-chat' } }, head, this.note, this.composer.el);
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => this.publishHeight()).observe(this.el);
    }
  }

  render(): void {
    const snap = this.ctx.store.snapshot;
    const agents = snap?.agents ?? [];
    const rooms = chatRooms(snap?.rooms ?? [], agents);
    this.followSelection();

    // Sala escolhida que fechou (ou nunca escolhida): a primeira da lista. Sem escolha nesta página, começa numa sala
    // que recebe mensagens (uma sessão aberta antes do plugin não recebe até o /reload-plugins).
    if (!rooms.some((r) => r.id === this.roomId)) this.roomId = rooms[0]?.id ?? '';
    if (!this.picked && this.roomId && !canChat(agents, this.roomId)) {
      this.roomId = rooms.find((r) => canChat(agents, r.id))?.id ?? this.roomId;
    }

    const chatty = new Set(rooms.filter((r) => canChat(agents, r.id)).map((r) => r.id));
    const roomsKey = rooms.map((r) => `${r.id}\u0000${r.name}\u0000${chatty.has(r.id)}`).join('\u0001');
    if (roomsKey !== this.roomsKey) {
      this.roomsKey = roomsKey;
      this.roomSel.replaceChildren(
        ...rooms.map((r) =>
          h('option', { text: chatty.has(r.id) ? r.name : tr('{0} · sem mensagens', [r.name]), attrs: { value: r.id, title: r.path } }),
        ),
      );
    }
    this.roomSel.value = this.roomId;
    this.roomSel.disabled = rooms.length === 0;

    const leads = this.roomId ? roomLeads(agents, this.roomId) : [];
    const chosen = this.leadByRoom.get(this.roomId);
    const lead = leads.find((a) => a.id === chosen) ?? leads[0];
    const leadsKey = leads.map((a) => `${a.id}\u0000${a.name}\u0000${a.status}\u0000${!!a.canMessage}`).join('\u0001');
    if (leadsKey !== this.leadsKey) {
      this.leadsKey = leadsKey;
      this.leadSel.replaceChildren(...leads.map((a) => h('option', { text: `${a.name} · ${statusLabel(a.status)}`, attrs: { value: a.id } })));
    }
    if (lead) this.leadSel.value = lead.id;
    setHidden(this.leadWrap, leads.length < 2);

    const mode = this.composer.render(lead, lead?.id ?? `sala:${this.roomId}`);
    // A gaveta esconde a caixa fora do 'ready'; aqui a barra diz o motivo com as palavras do escritório.
    const note = !rooms.length
      ? tr('Nenhum escritório aberto: abra o Claude Code num projeto e ele aparece aqui.')
      : mode === 'hint'
        ? tr('O Claude de {0} foi aberto antes do plugin de mensagens: no terminal dele, digite /reload-plugins (ou feche e abra de novo). Ou escolha outro escritório.', [rooms.find((r) => r.id === this.roomId)?.name ?? ''])
        : this.composer.modeText;
    setText(this.note, note);
    setHidden(this.note, !note);
    setHidden(this.composer.el, mode !== 'ready');
  }

  /** Clicou numa sala ou num agente do escritório: a barra passa a falar com aquela sala. */
  private followSelection(): void {
    const sel = this.ctx.selection();
    const key = sel ? `${sel.type}:${sel.id}` : '';
    if (key === this.lastSel) return;
    this.lastSel = key;
    if (!sel) return;
    const roomId = sel.type === 'room' ? sel.id : this.ctx.agent(sel.id)?.roomId;
    if (!roomId) return;
    this.roomId = roomId;
    this.picked = true;
    save(roomId);
    const agent = sel.type === 'agent' ? this.ctx.agent(sel.id) : undefined;
    if (agent?.kind === 'main') this.leadByRoom.set(roomId, agent.id);
  }

  private publishHeight(): void {
    // Fixa na tela, a barra não tem offsetParent: escondida (modo cidade), a altura é 0.
    this.ctx.root.style.setProperty('--chat-h', `${this.el.offsetHeight}px`);
  }
}
