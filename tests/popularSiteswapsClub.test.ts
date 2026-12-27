import { describe } from "vitest";
import { checkPopularSiteswaps } from "./popularSiteswapChecks";

describe("the popular siteswaps on offer, with clubs", () => {
  checkPopularSiteswaps("club");
});
