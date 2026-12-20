/**
 * Learn-MkIV battle engine (pure logic, no React/Three).
 *
 * Rules implemented here are the MkIV fundamentals documented in
 * docs/rules/warmachine-mkiv/README.md (sources cited there):
 *  - Turn = Maintenance -> Control -> Activation.
 *      Maintenance: all focus removed from warjacks; caster focus capped at ARC.
 *      Control: warcaster replenishes focus to its ARC stat; warjacks in its
 *        battlegroup within CTRL power up (+1 focus); caster allocates focus
 *        to battlegroup warjacks in CTRL (max 3 per warjack; Avatar of Menoth 4).
 *      Activation: each model activates once, any order. Normal movement
 *        (Full Advance SPD / Run SPD+5 costing 1 focus for a warjack and ending
 *        the activation / Charge SPD+3 toward a target in melee range, costing
 *        1 focus for a warjack, first attack's damage boosted if it moved >=3"
 *        and hits / Aim +2 to ranged attack rolls this activation) resolves
 *        before combat actions.
 *  - Attack roll: 2d6 + MAT (melee) or RAT (ranged) >= DEF hits.
 *    Damage roll: 2d6 + POW; damage points = damage total - ARM (min 0).
 *    Boosting a roll with focus rolls one extra die and drops the lowest.
 *    "Powerful Charge" weapons gain +2 to charge attack rolls with that weapon.
 *  - Distances are base-edge to base-edge. This trainer measures movement
 *    center-to-center (disclosed simplification) and deploys in 8" zones
 *    (standard MkIV deployment; scenarios vary).
 *
 * Spells, feats, power attacks, abilities and AoE blast damage are NOT
 * automated in this learning build; cards list them for reference.
 */
import type { AttackResult, BattleState, PlacedUnit, Roster, UnitDef } from './types'

export const TABLE_IN = 48
export const DEPLOY_IN = 8
export const MM_PER_INCH = 25.4
export const MAX_FOCUS_PER_JACK = 3

export function unitDef(roster: Roster, key: string): UnitDef {
  const u = roster.units[key]
  if (!u) throw new Error(`unknown unit ${key}`)
  return u
}

export function baseRadiusIn(def: UnitDef): number {
  return (def.baseMm ?? 40) / MM_PER_INCH / 2
}

