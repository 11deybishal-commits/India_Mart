import { defineAgent } from "eve";
import { pickModel } from "../../lib/models";

export default defineAgent({
  description:
    "Quarantined tool-less quote analyst that extracts structured commercial facts from a single untrusted supplier quote without executing any actions.",
  model: pickModel("analyst"),
  defaultTools: false,
  tool: false,
});
