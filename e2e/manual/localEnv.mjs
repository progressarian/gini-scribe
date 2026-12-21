import "../setup/blockNetwork.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { buildTestEnv } from "../setup/testEnv.mjs";

Object.assign(process.env, buildTestEnv());
assertTestDatabase(process.env.DATABASE_URL);
