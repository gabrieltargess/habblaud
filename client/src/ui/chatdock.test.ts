import { describe, expect, it } from 'vitest';
import type { AgentInfo, RoomInfo } from '../../../shared/types';
import { canChat, chatRooms, roomLeads } from './chatdock';

const agent = (id: string, roomId: string, over: Partial<AgentInfo> = {}): AgentInfo =>
  ({ id, roomId, kind: 'main', name: id, status: 'idle', lastEventAt: 0, ...over }) as AgentInfo;
const room = (id: string, name: string): RoomInfo => ({ id, name, path: id }) as RoomInfo;

describe('roomLeads', () => {
  it('só os principais presentes da sala, quem precisa de você primeiro', () => {
    const agents = [
      agent('ocioso', '/a', { lastEventAt: 9 }),
      agent('trabalhando', '/a', { status: 'working', lastEventAt: 1 }),
      agent('esperando', '/a', { status: 'waiting' }),
      agent('saindo', '/a', { status: 'offline' }),
      agent('sub', '/a', { kind: 'sub', status: 'working' }),
      agent('outra-sala', '/b', { status: 'waiting' }),
    ];
    expect(roomLeads(agents, '/a').map((a) => a.id)).toEqual(['esperando', 'trabalhando', 'ocioso']);
  });

  it('no mesmo status, o mais recente primeiro', () => {
    const agents = [agent('velho', '/a', { lastEventAt: 1 }), agent('novo', '/a', { lastEventAt: 5 })];
    expect(roomLeads(agents, '/a').map((a) => a.id)).toEqual(['novo', 'velho']);
  });
});

describe('quem recebe mensagens', () => {
  it('na sala, a sessão com o plugin vem antes, mesmo ociosa', () => {
    const agents = [agent('sem-plugin', '/a', { status: 'waiting' }), agent('com-plugin', '/a', { canMessage: true })];
    expect(roomLeads(agents, '/a').map((a) => a.id)).toEqual(['com-plugin', 'sem-plugin']);
  });

  it('canChat: só a sala com alguém que recebe', () => {
    const agents = [agent('1', '/a'), agent('2', '/b', { canMessage: true })];
    expect(canChat(agents, '/a')).toBe(false);
    expect(canChat(agents, '/b')).toBe(true);
  });
});

describe('chatRooms', () => {
  it('só salas com alguém para conversar, em ordem alfabética', () => {
    const rooms = [room('/z', 'zeta'), room('/a', 'alfa'), room('/v', 'vazia')];
    const agents = [agent('1', '/z'), agent('2', '/a'), agent('3', '/v', { status: 'offline' })];
    expect(chatRooms(rooms, agents).map((r) => r.name)).toEqual(['alfa', 'zeta']);
  });
});
