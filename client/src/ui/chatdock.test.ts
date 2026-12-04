import { describe, expect, it } from 'vitest';
import type { AgentInfo, RoomInfo } from '../../../shared/types';
import { enterSends, mergeFolders } from './chatdock';

const room = (id: string, name: string): RoomInfo => ({ id, name, path: id }) as RoomInfo;
const agent = (roomId: string, status = 'idle'): AgentInfo => ({ id: `a${roomId}`, roomId, kind: 'main', status }) as AgentInfo;

describe('mergeFolders', () => {
  it('salas abertas primeiro, depois as do servidor pela mais recente, sem repetir pasta', () => {
    const server = [
      { path: '/velho', name: 'velho', lastAt: 1 },
      { path: '/aberta', name: 'aberta', lastAt: 2, busy: true },
      { path: '/novo', name: 'novo', lastAt: 9 },
    ];
    const out = mergeFolders(server, [room('/aberta', 'Aberta')], [agent('/aberta')]);
    expect(out.map((f) => f.path)).toEqual(['/aberta', '/novo', '/velho']);
    expect(out[0]).toMatchObject({ name: 'Aberta', busy: true });
  });

  it('sala sem ninguém presente não conta como aberta', () => {
    const out = mergeFolders([{ path: '/x', name: 'x', lastAt: 5 }], [room('/vazia', 'vazia')], [agent('/vazia', 'offline')]);
    expect(out.map((f) => f.path)).toEqual(['/x']);
  });
});

describe('enterSends', () => {
  it('Enter manda; Shift+Enter e composição não', () => {
    expect(enterSends({ key: 'Enter', shiftKey: false, isComposing: false })).toBe(true);
    expect(enterSends({ key: 'Enter', shiftKey: true, isComposing: false })).toBe(false);
    expect(enterSends({ key: 'Enter', shiftKey: false, isComposing: true })).toBe(false);
    expect(enterSends({ key: 'a', shiftKey: false, isComposing: false })).toBe(false);
  });
});
