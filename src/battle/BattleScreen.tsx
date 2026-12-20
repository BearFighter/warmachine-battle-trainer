import { useEffect, useMemo, useState } from 'react'
import type { AttackResult, BattleState, PlacedUnit, Roster } from './types'
import rosterData from './roster.json'
import BattleTable, { type AttackAnimSignal } from './BattleTable'
import {
  aimUnit, allocateFocus, allDeployed, allSpent, armyPointCost, beginActivations, casterOf,
  chargeUnit, createBattle, decodeState, deployUnit, edgeDist, encodeState, endActivation, endTurn,
  finishDeployment, findUnit, moveAllowance, moveUnit, resolveAttack, unitDef, withinCtrl,
  type MoveMode,
} from './engine'

const roster = rosterData as unknown as Roster
const SAVE_KEY = 'hexmachine-battle-v1'

function loadSaved(): BattleState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    return raw ? (JSON.parse(raw) as BattleState) : null
  } catch {
    return null
  }
}

function phaseLabel(state: BattleState): string {
  switch (state.phase) {
    case 'deploy1': return 'Deployment — Player 1'
    case 'deploy2': return 'Deployment — Player 2'
    case 'control': return 'Control Phase'
    case 'activation': return 'Activation Phase'
    case 'finished': return 'Battle finished'
    default: return state.phase
  }
}

