import overviewRouter from "./overview.js";
import trialRouter from "./trials.js";
import { Router } from "express";

import simulationsRouter from "./simulations.js";
import workspaceRouter from "./workspace.js";
import retentionRouter from "./retention.js";

const router = Router();

router.use(trialRouter);
router.use(overviewRouter);
router.use(simulationsRouter);
router.use(workspaceRouter);
router.use(retentionRouter);

export default router;
