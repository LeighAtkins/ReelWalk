import { shotSchema } from "@reelwalk/core";
import { z } from "zod";

export const savedPlanSchema = z.object({
  shots: z.array(shotSchema).min(1), ticked: z.array(z.boolean()),
  label: z.string().optional(), note: z.string(), source: z.enum(["ai", "standard"]), why: z.string().optional(),
}).refine(plan => plan.shots.length === plan.ticked.length);
