import { defineAgent } from "eve";
import { pickModel } from "./lib/models";

export default defineAgent({
  model: pickModel("main"),
  reasoning: "low",
  modelContextWindowTokens: 128_000,
  defaultTools: false,
  tool: false,
});
