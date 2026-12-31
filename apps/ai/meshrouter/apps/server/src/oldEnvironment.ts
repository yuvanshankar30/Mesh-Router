// The first import of the program: modules after it read settings while they load, by their new names only.
import { fillNewEnv } from "@meshrouter/contracts/envNames";

fillNewEnv(process.env);
