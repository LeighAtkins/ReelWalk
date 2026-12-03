import Link from "next/link";
import { BILLING_INTERVALS, formatCharge, PLAN_IDS, PLANS, planPrice, priceSmallPrint, yearlyPerMonth, type BillingInterval, type Currency, type PlanDef, type PlanId } from "@reelwalk/core";
import { startCheckout } from "@/app/billing-actions";
import { InCurrency } from "@/components/currency";
import { CurrencyToggle } from "@/components/currency-toggle";
import { CheckIcon } from "@/components/icons";
import { SubmitButton } from "@/components/submit-button";
import { signupHrefFor, type Attribution } from "@/lib/attribution";
import styles from "./landing.module.css";

/**
 * The three plans from @reelwalk/core, with a monthly/yearly switch that is
 * two radio buttons and a :has() rule: no script runs on this page.
 *
 * Signed out, every button leads to sign-up (never to checkout): a paid plan's
 * button remembers the pick, so the first export can offer it (ADR 0081).
 * Prices are A$ with GST for Australia and US$ plus tax elsewhere (ADR 0085): both are written, the
 * enclosing `CurrencyScope` shows one, and "Prices in AUD · USD" switches it. Signed in (the /pricing page),
 * paid plans open Stripe Checkout at the chosen interval, and the plan the
 * studio is on says so.
 */
export type PricingViewer =
  | { signedIn: false; /** The visitor's utm and click ids (ADR 0080), carried on to sign-up. */ attribution?: Attribution | null }
  | { signedIn: true; owner: boolean; currentPlan: PlanId; billingOn: boolean; demo: boolean; workspaceId: string; studio: string };

