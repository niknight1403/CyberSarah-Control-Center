export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";
export type ProviderCircuit = {
  source: string;
  state: CircuitState;
  failures: number;
  successes: number;
  openedAt: number | null;
  lastLatencyMs: number | null;
  lastStatus: number | null;
};
export type ProviderCircuitSnapshot = ProviderCircuit & { canAttempt: boolean };

const circuits = new Map<string, ProviderCircuit>();
export const CIRCUIT_FAILURE_THRESHOLD = 3;
export const CIRCUIT_OPEN_MS = 120_000;

const get = (source: string): ProviderCircuit => circuits.get(source) ?? {
  source, state: "CLOSED", failures: 0, successes: 0, openedAt: null, lastLatencyMs: null, lastStatus: null,
};

/** Pure eligibility check; dashboards and priority planning cannot reserve a probe. */
export function providerCircuitCanAttempt(source: string, now = Date.now()): boolean {
  const current = get(source);
  return current.state === "CLOSED" ||
    (current.state === "OPEN" && current.openedAt !== null && now - current.openedAt >= CIRCUIT_OPEN_MS);
}

/** Reserve exactly one half-open probe immediately before executing the route. */
export function providerCircuitAllows(source: string, now = Date.now()): boolean {
  if (!providerCircuitCanAttempt(source, now)) return false;
  const current = get(source);
  if (current.state === "OPEN") circuits.set(source, { ...current, state: "HALF_OPEN" });
  return true;
}

export function abandonProviderCircuitProbe(source: string): void {
  const current = get(source);
  if (current.state === "HALF_OPEN") circuits.set(source, { ...current, state: "OPEN" });
}

export function recordProviderCircuitSuccess(source: string, latencyMs: number): void {
  const current = get(source);
  circuits.set(source, {
    ...current, state: "CLOSED", failures: 0, successes: current.successes + 1,
    openedAt: null, lastLatencyMs: Math.max(0, latencyMs), lastStatus: 200,
  });
}

export function recordProviderCircuitFailure(source: string, status: number | null, latencyMs: number, now = Date.now()): void {
  const current = get(source);
  const failures = current.failures + 1;
  const hard = status === 401 || status === 402 || status === 403;
  const open = hard || current.state !== "CLOSED" || failures >= CIRCUIT_FAILURE_THRESHOLD;
  circuits.set(source, {
    ...current, state: open ? "OPEN" : "CLOSED", failures,
    // Older concurrent requests finishing after the circuit opened must not
    // extend the cooldown without a real half-open probe.
    openedAt: open ? (current.state === "OPEN" ? current.openedAt : now) : null,
    lastLatencyMs: Math.max(0, latencyMs), lastStatus: status,
  });
}

export function providerCircuitSnapshot(now = Date.now()): ProviderCircuitSnapshot[] {
  return [...circuits.values()]
    .sort((a, b) => a.source.localeCompare(b.source))
    .map((circuit) => ({ ...circuit, canAttempt: providerCircuitCanAttempt(circuit.source, now) }));
}

export function countUnavailableProviderCircuits(circuits: readonly ProviderCircuitSnapshot[]): number {
  return circuits.filter((circuit) => !circuit.canAttempt).length;
}

export function allProviderCircuitsUnavailable(circuits: readonly ProviderCircuitSnapshot[]): boolean {
  return circuits.length > 0 && circuits.every((circuit) => !circuit.canAttempt);
}

export function resetProviderCircuits(source?: string): void {
  if (source === undefined) circuits.clear();
  else circuits.delete(source);
}
