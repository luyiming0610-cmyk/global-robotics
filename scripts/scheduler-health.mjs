import { checkSchedulerHealth } from "../lib/scheduler-health.mjs";
const healthy=await checkSchedulerHealth();
if(!healthy)process.exitCode=1;
