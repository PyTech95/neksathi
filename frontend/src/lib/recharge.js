// Direct "same-plan" renew for an expired / grace vehicle or tag.
// The Pay button sends only the item id — the backend defaults to the item's
// own last plan, so the user pays straight away without picking a plan again.
import api from "@/lib/api";
import { runCheckout } from "@/lib/pay";

// `planId` picks another plan (for example the first plan of a sticker that was activated without one).
// `couponCode` is a promo code the customer typed; `useWallet` spends wallet balance first.
export async function renewPlan({ productType = "vehicle", vehicleId, tagId, planId, couponCode, useWallet }) {
  const body = productType === "tag"
    ? { product_type: "tag", tag_id: tagId }
    : { product_type: "vehicle", vehicle_id: vehicleId };
  if (planId) body.plan_id = planId;
  if (couponCode) body.coupon_code = couponCode;
  if (useWallet) body.use_wallet = true;
  const create = (await api.post("/me/recharge/create", body)).data;
  const res = await runCheckout(create);
  await api.post("/me/recharge/verify", { recharge_id: create.recharge_id, ...(res?.dry ? {} : res) });
  return true;
}
