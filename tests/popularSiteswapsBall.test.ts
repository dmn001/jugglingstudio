import { describe } from "vitest";
import { checkPopularSiteswaps } from "./popularSiteswapChecks";

describe("the popular siteswaps on offer, with balls", () => {
  checkPopularSiteswaps("ball");
});
