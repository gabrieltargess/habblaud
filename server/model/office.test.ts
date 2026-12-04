import { describe, expect, it } from 'vitest';
import { nameKey } from '../../shared/appearance';
import { NAME_POOL, nameFromType } from '../../shared/names';
import { cargoFromType, uniformFor } from '../../shared/cargos';
import { appearanceFromSeed } from '../../shared/world/appearance-flat';
import { setQuiet } from '../log';
import { subagentTypeOf } from '../sources/subagents';
import { NameStore } from './names';
import { Office } from './office';

setQuiet(true);

function makeOffice() {
  let clock = 1_000_000;
  const office = new Office({
    names: new NameStore(null),
    version: 't',
    startedAt: clock,
    accounts: (s) => [{ id: 'acc', short: 'C', name: 'Conta C', color: '#f08a3c', configDir: '/x', sessions: s.get('acc') ?? 0, usageStatus: 'disabled' }],
    sources: () => [],
    accountName: () => 'Conta C',
    now: () => clock,
  });
  const now = () => clock;
  office.addMain({ id: 'acc:1', account: 'acc', sessionId: 's1', cwd: '/p/a', role: 'x', startedAt: now(), status: 'working' });
  const addSub = (id: string, subagentType?: string) =>
    office.addSub({ id, parentId: 'acc:1', sessionId: 's1', role: subagentType ?? 'Subagente', subagentType, background: false, startedAt: now() });
  const nameOf = (id: string) => office.get(id)!.name;
  return { office, addSub, nameOf, advance: (ms: number) => (clock += ms) };
}

const inPool = (name: string) => NAME_POOL.some((p) => nameKey(p.name) === nameKey(name));

describe('time de devs: nome de gente e cargo no crachá', () => {
  it('subagente tem nome do sorteio (nunca o tipo) e o cargo que sai do tipo', () => {
    const { office, addSub, nameOf } = makeOffice();
    addSub('s1:a', 'ecc:security-reviewer');
    addSub('s1:b', 'ecc:react-reviewer');
    addSub('s1:c', 'ecc:python-reviewer');
    addSub('s1:d', 'design-systems:create-component');
    for (const id of ['s1:a', 's1:b', 's1:c', 's1:d']) expect(inPool(nameOf(id))).toBe(true);
    expect(['s1:a', 's1:b', 's1:c', 's1:d'].map((id) => office.get(id)!.role)).toEqual(['Segurança', 'Front-end', 'Back-end', 'Design']);
  });

  it('cada um veste o uniforme do cargo', () => {
    const { office, addSub } = makeOffice();
    addSub('s1:a', 'ecc:security-reviewer');
    expect(office.get('s1:a')!.parts).toMatchObject({ topStyle: 'hoodie', accessory: 'sunglasses' });
    expect(office.get('acc:1')!.role).toBe('Tech Lead');
    expect(office.get('acc:1')!.parts).toMatchObject({ topStyle: 'jacket' });
  });

  it('nomes não se repetem e sem tipo o cargo é Full-stack', () => {
    const { office, addSub, nameOf } = makeOffice();
    addSub('s1:a', 'ecc:code-reviewer');
    addSub('s1:b', 'ecc:code-reviewer');
    addSub('s1:c');
    expect(new Set([nameOf('acc:1'), nameOf('s1:a'), nameOf('s1:b'), nameOf('s1:c')]).size).toBe(4);
    expect(office.get('s1:c')!.role).toBe('Full-stack');
  });
});

describe('cargoFromType', () => {
  it('mapeia os agentes da ECC e os embutidos', () => {
    const role = (t?: string) => cargoFromType(t).label;
    expect(role('ecc:go-build-resolver')).toBe('DevOps');
    expect(role('ecc:tdd-guide')).toBe('QA');
    expect(role('ecc:database-reviewer')).toBe('Dados');
    expect(role('ecc:flutter-reviewer')).toBe('Mobile');
    expect(role('ecc:architect')).toBe('Arquitetura');
    expect(role('ecc:a11y-architect')).toBe('Design');
    expect(role('revisor-de-segurança')).toBe('Segurança');
    expect(role('Explore')).toBe('Full-stack');
    expect(role(undefined)).toBe('Full-stack');
  });

  it('boné e gorro não ficam em cima de cabelo alto', () => {
    for (let seed = 0; seed < 200; seed++) {
      const parts = uniformFor(cargoFromType('ecc:ui-designer'), seed, 'f', true);
      const hair = parts.hairStyle ?? appearanceFromSeed(seed, { look: 'f', sub: true }).hairStyle;
      expect(['afro', 'bun', 'mohawk', 'pigtails']).not.toContain(hair);
    }
  });
});

describe('nameFromType', () => {
  it('separa por pontuação e capitaliza cada palavra', () => {
    expect(nameFromType('code-reviewer')?.name).toBe('Code Reviewer');
    expect(nameFromType('code_reviewer')?.name).toBe('Code Reviewer');
    expect(nameFromType('  revisor  ')?.name).toBe('Revisor');
  });

  it('a dica visual do pool vale quando o nome é um dos de lá, e é estável', () => {
    const pooled = NAME_POOL[0];
    expect(nameFromType(pooled.name.toLowerCase())).toEqual({ name: pooled.name, look: pooled.look });
    expect(nameFromType('code-reviewer')).toEqual(nameFromType('code-reviewer'));
  });

  it('null quando não serve como nome de personagem', () => {
    expect(nameFromType('')).toBeNull();
    expect(nameFromType('---')).toBeNull();
    // Acima de NAME_MAX (24).
    expect(nameFromType('um-tipo-com-nome-exageradamente-comprido')).toBeNull();
  });
});

describe('subagentTypeOf', () => {
  it('o tipo do meta vence o da chamada; sem tipo e workflow ficam de fora', () => {
    expect(subagentTypeOf({ agentType: 'code-reviewer' }, 'explore')).toBe('code-reviewer');
    expect(subagentTypeOf(undefined, 'explore')).toBe('explore');
    expect(subagentTypeOf(undefined, undefined)).toBeUndefined();
    expect(subagentTypeOf({ agentType: 'workflow-subagent' }, undefined)).toBeUndefined();
  });
});