export function centerDist(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

/** base-edge to base-edge distance in inches (0 when bases overlap/touch). */
export function edgeDist(roster: Roster, a: PlacedUnit, b: PlacedUnit): number {
  if (a.x === null || a.z === null || b.x === null || b.z === null) return Infinity
  const d = centerDist({ x: a.x, z: a.z }, { x: b.x, z: b.z })
  return Math.max(0, d - baseRadiusIn(unitDef(roster, a.unitKey)) - baseRadiusIn(unitDef(roster, b.unitKey)))
}

export function findUnit(state: BattleState, id: string): PlacedUnit {
  const u = state.units.find((x) => x.id === id)
  if (!u) throw new Error(`unknown placed unit ${id}`)
  return u
}

function log(state: BattleState, player: 0 | 1 | null, text: string) {
  state.log.push({ round: state.round, player, text })
  if (state.log.length > 300) state.log.splice(0, state.log.length - 300)
}

export function createBattle(roster: Roster, p1ArmyId: string, p2ArmyId: string, p1Name: string, p2Name: string): BattleState {
  const mk = (player: 0 | 1, armyId: string): PlacedUnit[] => {
    const army = roster.armies.find((a) => a.id === armyId)
    if (!army) throw new Error(`unknown army ${armyId}`)
    return army.units.map((unitKey) => {
      const def = unitDef(roster, unitKey)
      return {
        id: `p${player}-${unitKey}`, unitKey, player, x: null, z: null, facing: player === 0 ? Math.PI : 0,
        hp: def.health ?? 0, focus: 0, spent: false, destroyed: false,
        moved: false, moveDistance: 0, aimed: false, chargedTargetId: null, chargeAttackUsed: false,
      }
    })
  }
  const p1 = mk(0, p1ArmyId)
  const p2 = mk(1, p2ArmyId)
  const casterOf = (pid: 0 | 1, units: PlacedUnit[]) =>
    units.find((u) => unitDef(roster, u.unitKey).type === 'warcaster')?.id ?? ''
  const state: BattleState = {
    version: 1, phase: 'deploy1', round: 1, activePlayer: 0,
    players: [
      { name: p1Name || 'Player 1', armyId: p1ArmyId, casterId: casterOf(0, p1) },
      { name: p2Name || 'Player 2', armyId: p2ArmyId, casterId: casterOf(1, p2) },
    ],
    units: [...p1, ...p2], casterFocus: [0, 0], winner: null, log: [],
  }
  log(state, null, `Battle set: ${state.players[0].name} vs ${state.players[1].name}. Player 1 deploys first (within ${DEPLOY_IN}" of the south edge).`)
  return state
}

export function deployUnit(state: BattleState, roster: Roster, id: string, x: number, z: number): string | null {
  const u = findUnit(state, id)
  if (u.destroyed) return 'That model is destroyed.'
  const zone: 0 | 1 = state.phase === 'deploy1' ? 0 : 1
  if (u.player !== zone) return 'That model belongs to the other player.'
  const r = baseRadiusIn(unitDef(roster, u.unitKey))
  if (x < r || x > TABLE_IN - r || z < r || z > TABLE_IN - r) return 'The whole base must be on the table.'
  if (zone === 0 && z < TABLE_IN - DEPLOY_IN) return `Deploy within ${DEPLOY_IN}" of your (south) table edge.`
  if (zone === 1 && z > DEPLOY_IN) return `Deploy within ${DEPLOY_IN}" of your (north) table edge.`
  u.x = Math.round(x * 10) / 10
  u.z = Math.round(z * 10) / 10
  log(state, u.player, `${unitDef(roster, u.unitKey).name} deployed.`)
  return null
}

export function allDeployed(state: BattleState, roster: Roster, player: 0 | 1): boolean {
  return state.units.filter((u) => u.player === player).every((u) => u.x !== null)
}

export function finishDeployment(state: BattleState, roster: Roster): string | null {
  if (state.phase === 'deploy1') {
    if (!allDeployed(state, roster, 0)) return 'Deploy every Player 1 model first.'
    state.phase = 'deploy2'
    log(state, null, `Player 1 deployed. ${state.players[1].name}: deploy within ${DEPLOY_IN}" of the north edge, then export your code.`)
    return null
  }
  if (state.phase === 'deploy2') {
    if (!allDeployed(state, roster, 1)) return 'Deploy every Player 2 model first.'
    startTurn(state, roster, 0)
    return null
  }
  return 'Deployment is already complete.'
}

/** Maintenance + Control for the active player. Mutates state. */
export function startTurn(state: BattleState, roster: Roster, player: 0 | 1) {
  state.activePlayer = player
  // Maintenance: warjacks lose all focus; caster focus capped at ARC.
  for (const u of state.units) {
    if (u.player === player && unitDef(roster, u.unitKey).type === 'warjack') u.focus = 0
  }
  const caster = findUnit(state, state.players[player].casterId)
  const cdef = unitDef(roster, caster.unitKey)
  state.casterFocus[player] = Math.min(state.casterFocus[player], cdef.arc ?? 0)
  // Control step 1: replenish caster focus to ARC.
  state.casterFocus[player] = cdef.arc ?? 0
  // Control step 3: battlegroup warjacks in CTRL power up (+1).
  let powered = 0
  for (const u of state.units) {
    if (u.player !== player || u.destroyed || u.x === null) continue
    if (unitDef(roster, u.unitKey).type !== 'warjack') continue
    if (withinCtrl(state, roster, caster, u)) {
      u.focus += 1
      powered++
    }
  }
  state.phase = 'control'
  log(state, player, `${state.players[player].name} — Round ${state.round}, Control Phase: ${cdef.name} replenishes to ${state.casterFocus[player]} focus; ${powered} warjack(s) powered up. Allocate focus, then begin activations.`)
}

export function withinCtrl(state: BattleState, roster: Roster, caster: PlacedUnit, target: PlacedUnit): boolean {
  const cdef = unitDef(roster, caster.unitKey)
  if (caster.x === null || caster.z === null || target.x === null || target.z === null) return false
  if (cdef.ctrl === null) return false
  const d = centerDist({ x: caster.x, z: caster.z }, { x: target.x, z: target.z }) - baseRadiusIn(cdef)
  return d <= cdef.ctrl
}

function maxFocusFor(def: UnitDef): number {
  return def.key === 'avatar' ? 4 : MAX_FOCUS_PER_JACK
}

/** Allocate (amount may be negative to take back) caster focus to a warjack. Returns error or null. */
export function allocateFocus(state: BattleState, roster: Roster, jackId: string, amount: number): string | null {
  const player = state.activePlayer
  const jack = findUnit(state, jackId)
  const def = unitDef(roster, jack.unitKey)
  if (jack.player !== player) return 'That is not your warjack.'
  if (def.type !== 'warjack') return 'Focus is allocated to warjacks.'
  if (jack.destroyed) return 'That warjack is destroyed.'
  const caster = findUnit(state, state.players[player].casterId)
  if (amount > 0) {
    if (state.casterFocus[player] < amount) return 'Not enough focus left on your warcaster.'
    if (jack.focus + amount > maxFocusFor(def)) return `A warjack can hold at most ${maxFocusFor(def)} focus.`
    if (!withinCtrl(state, roster, caster, jack)) return 'That warjack is outside your control range (CTRL).'
  }
  jack.focus = Math.max(0, jack.focus + amount)
  state.casterFocus[player] = Math.max(0, state.casterFocus[player] - amount)
  return null
}

export function beginActivations(state: BattleState, roster: Roster) {
  state.phase = 'activation'
  for (const u of state.units) {
    if (u.player === state.activePlayer) {
      u.spent = false
      u.moved = false
      u.moveDistance = 0
      u.aimed = false
      u.chargedTargetId = null
      u.chargeAttackUsed = false
    }
  }
  log(state, state.activePlayer, 'Activation Phase: activate each model once, in any order.')
}

export type MoveMode = 'advance' | 'run' | 'charge'

export function moveAllowance(state: BattleState, roster: Roster, id: string, mode: MoveMode): number {
  const u = findUnit(state, id)
  const spd = unitDef(roster, u.unitKey).spd ?? 0
  if (mode === 'advance') return spd
  if (mode === 'run') return spd + 5
  return spd + 3
}

/** Move a model. Returns error string or null. Center-to-center travel is measured (trainer simplification). */
export function moveUnit(state: BattleState, roster: Roster, id: string, x: number, z: number, mode: Exclude<MoveMode, 'charge'>): string | null {
  if (state.phase !== 'activation') return 'Movement happens in the Activation Phase.'
  const u = findUnit(state, id)
  if (u.player !== state.activePlayer) return 'It is not that model\'s turn.'
  if (u.spent || u.destroyed) return 'That model has already activated.'
  if (u.moved) return 'That model has already moved this activation.'
  if (u.x === null || u.z === null) return 'Deploy the model first.'
  const def = unitDef(roster, u.unitKey)
  if (mode === 'run' && def.type === 'warjack') {
    if (u.focus < 1) return 'A warjack must spend 1 focus to run.'
  }
  const r = baseRadiusIn(def)
  if (x < r || x > TABLE_IN - r || z < r || z > TABLE_IN - r) return 'The whole base must stay on the table.'
  const allow = moveAllowance(state, roster, id, mode)
  const dist = centerDist({ x: u.x, z: u.z }, { x, z })
  if (dist > allow + 0.001) return `Too far: ${dist.toFixed(1)}" exceeds the ${allow}" ${mode === 'run' ? 'Run' : 'Advance'} allowance.`
  if (mode === 'run' && def.type === 'warjack') u.focus -= 1
  u.moveDistance = dist
  u.x = Math.round(x * 10) / 10
  u.z = Math.round(z * 10) / 10
  u.moved = true
  u.aimed = false
  if (mode === 'run') {
    u.spent = true
    log(state, u.player, `${def.name} runs ${dist.toFixed(1)}" (activation ends).`)
  } else {
    log(state, u.player, `${def.name} advances ${dist.toFixed(1)}".`)
  }
  return null
}

/** Charge: move straight toward the target, stopping in melee range. Returns error or null. */
export function chargeUnit(state: BattleState, roster: Roster, id: string, targetId: string): string | null {
  if (state.phase !== 'activation') return 'Charges happen in the Activation Phase.'
  const u = findUnit(state, id)
  const target = findUnit(state, targetId)
  const def = unitDef(roster, u.unitKey)
  if (u.player !== state.activePlayer) return 'It is not that model\'s turn.'
  if (u.spent || u.destroyed) return 'That model has already activated.'
  if (u.moved) return 'That model has already moved this activation.'
  if (target.player === u.player) return 'You cannot charge a friendly model.'
  if (target.destroyed || target.x === null || target.z === null || u.x === null || u.z === null) return 'Invalid charge target.'
  if (!def.weapons.some((w) => w.kind === 'melee')) return 'A model without a melee weapon cannot charge.'
  if (def.type === 'warjack' && u.focus < 1) return 'A warjack must spend 1 focus to charge.'
  const tdef = unitDef(roster, target.unitKey)
  const radii = baseRadiusIn(def) + baseRadiusIn(tdef)
  const cur = centerDist({ x: u.x, z: u.z }, { x: target.x, z: target.z })
  const allow = moveAllowance(state, roster, id, 'charge')
  const need = Math.max(0, cur - radii) // edge distance currently
  const travel = Math.min(allow, need)
  if (travel <= 0) return 'Already in melee range — no charge needed.'
  const dx = (target.x - u.x) / cur
  const dz = (target.z - u.z) / cur
  const nx = u.x + dx * travel
  const nz = u.z + dz * travel
  const r = baseRadiusIn(def)
  if (nx < r || nx > TABLE_IN - r || nz < r || nz > TABLE_IN - r) return 'The charge would leave the table.'
  if (def.type === 'warjack') u.focus -= 1
  u.x = Math.round(nx * 10) / 10
  u.z = Math.round(nz * 10) / 10
  u.moved = true
  u.moveDistance = travel
  u.aimed = false
  u.chargedTargetId = targetId
  u.chargeAttackUsed = false
  log(state, u.player, `${def.name} charges ${tdef.name}, moving ${travel.toFixed(1)}".`)
  return null
}

export function aimUnit(state: BattleState, roster: Roster, id: string): string | null {
  if (state.phase !== 'activation') return 'Aim happens in the Activation Phase.'
  const u = findUnit(state, id)
  if (u.player !== state.activePlayer) return 'It is not that model\'s turn.'
  if (u.spent || u.destroyed || u.moved) return 'Aim must replace normal movement, before moving.'
  u.aimed = true
  u.moved = true
  log(state, u.player, `${unitDef(roster, u.unitKey).name} aims (+2 to ranged attack rolls this activation).`)
  return null
}

export function endActivation(state: BattleState, roster: Roster, id: string): string | null {
  const u = findUnit(state, id)
  if (u.player !== state.activePlayer) return 'It is not that model\'s turn.'
  u.spent = true
  u.aimed = false
  log(state, u.player, `${unitDef(roster, u.unitKey).name} ends its activation.`)
  return null
}

export function allSpent(state: BattleState): boolean {
  return state.units.filter((u) => u.player === state.activePlayer && !u.destroyed && u.x !== null).every((u) => u.spent)
}

export function endTurn(state: BattleState, roster: Roster) {
  const other = (1 - state.activePlayer) as 0 | 1
  if (other === 0) state.round += 1
  log(state, null, `${state.players[state.activePlayer].name}'s turn ends. Export your code and pass it to ${state.players[other].name}.`)
  startTurn(state, roster, other)
}

export type Roller = (sides: number) => number

export function rollDice(count: number, roller: Roller): number[] {
  return Array.from({ length: count }, () => roller(6))
}

/** A boosted roll rolls one extra die and drops the lowest. */
export function boostedSum(dice: number[]): { kept: number[]; sum: number } {
  const kept = [...dice].sort((a, b) => b - a).slice(0, Math.max(0, dice.length - 1))
  return { kept, sum: kept.reduce((a, b) => a + b, 0) }
}

export interface AttackOptions {
  boostAttack?: boolean
  boostDamage?: boolean
}

export function resolveAttack(
  state: BattleState, roster: Roster, attackerId: string, weaponIndex: number, targetId: string,
  opts: AttackOptions, roller: Roller = (s) => 1 + Math.floor(Math.random() * s),
): { error?: string; result?: AttackResult } {
  if (state.phase !== 'activation') return { error: 'Attacks happen in the Activation Phase.' }
  const atk = findUnit(state, attackerId)
  const tgt = findUnit(state, targetId)
  const adef = unitDef(roster, atk.unitKey)
  const tdef = unitDef(roster, tgt.unitKey)
  if (atk.player !== state.activePlayer) return { error: 'It is not that model\'s turn.' }
  if (atk.spent || atk.destroyed) return { error: 'That model has already activated.' }
  if (tgt.player === atk.player) return { error: 'You cannot attack a friendly model.' }
  if (tgt.destroyed) return { error: 'That target is already destroyed.' }
  const weapon = adef.weapons[weaponIndex]
  if (!weapon) return { error: 'Pick a weapon.' }
  const edge = edgeDist(roster, atk, tgt)
  if (weapon.kind === 'melee') {
    if (edge > (weapon.rng ?? 0) + 0.001) return { error: `Out of melee range: ${edge.toFixed(1)}" from base edge (weapon RNG ${weapon.rng ?? 0}"). Move into melee first.` }
  } else {
    if (edge > (weapon.rng ?? Infinity) + 0.001) return { error: `Out of range: ${edge.toFixed(1)}" > RNG ${weapon.rng}".` }
  }
  const focusCost = (opts.boostAttack ? 1 : 0) + (opts.boostDamage ? 1 : 0)
  const isJack = adef.type === 'warjack'
  if (focusCost > 0) {
    if (isJack && atk.focus < focusCost) return { error: `Boosting costs ${focusCost} focus; this warjack has ${atk.focus}.` }
    if (!isJack && state.casterFocus[atk.player] < focusCost) return { error: `Boosting costs ${focusCost} focus; your warcaster has ${state.casterFocus[atk.player]}.` }
  }
  const isChargeAttack = atk.chargedTargetId === targetId && !atk.chargeAttackUsed && atk.moveDistance >= 3
  const powerfulCharge = weapon.notes.includes('Powerful Charge')
  let attackBonus = 0
  if (weapon.kind === 'ranged' && atk.aimed) attackBonus += 2
  if (isChargeAttack && powerfulCharge) attackBonus += 2
  const stat = weapon.kind === 'melee' ? (weapon.mat ?? adef.mat ?? 0) : (weapon.rat ?? adef.rat ?? 0)

  const atkDice = rollDice(opts.boostAttack ? 3 : 2, roller)
  const atkSum = opts.boostAttack ? boostedSum(atkDice).sum : atkDice.reduce((a, b) => a + b, 0)
  const attackTotal = atkSum + stat + attackBonus
  const hit = attackTotal >= (tdef.def ?? 0)

  let damageDice: number[] = []
  let damageTotal = 0
  let damage = 0
  const chargeDamageBoosted = isChargeAttack && hit
  if (hit && weapon.pow !== null) {
    const boostedDmg = !!opts.boostDamage || chargeDamageBoosted
    damageDice = rollDice(boostedDmg ? 3 : 2, roller)
    const dmgSum = boostedDmg ? boostedSum(damageDice).sum : damageDice.reduce((a, b) => a + b, 0)
    damageTotal = dmgSum + weapon.pow
    damage = Math.max(0, damageTotal - (tdef.arm ?? 0))
  } else if (hit) {
    damageDice = rollDice(!!opts.boostDamage ? 3 : 2, roller)
    damageTotal = (weapon.pow ?? 0)
  }
  if (isChargeAttack) atk.chargeAttackUsed = true

  if (focusCost > 0) {
    if (isJack) atk.focus -= focusCost
    else state.casterFocus[atk.player] -= focusCost
  }

  let text = `${adef.name} attacks ${tdef.name} with ${weapon.name}: attack ${atkDice.join('+')}${opts.boostAttack ? ' (boosted, drop lowest)' : ''} + ${stat}${attackBonus ? ` + ${attackBonus}` : ''} = ${attackTotal} vs DEF ${tdef.def} — ${hit ? 'HIT' : 'miss'}.`
  if (hit) {
    if (weapon.pow === null) {
      text += ` ${weapon.name} POW – does not cause damage.`
    } else {
      text += ` Damage ${damageDice.join('+')}${opts.boostDamage || chargeDamageBoosted ? ' (boosted)' : ''} + POW ${weapon.pow} = ${damageTotal} vs ARM ${tdef.arm} — ${damage} damage.`
      tgt.hp -= damage
      if (tgt.hp <= 0 && !tgt.destroyed) {
        tgt.destroyed = true
        tgt.hp = 0
        text += ` ${tdef.name} is destroyed!`
        if (tdef.type === 'warcaster') {
          state.winner = atk.player
          state.phase = 'finished'
          text += ` ${state.players[atk.player].name} wins — the enemy warcaster has fallen.`
        }
      }
    }
    if (weapon.aoe && weapon.aoe !== '-') text += ` (AoE ${weapon.aoe} blast damage is not resolved in this learning build.)`
  }
  log(state, atk.player, text)
  atk.aimed = false
  return {
    result: {
      attackDice: atkDice, attackTotal, hit, damageDice, damageTotal, damage,
      boostedAttack: !!opts.boostAttack, boostedDamage: !!opts.boostDamage || chargeDamageBoosted,
      chargeDamageBoosted, focusSpent: focusCost,
    },
  }
}

/** Serialize the whole battle into a copy-paste code. */
export function encodeState(state: BattleState): string {
  const json = JSON.stringify(state)
  const bytes = new TextEncoder().encode(json)
  let bin = ''
  bytes.forEach((b) => { bin += String.fromCharCode(b) })
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeState(code: string): BattleState {
  const clean = code.trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, '=')
  const bin = atob(padded)
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  const state = JSON.parse(new TextDecoder().decode(bytes)) as BattleState
  if (state.version !== 1 || !Array.isArray(state.units) || !Array.isArray(state.players)) {
    throw new Error('That does not look like a battle code (bad version or shape).')
  }
  return state
}

export function casterOf(state: BattleState, roster: Roster, player: 0 | 1): PlacedUnit {
  return findUnit(state, state.players[player].casterId)
}

export function armyPointCost(roster: Roster, armyId: string): string {
  const army = roster.armies.find((a) => a.id === armyId)
  if (!army) return '?'
  let total = 0
  let ranged = false
  for (const key of army.units) {
    const pc = roster.units[key]?.pc
    if (!pc) continue
    const nums = pc.match(/\d+/g)?.map(Number) ?? []
    if (nums.length > 1) ranged = true
    total += nums[0] ?? 0
  }
  return ranged ? `${total}+ PC min` : `${total} PC`
}
