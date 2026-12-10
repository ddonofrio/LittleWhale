// A Cordis plugin that fails as it loads, for the test that the host refuses an unhealthy runtime.
export const name = "littlewhale-test-throwing";

export function apply() {
  throw new Error("This row fails on purpose.");
}
