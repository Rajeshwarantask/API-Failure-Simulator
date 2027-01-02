import app from "./app";
import { startRetentionCleanup } from "./lib/retention.js";

startRetentionCleanup();
const port = Number(process.env.PORT) || 3001;

app.listen(port, "0.0.0.0", () => {
  console.log(`API server listening on port ${port}`);
});
