import { Gladiia } from './operators/gladiia.js';
import { KirinRYato } from './operators/kirin_r_yato.js';
import { TexasOmertosa } from './operators/texas_omertosa.js';
import { FrostNova } from './enemies/frostnova.js';
import { ShieldedSoldier } from './enemies/shielded_soldier.js';
import { Butcher } from './enemies/butcher.js';
import { HoundPro } from './enemies/hound_pro.js';
import { MonsterMk2 } from './enemies/monster_mk2.js';
import { Raptor } from './enemies/raptor.js';
import { Ep10ArtilleryStage } from './stages/ep10_artillery.js';
import { PracticeArenaStage } from './stages/practice_arena.js';
import { Fiammetta } from './operators/fiammetta.js';
import { Passenger } from './operators/passenger.js';
import { VioletMizutsuneOrchid } from './operators/violet_mizutsune_orchid.js';
import { Haruka } from './operators/haruka.js';
import { Tragodia } from './operators/tragodia.js';

export const OPERATORS = [
  { id: 'gladiia', create: (skill, moduleId) => new Gladiia(skill, moduleId) },
  { id: 'kirin_r_yato', create: (skill, moduleId) => new KirinRYato(skill, moduleId) },
  { id: 'texas_omertosa', create: (skill, moduleId) => new TexasOmertosa(skill, moduleId) },
  { id: 'fiammetta', create: (skill, moduleId) => new Fiammetta(skill, moduleId) },
  { id: 'passenger', create: (skill, moduleId) => new Passenger(skill, moduleId) },
  { id: 'violet_mizutsune_orchid', create: (skill, moduleId) => new VioletMizutsuneOrchid(skill, moduleId) },
  { id: 'haruka', create: (skill, moduleId) => new Haruka(skill, moduleId) },
  { id: 'tragodia', create: (skill, moduleId) => new Tragodia(skill, moduleId) }
];

export const STAGES = [
  {
    id: 'ep10_artillery',
    description: 'Artillery encounter with a FrostNova boss phase.',
    supportsChallenge: true,
    create: (mode) => new Ep10ArtilleryStage(mode)
  },
  {
    id: 'practice_arena',
    description: 'Sandbox arena with central high-ground blocks and clickable enemy summon cards.',
    supportsChallenge: true,
    create: (mode) => new PracticeArenaStage(mode)
  }
];

export const ENEMIES = {
  frostnova: FrostNova,
  shielded_soldier: ShieldedSoldier,
  butcher: Butcher,
  hound_pro: HoundPro,
  monster_mk2: MonsterMk2,
  raptor: Raptor
};

export function getOperatorEntry(id) {
  return OPERATORS.find(o => o.id === id) || null;
}

export function getStageEntry(id) {
  return STAGES.find(s => s.id === id) || null;
}