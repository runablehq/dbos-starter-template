import { DBOS } from "@dbos-inc/dbos-sdk";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";

const app = new Hono();

// Welcome to DBOS!
// This is a template application built with DBOS and Hono.
// It shows you how to use DBOS to build durable workflows that are resilient to any failure.

const stepsEvent = "steps_event";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stepOne() {
  await sleep(5000);
  console.log("Completed step 1!");
}

async function stepTwo() {
  await sleep(5000);
  console.log("Completed step 2!");
}

async function stepThree() {
  await sleep(5000);
  console.log("Completed step 3!");
}

// Here is the code for a durable workflow with three steps.
// DBOS workflows are resilient to any failure--if your program is crashed,
// interrupted, or restarted while running this workflow, the workflow
// automatically resumes from the last completed step.

// One interesting implementation detail: we use setEvent to publish the workflow's
// status to the frontend after each step completes, so you can observe what your workflow
// is doing in real time.

async function exampleWorkflow() {
  await DBOS.runStep(stepOne);
  await DBOS.setEvent(stepsEvent, 1);
  await DBOS.runStep(stepTwo);
  await DBOS.setEvent(stepsEvent, 2);
  await DBOS.runStep(stepThree);
  await DBOS.setEvent(stepsEvent, 3);
}

const ExampleWorkflow = DBOS.registerWorkflow(exampleWorkflow);
// This endpoint uses DBOS to idempotently launch a durable workflow
app.get("/workflow/:taskid", async (ctx) => {
  console.log("Starting workflow");
  const taskid = ctx.req.param("taskid");
  await DBOS.startWorkflow(ExampleWorkflow, { workflowID: taskid })();
  ctx.status(200);
});

// This endpoint retrieves the status of a specific background task.
app.get("/last_step/:taskid", async (ctx) => {
  const taskid = ctx.req.param("taskid");
  const step = await DBOS.getEvent(taskid, stepsEvent, 0);
  return new Response(String(step !== null ? step : 0));
});

// This endpoint crashes the application. For demonstration purposes only :)
app.post("/crash", (_ctx) => {
  process.exit(1);
});

// This code serves the HTML readme from the root path.
app.get(
  "/",
  serveStatic({
    root: "./public",
    path: "index.html",
  })
);

const PORT = parseInt(process.env.NODE_PORT || "4000");
// Launch DBOS and start the hono server
async function main() {
  DBOS.setConfig({
    name: "dbos-node-starter",
    systemDatabaseUrl: process.env.DBOS_SYSTEM_DATABASE_URL,
  });
  await DBOS.launch();
  Bun.serve({
    fetch: app.fetch,
    port: PORT,
  });
  console.log(`🚀 Server is running on http://localhost:${PORT}`);
}

main().catch(console.log);
