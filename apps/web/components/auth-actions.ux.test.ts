import { beforeEach, describe, expect, it, vi } from "vitest";

const person = vi.hoisted(() => ({ name: "Alex", email: "alex@example.com", role: "MEMBER", workspaceId: "studio", workspace: { name: "Studio" } }));
const services = vi.hoisted(() => ({ create: vi.fn(), verify: vi.fn(), studios: vi.fn(), sessions: vi.fn(), expire: vi.fn(), subscriptions: vi.fn(), retrieve: vi.fn(), cancel: vi.fn(), remove: vi.fn(), count: vi.fn() }));
const db = vi.hoisted(() => ({ workspace: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() }, user: { findUnique: vi.fn() }, $transaction: vi.fn(), $queryRaw: vi.fn(), mediaAsset: { findMany: async () => [] }, renderOutput: { findMany: async () => [] } }));
const lock = vi.hoisted(() => vi.fn((_db: unknown, _ids: string[], fn: (tx: typeof db) => unknown) => fn(db)));
vi.mock("@reelwalk/db", () => ({ DEFAULT_USER_EMAIL: "demo@reelwalk.local", prisma: db, verifyPassword: services.verify, renderArtifactKeys: async () => [], keyframeStorageTransaction: lock }));
vi.mock("@/lib/auth", () => ({}));
vi.mock("@/lib/workspaces", () => ({ loadSeats: async () => [{ workspaceId: "studio" }] }));
vi.mock("@/lib/sole-member-studios", () => ({ studioWithoutRemainingOwner: async () => null, soleMemberStudios: services.studios }));
vi.mock("@/lib/billing-ai", () => ({ aiTopUpPrice: () => "price" }));
vi.mock("@/lib/request-currency", () => ({ requestCurrency: async () => ({ currency: "USD" }) }));
vi.mock("@/lib/app-url", () => ({ appUrl: async () => "https://example.com" }));
vi.mock("@/lib/stripe", () => ({ isBillingConfigured: () => true, chargeableCurrency: () => "USD", stripe: () => ({ checkout: { sessions: { create: services.create, list: services.sessions, expire: services.expire } }, subscriptions: { list: services.subscriptions, retrieve: services.retrieve, cancel: services.cancel } }) }));
vi.mock("@/lib/funnel", () => ({}));
vi.mock("@/lib/storage", () => ({ deleteObjects: services.remove }));
vi.mock("@/lib/throttle", () => ({ countAttempt: services.count, clientIp: async () => "local", overLimit: async () => false, MINUTE: 60000 }));
vi.mock("@/lib/workspace", () => ({
  getCurrentUser: async () => person,
}));
import { startCheckout, openBillingPortal, buyAiCredits } from "@/app/billing-actions";
import { deleteAccount, signIn, signInDemo, signUp, updateProfile } from "@/app/auth-actions";

describe("signup recovery", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    { password: "short", duplicate: false },
    { password: "long-enough", duplicate: true },
  ])("returns only non-secret fields on a rejected submission", async ({ password, duplicate }) => {
    db.user.findUnique.mockResolvedValue(duplicate ? { id: "existing" } : null);
    const values = { name: "Alex", studio: "Studio", email: "alex@example.com" };
    const data = new FormData();
    for (const [key, value] of Object.entries({ ...values, password })) data.set(key, value);
    const state = await signUp(null, data);
    expect(state.values).toEqual(values);
    expect(Boolean(state.existing)).toBe(duplicate);
    expect(state.error).toBeTruthy();
    expect(JSON.stringify(state)).not.toContain(password);
  });
});

