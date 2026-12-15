import { ENQ, EOT } from "../../src/astm/constants.js";
import { frameRecords } from "../../src/astm/frame.js";
import { loadFixture } from "./fixtures.js";

export const transferOf = (name) =>
  Buffer.concat([Buffer.from([ENQ]), ...frameRecords(loadFixture(name)), Buffer.from([EOT])]);
