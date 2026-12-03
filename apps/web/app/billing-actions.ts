"use server";

import { redirect } from "next/navigation";
import { isBillingInterval, isPlanId } from "@reelwalk/core";
import { requireSubmittedStudio } from "@/lib/submitted-studio";
import Stripe from "stripe";
import { DEFAULT_USER_EMAIL, keyframeStorageTransaction, prisma } from "@reelwalk/db";
import { appUrl } from "@/lib/app-url";
import { recordFunnelEvent } from "@/lib/funnel";
import { requestCurrency } from "@/lib/request-currency";
import { chargeableCurrency, isBillingConfigured, priceForPlan, stripe } from "@/lib/stripe";
import { canManage } from "@/lib/workspace-access";
import { getCurrentUser } from "@/lib/workspace";
import { aiTopUpPrice } from "@/lib/billing-ai";

async function billingRequest<T>(request: () => Promise<T>): Promise<T | null> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeError)) throw error;
    return null;
  }
}

/** The Stripe customer for this workspace, created on first use. */
async function customerFor(workspaceId: string, email: string, name: string): Promise<string> {
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { stripeCustomerId: true } });
  if (workspace.stripeCustomerId) return workspace.stripeCustomerId;
  const customer = await stripe().customers.create({ email, name, metadata: { workspaceId } }, { idempotencyKey: `customer:${workspaceId}` });
  await prisma.workspace.update({ where: { id: workspaceId }, data: { stripeCustomerId: customer.id } });
  return customer.id;
}

/**
 * Sends the signed-in user to Stripe Checkout for a plan, charged monthly
 * (the default) or yearly when the form says `interval=year`. The webhook
 * sets the plan once paid.
 */
export async function startCheckout(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  requireSubmittedStudio(formData, user.workspaceId);
  if (user.email === DEFAULT_USER_EMAIL) redirect("/account?billing=demo#plan");
  if (!canManage(user.role)) redirect("/account?billing=owner#plan");
  // Existing subscribers change plans in the portal rather than creating a
  // second subscription with a second monthly charge.
  if (user.workspace.stripeSubscriptionId) return openBillingPortal(formData);
  const plan = formData.get("plan");
  const interval = formData.get("interval") ?? "month";
  if (!isBillingConfigured() || !isPlanId(plan) || plan === "FREE" || !isBillingInterval(interval)) redirect("/account?billing=unavailable#plan");
  // A$ for Australia, US$ for everyone else, or what the visitor picked on the pricing page (ADR 0085).
  const currency = chargeableCurrency((await requestCurrency()).currency);
  const price = priceForPlan(plan, interval, currency);
  if (!price) redirect("/account?billing=unavailable#plan");
  // Where the button was: the message after a first export (ADR 0081) is told apart from the plan buttons in the funnel.
  const from = formData.get("from") === "first-export" ? "first-export" : null;
  const base = await appUrl();
  const customer = await billingRequest(() => customerFor(user.workspaceId, user.email, user.workspace.name));
  if (!customer) redirect("/account?billing=unavailable#plan");
  // Concurrent requests seeing the same prior checkout share one creation key, even for different plans.
  const session = await billingRequest(() => keyframeStorageTransaction(prisma, [user.workspaceId], async tx => {
    // Share deletion's workspace lock until the Stripe request settles, even if the DB transaction times out.
    if (!await tx.workspace.findUnique({ where: { id: user.workspaceId }, select: { id: true } })) return null;
    let previousId = "first";
    for await (const recent of stripe().checkout.sessions.list({ customer })) {
      if (recent.mode !== "subscription") continue;
      previousId = recent.id;
      break;
    }
    for await (const open of stripe().checkout.sessions.list({ customer, status: "open" })) {
      if (open.mode !== "subscription") continue;
      if (open.metadata?.price === price && open.url) return open;
      await stripe().checkout.sessions.expire(open.id);
    }
    // Cover a paid checkout whose webhook has yet to update this workspace.
    const subscriptions = await stripe().subscriptions.list({ customer, limit: 1 });
    if (subscriptions.data.some((sub) => sub.status !== "incomplete_expired" && sub.status !== "canceled")) {
      return { portal: true } as const;
    }
    return stripe().checkout.sessions.create({
      metadata: { price },
      mode: "subscription",
      customer,
      line_items: [{ price, quantity: 1 }],
      client_reference_id: user.workspaceId,
      subscription_data: { metadata: { workspaceId: user.workspaceId } },
      allow_promotion_codes: true,
      // Offices get a proper invoice: Checkout asks for the billing address and
      // an optional tax id, and writes both onto the customer.
      billing_address_collection: "auto",
      tax_id_collection: { enabled: true },
      customer_update: { name: "auto", address: "auto" },
      // GST (ADR 0081): Stripe works the tax out from the billing address. The A$ prices are GST-inclusive and
      // no tax is collected until a registration exists in the Stripe Dashboard, so this is safe to leave on.
      // The US$ prices are tax-exclusive (the account's default tax behaviour; ADR 0085): tax is added on top.
      automatic_tax: { enabled: true },
      // Tags the session in the Dashboard so this flow can be told apart from later ones.
      integration_identifier: "reelwalk_plan_checkout_qmxvtkhe",
      // The session id lets the account page confirm the plan straight away (ADR 0088); Stripe fills it in.
      success_url: `${base}/account?billing=welcome&session={CHECKOUT_SESSION_ID}#plan`,
      cancel_url: `${base}/account#plan`,
    }, { idempotencyKey: `subscription:${user.workspaceId}:${previousId}` });
  }, { timeout: 30_000 }));
  if (session && "portal" in session) return openBillingPortal(formData);
  if (!session?.url) redirect("/account?billing=unavailable#plan");
  await recordFunnelEvent({ name: "checkout_started", userId: user.id, workspaceId: user.workspaceId, data: { plan, interval, currency, ...(from ? { from } : {}) } });
  redirect(session.url);
}