describe("profile updates", () => {
  it.each([
    ["Studio", "saved=unchanged"],
    ["Other studio", "error=owner"],
  ])("gives an honest result for a member submitting %s", async (studio, query) => {
    const data = new FormData();
    data.set("name", "Alex");
    data.set("studio", studio);
    await expect(updateProfile(data)).rejects.toMatchObject({ digest: expect.stringContaining(`/account?${query}#profile`) });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

it("retains just the email after an invalid login", async () => {
  const data = new FormData();
  data.set("email", "unfinished");
  data.set("password", "secret");
  expect(await signIn(null, data)).toEqual({ email: "unfinished", error: "credentials" });
});

it("blocks a profile submission from an old studio tab", async () => {
  const data = new FormData();
  data.set("workspaceId", "old-studio");
  await expect(updateProfile(data)).rejects.toMatchObject({ digest: expect.stringContaining("workspace=changed") });
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("returns the submitted email when the password is wrong", async () => {
  const data = new FormData();
  data.set("email", "alex@example.com");
  data.set("password", "wrong-password");
  db.user.findUnique.mockResolvedValue({ passwordHash: "stored" });
  services.verify.mockResolvedValue(false);
  expect(await signIn(null, data)).toEqual({ email: "alex@example.com", error: "credentials" });
  expect(services.count).toHaveBeenCalled();
});

it("stops deletion when Stripe cannot cancel a sole-member studio subscription", async () => {
  const data = new FormData();
  data.set("confirm", "yes");
  data.set("password", "correct");
  services.verify.mockResolvedValue(true);
  services.studios.mockResolvedValue([{ id: "studio", stripeSubscriptionId: "sub" }]);
  services.retrieve.mockResolvedValue({ id: "sub", customer: "customer", status: "active" });
  services.sessions.mockReturnValue([{ id: "one-off", mode: "payment" }, { id: "open", mode: "subscription" }]);
  services.subscriptions.mockReturnValue([{ id: "unrecorded", status: "past_due" }, { id: "ended", status: "canceled" }]);
  services.cancel.mockResolvedValueOnce({}).mockRejectedValue(new Error("Stripe unavailable"));
  await expect(deleteAccount(data)).rejects.toMatchObject({ digest: expect.stringContaining("error=delete-billing#delete") });
  expect(services.expire.mock.calls).toEqual([["one-off"], ["open"]]);
  expect(services.cancel.mock.calls).toEqual([["sub"], ["unrecorded"]]);
  expect(services.remove).not.toHaveBeenCalled();
});

it.each([true, false])("checks the studio and creates a credit checkout under its lock (exists=%s)", async exists => {
  const previous = person.role;
  let locked = false;
  person.role = "OWNER";
  try {
    lock.mockImplementationOnce(async (_db, ids, work) => {
      expect(ids).toEqual([person.workspaceId]);
      locked = true;
      try { return await work(db); } finally { locked = false; }
    });
    db.workspace.findUnique.mockImplementationOnce(async () => {
      expect(locked).toBe(true);
      return exists ? { id: person.workspaceId } : null;
    });
    db.workspace.findUniqueOrThrow.mockResolvedValue({ stripeCustomerId: "customer" });
    services.create.mockClear().mockImplementation(async () => {
      expect(locked).toBe(true);
      return { url: "https://example.com/checkout" };
    });
    const data = new FormData();
    data.set("workspaceId", person.workspaceId);
    await expect(buyAiCredits(data)).rejects.toMatchObject({
      digest: expect.stringContaining(exists ? "https://example.com/checkout" : "billing=unavailable"),
    });
    expect(db.workspace.findUnique).toHaveBeenCalledWith({ where: { id: person.workspaceId }, select: { id: true } });
    expect(services.create).toHaveBeenCalledTimes(exists ? 1 : 0);
  } finally {
    person.role = previous;
  }
});

describe.each([startCheckout, openBillingPortal, buyAiCredits])("billing guard for %s", (action) => {
  it("refuses an old studio tab before contacting Stripe", async () => {
    const data = new FormData();
    data.set("workspaceId", "previous");
    await expect(action(data)).rejects.toMatchObject({ digest: expect.stringContaining("workspace=changed") });
  });

  it("requires the rendered workspace ID", async () => {
    await expect(action(new FormData())).rejects.toMatchObject({ digest: expect.stringContaining("workspace=changed") });
  });

  it("refuses the shared demo even with an owner seat", async () => {
    const previous = { ...person };
    Object.assign(person, { email: "demo@reelwalk.local", role: "OWNER" });
    try {
      const data = new FormData();
      data.set("workspaceId", person.workspaceId);
      await expect(action(data)).rejects.toMatchObject({ digest: expect.stringContaining("billing=demo") });
    } finally {
      Object.assign(person, previous);
    }
  });
});

it("refuses one-tap sign-in to a seeded administrator", async () => {
  vi.stubEnv("DEMO_PASSWORD", "seeded");
  try {
    db.user.findUnique.mockResolvedValue({ id: "demo", isAdmin: true });
    await expect(signInDemo()).rejects.toMatchObject({ digest: expect.stringContaining("/login?error=demo") });
  } finally {
    vi.unstubAllEnvs();
  }
});
