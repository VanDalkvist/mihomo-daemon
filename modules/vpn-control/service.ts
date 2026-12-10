import { AI_GATE, GENERAL_GATE, subscriptionNode, text } from './contracts.ts'
import type { Snapshot, VpnPort, GateState } from './contracts.ts'
import { controlPolicy, coordinatedLayout, hasNode } from './policy.ts'
import { MihomoError } from 'mihomo-daemon/contracts'

type Effect = () => Promise<void>
const invalid = (message: string): never => { throw new MihomoError('invalid', message) }
const sameGate = (a: GateState | null, b: GateState | null) =>
  a === null || b === null ? a === b : a.selected === b.selected && a.options.length === b.options.length && a.options.every(v => b.options.includes(v))

/** One shared policy for gate-aware clients. The host owns command serialization. */
export class VpnService {
  private readonly port: VpnPort
  constructor(port: VpnPort) { this.port = port }

  read(signal: AbortSignal): Promise<Snapshot> { return this.port.read(signal) }

  private async commit(effects: Effect[], confirmed: (state: Snapshot) => boolean, signal: AbortSignal): Promise<Snapshot> {
    let failure: unknown
    try {
      for (const effect of effects) {
        signal.throwIfAborted()
        await effect()
      }
    } catch (error) { failure = error }
    try {
      const after = await this.port.read(signal)
      if (confirmed(after)) return after
    } catch (error) { failure ??= error }
    throw new MihomoError('conflict', 'Изменение VPN не подтверждено; часть операций могла выполниться. Обновите состояние.', {cause: failure})
  }

  private restoreRule(before: Snapshot, effects: Effect[], signal: AbortSignal) {
    // Prepare the selected gates first; only then restore Rule so stale routing is
    // not deliberately activated by this command.
    if (before.mode !== 'rule') effects.push(() => this.port.setMode('rule', signal))
  }

  async select(input: string, signal: AbortSignal): Promise<Snapshot> {
    const name = text(input)
    const before = await this.port.read(signal)
    if (!hasNode(before, name)) invalid('Сервер отсутствует в ручной группе VPN')
    if (!coordinatedLayout(before)) {
      // Manual selection is an independent operation on the configured group.
      // Preserve current mode and all route selectors in partial layouts.
      const effects: Effect[] = before.activeProxy === name ? [] : [() => this.port.select(name, signal)]
      return this.commit(effects, after =>
        after.group === before.group && after.activeProxy === name && hasNode(after, name) &&
        after.mode === before.mode && sameGate(after.generalGate, before.generalGate) &&
        sameGate(after.aiGate, before.aiGate) && sameGate(after.aiNodes, before.aiNodes), signal)
    }
    const mirror = subscriptionNode(before, name) && Boolean(before.aiNodes?.options.includes(name))
    const effects: Effect[] = []
    if (before.activeProxy !== name) effects.push(() => this.port.select(name, signal))
    if (mirror && before.aiProxy !== name) effects.push(() => this.port.selectAiNode(name, signal))
    if (before.generalGate?.selected !== 'PROXY') effects.push(() => this.port.setGate(GENERAL_GATE, 'PROXY', signal))
    this.restoreRule(before, effects, signal)
    return this.commit(effects, after =>
      coordinatedLayout(after) && after.mode === 'rule' && after.activeProxy === name && hasNode(after, name) && after.generalGate?.selected === 'PROXY' &&
      (mirror ? after.aiProxy === name : after.aiProxy === before.aiProxy) && after.aiGate?.selected === before.aiGate?.selected, signal)
  }

  async power(enabled: boolean, signal: AbortSignal): Promise<Snapshot> {
    if (typeof enabled !== 'boolean') invalid('Некорректное состояние общего VPN')
    const before = await this.port.read(signal)
    const control = controlPolicy(before).controls.general
    if (!(enabled ? control.canEnable : control.canDisable)) invalid('Общий VPN недоступен для текущей конфигурации')
    const target = enabled ? 'PROXY' : 'DIRECT'
    const effects: Effect[] = []
    if (before.generalGate?.selected !== target) effects.push(() => this.port.setGate(GENERAL_GATE, target, signal))
    this.restoreRule(before, effects, signal)
    return this.commit(effects, after =>
      after.mode === 'rule' && controlPolicy(after).controls.general.selected === enabled &&
      (!enabled || after.enabled) && sameGate(after.aiGate, before.aiGate) &&
      sameGate(after.aiNodes, before.aiNodes) && after.activeProxy === before.activeProxy, signal)
  }

  async aiPower(enabled: boolean, signal: AbortSignal): Promise<Snapshot> {
    if (typeof enabled !== 'boolean') invalid('Некорректное состояние AI VPN')
    const before = await this.port.read(signal)
    const control = controlPolicy(before).controls.ai
    if (!(enabled ? control.canEnable : control.canDisable)) invalid('AI VPN недоступен для текущей конфигурации')
    const target = enabled ? 'AI-NODES' : 'REJECT'
    const effects: Effect[] = []
    if (before.aiGate?.selected !== target) effects.push(() => this.port.setGate(AI_GATE, target, signal))
    this.restoreRule(before, effects, signal)
    return this.commit(effects, after =>
      after.mode === 'rule' && controlPolicy(after).controls.ai.selected === enabled &&
      (!enabled || after.aiEnabled) && sameGate(after.generalGate, before.generalGate) &&
      sameGate(after.aiNodes, before.aiNodes) && after.activeProxy === before.activeProxy, signal)
  }

  probe(signal: AbortSignal): Promise<Record<string, number | null>> { return this.port.probe(signal) }
}
