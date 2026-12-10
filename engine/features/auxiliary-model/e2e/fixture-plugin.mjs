// A test consumer of the `littlewhaleAuxiliary` service, standing in for the title and summary features: the
// command `auxiliary-route` answers the route the last agent that sent a request would use.

export const name = "littlewhale-auxiliary-fixture";
export const inject = ["littlewhale", "littlewhaleAuxiliary"];

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export function apply(ctx) {
  let last = null;
  ctx.on("agent/request", (payload, next) => {
    last = payload.agent;
    return next();
  });
  ctx.littlewhale.command("auxiliary-route", () => ctx.littlewhaleAuxiliary.route(last ?? undefined));
}
