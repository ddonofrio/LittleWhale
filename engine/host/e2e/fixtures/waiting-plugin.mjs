// A Cordis plugin that waits for a service nothing provides, for the test that the host refuses an unhealthy runtime.
export const name = "littlewhale-test-waiting";

export const inject = ["littlewhale-no-such-service"];

export function apply() {}