/** One-off credits do not expire with a monthly allowance. */
export async function buyAiCredits(formData?: FormData): Promise<void> {
  const user = await getCurrentUser();
  // Owners pay, and there is nothing to buy credits for in a workspace with AI off (ADR 0079).
  requireSubmittedStudio(formData, user.workspaceId);
  if (user.email === DEFAULT_USER_EMAIL) redirect("/account?billing=demo#plan");
  if (!canManage(user.role)) redirect("/account?billing=owner#plan");
  if (user.workspace.aiGeneration === "off") redirect("/account?billing=unavailable#plan");
  const currency = chargeableCurrency((await requestCurrency()).currency);
  const price = aiTopUpPrice(currency);
  if (!isBillingConfigured() || !price) redirect("/account?billing=unavailable#plan");
  const base = await appUrl();
  const session = await billingRequest(() => keyframeStorageTransaction(prisma, [user.workspaceId], async tx => {
    if (!await tx.workspace.findUnique({ where: { id: user.workspaceId }, select: { id: true } })) return null;
    const customer = await customerFor(user.workspaceId, user.email, user.workspace.name);
    return stripe().checkout.sessions.create({
      mode: "payment", customer, line_items: [{ price, quantity: 1 }], client_reference_id: user.workspaceId,
      metadata: { purpose: "ai-top-up", workspaceId: user.workspaceId },
      // Same as the plans: the address lets Stripe work out GST on the A$19, or the tax added to the US$12.
      billing_address_collection: "auto",
      customer_update: { name: "auto", address: "auto" },
      automatic_tax: { enabled: true },
      success_url: `${base}/account?billing=credits&session={CHECKOUT_SESSION_ID}#credits`, cancel_url: `${base}/account#credits`,
    });
  }, { timeout: 30_000 }));
  if (!session?.url) redirect("/account?billing=unavailable#plan");
  redirect(session.url);
}

/** Stripe's own page for changing card, plan or cancelling. */
export async function openBillingPortal(formData?: FormData): Promise<void> {
  const user = await getCurrentUser();
  requireSubmittedStudio(formData, user.workspaceId);
  if (user.email === DEFAULT_USER_EMAIL) redirect("/account?billing=demo#plan");
  if (!canManage(user.role)) redirect("/account?billing=owner#plan");
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: user.workspaceId }, select: { stripeCustomerId: true } });
  if (!isBillingConfigured() || !workspace.stripeCustomerId) redirect("/account?billing=unavailable#plan");
  const base = await appUrl();
  const customer = workspace.stripeCustomerId;
  const session = await billingRequest(() => stripe().billingPortal.sessions.create({ customer, return_url: `${base}/account#plan` }));
  if (!session?.url) redirect("/account?billing=unavailable#plan");
  redirect(session.url);
}
