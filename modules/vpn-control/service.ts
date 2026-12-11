import type { ObservedVpnState, Snapshot, VpnPort, ProbeResult, HealthResult, RefreshResult, RefreshOutcome } from './contracts.ts'
import { project, hasNode } from './policy.ts'
import { MihomoError } from 'mihomo-daemon/contracts'

const invalid = (message: string): never => { throw new MihomoError('invalid', message) }

/** Explicit selector operations; the port owns native IO. */
export class VpnService {
  private readonly port: VpnPort
  constructor(port: VpnPort) { this.port = port }

  async read(signal: AbortSignal): Promise<Snapshot> {
    return project(await this.port.read(signal))
  }

  // At most one write. Reconcile a lost acknowledgement with an observed
  // readback, without replay or changing unrelated selectors.
  private async change(write: (() => Promise<void>) | null, confirmed: (state: ObservedVpnState, snapshot: Snapshot) => boolean, signal: AbortSignal): Promise<Snapshot> {
    let failure: unknown
    try {
      signal.throwIfAborted()
      if (write) await write()
    } catch (error) { failure = error }
    try {
      const after = await this.port.read(signal)
      const snapshot = project(after)
      if (confirmed(after, snapshot)) return snapshot
    } catch (error) { failure ??= error }
    throw new MihomoError('conflict', 'Изменение VPN не подтверждено. Обновите состояние.', {cause: failure})
  }

  async select(name: string, signal: AbortSignal): Promise<Snapshot> {
    const before = await this.port.read(signal)
    if (!project(before).controls.select || !hasNode(before, name)) invalid('Сервер отсутствует в независимой ручной группе VPN')
    return this.change(before.activeProxy === name ? null : () => this.port.select(name, signal),
      (after, state) => after.group === before.group && state.controls.select && after.activeProxy === name && hasNode(after, name), signal)
  }

  async selectAi(name: string, signal: AbortSignal): Promise<Snapshot> {
    const before = project(await this.port.read(signal))
    if (!before.aiSelection.candidates.includes(name)) invalid('Выберите AI-сервер из подписки')
    return this.change(before.aiSelection.selected === name ? null : () => this.port.selectAiNode(name, signal),
      (_after, state) => state.group === before.group && state.aiSelection.selected === name, signal)
  }

  async power(enabled: boolean, signal: AbortSignal): Promise<Snapshot> {
    return this.setRoute('general', enabled, signal)
  }

  async aiPower(enabled: boolean, signal: AbortSignal): Promise<Snapshot> {
    return this.setRoute('ai', enabled, signal)
  }

  private async setRoute(kind: 'general' | 'ai', enabled: boolean, signal: AbortSignal): Promise<Snapshot> {
    if (typeof enabled !== 'boolean') invalid('Некорректное состояние VPN')
    const before = project(await this.port.read(signal))
    const control = before.controls[kind]
    if (!(enabled ? control.canEnable : control.canDisable)) invalid('Маршрут недоступен для текущей конфигурации')
    const write = kind === 'general' ? () => this.port.setGeneralRoute(enabled, signal) : () => this.port.setAiRoute(enabled, signal)
    return this.change(control.selected === enabled ? null : write, (_after, state) => {
      const observed = state.controls[kind]
      return state.group === before.group && observed.selected === enabled && (enabled ? observed.canEnable : observed.canDisable)
    }, signal)
  }

  async refreshSubscriptions(id: string | null, signal: AbortSignal): Promise<RefreshResult> {
    const before = await this.port.read(signal)
    const eligible = before.providers.filter(p => p.refreshable === true && (id === null || p.id === id))
    if (!eligible.length) invalid('Нет доступных HTTP-подписок')
    // Reserve five seconds for each inventory read within the 33s helper deadline.
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)])
    const outcomes: RefreshOutcome[] = eligible.map(p => ({id:p.id,status:'not-attempted'}))
    let next = 0
    await Promise.all(Array.from({length:Math.min(4, eligible.length)}, async () => {
      while (!deadline.aborted && next < eligible.length) {
        const i = next++
        try { await this.port.refreshProvider(eligible[i].id, deadline); outcomes[i].status = 'updated' }
        catch { outcomes[i].status = 'unconfirmed' }
      }
    }))
    let state: Snapshot | null = null
    try { state = await this.read(signal) } catch {}
    return {state, outcomes}
  }

  async health(signal: AbortSignal): Promise<HealthResult> {
    const before = await this.port.read(signal)
    const selected = before.manualAvailable && hasNode(before, before.activeProxy) ? before.activeProxy : null
    const [direct, measured] = await Promise.allSettled([
      this.port.measureNode('DIRECT', signal),
      selected === null ? Promise.resolve(null) : this.port.measureNode(selected, signal),
    ])
    const after = await this.port.read(signal)
    const state = project(after)
    const same = selected !== null && after.group === before.group && after.activeProxy === selected && after.manualAvailable && hasNode(after, selected)
    const nodeDelay = same && measured.status === 'fulfilled' ? measured.value : null
    return {state, health:{
      selected: after.manualAvailable && hasNode(after, after.activeProxy) ? after.activeProxy : null,
      delay: nodeDelay,
      node: same ? nodeDelay !== null ? 'ok' : 'failed' : 'unknown',
      direct: direct.status === 'fulfilled' && direct.value !== null ? 'ok' : 'failed',
    }}
  }

  async probe(signal: AbortSignal): Promise<ProbeResult> {
    let delays: Record<string, number | null>
    try { delays = await this.port.probe(signal) }
    catch (cause) { return {kind:'measurement_failed', cause, state:await this.read(signal)} }
    return {kind:'measured', delays, state:await this.read(signal)}
  }
}
