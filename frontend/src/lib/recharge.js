// Direct "same-plan" renew for an expired / grace vehicle or tag.
// The Pay button sends only the item id — the backend defaults to the item's
// own last plan, so the user pays straight away without picking a plan again.
import api from "@/lib/api";
import { runCheckout } from "@/lib/pay";

export async function renewPlan({ productType = "vehicle", vehicleId, tagId }) {
  const body = productType === "tag"
    ? { product_type: "tag", tag_id: tagId }
    : { product_type: "vehicle", vehicle_id: vehicleId };
  const create = (await api.post("/me/recharge/create", body)).data;
  const res = await runCheckout(create);
  await api.post("/me/recharge/verify", { recharge_id: create.recharge_id, ...(res?.dry ? {} : res) });
  return true;
}
