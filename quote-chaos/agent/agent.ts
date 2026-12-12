import { defineAgent } from "eve";
import { pickModel } from "./lib/models";

export default defineAgent({
  model: pickModel("main"),
  defaultTools: false,
  tool: false,
});
