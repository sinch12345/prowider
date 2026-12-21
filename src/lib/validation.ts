import { z } from "zod";

/** Indian mobile: strips spaces, dashes, +91, leading 0. Returns 10 digits or null. */
export function normalizeMobile(input: string): string | null {
  let digits = input.replace(/[^\d]/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export const leadSchema = z.object({
  customerName: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  mobile: z
    .string()
    .trim()
    .transform((v, ctx) => {
      const n = normalizeMobile(v);
      if (!n) {
        ctx.addIssue({ code: "custom", message: "Enter a valid 10-digit Indian mobile number" });
        return z.NEVER;
      }
      return n;
    }),
  city: z.string().trim().min(2, "City is required").max(80),
  serviceId: z.coerce.number().int().positive("Select a service"),
  description: z
    .string()
    .trim()
    .min(10, "Please describe your requirement (at least 10 characters)")
    .max(1000),
});

export type LeadInput = z.infer<typeof leadSchema>;