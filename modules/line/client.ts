export type Push = { destination: string; retryKey: string; orderNo: string };

// Provider state is independent of the worker client. Tests can restart clients against one provider.
export class SimulatedProvider {
  acceptedUntil = new Map<string, number>();
  acceptedCount = 0;
  quotaMonth = "";
  usedThisMonth = 0;
}

type Options = {
  provider?: SimulatedProvider;
  timeoutAfterAcceptance?: number;
  transientFailures?: number;
  monthlyQuota?: number;
  tokenValid?: boolean;
  reject?: boolean;
  now?: () => Date;
};

const retryWindowMs = 24 * 60 * 60 * 1000;
const retryUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const syntheticDestination = /^SIM-[A-Za-z0-9_-]{1,120}$/;

export class SimulatedLineClient {
  readonly provider: SimulatedProvider;
  #transientFailures: number;
  #timeouts: number;

  constructor(private readonly options: Options = {}) {
    this.provider = options.provider ?? new SimulatedProvider();
    this.#transientFailures = options.transientFailures ?? 0;
    this.#timeouts = options.timeoutAfterAcceptance ?? 0;
  }

  get acceptedCount(): number {
    return this.provider.acceptedCount;
  }

  async push(input: Push): Promise<"ACCEPTED" | "RETRY" | "FAILED"> {
    if (!syntheticDestination.test(input.destination) || !retryUuid.test(input.retryKey)
        || this.options.tokenValid === false) {
      return "FAILED";
    }

    const now = (this.options.now ?? (() => new Date()))();
    const nowMs = now.getTime();
    for (const [key, until] of this.provider.acceptedUntil) {
      if (until <= nowMs) this.provider.acceptedUntil.delete(key);
    }

    const retryKey = input.retryKey.toLowerCase();
    // Model a 409 with x-line-accepted-request-id as acceptance of the original push.
    if (this.provider.acceptedUntil.has(retryKey)) return "ACCEPTED";
    if (this.options.reject) return "FAILED";
    if (this.#transientFailures > 0) {
      this.#transientFailures--;
      return "RETRY";
    }

    // Use UTC calendar months for the simulated quota.
    const month = now.toISOString().slice(0, 7);
    if (month !== this.provider.quotaMonth) {
      this.provider.quotaMonth = month;
      this.provider.usedThisMonth = 0;
    }
    if (this.provider.usedThisMonth >= (this.options.monthlyQuota ?? Infinity)) return "FAILED";

    this.provider.acceptedUntil.set(retryKey, nowMs + retryWindowMs);
    this.provider.usedThisMonth++;
    this.provider.acceptedCount++;
    if (this.#timeouts > 0) {
      this.#timeouts--;
      return "RETRY";
    }
    return "ACCEPTED";
  }
}
