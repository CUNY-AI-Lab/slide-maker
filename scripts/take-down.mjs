// Takes a public deck down, or lets its owner publish it again:
//   node scripts/take-down.mjs <public link or its 20-character id> [--restore] [--local]
// The deck stays with its owner. From then on nothing is served at the public address; the copy of its
// images is removed when the owner stops sharing or deletes the deck.
import { execFileSync } from "node:child_process";

const id = /[0-9a-f]{20}/u.exec(process.argv[2] ?? "")?.[0];
if (!id) { console.error("Give the public link, or the 20 characters at its end."); process.exit(1); }
const restore = process.argv.includes("--restore");
const where = process.argv.includes("--local") ? "--local" : "--remote";
const wrangler = (...args) => execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const sql = (command) => JSON.parse(wrangler("d1", "execute", "cail-slides", where, "--json", "--command", command))[0].results;

const [row] = sql(`SELECT deck_id, live, taken_down FROM published WHERE public_id = '${id}'`);
if (!row) { console.error("No deck was ever public at that address."); process.exit(1); }
sql(restore ? `UPDATE published SET taken_down = 0 WHERE public_id = '${id}'` : `UPDATE published SET taken_down = 1, live = 0 WHERE public_id = '${id}'`);
if (!restore) wrangler("r2", "object", "delete", `cail-slides-files/p/${id}/deck.json`, where);
console.log(restore ? "The owner can publish it again." : "Taken down. The page is gone, and the owner cannot publish this deck again.");
