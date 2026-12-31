// Freezes the markings before the values are opened: checks them and writes the digest of each file to freeze.json.

import { freeze } from "./events.mjs";
import { openBatch, runScript } from "./records.mjs";

await runScript(import.meta.url, "<batch> <markings folder>", 2, (batch, markings) => freeze(openBatch(batch), markings));
