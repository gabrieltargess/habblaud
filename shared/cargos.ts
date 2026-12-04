// Cargos do time: cada personagem é um dev com cargo, e não "o subagente X". O cargo sai do tipo do agente
// ("ecc:security-reviewer" → Segurança, "ecc:react-reviewer" → Front-end...) e define o crachá (role) e o uniforme
// (peças de roupa e acessório, aplicadas por cima da aparência sorteada; cabelo e pele continuam variados).
// Puro: sem Node nem DOM.
import type { AppearanceParts } from './appearance';
import { tr } from './i18n';
import { appearanceFromSeed } from './world/appearance-flat';

export type CargoId =
  | 'techlead' | 'backend' | 'frontend' | 'seguranca' | 'design' | 'qa' | 'devops' | 'dados' | 'mobile' | 'arquitetura' | 'fullstack';

export interface Cargo {
  id: CargoId;
  /** Texto do crachá. */
  label: string;
  /** Uniforme do cargo: estilo e cor da roupa e acessório. */
  uniform: AppearanceParts;
}

interface CargoDef {
  label: () => string;
  uniform: AppearanceParts;
  /** Palavras do tipo (separado por pontuação) que levam a este cargo. */
  words?: readonly string[];
  /** Prefixos de palavra que levam a este cargo. */
  prefixes?: readonly string[];
}

const DEFS: Readonly<Record<CargoId, CargoDef>> = {
  techlead: {
    label: () => 'Tech Lead',
    uniform: { topStyle: 'jacket', top: '#b08a5e', topAccent: '#f4f4f0', accessory: 'none' },
  },
  seguranca: {
    label: () => tr('Segurança'),
    uniform: { topStyle: 'hoodie', top: '#3d4352', accessory: 'sunglasses', accessoryColor: '#22232b' },
    words: ['security', 'seguranca', 'owasp', 'sanitizer', 'bounty', 'perimeter', 'hipaa', 'phi', 'pentest', 'gateguard', 'safety'],
    prefixes: ['secur'],
  },
  design: {
    label: () => 'Design',
    uniform: { topStyle: 'sweater', top: '#8d66cf', accessory: 'beanie', accessoryColor: '#efb54a' },
    words: ['design', 'designer', 'ux', 'ui', 'a11y', 'accessibility', 'visual', 'brand', 'figma', 'canvas', 'interaction', 'typography', 'color', 'motion'],
  },
  qa: {
    label: () => 'QA',
    uniform: { topStyle: 'polo', top: '#efb54a', accessory: 'glasses', accessoryColor: '#b03a3a' },
    words: ['tdd', 'e2e', 'qa', 'evaluator', 'verification', 'verify', 'coverage', 'playwright', 'regression'],
    prefixes: ['test'],
  },
  devops: {
    label: () => 'DevOps',
    uniform: { topStyle: 'hoodie', top: '#8a96a3', accessory: 'cap', accessoryColor: '#2b2b33' },
    words: ['build', 'devops', 'deploy', 'deployment', 'docker', 'kubernetes', 'terraform', 'harness', 'loop', 'infra', 'network', 'homelab', 'pm2', 'ci', 'resolver', 'operator', 'gradle', 'cmake'],
  },
  dados: {
    label: () => tr('Dados'),
    uniform: { topStyle: 'sweater', top: '#36b0b0', accessory: 'glasses', accessoryColor: '#3f63a8' },
    words: ['database', 'data', 'sql', 'postgres', 'mysql', 'clickhouse', 'mle', 'ml', 'rag', 'pytorch', 'analytics', 'dataviz', 'etl'],
  },
  mobile: {
    label: () => 'Mobile',
    uniform: { topStyle: 'tshirt', top: '#e47aa8', accessory: 'headphones', accessoryColor: '#2b2b33' },
    words: ['flutter', 'dart', 'kotlin', 'swift', 'swiftui', 'android', 'ios', 'harmonyos', 'mobile', 'native'],
  },
  frontend: {
    label: () => 'Front-end',
    uniform: { topStyle: 'tshirt', top: '#4a86d8', accessory: 'headphones', accessoryColor: '#efb54a' },
    words: ['react', 'vue', 'frontend', 'front', 'angular', 'css', 'seo', 'nextjs', 'nuxt', 'vite', 'typescript', 'javascript', 'web', 'browser'],
  },
  arquitetura: {
    label: () => tr('Arquitetura'),
    uniform: { topStyle: 'shirt_tie', top: '#d3e3f4', topAccent: '#2f4c7d', accessory: 'glasses', accessoryColor: '#8a8f99' },
    words: ['architect', 'architecture', 'planner', 'plan', 'spec', 'blueprint', 'miner'],
  },
  backend: {
    label: () => 'Back-end',
    uniform: { topStyle: 'tshirt', top: '#4bab72', accessory: 'glasses', accessoryColor: '#2b2b33' },
    words: [
      'backend', 'back', 'python', 'go', 'golang', 'java', 'rust', 'cpp', 'csharp', 'fsharp', 'php', 'ruby', 'rails', 'django',
      'fastapi', 'springboot', 'quarkus', 'laravel', 'api', 'node', 'server', 'gdscript', 'perl',
    ],
  },
  fullstack: {
    label: () => 'Full-stack',
    uniform: { topStyle: 'hoodie', top: '#b04a5a', accessory: 'headphones', accessoryColor: '#f1efe9' },
  },
};

// A ordem importa: o primeiro cargo cujas palavras batem com o tipo vence ("go-build-resolver" é DevOps, não Back-end).
const ORDER: readonly CargoId[] = ['seguranca', 'design', 'qa', 'devops', 'dados', 'mobile', 'frontend', 'arquitetura', 'backend'];

function cargo(id: CargoId): Cargo {
  const d = DEFS[id];
  return { id, label: d.label(), uniform: { ...d.uniform } };
}

/** Cargo do agente principal. */
export function techLead(): Cargo {
  return cargo('techlead');
}

/** Cargo a partir do tipo do subagente ("ecc:security-reviewer" → Segurança); sem tipo conhecido, Full-stack. */
export function cargoFromType(type: string | undefined): Cargo {
  // Sem acento ("segurança" → "seguranca") antes de separar as palavras.
  const words = (type ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (const id of ORDER) {
    const d = DEFS[id];
    if (words.some((w) => d.words?.includes(w) || d.prefixes?.some((p) => w.startsWith(p)))) return cargo(id);
  }
  return cargo('fullstack');
}

const TALL_HAIR: readonly string[] = ['afro', 'bun', 'mohawk', 'pigtails'];

/**
 * Uniforme pronto para a `seed`: boné e gorro não combinam com cabelo alto, então nesse caso o cabelo vira "short"
 * (as mesmas regras que o sorteio e o editor seguem).
 */
export function uniformFor(c: Cargo, seed: number, look: 'f' | 'm', sub: boolean): AppearanceParts {
  const parts: AppearanceParts = { ...c.uniform };
  if (parts.accessory === 'cap' || parts.accessory === 'beanie') {
    const base = appearanceFromSeed(seed, { look, sub });
    if (TALL_HAIR.includes(base.hairStyle)) parts.hairStyle = 'short';
  }
  return parts;
}