export default function BattleScreen() {
  const [game, setGame] = useState<BattleState | null>(null)
  const [saved, setSaved] = useState<BattleState | null>(() => loadSaved())
  const [p1Name, setP1Name] = useState('Player 1')
  const [p2Name, setP2Name] = useState('Player 2')
  const [p1Army, setP1Army] = useState('cygnar-box')
  const [p2Army, setP2Army] = useState('khador-box')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [moveMode, setMoveMode] = useState<Exclude<MoveMode, 'charge'> | null>(null)
  const [measureDist, setMeasureDist] = useState<number | null>(null)
  const [weaponIdx, setWeaponIdx] = useState(0)
  const [targetId, setTargetId] = useState<string | null>(null)
  const [chargeTargetId, setChargeTargetId] = useState<string | null>(null)
  const [boostAtk, setBoostAtk] = useState(false)
  const [boostDmg, setBoostDmg] = useState(false)
  const [lastAttack, setLastAttack] = useState<AttackResult | null>(null)
  const [attackAnim, setAttackAnim] = useState<AttackAnimSignal | null>(null)
  const [status, setStatus] = useState<string>('')
  const [showExport, setShowExport] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [importText, setImportText] = useState('')
  const [showHelp, setShowHelp] = useState(false)
  const [flipOverride, setFlipOverride] = useState<boolean | null>(null)

  // Persist local progress (the copy-paste code is the shareable source of truth).
  useEffect(() => {
    if (game) localStorage.setItem(SAVE_KEY, JSON.stringify(game))
  }, [game])

  const perspective: 0 | 1 = useMemo(() => {
    if (!game) return 0
    if (game.phase === 'deploy1') return 0
    if (game.phase === 'deploy2') return 1
    if (game.phase === 'finished') return game.winner ?? 0
    return game.activePlayer
  }, [game])

  const flip = flipOverride ?? perspective === 1
  useEffect(() => {
    setFlipOverride(null)
  }, [game?.phase, game?.activePlayer])

  const selected: PlacedUnit | null = useMemo(() => {
    if (!game || !selectedId) return null
    return game.units.find((u) => u.id === selectedId) ?? null
  }, [game, selectedId])

  const selDef = selected ? unitDef(roster, selected.unitKey) : null

  function mutate(fn: (s: BattleState) => string | null | void, okMsg?: string) {
    if (!game) return
    const next = structuredClone(game) as BattleState
    const err = fn(next)
    if (typeof err === 'string') {
      setStatus(err)
      return
    }
    setGame(next)
    if (okMsg) setStatus(okMsg)
  }

  function createGame() {
    const s = createBattle(roster, p1Army, p2Army, p1Name.trim() || 'Player 1', p2Name.trim() || 'Player 2')
    setGame(s)
    setSaved(null)
    setSelectedId(null)
    setStatus(`${s.players[0].name}: click one of your models in the list, then click the table inside your deployment zone.`)
  }

  function handleSelect(id: string | null) {
    setSelectedId(id)
    setMoveMode(null)
    setWeaponIdx(0)
    setBoostAtk(false)
    setBoostDmg(false)
    setLastAttack(null)
    if (id && game) {
      const u = game.units.find((x) => x.id === id)
      if (u && u.player !== game.activePlayer) {
        // enemy clicked: keep as attack target if an attacker is already selected
        setTargetId(id)
      }
    }
  }

  function handleGroundClick(x: number, z: number) {
    if (!game || !selected) return
    if (game.phase === 'deploy1' || game.phase === 'deploy2') {
      mutate((s) => deployUnit(s, roster, selected.id, x, z), `${unitDef(roster, selected.unitKey).name} deployed.`)
      return
    }
    if (game.phase === 'activation' && selected.player === game.activePlayer && moveMode) {
      mutate((s) => moveUnit(s, roster, selected.id, x, z, moveMode), undefined)
      setMoveMode(null)
      return
    }
    if (game.phase === 'activation' && selected.player === game.activePlayer && !selected.moved) {
      setMoveMode('advance')
    }
  }

  function doAttack() {
    if (!game || !selected || !targetId) return
    const next = structuredClone(game) as BattleState
    const { error, result } = resolveAttack(next, roster, selected.id, weaponIdx, targetId, {
      boostAttack: boostAtk, boostDamage: boostDmg,
    })
    if (error) {
      setStatus(error)
      return
    }
    setGame(next)
    setLastAttack(result ?? null)
    setStatus('')
    const w = selected ? unitDef(roster, selected.unitKey).weapons[weaponIdx] : undefined
    if (w) setAttackAnim({ unitId: selected.id, kind: w.kind, nonce: Date.now() })
  }

  function doExport() {
    setShowExport(true)
  }

  function doImport() {
    try {
      const s = decodeState(importText)
      setGame(s)
      setSaved(null)
      setSelectedId(null)
      setMoveMode(null)
      setShowImport(false)
      setImportText('')
      setStatus(`Battle code imported — ${s.players[s.activePlayer].name} to act (${phaseLabel(s)}).`)
    } catch (e) {
      setStatus(`Import failed: ${e instanceof Error ? e.message : 'bad code'}`)
    }
  }

  function newBattle() {
    localStorage.removeItem(SAVE_KEY)
    setGame(null)
    setSaved(null)
    setSelectedId(null)
    setStatus('')
  }

  const exportCode = game ? encodeState(game) : ''

  if (!game) {
    return (
      <div className="battle-root battle-setup">
        <div className="battle-panel battle-setup-panel">
          <h1>Learn MkIV — 2-Player Battle</h1>
          <p className="battle-lede">
            Play Warmachine MkIV on a 3D table with models ripped from <em>Warmachine Tactics</em>.
            Armies are the Mk3 retail Battlegroup Boxes (plus Legacy battlegroups) for all six factions whose
            models are in the game. Stats and weapons are the published MkIV cards (Warmachine Academy).
          </p>
          <div className="battle-howto">
            <h2>How the 2-player code exchange works</h2>
            <ol>
              <li>Player 1 creates the battle and deploys, then taps <strong>Export code</strong> and sends the code to Player 2 (chat, email, USB…).</li>
              <li>Player 2 opens <strong>Import code</strong>, pastes it, deploys their army, plays their turn, and exports back.</li>
              <li>Repeat until a warcaster falls. The current battle also auto-saves on this device.</li>
            </ol>
            <p className="muted">
              This trainer automates movement limits, focus allocation/power-up, activation tracking and
              attack/damage rolls. Spells, feats, power attacks, abilities and AoE blasts are shown on the
              cards for reference but are not automated — keep the official rules handy.
            </p>
          </div>

          {saved && (
            <div className="battle-resume">
              <strong>Saved battle found</strong> — {saved.players[0].name} vs {saved.players[1].name}, Round {saved.round}, {phaseLabel(saved)}.
              <div className="battle-row">
                <button className="battle-btn primary" onClick={() => { setGame(saved); setSaved(null) }}>Resume saved battle</button>
                <button className="battle-btn" onClick={() => { localStorage.removeItem(SAVE_KEY); setSaved(null) }}>Discard</button>
              </div>
            </div>
          )}

          <div className="battle-create-grid">
            {[0, 1].map((i) => (
              <div key={i} className="battle-create-card">
                <label>
                  Player {i + 1} name
                  <input value={i === 0 ? p1Name : p2Name} onChange={(e) => (i === 0 ? setP1Name(e.target.value) : setP2Name(e.target.value))} />
                </label>
                <label>
                  Army
                  <select value={i === 0 ? p1Army : p2Army} onChange={(e) => (i === 0 ? setP1Army(e.target.value) : setP2Army(e.target.value))}>
                    {roster.armies.map((a) => (
                      <option key={a.id} value={a.id}>{a.name} — {armyPointCost(roster, a.id)}</option>
                    ))}
                  </select>
                </label>
                <p className="muted battle-army-note">
                  {roster.armies.find((a) => a.id === (i === 0 ? p1Army : p2Army))?.sourceNote}
                </p>
              </div>
            ))}
          </div>
          <div className="battle-row">
            <button className="battle-btn primary big" onClick={createGame}>Create battle — Player 1 deploys</button>
            <button className="battle-btn" onClick={() => setShowImport(true)}>Import a battle code</button>
            <a className="battle-btn" href="https://bearfighter.github.io/warmachine-campaign-map/">Back to campaign map (separate site)</a>
          </div>
          {showImport && (
            <div className="battle-import-box">
              <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={5} placeholder="Paste the battle code here…" />
              <div className="battle-row">
                <button className="battle-btn primary" onClick={doImport}>Import</button>
                <button className="battle-btn" onClick={() => setShowImport(false)}>Cancel</button>
              </div>
            </div>
          )}
          {status && <p className="battle-status">{status}</p>}
        </div>
      </div>
    )
  }

  const active = game.activePlayer
  const caster = casterOf(game, roster, active)
  const casterDef = unitDef(roster, caster.unitKey)
  const enemies = game.units.filter((u) => u.player !== active && !u.destroyed && u.x !== null)
  const ownUnits = game.units.filter((u) => u.player === active)
  const measureMax =
    selected && game.phase === 'activation' && selected.player === active && moveMode
      ? moveAllowance(game, roster, selected.id, moveMode)
      : null

  return (
    <div className="battle-root">
      <header className="battle-topbar">
        <div className="battle-title">Learn MkIV — 2P Battle</div>
        <div className="battle-phase-pill">
          Round {game.round} · {phaseLabel(game)} · <strong>{game.players[active].name}</strong> acting
        </div>
        <div className="battle-top-actions">
          <button className="battle-btn" onClick={() => setFlipOverride(!(flipOverride ?? perspective === 1))}>Flip view</button>
          <button className="battle-btn" onClick={() => setShowImport(true)}>Import code</button>
          <button className="battle-btn primary" onClick={doExport}>Export code</button>
          <button className="battle-btn" onClick={() => setShowHelp((v) => !v)}>Help</button>
          <a className="battle-btn" href="https://bearfighter.github.io/warmachine-campaign-map/">Campaign map</a>
        </div>
      </header>

      {showHelp && (
        <div className="battle-help">
          <strong>Passing the battle:</strong> play until you are ready to hand over, tap <em>Export code</em>, copy the code to the other
          player (any chat/email). They tap <em>Import code</em> and continue from exactly this state. Movement is measured
          centre-to-centre in this trainer (official distances are base-edge to base-edge, enforced for attack ranges).
          Deployment uses standard 8&#8243; zones. Boosted rolls roll 3 dice and drop the lowest. Spells/feats/abilities are reference-only.
          <button className="battle-btn small" onClick={() => setShowHelp(false)}>Close</button>
        </div>
      )}
      {status && <div className="battle-statusbar">{status}</div>}

      <div className="battle-main">
        <aside className="battle-side battle-side-left">
          {[0, 1].map((pid) => {
            const pl = game.players[pid as 0 | 1]
            const army = roster.armies.find((a) => a.id === pl.armyId)
            const units = game.units.filter((u) => u.player === pid)
            return (
              <section key={pid} className={`battle-player-card ${pid === active && game.phase !== 'finished' ? 'active' : ''}`}>
                <h3>{pl.name} <span className="muted">· {army?.faction}</span></h3>
                <div className="battle-army-name">{army?.name} · {armyPointCost(roster, pl.armyId)}</div>
                {pid === active && game.phase !== 'deploy1' && game.phase !== 'deploy2' && (
                  <div className="battle-focus-pool">Caster focus: <strong>{game.casterFocus[pid as 0 | 1]}</strong> / {unitDef(roster, casterOf(game, roster, pid as 0 | 1).unitKey).arc}</div>
                )}
                <ul className="battle-unit-list">
                  {units.map((u) => {
                    const def = unitDef(roster, u.unitKey)
                    return (
                      <li key={u.id}>
                        <button
                          className={`battle-unit-row ${selectedId === u.id ? 'selected' : ''} ${u.destroyed ? 'destroyed' : ''}`}
                          onClick={() => handleSelect(u.id)}
                        >
                          <span className="battle-unit-name">{def.name}{def.type === 'warcaster' ? ' ★' : ''}</span>
                          <span className="battle-unit-meta">
                            {u.x === null ? 'undeployed' : `HP ${u.hp}/${def.health}`}
                            {def.type === 'warjack' && !u.destroyed ? ` · FOCUS ${'●'.repeat(u.focus)}${'○'.repeat(Math.max(0, 3 - u.focus))}` : ''}
                            {u.spent && !u.destroyed ? ' · spent' : ''}
                            {u.destroyed ? ' · destroyed' : ''}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}

          <section className="battle-log-card">
            <h3>Battle log</h3>
            <div className="battle-log">
              {[...game.log].slice(-40).map((e, i) => (
                <div key={i} className="battle-log-line">
                  <span className="muted">R{e.round}</span> {e.text}
                </div>
              ))}
            </div>
          </section>
        </aside>

        <main className="battle-centre">
          <div className="battle-table-wrap">
            <BattleTable
              roster={roster}
              state={game}
              selectedId={selectedId}
              measureFromId={game.phase === 'activation' && selected && selected.player === active && !selected.spent ? selected.id : null}
              measureMaxIn={measureMax}
              flip={flip}
              attackAnim={attackAnim}
              onSelect={handleSelect}
              onGroundClick={handleGroundClick}
              onMeasure={setMeasureDist}
            />
            {measureDist !== null && selected && (
              <div className={`battle-measure-chip ${measureMax !== null && measureDist > measureMax ? 'over' : ''}`}>
                {measureDist.toFixed(1)}&#8243;{measureMax !== null ? ` / ${measureMax}&#8243; max (${moveMode})` : ''}
              </div>
            )}
            {game.phase === 'finished' && game.winner !== null && (
              <div className="battle-victory">
                {game.players[game.winner].name} wins — the enemy warcaster has fallen.
                <button className="battle-btn primary" onClick={newBattle}>New battle</button>
              </div>
            )}
          </div>

          <div className="battle-actions">
            {(game.phase === 'deploy1' || game.phase === 'deploy2') && (
              <div className="battle-action-block">
                <strong>{game.players[game.phase === 'deploy1' ? 0 : 1].name} — deployment</strong>
                <p className="muted">
                  Select a model on the left, then click inside your 8&#8243; deployment zone.
                  {selected ? ` Placing: ${unitDef(roster, selected.unitKey).name}.` : ' No model selected.'}
                </p>
                <button
                  className="battle-btn primary"
                  disabled={!allDeployed(game, roster, game.phase === 'deploy1' ? 0 : 1)}
                  onClick={() => mutate((s) => finishDeployment(s, roster))}
                >
                  Finish deployment
                </button>
              </div>
            )}

            {game.phase === 'control' && (
              <div className="battle-action-block">
                <strong>Control Phase — {game.players[active].name}</strong>
                <p className="muted">
                  {casterDef.name} has <strong>{game.casterFocus[active]} focus</strong>. Battlegroup warjacks in CTRL already powered up (+1).
                  Allocate up to 3 per warjack (Avatar 4). Then begin activations.
                </p>
                <div className="battle-alloc-rows">
                  {ownUnits.filter((u) => u.unitKey && unitDef(roster, u.unitKey).type === 'warjack').map((u) => {
                    const def = unitDef(roster, u.unitKey)
                    const inCtrl = !u.destroyed && u.x !== null && withinCtrl(game, roster, caster, u)
                    return (
                      <div key={u.id} className="battle-alloc-row">
                        <span>{def.name} {inCtrl ? '' : <em className="muted">(out of CTRL)</em>}</span>
                        <button className="battle-btn small" disabled={u.destroyed} onClick={() => mutate((s) => allocateFocus(s, roster, u.id, -1))}>−</button>
                        <strong>{u.focus}</strong>
                        <button className="battle-btn small" disabled={u.destroyed} onClick={() => mutate((s) => allocateFocus(s, roster, u.id, 1))}>+</button>
                      </div>
                    )
                  })}
                </div>
                <button className="battle-btn primary" onClick={() => mutate((s) => { beginActivations(s, roster) })}>
                  Begin activations
                </button>
              </div>
            )}

            {game.phase === 'activation' && (
              <div className="battle-action-block">
                <strong>Activation — {selected ? unitDef(roster, selected.unitKey).name : 'select a model'}</strong>
                {!selected && <p className="muted">Select one of your models (left list or click it on the table). ★ = warcaster.</p>}
                {selected && selected.player !== active && (
                  <p className="muted">Enemy model. Select your attacker on the left, then use the attack panel below.</p>
                )}
                {selected && selected.player === active && !selected.spent && !selected.destroyed && (
                  <>
                    <div className="battle-row wrap">
                      <button className={`battle-btn ${moveMode === 'advance' ? 'primary' : ''}`} disabled={selected.moved} onClick={() => setMoveMode('advance')}>
                        Full Advance ({moveAllowance(game, roster, selected.id, 'advance')}&#8243;) — then click table
                      </button>
                      <button className={`battle-btn ${moveMode === 'run' ? 'primary' : ''}`} disabled={selected.moved} onClick={() => setMoveMode('run')}>
                        Run ({moveAllowance(game, roster, selected.id, 'run')}&#8243;{unitDef(roster, selected.unitKey).type === 'warjack' ? ', 1 focus, ends activation' : ', ends activation'})
                      </button>
                      <button className="battle-btn" disabled={selected.moved} onClick={() => mutate((s) => aimUnit(s, roster, selected.id))}>Aim</button>
                      <select value={chargeTargetId ?? ''} onChange={(e) => setChargeTargetId(e.target.value || null)} disabled={selected.moved}>
                        <option value="">Charge target…</option>
                        {enemies.map((e) => (
                          <option key={e.id} value={e.id}>{unitDef(roster, e.unitKey).name} ({edgeDist(roster, selected, e).toFixed(1)}&#8243; away)</option>
                        ))}
                      </select>
                      <button className="battle-btn" disabled={selected.moved || !chargeTargetId} onClick={() => mutate((s) => chargeUnit(s, roster, selected.id, chargeTargetId ?? ''))}>
                        Charge
                      </button>
                      <button className="battle-btn" onClick={() => mutate((s) => endActivation(s, roster, selected.id))}>End activation</button>
                    </div>
                    <div className="battle-attack-panel">
                      <div className="battle-row wrap">
                        <label>Weapon
                          <select value={weaponIdx} onChange={(e) => setWeaponIdx(Number(e.target.value))}>
                            {selDef?.weapons.map((w, i) => (
                              <option key={i} value={i}>
                                {w.name} ({w.kind}{w.kind === 'melee' ? ` MAT${w.mat ?? selDef.mat}` : ` RAT${w.rat ?? selDef.rat}`} RNG {w.rng ?? '—'} POW {w.pow ?? '—'})
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>Target
                          <select value={targetId ?? ''} onChange={(e) => setTargetId(e.target.value || null)}>
                            <option value="">Pick target…</option>
                            {enemies.map((e) => {
                              const w = selDef?.weapons[weaponIdx]
                              const d = edgeDist(roster, selected, e)
                              const inR = w ? d <= (w.rng ?? Infinity) + 0.001 : false
                              return <option key={e.id} value={e.id}>{unitDef(roster, e.unitKey).name} — {d.toFixed(1)}&#8243; edge{inR ? '' : ' (out of range)'}</option>
                            })}
                          </select>
                        </label>
                        <label className="battle-check">
                          <input type="checkbox" checked={boostAtk} disabled={!canBoost(selected)} onChange={(e) => setBoostAtk(e.target.checked)} /> Boost attack (1 focus)
                        </label>
                        <label className="battle-check">
                          <input type="checkbox" checked={boostDmg} disabled={!canBoost(selected)} onChange={(e) => setBoostDmg(e.target.checked)} /> Boost damage (1 focus)
                        </label>
                        <button className="battle-btn primary" disabled={!targetId} onClick={doAttack}>Make attack</button>
                      </div>
                      {lastAttack && (
                        <div className="battle-last-attack">
                          Attack 2d6[{lastAttack.attackDice.join(', ')}] = {lastAttack.attackTotal} — {lastAttack.hit ? 'HIT' : 'miss'}
                          {lastAttack.hit && lastAttack.damageDice.length > 0 && <> · Damage = {lastAttack.damageTotal} → {lastAttack.damage} damage</>}
                          {lastAttack.focusSpent > 0 && <> · spent {lastAttack.focusSpent} focus</>}
                          {lastAttack.chargeDamageBoosted && <> · charge damage boosted</>}
                        </div>
                      )}
                      <p className="muted small">
                        One activation = move (choose above) then attacks. Multiple attacks are allowed until you end the activation.
                        Boosted rolls use 3 dice, drop the lowest. AoE blast damage is not resolved in this trainer.
                      </p>
                    </div>
                  </>
                )}
                {selected && selected.player === active && selected.spent && (
                  <p className="muted">That model has finished activating this turn.</p>
                )}
                <div className="battle-row">
                  <button className="battle-btn primary" onClick={() => mutate((s) => { endTurn(s, roster); setSelectedId(null); setMoveMode(null); setLastAttack(null) })}>
                    End {game.players[active].name}&rsquo;s turn — export your code
                  </button>
                  {allSpent(game) && <span className="muted">All your models have activated.</span>}
                </div>
              </div>
            )}
          </div>
        </main>

        <aside className="battle-side battle-side-right">
          {selected && selDef ? (
            <section className="battle-card-panel">
              <h3>{selDef.name}</h3>
              <div className="battle-card-sub">{selDef.faction} · {selDef.type === 'warcaster' ? 'Warcaster ★' : 'Warjack'} · {selDef.baseMm ?? '?'}mm base</div>
              {selDef.proxyNote && <div className="battle-proxy-note">{selDef.proxyNote}</div>}
              <div className="battle-stat-grid">
                <span>SPD <strong>{selDef.spd ?? '—'}</strong></span>
                <span>MAT <strong>{selDef.mat ?? '—'}</strong></span>
                <span>RAT <strong>{selDef.rat ?? '—'}</strong></span>
                <span>DEF <strong>{selDef.def ?? '—'}</strong></span>
                <span>ARM <strong>{selDef.arm ?? '—'}</strong></span>
                <span>HP <strong>{selected.hp}/{selDef.health ?? '—'}</strong></span>
                {selDef.arc !== null && <span>ARC <strong>{selDef.arc}</strong></span>}
                {selDef.ctrl !== null && <span>CTRL <strong>{selDef.ctrl}&Prime;</strong></span>}
                {selDef.pc && <span>PC <strong>{selDef.pc}</strong></span>}
              </div>
              <h4>Weapons</h4>
              <ul className="battle-weapon-list">
                {selDef.weapons.map((w, i) => (
                  <li key={i} className={i === weaponIdx ? 'picked' : ''}>
                    <button onClick={() => setWeaponIdx(i)}>
                      <strong>{w.name}</strong> — {w.kind === 'melee' ? `MAT ${w.mat ?? '—'}` : `RAT ${w.rat ?? '—'}`} · RNG {w.rng ?? '—'} · POW {w.pow ?? '—'}
                      {w.rof && w.rof !== '-' ? ` · ROF ${w.rof}` : ''}{w.aoe && w.aoe !== '-' ? ` · AoE ${w.aoe}` : ''}
                      {w.notes ? <span className="muted"> · {w.notes}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
              {selDef.abilities.length > 0 && (
                <>
                  <h4>Abilities (reference)</h4>
                  <p className="battle-card-text">{selDef.abilities.join(' · ')}</p>
                </>
              )}
              {selDef.spells.length > 0 && (
                <>
                  <h4>Spells (reference — not automated)</h4>
                  <p className="battle-card-text">{selDef.spells.join(' · ')}</p>
                </>
              )}
              {selDef.feat && (
                <>
                  <h4>Feat (reference — not automated)</h4>
                  <p className="battle-card-text">{selDef.feat}</p>
                </>
              )}
              <p className="muted small">MkIV card via Warmachine Academy{selDef.academyTitle ? `: ${selDef.academyTitle}` : ''}.</p>
            </section>
          ) : (
            <section className="battle-card-panel">
              <h3>Unit card</h3>
              <p className="muted">Select a model on the table or in the army lists to see its MkIV card.</p>
              <p className="muted small">Stats/weapons from Warmachine Academy MkIV pages; models ripped from Warmachine Tactics. Proxy models are labeled on their cards.</p>
            </section>
          )}
        </aside>
      </div>

      {showExport && (
        <div className="battle-overlay">
          <div className="battle-overlay-card">
            <h3>Export battle code</h3>
            <p>
              Send this code to <strong>{game.players[1 - perspective].name}</strong>. They paste it into
              <em> Import code</em> and continue from exactly here ({phaseLabel(game)}).
            </p>
            <textarea readOnly value={exportCode} rows={6} onFocus={(e) => e.target.select()} />
            <div className="battle-row">
              <button className="battle-btn primary" onClick={async () => { try { await navigator.clipboard.writeText(exportCode); setStatus('Battle code copied.') } catch { setStatus('Copy failed — select the code and copy manually.') } }}>
                Copy code
              </button>
              <button className="battle-btn" onClick={() => setShowExport(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {showImport && (
        <div className="battle-overlay">
          <div className="battle-overlay-card">
            <h3>Import battle code</h3>
            <p className="muted">Paste the code from the other player. This replaces the battle on this device.</p>
            <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={6} placeholder="Paste battle code…" />
            <div className="battle-row">
              <button className="battle-btn primary" onClick={doImport}>Import</button>
              <button className="battle-btn" onClick={() => setShowImport(false)}>Cancel</button>
            </div>
            {status && <p className="battle-status">{status}</p>}
          </div>
        </div>
      )}
    </div>
  )
}

function canBoost(_selected: PlacedUnit): boolean {
  // Focus availability is checked against the right pool in the engine at roll
  // time (warjack's own focus, or the warcaster's pool). Keep the box enabled
  // and let the engine report a shortage.
  void _selected
  return true
}
