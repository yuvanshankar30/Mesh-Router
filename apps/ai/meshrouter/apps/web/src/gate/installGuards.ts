import { isGateApp } from "../env";
import { installGateGuards } from "./session";

if (isGateApp()) installGateGuards();