export function PricingSection({
  viewer,
  standalone = false,
  id = "pricing",
  currency,
  offered,
  annual = { aud: true, usd: true },
}: {
  viewer: PricingViewer;
  standalone?: boolean;
  id?: string;
  /** The currency the scope starts on, and the ones on sale (the toggle shows only with two). */
  currency: Currency;
  offered: Currency[];
  annual?: Record<Currency, boolean>;
}) {
  const Heading = standalone ? "h1" : "h2";
  const yearlyOn = (!viewer.signedIn || viewer.billingOn) && offered.some((option) => annual[option]);
  return (
    <section data-annual-aud={annual.aud} data-annual-usd={annual.usd} className={styles.pricing} id={id} aria-labelledby={`${id}-title`} data-testid="pricing">
      <div className={styles.pricingHead}>
        <Heading id={`${id}-title`}>Plans</Heading>
        <p className={styles.lede}>Start free, no card. Pay when the agents start asking for the next one.</p>
        {yearlyOn ? (
          <fieldset className={styles.interval} data-testid="interval">
            <legend className="visually-hidden">Billing interval</legend>
            {BILLING_INTERVALS.map((interval) => (
              <label key={interval} className={styles.intervalOption}>
                <input type="radio" name={`${id}-interval`} value={interval} defaultChecked={interval === "month"} />
                <span>{interval === "month" ? "Monthly" : "Yearly, two months free"}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {offered.length > 1 ? <CurrencyToggle initial={currency} annual={annual} className={styles.currency} /> : null}
      </div>
      <ul className={styles.plans}>
        {PLAN_IDS.map((planId) => (
          <PlanCard key={planId} plan={PLANS[planId]} viewer={viewer} yearlyOn={yearlyOn} />
        ))}
      </ul>
      <p className={styles.founding} data-testid="founding-note">
        Founding agents: half price for your first 3 months with code FOUNDING50, Agent at{" "}
        <InCurrency aud={`${formatCharge(PLANS.AGENT.priceAud / 2, "aud")} a month`} usd={`${formatCharge(PLANS.AGENT.priceUsd / 2, "usd")} a month`} />.
      </p>
      <p className={styles.smallPrint} data-testid="price-small-print">
        <InCurrency aud={priceSmallPrint("aud")} usd={priceSmallPrint("usd")} />
      </p>
    </section>
  );
}

function PlanCard({ plan, viewer, yearlyOn }: { plan: PlanDef; viewer: PricingViewer; yearlyOn: boolean }) {
  const paid = plan.priceAud > 0;
  const featured = plan.id === "AGENT";
  return (
    <li className={styles.plan} data-featured={featured} data-testid={`plan-${plan.id.toLowerCase()}`}>
      <h3>{plan.name}</h3>
      <p className={styles.who}>{audience(plan)}</p>
      {paid ? (
        <>
          <Price plan={plan} interval="month" className={styles.monthly} />
          {yearlyOn ? <Price plan={plan} interval="year" className={styles.yearly} /> : null}
        </>
      ) : (
        <p className={styles.price}>
          <span className={styles.amount}>
            <InCurrency aud={formatCharge(0, "aud")} usd={formatCharge(0, "usd")} />
          </span>
          <span className={styles.per}>for as long as you like</span>
        </p>
      )}
      <ul className={styles.features}>
        {features(plan).map((feature) => (
          <li key={feature}>
            <CheckIcon size={16} />
            {feature}
          </li>
        ))}
      </ul>
      <PlanAction plan={plan} viewer={viewer} yearlyOn={yearlyOn} />
    </li>
  );
}

function Price({ plan, interval, className }: { plan: PlanDef; interval: BillingInterval; className: string }) {
  const amount = (currency: Currency) => formatCharge(interval === "year" ? yearlyPerMonth(plan, currency) : planPrice(plan, interval, currency), currency);
  const per = (currency: Currency) => (interval === "year" ? `a month, ${formatCharge(planPrice(plan, "year", currency), currency)} billed yearly` : "a month, billed monthly");
  return (
    <p className={`${styles.price} ${className}`}>
      <span className={styles.amount}>
        <InCurrency aud={amount("aud")} usd={amount("usd")} />
      </span>
      <span className={styles.per}>
        <InCurrency aud={per("aud")} usd={per("usd")} />
      </span>
    </p>
  );
}

function PlanAction({ plan, viewer, yearlyOn }: { plan: PlanDef; viewer: PricingViewer; yearlyOn: boolean }) {
  const paid = plan.priceAud > 0;
  if (!viewer.signedIn) {
    const attribution = viewer.attribution ?? null;
    const className = `btn btn-block ${plan.id === "AGENT" ? "" : "btn-quiet"}`;
    if (!paid) {
      return (
        <Link href={signupHrefFor("FREE", "month", attribution)} className={className} data-testid="cta-free">
          Start free, no card
        </Link>
      );
    }
    // Sign-up, not checkout: the pick is kept with the account and offered after the first export. One link per
    // interval, shown by the same CSS switch as the prices.
    return (
      <>
        {BILLING_INTERVALS.map((interval) => (
          <Link
            key={interval}
            href={signupHrefFor(plan.id, interval, attribution)}
            className={`${className} ${interval === "year" ? styles.yearly : styles.monthly}`}
            data-testid={interval === "year" ? `cta-${plan.id.toLowerCase()}-yearly` : `cta-${plan.id.toLowerCase()}`}
          >
            Start free, then {plan.name}
          </Link>
        ))}
      </>
    );
  }
  if (viewer.currentPlan === plan.id) {
    return <p className={styles.current}>Your studio is on {plan.name}.</p>;
  }
  if (viewer.demo) return <Link href="/signup" className="btn btn-block">Create your own studio</Link>;
  if (!viewer.owner) return <p className={styles.current}>Ask your studio owner to change the plan.</p>;
  if (!paid) {
    return (
      <Link href="/account" className="btn btn-quiet btn-block">
        Manage in Account
      </Link>
    );
  }
  if (!viewer.billingOn) {
    return <p className={`${styles.current} muted`}>Upgrades open soon.</p>;
  }
  return (
    <>
      {BILLING_INTERVALS.filter((interval) => interval === "month" || yearlyOn).map((interval) => (
        <form key={interval} action={startCheckout} className={interval === "year" ? styles.yearly : styles.monthly}>
          <input type="hidden" name="workspaceId" value={viewer.workspaceId} />
          <input type="hidden" name="plan" value={plan.id} />
          <input type="hidden" name="interval" value={interval} />
          <SubmitButton className={`btn btn-block ${plan.id === "AGENT" ? "" : "btn-quiet"}`} pendingLabel="Opening checkout…">
            {interval === "year" ? `Get ${plan.name}, yearly` : `Get ${plan.name}`} for {viewer.studio}
          </SubmitButton>
        </form>
      ))}
    </>
  );
}

function audience(plan: PlanDef): string {
  switch (plan.id) {
    case "FREE":
      return "Try it on a listing or two.";
    case "AGENT":
      return "One agent or photographer, every listing.";
    default:
      return "An agency, five people posting.";
  }
}

function features(plan: PlanDef): string[] {
  const size = plan.outputWidth === 1080 ? "1080×1920, Instagram's full size" : "720×1280 with a small ReelWalk mark";
  return [
    `${plan.exportsPerMonth} rendered reels a month`,
    `${plan.aiEditsPerMonth} changes asked for in words`,
    plan.id === "FREE" ? `${plan.aiVideoCredits} free 4-second AI video clips` : `${plan.aiVideoCredits} AI video clips a month, 4 seconds each (8-second clips use 2)`,
    size,
    plan.instagram ? "Post to Instagram in one tap" : "Download, or share a link",
    `${plan.storageGb} GB for your photos and clips`,
    plan.seats > 1 ? `${plan.seats} people in one studio` : "Music with the beat already found",
  ];
}
